/* Sightline for bank financials: reads a P&L, a flash report or a line-of-business package and writes the variance pages.
   Three steps:
     sniff(rows)    decides whether the sheet is a bank financial, and which column plays which part;
     cube(layout)   adds the rows up by line, unit, scenario and period;
     compose(rep)   writes the pages: period over period, budget and forecast, lines of business, material variances,
                    trends, budget tracking, full-year outlook, ratios, rate and volume, balances.
   Rules kept throughout: a subtotal is never added to its own lines, a balance or a rate is never added across periods,
   and a variance is called favorable only for a line whose nature is known.
   Runs in the worker, the page and Node. Loaded after compose.js. */
(function(root){
"use strict";
var EA=root.EA=root.EA||{};
var MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
var MONEY={t:"currency",sym:"$",auto:1},PCT={t:"percent",keep:1},BPS={t:"number",suffix:" bps"};
function P(){return EA.book._p}
function txt(c){return c==null?"":String(c).replace(/[\u00a0\s]+/g," ").trim()}
function q(s){return "\u201c"+s+"\u201d"}
function cap(s){s=String(s||"");return s.charAt(0).toUpperCase()+s.slice(1)}
/* a line name inside a sentence: "Salaries and benefits" is "salaries and benefits", "FDIC assessment" and "NIM" keep their capitals */
var PROPER=/^(?:Federal|Reserve|Home|Bank|Visa|Mastercard|Zelle|Small|Business|Administration|Treasury|Medicare)$/;
function low(s){s=String(s||"");
  if(/^[A-Z][a-z]+ [A-Z][a-z]/.test(s)&&!classify(s))return s; /* a name nobody knows, such as "Project Falcon", is left as written */
  return s.split(" ").map(function(w,i){return /^[A-Z][a-z]+[,.]?$/.test(w)&&(i===0||!PROPER.test(w))?w.toLowerCase():i===0&&/^[A-Z][a-z]/.test(w)?w.charAt(0).toLowerCase()+w.slice(1):w}).join(" ")}
function list(a){return a.length<2?a[0]||"":a.length===2?a[0]+" and "+a[1]:a.slice(0,-1).join(", ")+" and "+a[a.length-1]}
function count(n,one,many){return n.toLocaleString("en-US")+" "+(n===1?one:many||one+"s")}

/* ================= numbers ================= */
/* -> {v, pct, bps} or null for a blank; a lone dash is an accountant's zero */
function num(c){
  if(typeof c==="number")return isFinite(c)?{v:c}:null;
  var s=txt(c);if(!s)return null;if(/^[-\u2013\u2014]+$/.test(s)||/^\$\s*[-\u2013\u2014]+$/.test(s))return {v:0,dash:true};
  var neg=false,pct=false,bps=false,k=1,m;
  s=s.replace(/\u2212|\u2013/g,"-");
  if((m=/^\((.*)\)\s*(%?)$/.exec(s))){neg=true;s=m[1]+m[2]}
  if(/bps?$/i.test(s)){bps=true;s=s.replace(/\s*bps?$/i,"")}
  if(/%$/.test(s)){pct=true;s=s.slice(0,-1).trim()}
  s=s.replace(/^(-?)\s*(?:US)?\$\s*/i,"$1").replace(/^\$?\((.*)\)$/,function(a,b){neg=true;return b});
  if((m=/^(-?[\d,]*\.?\d+)\s*(k|mm?|bn?)$/i.exec(s))){k=/^k/i.test(m[2])?1e3:/^m/i.test(m[2])?1e6:1e9;s=m[1]}
  if(/-$/.test(s)){neg=!neg;s=s.slice(0,-1).trim()}
  if(!/^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d*)?(e[-+]?\d+)?$/i.test(s)||!/\d/.test(s))return null;
  var v=+s.replace(/,/g,"");if(!isFinite(v))return null;v*=k;
  return {v:neg?-v:v,pct:pct,bps:bps};
}

/* ================= what a heading says: scenario, scope, period, and whatever is left ================= */
var RE_MONTH="(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
var RE={
  vari:/\bvar(?:s|iances?)?\b|\bchange\b|\bchg\b|\bdiff(?:erence)?\b|\bdelta\b|\bgrowth\b|\bfav\b|\bunfav\b|\bf\s?\/\s?\(?u\)?|\bb\s?\/\s?\(?w\)?|\bbetter\b|\bworse\b|\bover\s?\/|%\s*of\b|\bpercent of\b|\bvs\.?\b|\bversus\b|\battain|[\u0394\u2206]|\b(?:yoy|mom|qoq)\b/i,
  py:/\b(?:prior|previous|last)[ \-]?(?:years?|yr)(?:'s)?\b|\bpy(?=td\b|m\b|q\b|\b)|\bly\b/i,
  pm:/\b(?:prior|previous|last)[ \-]?(?:months?|mth|mo|periods?|quarters?|qtr)\b|\bp[mqp]\b|\blm\b/i,
  b:/\bbudget(?:ed|s)?\b|\bbudg?\b|\bbgt\b|\bplan(?:ned)?\b|\baop\b|\btargets?\b/i,
  f:/\b(?:re)?forecast(?:ed|s)?\b|\bf[ \-]?casts?\b|\bfcst\b|\boutlook\b|\bproject(?:ed|ion)\b|\bestimated?\b|\brf ?\d{1,2}\b|\blatest estimate\b/i,
  a:/\bactuals?\b|\bacts?\b|\breported\b|\bcurrent(?: (?:month|period|quarter|year|yr))?\b|\bthis (?:month|period|quarter|year)\b|\bcy\b/i,
  ytd:/\bytd\b|\byear[ \-]to[ \-]date\b|(?:^|\b(?:py|cy))ytd\b/i,
  qtd:/\bqtd\b|\bquarter[ \-]to[ \-]date\b/i,
  mtd:/\bmtd\b|\bmonth[ \-]to[ \-]date\b|\b(?:the )?month\b/i,
  fy:/\bfull[ \-]?year\b|\bannual\b|\btotal year\b|\bfye?\b(?!\s?'?\d)|\b12[ \-]?mo(?:nths?)?\b/i
};
function year4(s){var y=+String(s).replace(/\D/g,"");return y<100?2000+y:y}
/* the first period named in a text, and the text without it */
function peelPeriod(s){
  var m,r=function(p){p.rest=(s.slice(0,m.index)+" "+s.slice(m.index+m[0].length)).trim();return p};
  if((m=/\b(20\d\d)-(\d\d)-(\d\d)(?:[T ]\d\d:\d\d(?::\d\d)?)?\b/.exec(s))&&+m[2]>=1&&+m[2]<=12)return r({kind:"month",y:+m[1],m:+m[2]});
  if((m=/\b(\d{1,2})\/(\d{1,2})\/((?:20)?\d\d)\b/.exec(s))&&+m[1]>=1&&+m[1]<=12)return r({kind:"month",y:year4(m[3]),m:+m[1]});
  if((m=new RegExp("\\b"+RE_MONTH+"\\b\\.?(?:[ ,\\-\\/]*(?:\\d{1,2},? +)?['\u2018\u2019]?((?:20)?\\d\\d)\\b)?","i").exec(s)))return r({kind:"month",m:MON.map(function(x){return x.toLowerCase()}).indexOf(m[1].slice(0,3).toLowerCase())+1,y:m[2]?year4(m[2]):0});
  if((m=/\b(20\d\d)[ \-\/]?q([1-4])\b|\bq([1-4])[ \-\/']*((?:20)?\d\d)?\b|\b([1-4])q[ \-\/']*((?:20)?\d\d)\b/i.exec(s)))return r({kind:"quarter",m:+(m[2]||m[3]||m[5]),y:m[1]?+m[1]:m[4]?year4(m[4]):m[6]?year4(m[6]):0});
  if((m=/\b(20\d\d)[\-\/ ]?(?:m|p)?(0[1-9]|1[0-2])\b/i.exec(s)))return r({kind:"month",y:+m[1],m:+m[2]});
  if((m=/\b(0?[1-9]|1[0-2])[\/\-](20\d\d)\b/.exec(s)))return r({kind:"month",y:+m[2],m:+m[1]});
  if((m=/\b(?:fy|cy)?\s?'?(20\d\d)\b|\b(?:fy|cy)\s?'?(\d\d)\b/i.exec(s)))return r({kind:"year",y:year4(m[1]||m[2]),m:0,fy:/^f/i.test(m[0])});
  return null;
}
function head(c){
  var s=txt(c).replace(/_/g," "),o={raw:s,sc:null,scope:null,per:null,left:"",vari:false};if(!s)return o;
  if(/^[%$#]$/.test(s)||RE.vari.test(s)&&!/net interest|rate variance/i.test(s)){o.vari=true;return o}
  var per=peelPeriod(s),r=per?per.rest:s;if(per)o.per=per;
  function take(re){if(!re.test(r))return false;r=r.replace(re," ");return true}
  /* "PY YTD Actual" is the prior year, "Prior month budget" is still a budget */
  var b=take(RE.b),f=!b&&take(RE.f),py=take(RE.py),pm=!py&&take(RE.pm),a=take(RE.a);
  o.sc=b?"B":f?"F":py?"PY":pm?"PM":a?"A":null;
  if(take(RE.ytd))o.scope="ytd";else if(take(RE.qtd))o.scope="qtd";else if(take(RE.fy))o.scope="fy";else if(take(RE.mtd))o.scope="m";
  if(per&&per.kind==="year"&&(per.fy||o.sc)&&!o.scope)o.scope=per.fy?"fy":null;
  if(/%/.test(r)&&!r.replace(/[%\s()$]/g,"")){o.vari=true;return o}
  o.left=r.replace(/\((?:in )?(?:\$|usd)?\s*(?:000'?s?|k|mm?|millions?|thousands?|dollars|usd|\$)\)/ig," ").replace(/\b(?:in )?(?:\$000'?s?|\$?mm|thousands|millions|usd)\b|\$000'?s?/ig," ").replace(/[()\[\]:;,|\/\-\u2013\u2014$']+/g," ").replace(/\s+/g," ").trim();
  return o;
}
var EMPTYLEFT=/^(amounts?|balances?|values?|totals?|results?|month(ly)?|dollars?|the|of|for|v ?\d*|final|\d{1,2})?$/i;

/* ================= what a line is ================= */
/* group: nii, fee, nie, prov, tax (parts of net income); rev, ppnr, pti, ni (results); bal, rate, count, memo.
   coef: what one more dollar on the line does to its group's own total. dir: +1 when higher is favorable, -1 when lower is, 0 when neither. */
function L(group,o){return Object.assign({group:group,kind:"flow",coef:1,dir:1,sub:false},o||{})}
var FLOWIN=/\bproduction\b|\boriginations?\b|\boriginated\b|\bnew(?:ly)? (?:loans?|deposits?|money|business|volume|funded)\b|\bfundings?\b|\bnewly funded\b|\binflows?\b|\b(?:line )?draws?\b|\bopened\b/,FLOWOUT=/\brun[ \-]?offs?\b|\bpay[ \-]?offs?\b|\bpay[ \-]?downs?\b|\bpaid[ \-](?:off|down)\b|\brepayments?\b|\bprepayments?\b|\bmaturities\b|\bwithdrawals?\b|\boutflows?\b|\battrition\b/;
function classify(label,hint){
  var s=" "+txt(label).toLowerCase().replace(/^[\d][\d.\-]{2,}\s*[\-:\u2013]?\s*/,"").replace(/[\u2013\u2014_]/g,"-").replace(/non[ \-]+int/g,"nonint").replace(/&/g," and ").replace(/\s+/g," ").trim()+" ";
  if(!/[a-z]/.test(s))return null;
  /* "Loans" under "Interest income:" is interest on loans, not a balance */
  if(hint){var hc=classify(hint,""),own=hc&&/^(nii|fee|nie)$/.test(hc.group)&&(hc.group!=="nii"||hc.part)?classify(label,""):null;
    if(own&&!own.sub&&!own.avg&&(own.kind==="level"&&own.role!=="ea"||hc.group==="nii"&&own.group==="fee")&&!/\b(?:assets|equity|average|avg|period[ \-]end|balances?)\b/i.test(label))return Object.assign({},hc,{sub:false,maybe:false,byHint:true,role:null})}
  var h=String(hint||"").toLowerCase(),total=/^ (?:grand )?(?:sub)?total\b|\btotal $/.test(s),avg=/\bavg\b|\baverage\b/.test(s);
  function is(re){return re.test(s)}
  /* rates and ratios */
  if(is(/\bratio\b|\bmargin\b|\bnim\b|\byields?\b|\breturn on\b|\bro(?:a|e|aa|ae|tce)\b|\bpercent\b|%|\bcost of (?:funds|deposits|total deposits|interest)|\brate (?:paid|earned)\b|\bbeta\b|\b(?:average|avg|effective|tax|loan|deposit) rate\b|\bspread\b/)&&!is(/\bincome $|\bexpense $|\bfees\b/)){
    if(is(/contribution margin|operating margin \(\$/))return L("pti",{sub:true});
    var d=is(/efficiency|overhead|\bcost of\b|charge|\bnpl|nonperform|past due|delinq|paid|beta|tax rate/)?-1:is(/margin|\bnim\b|yield|return on|\bro(?:a|e|aa|ae|tce)\b|earned|spread|capital|cet|tier/)?1:0;
    return L("rate",{kind:"rate",dir:d,role:is(/efficiency/)?"eff":is(/net interest margin|\bnim\b/)?"nim":null});}
  if(is(/\bftes?\b|\bheadcount\b|\bfull[ \-]?time equiv|\bemployees\b(?! benefit)|\bnumber of\b|\b# of\b|\bcount\b/))return L("count",{kind:"level",dir:0});
  /* what was added to a balance in the period and what left it: never a balance, never income */
  if(is(FLOWIN)||is(FLOWOUT))if(is(/\bloans?\b|\bleases?\b|\blending\b|\bdeposits?\b|\bdda\b|\bcds?\b/)&&!is(/income|expense|\bfees?\b|revenue|gains?\b|\bcosts?\b|provision|accretion|premium|discount|intangible|interest|held for sale|balances?\b|average|\bavg\b|\bnet (?:growth|change)\b/))
    return L("memo",{dir:0,role:"flow",side:is(/\bdeposits?\b|\bdda\b|\bcds?\b/)?"dep":"loan",out:is(FLOWOUT)});
  /* results of the statement */
  if(is(/net interest (?:income|revenue).*after/))return L("skip",{sub:true});
  if(is(/before (?:the )?(?:provision|credit loss)|pre[ \-]?provision|\bppnr\b|\bptpp\b/))return L("ppnr",{sub:true});
  if(is(/before (?:income )?tax|pre[ \-]?tax|\bpbt\b|\bebt\b/))return L("pti",{sub:true});
  if(is(/net charge[ \-]?offs?|\bncos?\b|charge[ \-]?offs?|recoveries/))return L("memo",{dir:-1});
  if(is(/noninterest (?:income|revenue)/))return L("fee",{sub:true,maybe:true});
  if(is(/noninterest expenses?/))return L("nie",{sub:true,maybe:true,dir:-1});
  if(is(/net interest (?:income|revenue)|\bnii\b/))return L("nii",{sub:true,maybe:true});
  if(is(/net (?:income|earnings|profit|loss|contribution)\b|^ (?:net )?(?:earnings|profit|contribution) $|income available to|after[ \-]tax/)&&!is(/charge|other/))return L("ni",{sub:true});
  if(is(/^ (?:total )?operating (?:income|profit|earnings)/))return L("ppnr",{sub:true});
  /* funds transfer pricing sits inside net interest income */
  if(is(/\bftp\b|funds transfer|transfer pric|\bfunds (?:credit|charge)/)){var out=is(/charge|cost|expense/)&&!is(/credit|income|\bnet\b/)?-1:1;return L("nii",{coef:out,dir:out,ftp:true})}
  /* balances */
  if(is(/\b(?:loans?|leases?|deposits?|assets|securities|investments?|borrowings?|advances|liabilities|equity|balances?|cash|goodwill|allowance|acl|alll|npls?|npas?|nonperforming|commitments?|aum|dda|cds?|money market|savings|checking|criticized|classified)\b/)&&!is(/income|interest|expense|fees?\b|provision|gains?\b|loss|charges?\b|service|revenue|\bcost|sale|amorti|deprecia|management|banking|securities (?:lending|commission)|deposit insurance|servicing|benefit|dividends/)){
    var ln=is(/\bloans?\b|\bleases?\b/)&&!is(/held for sale|allowance|nonperform|\bnpl|criticized|classified|commitment|unfunded/),dp=is(/\bdeposits?\b|\bdda\b|\bcds?\b|money market|savings|checking/);
    return L("bal",{kind:"level",dir:is(/nonperform|\bnp[la]s?\b|criticized|classified|past due/)?-1:0,sub:total,avg:avg,role:is(/earning assets/)?"ea":ln?"loan":dp?"dep":null});}
  if(total&&is(/interest income/))return L("nii",{sub2:true,sub:true,part:"intinc"});
  if(total&&is(/interest expense/))return L("nii",{sub:true,part:"intexp",coef:-1,dir:-1});
  if(is(/interest expense|interest paid|\binterest on (?:deposits|borrow|fhlb|debt|cds?|sub)|cost of (?:funds|deposits) \(?\$/))return L("nii",{coef:-1,dir:-1,part:"intexp"});
  if(is(/interest (?:income|and fees|and dividend)|\binterest on\b|\bloan interest|interest earned|\bloan fees\b|dividend income/))return L("nii",{part:"intinc"});
  if(is(/provision|credit loss(?:es)? expense|\bpcl\b|\bcecl\b/)&&!is(/tax/))return L("prov",{dir:-1});
  if(is(/\btax(?:es)?\b/)&&!is(/payroll|property|franchise|real estate|tax (?:prep|service|advis)/))return L("tax",{dir:-1});
  if(is(/^ (?:total )?(?:net |operating |gross )*revenues? $|total (?:net |operating )*revenues?/))return L("rev",{sub:true,maybe:true});
  /* expense lines, then fee lines: "professional fees" are paid, "card fees" are earned */
  var fee=is(/\b(?:fees?|service charges?|interchange|commissions?|gains?|boli|bank[ \-]owned|syndications?|swaps?|brokerage|trust|wealth|treasury|card|capital markets|mortgage banking|servicing|insurance (?:income|revenue|commission)|(?:other|misc\w*|fee|deposit|merchant|lending|sba|advisory|fiduciary) (?:income|revenue))\b|\b(?:income|revenues?) $/),
    paid=is(/\bexpenses?\b|\bcosts?\b|professional|\blegal\b|consult|audit|\bpaid\b|processing (?:cost|exp)|licen[sc]e|outside|contract/);
  if(total&&is(/expenses?|overhead/))return L("nie",{sub:true,maybe:true,dir:-1});
  if(total&&is(/fees?\b|income/)&&fee)return L("fee",{sub:true,maybe:true});
  if(is(/salar|\bwages?\b|compensation|benefits?\b|payroll|personnel|\bstaff|bonus|incentive|commissions? (?:expense|paid)|severance|recruit|overtime|401|occupancy|\brent\b|\blease\b|equipment|furniture|technolog|software|\bdata\b|hardware|cloud|telecom|communicat|network|marketing|advertis|promotion|professional|\blegal\b|consult|\baudit|fdic|assessment|regulatory|\btravel|entertain|\bmeals\b|training|conference|supplies|postage|courier|printing|amorti|deprecia|insurance|donation|charitable|sponsor|fraud|operational loss|operating loss|\boreo\b|foreclos|merger|restructur|integration|subscription|\bdues\b|utilities|maintenance|repairs?|allocat|overhead|shared service|corporate support|outside service|contract|temporary|vendor|security\b|janitor|licen[sc]|\bexpenses?\b|\bcosts?\b/)&&!(fee&&!paid&&is(/income|revenue|fees? $|charges? $|gains?/)))return L("nie",{dir:-1});
  if(fee)return L("fee");
  /* not in the dictionary: the group heading above it, or its category, says what it is */
  if(h){var c=classify(h,"");if(c&&(c.group!=="ni"&&c.group!=="skip"))return Object.assign({},c,{sub:total,maybe:false,byHint:true,role:null});if(/expense|cost|spend/.test(h))return L("nie",{dir:-1,byHint:true,sub:total});if(/income|revenue/.test(h))return L("fee",{byHint:true,sub:total});if(/balance|average|asset|liabilit/.test(h))return L("bal",{kind:"level",dir:0,byHint:true,sub:total});if(/ratio|metric/.test(h))return L("rate",{kind:"rate",dir:0,byHint:true})}
  return null;
}

/* ================= the layout of the sheet ================= */
var ROLE_PERIOD=/^(?:(?:reporting |fiscal |accounting |posting |calendar |close )?(?:period|month|date|quarter|qtr)(?: ?(?:end|ending|name|key|end date))?|as of(?: date)?|month[ \-]?end(?: date)?|year[ \-]?month|yyyymm)$/i,ROLE_YEAR=/^(?:fiscal |calendar )?year$|^fy$/i;
var UNITS=[[/line of business|\blobs?\b|business (?:line|unit|segment)/i,"line of business","lines of business"],[/segment/i,"segment","segments"],[/division/i,"division","divisions"],[/cost ?cent(?:er|re)|\bcc\b|responsibility/i,"cost center","cost centers"],[/department|\bdept\b/i,"department","departments"],[/function/i,"function","functions"],[/region|market|territory|geograph/i,"region","regions"],[/branch/i,"branch","branches"],[/legal entity|\bentity\b|company|subsidiary/i,"entity","entities"],[/product/i,"product","products"],[/\bteam\b|\bgroup\b/i,"group","groups"]];
var TOTALUNIT=/^(?:grand |bank |company )?totals?\b|\btotal$|^consolidated\b|\bconsolidated$|^all (?:lines|lobs|units|segments|departments|cost centers|regions|branches)|^(?:total )?(?:bank|company|enterprise)$|^all$/i;
function headish(h,c){return !!(h.sc||h.scope||h.per||h.vari||ROLE_PERIOD.test(h.raw)||ROLE_YEAR.test(h.raw)||UNITS.some(function(u){return u[0].test(h.raw)&&h.raw.length<34})||/^(?:line ?items?|lines?|accounts?(?: name| description)?|gl(?: account)?|description|metrics?|measures?|caption|category|scenario|version|amount|balance|value|income statement|p&l(?: line)?)\b/i.test(h.raw)||classify(h.raw)!==null&&c>0)}
function numericCell(c){var s=txt(c);return !!s&&num(c)!==null&&!/^20\d\d$/.test(s)&&!/^20\d\d(?:0[1-9]|1[0-2])$/.test(s)&&!/^[-\u2013\u2014]+$/.test(s)}
function sniff(rows,env){
  env=env||{};if(!rows||rows.length<2)return null;
  var i,j,best=-1,bs=0,H=Math.min(rows.length-1,18),info=[];
  for(i=0;i<=H;i++){var r=rows[i]||[],hs=[],n=0,bad=0,filled=0,right=0;
    for(j=0;j<r.length;j++){var t=txt(r[j]);hs.push(head(t));if(!t)continue;filled++;if(numericCell(r[j]))bad++;else if(headish(hs[j],j)){n++;if(j)right++}}
    info.push({hs:hs,n:n,bad:bad,filled:filled,right:right});if(!bad&&filled>=2&&n>=2&&n>bs){bs=n;best=i}}
  if(best<0)return null;
  /* two rows of headings: the period above the scenario, or the scenario above the period */
  var top=null,h=best;
  function second(k){return info[k]&&!info[k].bad&&info[k].right>=1&&info[k].hs.some(function(x,c){return c>0&&(x.sc||x.per||x.scope||x.vari)})}
  if(h+1<=H&&second(h+1)&&info[h+1].hs.filter(function(x,c){return c>0&&(x.sc||x.per||x.scope)}).length>=2&&!(rows[h+1]||[]).some(numericCell)&&info[h+1].n>=info[h+1].filled*.6&&info[h+1].hs.slice(1).every(function(x){return !x.raw||x.sc||x.per||x.scope||x.vari||EMPTYLEFT.test(x.left)})){top=h;h=h+1}
  else if(h>0&&second(h-1))top=h-1;
  /* names over a heading row that repeats itself ("Actual, Budget, Actual, Budget") tell the repeats apart */
  else if(h>0&&!info[h-1].bad&&info[h-1].filled>=2){var rep={},again=info[h].hs.some(function(x,c){if(!c||!x.raw)return false;var k=x.raw.toLowerCase();if(rep[k])return true;rep[k]=1;return false});if(again)top=h-1}
  var W=0;for(i=h;i<Math.min(rows.length,h+400);i++)W=Math.max(W,(rows[i]||[]).length);
  var heads=[],fill="";
  for(j=0;j<W;j++){var a=top!=null?txt((rows[top]||[])[j]):"",b=txt((rows[h]||[])[j]);if(a)fill=a;
    /* a merged heading covers the columns to its right, but never the label columns */
    var c0=head(b),up=top==null?"":a||(c0.sc||c0.per||c0.scope||c0.vari?fill:"");heads.push({name:b||a||"Column "+(j+1),h:head((up&&up!==b?up+" ":"")+b)})}
  var body=[];for(i=h+1;i<rows.length;i++)if((rows[i]||[]).some(function(x){return txt(x)}))body.push(i);
  if(!body.length)return null;
  var smp=body.length<=600?body:body.filter(function(x,k){return k%Math.ceil(body.length/600)===0});
  var cols=heads.map(function(x,c){var v={},nv=0,nn=0;smp.forEach(function(ri){var t=txt(rows[ri][c]);if(!t)return;nv++;if(numericCell(rows[ri][c]))nn++;else v[t]=1});if(smp!==body&&nn<nv*.6){var seen=0;for(var k=0;k<body.length&&seen<4000;k++){var t2=txt(rows[body[k]][c]);if(t2&&!v[t2]){v[t2]=1;seen++}}}return {i:c,name:x.name,h:x.h,vals:Object.keys(v),n:nv,numeric:nv>0&&nn>=nv*.6,nn:nn}});
  var used={},lay={rows:rows,h:h,top:top,body:body,cols:cols,period:null,year:null,scenario:null,line:null,unit:null,cat:null,values:[],name:env.name||"",tab:env.tab||""};
  function use(c){used[c.i]=1;return c}
  /* the period column */
  cols.forEach(function(c){if(lay.year==null&&ROLE_YEAR.test(c.h.raw)&&c.n){lay.year=use(c)}});
  cols.forEach(function(c){if(lay.period||used[c.i]||!c.n)return;var ok=0,seen=0;smp.slice(0,200).forEach(function(ri){var t=txt(rows[ri][c.i]);if(!t)return;seen++;var p=peelPeriod(t);if(p&&!/[a-z]{4,}/i.test(p.rest))ok++;else if(ROLE_PERIOD.test(c.h.raw)&&/^(?:0?[1-9]|1[0-2])$/.test(t))ok++;else if(ROLE_PERIOD.test(c.h.raw)&&/^\d{5}(?:\.0+)?$/.test(t)&&+t>40000&&+t<60000)ok++});
    if(seen&&ok>=seen*.8&&(ROLE_PERIOD.test(c.h.raw)||!c.numeric&&!c.h.sc&&!c.h.per))lay.period=use(c)});
  if(!lay.period&&lay.year)lay.period=lay.year;
  /* the scenario column: every label in it is a scenario */
  cols.forEach(function(c){if(lay.scenario||used[c.i]||c.numeric||!c.vals.length||c.vals.length>14)return;var rest=c.vals.filter(function(v){return !head(v).vari}),hit=rest.filter(function(v){var x=head(v);return x.sc&&(EMPTYLEFT.test(x.left)||/\b(?:scenario|version)\b/i.test(c.h.raw))});if(hit.length&&hit.length>=rest.length*.6&&(c.vals.length>1||/scenario|version/i.test(c.h.raw)))lay.scenario=use(c)});
  /* text columns: the line item is the one with the most names a bank income statement would use */
  var text=cols.filter(function(c){return !used[c.i]&&!c.numeric&&c.vals.length&&!c.h.sc&&!c.h.vari&&!(c.h.per&&c.nn)});
  function unitOf(c){for(var k=0;k<UNITS.length;k++)if(UNITS[k][0].test(c.h.raw))return k;return -1}
  function lineScore(c){var k=c.vals.filter(function(v){return classify(v)}).length;return {k:k,share:k/c.vals.length}}
  var cand=text.filter(function(c){return unitOf(c)<0}).map(function(c){var s=lineScore(c),named=/line|account|\bgl\b|description|metric|measure|caption|item|p&l|income statement/i.test(c.h.raw),catish=/category|type|class|section/i.test(c.h.raw);return {c:c,s:s,w:s.k+(named?2.5:0)-(catish?1.5:0)-(s.share<.34&&!named?50:0)}}).sort(function(a,b){return b.w-a.w});
  if(cand[0]&&cand[0].w>0)lay.line=use(cand[0].c);
  text.forEach(function(c){if(used[c.i])return;var u=unitOf(c);if(u>=0&&(lay.unit==null||u<lay.unitRank)){lay.unit=c;lay.unitRank=u}});
  if(lay.unit){use(lay.unit);lay.noun=UNITS[lay.unitRank]}
  /* one column of names that are both lines and departments: a statement by department only */
  text.forEach(function(c){if(used[c.i]||lay.cat)return;if(/category|type|class|section|group|statement/i.test(c.h.raw)&&c.vals.length<40)lay.cat=use(c)});
  /* lines of business across the top: "Commercial" over Actual and Budget, "Consumer" over the next two */
  var across={};if(lay.line&&!lay.unit){var tops={},bad=false;cols.forEach(function(c){if(used[c.i]||!c.nn||c.h.vari)return;var l=c.h.left;if(!l||EMPTYLEFT.test(l)&&!TOTALUNIT.test(l))return;var k=classify(l);if(k&&k.kind!=="flow"||/\b(?:notes?|comments?|codes?|ids?|numbers?|accounts?|keys?|#)\b/i.test(l)||k&&/^(nii|ni|pti|ppnr|nie|prov|tax)$/.test(k.group)&&k.sub){bad=true;return}tops[l]=1;across[c.i]=l});
    var tn=Object.keys(tops);if(bad||tn.filter(function(x){return !TOTALUNIT.test(x)}).length<2)across={};else{lay.wide=true;lay.noun=UNITS[0]}}
  /* value columns */
  cols.forEach(function(c){if(used[c.i]||!c.nn||!c.numeric&&c.nn<2)return;var x=c.h;if(x.vari)return;
    if(lay.wide){if(across[c.i]&&x.scope!=="qtd")lay.values.push({c:c,sc:x.sc,scope:x.scope||"m",said:x.scope,per:x.per,metric:null,unit:across[c.i]});else lay.aside=(lay.aside||[]).concat(c.name);return}
    var left=x.left,known=left&&!EMPTYLEFT.test(left)?classify(left):null,metric=null;
    if(left&&!EMPTYLEFT.test(left)){if(known)metric=left;else if(!x.sc&&!x.per&&!x.scope)metric=lay.line?null:left;else if(!lay.line)metric=left;if(!metric&&!x.sc&&!x.per&&!x.scope){lay.aside=(lay.aside||[]).concat(c.name);return}}
    if(lay.line&&metric&&!x.sc&&!x.per&&!x.scope){lay.aside=(lay.aside||[]).concat(c.name);return}
    if(x.scope==="qtd"){lay.aside=(lay.aside||[]).concat(c.name);return}
    lay.values.push({c:c,sc:x.sc,scope:x.scope||"m",said:x.scope,per:x.per,total:/\btotal\b/i.test(left),metric:lay.line?null:metric})});
  if(!lay.values.length)return null;
  /* a tab called "Budget" holds the budget */
  var tb=head(lay.tab);if(tb.sc&&!lay.scenario&&!lay.values.some(function(v){return v.sc}))lay.values.forEach(function(v){v.sc=tb.sc});
  /* a "Total" beside dated months adds them up again */
  if(lay.values.filter(function(v){return v.per&&v.per.kind!=="year"}).length>=2)lay.values=lay.values.filter(function(v){if(!v.total||v.per)return true;lay.aside=(lay.aside||[]).concat(v.c.name);return false});
  /* the words around the table: units and, for a one-period report, its period */
  var ti=[lay.name.replace(/\.[a-z]{3,4}$/i,"").replace(/[_]+/g," "),lay.tab];for(i=0;i<(top!=null?top:h);i++)(rows[i]||[]).forEach(function(x){if(txt(x))ti.push(txt(x))});
  if(env.words)ti=ti.concat(env.words);lay.title=ti.filter(Boolean).join(" | ");
  /* the period: what is written over the table comes before the tab and the file name; a run date is not a period */
  var at=null,yr0=0;ti.slice(2).concat([ti[1],ti[0]]).forEach(function(t){if(!t||/\b(?:prepared|printed|generated|run|created|updated)\b/i.test(t)&&t!==ti[0])return;var p=peelPeriod(t);if(!p)return;if(p.y&&!yr0)yr0=p.y;if(p.kind!=="year"&&(!at||at.kind==="year"))at=p;else if(!at)at=p});
  if(at&&!at.y&&yr0)at.y=yr0;lay.at=at;
  /* a year in a heading: beside a dated title or a year-to-date column it says this year or last year, it is not a period of its own */
  var yc=lay.values.filter(function(v){return v.per&&v.per.kind==="year"&&v.said!=="fy"});
  if(yc.length&&(yc.some(function(v){return v.said})||at&&at.kind!=="year")){var y1=Math.max.apply(null,yc.map(function(v){return v.per.y}).concat(at&&at.y?[at.y]:[]));
    lay.values=lay.values.filter(function(v){if(yc.indexOf(v)<0)return true;if(!v.said&&!(at&&at.kind!=="year"))return true;var y=v.per.y;if(y===y1){v.per=null;return true}if(y===y1-1&&(!v.sc||v.sc==="A"||v.sc==="PY")){v.sc="PY";v.per=null;return true}lay.aside=(lay.aside||[]).concat(v.c.name);return false})}
  /* the same figures twice, in dollars and in thousands: the first is used */
  var twice={};lay.values=lay.values.filter(function(v){var k=[v.sc||"A",v.scope,v.per?v.per.kind+v.per.y+"."+v.per.m:"",v.metric||"",v.unit||""].join("|");if(twice[k]){lay.aside=(lay.aside||[]).concat(v.c.name);v.c.spare=true;return false}twice[k]=1;return true});
  if(!lay.values.length)return null;
  lay.words=lay.title+" | "+heads.filter(function(x,k){return !cols[k].spare}).map(function(x){return x.name}).join(" | ")+(top!=null?" | "+(rows[top]||[]).map(txt).join(" | "):"");
  /* is this a bank financial at all? */
  var scen={},metrics=lay.values.filter(function(v){return v.metric&&classify(v.metric)});
  lay.values.forEach(function(v){if(v.sc)scen[v.sc]=1});if(lay.scenario)lay.scenario.vals.forEach(function(v){var x=head(v);if(x.sc)scen[x.sc]=1});
  var ls=lay.line?lineScore(lay.line):{k:0,share:0},ns=Object.keys(scen).length,compare=(scen.A||lay.values.some(function(v){return !v.sc}))&&(scen.B||scen.F||scen.PY||scen.PM),wide=lay.values.filter(function(v){return v.per}).length>=2;
  var statement=/\b(?:net income|net interest income|(?:non[ \-]?)interest (?:income|expense)|provision|efficiency ratio|\bnim\b|net interest margin|salaries|total revenue|occupancy)\b/i,names=(lay.line?lay.line.vals:[]).concat(metrics.map(function(v){return v.metric})),strong=names.filter(function(v){return statement.test(v)}).length;
  lay.scenarios=Object.keys(scen);
  /* a household budget and a sales target have actuals and budgets too */
  var home=names.filter(function(v){return /\b(?:grocer|dining|restaurants?|clothes|clothing|child ?care|gym|streaming|holidays?|gifts?|pets?|petrol|gas bill|mortgage|car payment)/i.test(v)}).length,bankish=strong>=1||lay.wide||lay.unit&&lay.unitRank<=4||/\b(?:bank|p&l|income statement|(?:operating|non-?interest) expenses?|expenses? by|net (?:interest )?income|flash|fp&a)\b/i.test(lay.title.replace(/_/g," "))||ls.k>=5&&ls.share>=.6;
  lay.sure=!!((strong||!home)&&bankish&&(lay.line&&ls.k>=2&&ls.share>=.34&&(compare&&(ns>=2||lay.scenario)||lay.wide&&strong>=2||(lay.period||wide)&&strong>=2)
    ||lay.line&&ls.k>=2&&compare&&scen.B
    ||metrics.length>=2&&(metrics.length>=3||strong>=1)&&metrics.length>=lay.values.length*.5&&(lay.period||compare)&&strong>=1
    ||compare&&scen.A&&(scen.B||scen.F)&&(lay.unit||lay.line)&&!cols.some(function(c){return /committed|spent|encumb|\bqty\b|quantity|\bunits\b|sku/i.test(c.h.raw)})));
  lay.could=lay.sure||!!(lay.values.length&&(lay.line||lay.unit||metrics.length||lay.period));
  return lay;
}

/* tabs named Actual, Budget, Forecast or Prior year: the same statement, one scenario to a tab. They are laid end to end with the
   scenario in a column of its own. tabs: [{name, rows}] -> a layout, or null when they do not fit together */
function scenarioTab(name){var h=head(name);return h.sc&&!h.vari&&EMPTYLEFT.test(h.left)?h:null}
function join(tabs,env){
  var ok=tabs.map(function(t){var h=scenarioTab(t.name);return h?{h:h,t:t}:null}).filter(Boolean),seen={};if(ok.length<2||!ok.some(function(x){return x.h.sc==="A"}))return null;
  if(ok.some(function(x){var k=x.h.sc+(x.h.scope||"");if(seen[k])return true;seen[k]=1;return false}))return null;
  var out=[],words=[],scale=null,anyU=false,anyP=false,noun=null,fail=false;
  ok.forEach(function(x){if(fail)return;var l=sniff(x.t.rows,{name:"",tab:""});if(!l||!l.line||l.scenario||l.values.some(function(v){return v.sc})){fail=true;return}
    var k=scaleOf(l),kk=k?k.k:0;if(scale!=null&&kk!==scale){fail=true;return}scale=kk;words.push(l.title);var hint="",dated=l.period||l.values.some(function(v){return v.per});
    l.body.forEach(function(ri){var r=l.rows[ri],g=function(c){return c?txt(r[c.i]):""},nm=g(l.line);if(!nm)return;if(l.values.every(function(v){return !txt(r[v.c.i])})){if(!l.period)hint=nm;return}
      l.values.forEach(function(v){var a=txt(r[v.c.i]);if(!a)return;var p=v.per||(l.period?peelPeriod(g(l.period)):null)||l.at,y=l.year?+g(l.year).replace(/\D/g,""):0,sc=x.h.sc==="PY"&&dated?"Actual":{A:"Actual",B:"Budget",F:"Forecast",PY:"Prior year",PM:"Prior month"}[x.h.sc],u=v.unit||g(l.unit);
        if(l.period&&/^\d{1,2}$/.test(g(l.period)))p={kind:"month",m:+g(l.period),y:y};
        var pt=!p?"":p.kind==="year"?String(p.y):p.kind==="quarter"?"Q"+p.m+" "+(p.y||y||""):MON[p.m-1]+" "+(p.y||y||"");if(u)anyU=true;if(pt)anyP=true;if(l.noun)noun=l.noun;
        out.push([nm,u,g(l.cat)||hint,pt.trim(),sc+(v.scope==="ytd"?" YTD":v.scope==="fy"?" Full year":""),a])})})});
  if(fail||!out.length)return null;
  var keep=[true,anyU,out.some(function(r){return r[2]}),anyP,true,true],pick=function(r){return r.filter(function(_,k){return keep[k]})};
  var unit=scale===1e3?"Amount ($000s)":scale===1e6?"Amount ($ in millions)":"Amount",lay=sniff([pick(["Line item",noun?cap(noun[1]):"Line of business","Section","Period","Scenario",unit])].concat(out.map(pick)),{name:env&&env.name,tab:"",words:words});
  if(!lay)return null;lay.tabs=ok.map(function(x){return x.t.name});return lay;
}

/* ================= the figures, added up ================= */
function matches(f,v){if(f.op==="in")return (f.values||[]).map(String).indexOf(v)>=0;if(f.op==="notin")return (f.values||[]).map(String).indexOf(v)<0;return true}
function scaleOf(lay){
  var w=lay.words;
  if(/\$\s?000'?s?\b|\(\s*000'?s?\s*\)|\b000'?s\b|\b(?:in|\$) ?thousands\b|\bthousands\b|\$k\b|\(k\)|\$ ?in k\b/i.test(w))return {k:1e3,text:"thousands",known:true};
  if(/\b(?:in |\$ ?)millions\b|\bmillions\b|\$ ?mm\b|\(mm\)|\(\$?m\)|\$ ?in m{1,2}\b/i.test(w))return {k:1e6,text:"millions",known:true};
  if(/\bwhole dollars\b|\bactual dollars\b|\bin dollars\b/i.test(w))return {k:1,text:"dollars",known:true};
  return null;
}
function cube(lay,config){
  var rows=lay.rows,B=new Map(),lines=[],lix={},units=[],uix={},pers={},perL=[],notes=[],rowsUsed=0,skipped=0,dupSeen={},dups=0,unreadable=0,unknownSc={},hint="",i;
  var flt=(config&&config.filter||[]).map(function(f){return {f:f,c:lay.cols.filter(function(c){return c.name===f.col||c.h.raw===f.col})[0]}}).filter(function(x){return x.c&&/^(in|notin)$/.test(x.f.op)});
  function line(name,h){var c0=classify(name),ch=h?classify(name,h):c0,key=name.toLowerCase().replace(/\s+/g," ")+(h&&(!c0||ch&&ch.group!==c0.group)?"|"+h.toLowerCase():"");if(lix[key]==null){var c=lay.force&&lay.force[name.toLowerCase()]||classify(name,h);lix[key]=lines.length;lines.push(Object.assign({name:name.replace(/\s*:\s*$/,"").replace(/^\d{4,}[\d.\-]*\s*[\-:\u2013]?\s+(?=[A-Za-z])/,""),i:lines.length,known:!!c},c||{group:"other",kind:"flow",coef:1,dir:0,sub:/^\s*(?:grand |sub)?total\b/i.test(name)}))}return lix[key]}
  function unit(name){if(uix[name]==null){uix[name]=units.length;units.push({name:name||"All",i:units.length,total:TOTALUNIT.test(name)})}return uix[name]}
  function per(p){if(!p)return -1;var k=p.kind==="year"?p.y*100:p.kind==="quarter"?p.y*100+p.m*3:p.y*100+p.m,id=p.kind+k;if(pers[id]==null){pers[id]=perL.length;perL.push({kind:p.kind,y:p.y,m:p.kind==="quarter"?p.m*3:p.m,q:p.kind==="quarter"?p.m:0,k:k})}return pers[id]}
  var title=lay.at,dated=lay.values.map(function(v){return v.per}).filter(function(p){return p&&p.kind!=="year"&&p.y});
  /* year-to-date columns beside dated months run to the latest of them */
  if((!title||title.kind==="year")&&dated.length)title=dated.reduce(function(a,b){return b.y*100+b.m>a.y*100+a.m?b:a});
  var whole=/net income|contribution/i.test(lay.title)?"Net income":/non-?interest income|fee income/i.test(lay.title)?"Noninterest income":/expense|overhead|\bcosts?\b|spend/i.test(lay.title)?"Noninterest expense":/revenue/i.test(lay.title)?"Revenue":"";
  var defPer=per(title&&(title.kind!=="year"||!lay.values.some(function(v){return v.scope==="m"}))?title:title&&title.kind==="year"?title:{kind:"none",y:0,m:0});
  if(defPer<0)defPer=per({kind:"none",y:0,m:0});
  var valPer=lay.values.map(function(v){return v.per&&!(v.scope!=="m"&&v.per.kind==="year")?per(v.per):null}),anyPerCol=valPer.some(function(x){return x!=null});
  lay.body.forEach(function(ri){
    var r=rows[ri],g=function(c){return c?txt(r[c.i]):""},name=g(lay.line),un=g(lay.unit),ct=g(lay.cat);
    if(flt.some(function(x){return !matches(x.f,txt(r[x.c.i]))}))return;
    var vs=lay.values.map(function(v){return num(r[v.c.i])}),has=vs.some(function(x){return x});
    /* a heading inside the statement ("Noninterest expense:") tells what the lines under it are */
    if(!has){if(name&&lay.values.every(function(v){return !txt(r[v.c.i])})&&!lay.period)hint=name;else skipped++;return}
    if(lay.line&&!name){skipped++;return}
    if(lay.line&&/^(?:source|notes?|\*|prepared)/i.test(name)){skipped++;return}
    var pi=defPer;
    if(lay.period){var t=g(lay.period),p=peelPeriod(t),yr=lay.year?+g(lay.year).replace(/\D/g,""):0;
      if(!p&&/^(?:0?[1-9]|1[0-2])$/.test(t))p={kind:"month",m:+t,y:0};
      if(!p&&/^\d{5}(?:\.0+)?$/.test(t)){var d=new Date(Math.round((+t-25569)*864e5));p={kind:"month",y:d.getUTCFullYear(),m:d.getUTCMonth()+1}}
      if(p&&!p.y&&yr)p.y=year4(yr);if(!p){skipped++;return}pi=per(p)}
    var s=lay.scenario?head(g(lay.scenario)):null;if(s&&s.vari)return;if(s&&!s.sc){unknownSc[g(lay.scenario)]=1;return}
    rowsUsed++;
    var sig=[pi,s?s.sc+(s.scope||""):"",name,un,ct,lay.cols.filter(function(c){return !c.numeric}).map(function(c){return txt(r[c.i])}).join("\u0001"),vs.map(function(x){return x?x.v:""}).join(",")].join("\u0002");if(dupSeen[sig])dups++;dupSeen[sig]=1;
    var ui=unit(lay.wide?lay.values[0].unit:un||(lay.unit?"Not assigned":""));
    lay.values.forEach(function(v,k){var x=vs[k];if(!x){if(txt(r[v.c.i])&&!/^(?:n\/?[am]|nm|\.)$/i.test(txt(r[v.c.i])))unreadable++;return}
      var li=line(v.metric||name||(lay.cat?ct:"")||whole||lay.tab||"Amount",v.metric?"":ct||hint),sc=v.sc||(s?s.sc:"A"),scope=s&&s.scope?s.scope:v.scope,pp=valPer[k]!=null?valPer[k]:pi;
      if(s&&s.per&&s.per.kind==="year"&&s.scope==="fy"&&lay.period)scope="m";
      /* "Budget 2026" as a heading over a monthly table is just the budget */
      if(v.sc&&s&&v.sc!==s.sc)return;
      if(x.pct)lines[li].pct=true;if(x.bps)lines[li].bps=true;
      var key=li+"|"+(v.unit?unit(v.unit):ui)+"|"+sc+"|"+scope+"|"+pp,o=B.get(key);if(o){o.s+=x.v;o.n++;if(!x.dash)o.r++}else B.set(key,{s:x.v,n:1,r:x.dash?0:1})})});
  if(!rowsUsed||!lines.length)return null;
  /* periods in order */
  var order=perL.map(function(p,i){return i}).sort(function(a,b){return perL[a].k-perL[b].k}),pos=[];
  var kinds={};B.forEach(function(o,k){var pp=+k.split("|")[4];kinds[perL[pp].kind]=(kinds[perL[pp].kind]||0)+1});var kind=Object.keys(kinds).sort(function(a,b){return kinds[b]-kinds[a]})[0];
  order=order.filter(function(i){return perL[i].kind===kind});order.forEach(function(i,n){pos[i]=n});
  var periods=order.map(function(i){var p=perL[i];return Object.assign({},p,{label:p.kind==="none"?"":p.kind==="year"?String(p.y):p.kind==="quarter"?"Q"+p.q+(p.y?" "+p.y:""):MON[p.m-1]+(p.y?" "+p.y:""),short:p.kind==="year"?String(p.y):p.kind==="quarter"?"Q"+p.q:p.kind==="none"?"":MON[p.m-1]})});
  var C=new Map(),mixed=0;B.forEach(function(o,k){var a=k.split("|");if(pos[a[4]]==null){mixed++;return}C.set(a[0]+"|"+a[1]+"|"+a[2]+"|"+a[3]+"|"+pos[a[4]],o)});
  /* rates written as fractions become percents; an amount keeps its own scale */
  lines.forEach(function(l){if(l.kind!=="rate")return;if(l.bps){l.k=.01;return}var mx=0;C.forEach(function(o,k){if(+k.split("|")[0]===l.i)mx=Math.max(mx,Math.abs(o.s/o.n))});l.k=!l.pct&&mx>0&&mx<(l.role==="eff"?1.6:/loan.*deposit|tier|cet|capital/i.test(l.name)?1.6:.35)?100:1});
  var sc=scaleOf(lay),ch=config&&config.book&&config.book.choices&&config.book.choices["bank:units"],K=1,unitSaid="dollars",choice=null;
  if(sc){K=sc.k;unitSaid=sc.text}
  else{if(/^(dollars|thousands|millions)$/.test(ch||"")){unitSaid=ch;K=ch==="thousands"?1e3:ch==="millions"?1e6:1}
    choice={id:"bank:units",field:"Amounts",unit:"",question:"What are the amounts in?",why:"The sheet does not say. A bank package is often in thousands. This changes how every amount is written, not any percentage.",blocking:false,
      options:[{id:"dollars",label:"Whole dollars",effect:"1,250 is $1,250."},{id:"thousands",label:"Thousands",effect:"1,250 is $1.25M."},{id:"millions",label:"Millions",effect:"1,250 is $1.25B."}],value:/^(dollars|thousands|millions)$/.test(ch||"")?ch:null,status:/^(dollars|thousands|millions)$/.test(ch||"")?"confirmed":"unresolved"}}
  lines.forEach(function(l){if(l.kind==="flow"||l.group==="bal")l.k=K;else if(l.k==null)l.k=1});
  var X={lay:lay,lines:lines,units:units,periods:periods,kind:kind,C:C,K:K,unitSaid:unitSaid,choice:choice,rowsUsed:rowsUsed,skipped:skipped,notes:notes,dups:dups,flips:{}};
  if(unreadable)notes.push({level:"warn",text:count(unreadable,"cell")+" in the amount columns could not be read as a number and "+(unreadable===1?"was":"were")+" left out."});
  if(Object.keys(unknownSc).length)notes.push({level:"warn",text:"Rows marked "+list(Object.keys(unknownSc).slice(0,4).map(q))+" are not an actual, a budget, a forecast or a prior period, so they were left out."});
  if(dups)notes.push({level:"warn",text:count(dups,"row repeats","rows repeat")+" an earlier row exactly. "+(dups===1?"It is":"They are")+" still counted: check whether the export ran twice."});
  if(mixed)notes.push({level:"info",text:"Some amounts are for a different length of period than the rest and were left out of the comparisons."});
  if(lay.aside&&lay.aside.length)notes.push({level:"info",text:"Not used in these pages: "+list(lay.aside.slice(0,5).map(q))+"."});
  settle(X);
  return X;
}
/* raw access: one line, some units, one scenario and scope, some periods. null when nothing is there */
function raw(X,li,us,sc,scope,ps){
  var s=0,any=false,l=X.lines[li],n=0,i,j;for(i=0;i<us.length;i++)for(j=0;j<ps.length;j++){var o=X.C.get(li+"|"+us[i]+"|"+sc+"|"+scope+"|"+ps[j]);if(!o)continue;any=true;if(l.kind==="rate"){s+=o.s/o.n;n++}else s+=o.s}
  if(!any)return null;return (l.kind==="rate"?s/n:s)*l.k*(X.flips[l.group]||1)*(l.kind==="flow"&&l.flip?-1:1);
}
/* which units add up, how expenses are signed, which period is the latest close */
function settle(X){
  var L0=X.lines,un=X.units,tot=un.filter(function(u){return u.total}),leaf=un.filter(function(u){return !u.total}),allP=X.periods.map(function(p,i){return i});
  X.U=(leaf.length?leaf:un).map(function(u){return u.i});X.T=leaf.length?tot.map(function(u){return u.i}):[];X.allU=un.map(function(u){return u.i});
  if(X.T.length)X.notes.push({level:"info",text:list(tot.map(function(u){return q(u.name)}))+" already includes the other "+X.lay.noun[2]+", so it was not added to them."});
  /* lines that exist only on the total */
  L0.forEach(function(l){l.us=X.U;if(X.T.length){var has=X.U.some(function(u){return keyed(X,l.i,u)});if(!has||l.kind==="rate"&&X.T.some(function(u){return keyed(X,l.i,u)}))l.us=X.T.slice(0,1)}});
  /* expenses kept as negative numbers are turned over, so "over budget" always means more was spent */
  function sum(g,coef){var s=0;L0.forEach(function(l){if(l.group!==g||coef!=null&&l.coef!==coef)return;["A","B"].forEach(function(sc){var v=raw(X,l.i,l.us,sc,"m",allP);if(v==null)v=raw(X,l.i,l.us,sc,"ytd",allP);if(v!=null)s+=v})});return s}
  var nie=sum("nie"),ix=sum("nii",-1),inc=sum("fee")+sum("nii",1)+sum("rev");
  if(nie<0||nie===0&&ix<0){L0.forEach(function(l){if(l.group==="nie"||l.group==="tax"&&sum("tax")<0||l.group==="prov"&&sum("prov")<0||l.group==="nii"&&l.coef<0&&ix<0)l.flip=true});X.notes.push({level:"info",text:"Expenses are negative in the file. They are shown here as positive amounts spent, and the results are worked out the same way."})}
  else if(ix<0){L0.forEach(function(l){if(l.group==="nii"&&l.coef<0)l.flip=true})}
  if(inc<0&&(nie>0||ix>0)){L0.forEach(function(l){if(/^(fee|rev|ni|pti|ppnr)$/.test(l.group)||l.group==="nii"&&l.coef>0)l.flip=true});X.notes.push({level:"info",text:"Income is negative in the file, as in a general ledger. The signs were turned over so income reads as positive."})}
  /* how much each scenario covers each period */
  X.cov={};X.C.forEach(function(o,k){var a=k.split("|"),kk=a[2]+"|"+a[3];(X.cov[kk]=X.cov[kk]||[])[+a[4]]=(X.cov[kk][+a[4]]||0)+(o.r&&o.s!==0?1:0)});
  var ca=X.cov["A|m"]||X.cov["A|ytd"]||[],last=-1;for(var i=0;i<X.periods.length;i++)if(ca[i]>0)last=i;
  if(last<0){var any=X.cov["B|m"]||X.cov["F|m"]||[];for(i=0;i<X.periods.length;i++)if(any[i]>0)last=i;X.noActual=true}
  /* a month with only a few lines posted is not closed: the one before it is read as the latest */
  if(last>0&&!X.noActual&&ca[last]<.6*ca[last-1]){X.notes.push({level:"warn",text:X.periods[last].label+" has only "+ca[last]+" amounts, against "+ca[last-1]+" in "+X.periods[last-1].label+", so it is not read as closed. The pages are for "+X.periods[last-1].label+"."});last--}
  X.last=last;
  /* a forecast that repeats the actuals in closed months is not something to compare them with */
  var same=0,both=0;X.C.forEach(function(o,k){var a=k.split("|");if(a[2]!=="F"||a[3]!=="m"||+a[4]>last)return;var x=X.C.get(a[0]+"|"+a[1]+"|A|m|"+a[4]);if(!x)return;both++;if(Math.abs(x.s-o.s)<=1e-9*Math.max(1,Math.abs(x.s)))same++});
  X.fIsA=both>0&&same>=.9*both;if(X.fIsA&&!X.noActual)X.notes.push({level:"info",text:"The forecast equals the actuals in closed periods, so it is used for the rest of the year and not as a comparison."});
}
function keyed(X,li,u){if(!X.keys){X.keys={};X.C.forEach(function(o,k){var a=k.split("|");X.keys[a[0]+"|"+a[1]]=1})}return !!X.keys[li+"|"+u]}

/* ================= the statement: groups, results and what makes them up ================= */
var GN={nii:"Net interest income",fee:"Noninterest income",rev:"Revenue",nie:"Noninterest expense",prov:"Provision",tax:"Income taxes",ppnr:"Pre-provision net revenue",pti:"Pre-tax income",ni:"Net income",other:"All lines"},GDIR={nii:1,fee:1,rev:1,nie:-1,prov:-1,tax:-1,ppnr:1,pti:1,ni:1,other:0};
var PARTS={ni:["nii","fee","rev","nie","prov","tax"],pti:["nii","fee","rev","nie","prov"],ppnr:["nii","fee","rev","nie"],rev:["nii","fee","rev"]},SIGN={nii:1,fee:1,rev:1,nie:-1,prov:-1,tax:-1};
function sel(sc,scope,ps,label){return {sc:sc,scope:scope,ps:ps,label:label}}
function lv(X,l,s,us){return raw(X,l.i,us||l.us,s.sc,s.scope,s.ps)}
var WHOLE={nie:/^(?:grand )?(?:total )?(?:other )?(?:(?:non[ \-]*interest|operating|opex) )?(?:expenses?|costs?|overhead)(?: total)?$|^total opex$|non[ \-]*interest expenses?/i,fee:/non[ \-]*interest (?:income|revenue)|^(?:total )?(?:other |fee |fees|fee-based )(?:income|revenues?)?(?: total)?$|^total fees$/i};
function statement(X){
  var S={};["nii","fee","rev","nie","prov","tax","ppnr","pti","ni","other"].forEach(function(g){var ls=X.lines.filter(function(l){return l.group===g&&l.kind==="flow"}),leaf=ls.filter(function(l){return !l.sub}),sub=ls.filter(function(l){return l.sub&&!l.part});
    /* "Total interest income" is a leaf when nothing finer is there */
    if(g==="nii")["intinc","intexp"].forEach(function(p){if(!leaf.some(function(l){return l.part===p}))leaf=leaf.concat(ls.filter(function(l){return l.sub&&l.part===p}))});
    /* "Total personnel expense" is a subtotal inside noninterest expense, not the total of it */
    var whole=WHOLE[g];if(whole){var in9=sub.filter(function(l){return !whole.test(l.name)});if(in9.length){sub=sub.filter(function(l){return whole.test(l.name)});if(!leaf.length)leaf=in9;else in9.forEach(function(l){l.inner=true})}}
    /* several lines may name the same result: the one that says total, then the first */
    sub.sort(function(a,b){return (/total/i.test(b.name)?1:0)-(/total/i.test(a.name)?1:0)||a.i-b.i});
    if(/^(ppnr|pti|ni)$/.test(g))leaf=[];S[g]={leaf:leaf,sub:sub[0]||null,has:!!(leaf.length||sub.length)}});
  /* "Revenue" beside net interest income and fees is their total */
  if((S.nii.has||S.fee.has)&&S.rev.leaf.length)S.rev.leaf=[];
  X.S=S;
  var rev=S.nii.has||S.fee.has||S.rev.has,h=null;
  if(S.ni.sub&&(rev||!S.nie.has)||rev&&S.tax.has&&S.nie.has)h="ni";else if(S.pti.sub||rev&&S.nie.has&&S.prov.has)h="pti";else if(S.ppnr.sub||rev&&S.nie.has)h="ppnr";else if(S.nie.has)h="nie";else if(rev)h=S.nii.has&&S.fee.has||S.rev.has?"rev":S.nii.has?"nii":"fee";else if(S.prov.has)h="prov";else if(S.other.has)h="other";
  X.H=h;return S;
}
function gname(X,g){var s=X.S[g]&&X.S[g].sub;if(s)return s.name.replace(/^total\s+/i,function(){return ""}).replace(/^./,function(c){return c.toUpperCase()});if(g==="rev"&&X.S.rev.leaf.length===1)return X.S.rev.leaf[0].name;if(g==="other"&&X.S.other.leaf.length===1)return X.S.other.leaf[0].name;return GN[g]}
function leafSum(X,g,s,us){var t=0,any=false;X.S[g].leaf.forEach(function(l){var v=lv(X,l,s,us);if(v!=null){any=true;t+=l.coef*v}});return any?t:null}
/* the value of a group or a result: as reported when the file reports it, else worked out */
function gval(X,g,s,us){
  var G=X.S[g];if(!G)return null;if(G.sub){var v=lv(X,G.sub,s,us);if(v!=null)return v}
  if(!PARTS[g])return leafSum(X,g,s,us);if(g==="rev"&&G.leaf.length)return leafSum(X,g,s,us);
  var t=0,any=false;PARTS[g].forEach(function(p){if(p===g||p==="rev"&&(X.S.nii.has||X.S.fee.has))return;var w=gval(X,p,s,us);if(w!=null){any=true;t+=SIGN[p]*w}});
  if(g==="rev"&&!any&&G.sub)return null;return any?t:null;
}
function tol(X,v,n){return Math.max(Math.abs(v)*.004,X.K>1?X.K*.6*(n+1):1)}
/* the lines that explain the move in a measure between two selections. effect = what each line did to the measure itself */
function parts(X,g,cur,base,us){
  var out=[];
  function group(p,sg){
    var G=X.S[p],a=gval(X,p,cur,us),b=gval(X,p,base,us);if(a==null&&b==null)return;
    var ls=G.leaf,la=leafSum(X,p,cur,us),lb=leafSum(X,p,base,us),gn=gname(X,p);
    if(PARTS[p]&&!ls.length)ls=[];
    if(ls.length&&la!=null&&lb!=null&&(ls.length>1||!G.sub)){
      ls.forEach(function(l){var x=lv(X,l,cur,us),y=lv(X,l,base,us);if(x==null&&y==null)return;out.push({label:l.name,g:p,dir:l.dir,c:x||0,b:y||0,e:sg*l.coef*((x||0)-(y||0)),unk:!l.known,line:l,isNew:y==null,gone:x==null})});
      var ra=(a||0)-la,rb=(b||0)-lb;if(Math.abs(ra)>tol(X,a||0,ls.length)||Math.abs(rb)>tol(X,b||0,ls.length)){out.push({label:"Other "+low(gn),g:p,dir:GDIR[p],c:ra,b:rb,e:sg*(ra-rb),rest:true});X.untied=X.untied||{};X.untied[p]=1}}
    else out.push({label:gn,g:p,dir:GDIR[p],c:a||0,b:b||0,e:sg*((a||0)-(b||0)),isNew:b==null,gone:a==null});
  }
  if(PARTS[g]&&!(g==="rev"&&X.S.rev.leaf.length))PARTS[g].forEach(function(p){if(p==="rev"&&(X.S.nii.has||X.S.fee.has))return;if(p===g){return}group(p,SIGN[p])});
  if(!out.length)group(g,1);
  var A=gval(X,g,cur,us),B=gval(X,g,base,us),d=(A||0)-(B||0),s=out.reduce(function(t,x){return t+x.e},0),n=out.length;
  if(Math.abs(d-s)>tol(X,Math.max(Math.abs(A||0),Math.abs(B||0)),n)){out.push({label:"Not itemized",g:g,dir:GDIR[g],c:null,b:null,e:d-s,rest:true});X.gap=true}
  return {items:out,cur:A,base:B,d:d};
}
/* the measures a reader can switch between */
function measures(X){var o=[];[X.H,"rev","nii","fee","nie","prov"].forEach(function(g){if(!g||o.indexOf(g)>=0||!X.S[g])return;if(g!=="rev"&&!X.S[g].has&&g!==X.H)return;if(g==="rev"&&!X.S.rev.has&&!(X.S.nii.has&&X.S.fee.has))return;if(g==="nii"&&!X.S.fee.has&&X.H==="rev")return;o.push(g)});return o.slice(0,5)}

/* ================= which periods are compared ================= */
function idx(X,y,m){for(var i=0;i<X.periods.length;i++)if(X.periods[i].y===y&&X.periods[i].m===m)return i;return -1}
function full(X,sc,scope,ps){var c=X.cov[sc+"|"+scope]||[];return ps.length>0&&ps.every(function(p){return p>=0&&c[p]>0})}
function stepOf(X){return X.kind==="quarter"?3:X.kind==="year"?12:1}
function back(X,i,months){var p=X.periods[i];if(!p.y&&months%12===0)return -1;if(X.kind==="year")return months%12?-1:idx(X,p.y-months/12,0);var t=p.y*12+p.m-1-months;return idx(X,Math.floor(t/12),t%12+1)}
function ytdOf(X,i,back1){var p=X.periods[i],o=[],st=stepOf(X);if(X.kind==="year"||X.kind==="none")return [];for(var m=st;m<=p.m;m+=st)o.push(idx(X,p.y-(back1?1:0),m));return o}
function ytdLabel(X,i,y){var p=X.periods[i];if(X.kind==="none")return "year to date";if(p.m===stepOf(X))return p.short+(p.y?" "+(y||p.y):"");return (X.kind==="quarter"?"Q1":"Jan")+" to "+p.short+(p.y?" "+(y||p.y):"")}
/* basis: B, F, PM, PY. hor: m or ytd. -> {cur, base, word, ...} or null */
function compare(X,basis,hor){
  var L1=X.last,p=X.periods[L1],cur,base,kindW=X.kind==="quarter"?"quarter":X.kind==="year"?"year":"month";if(L1<0||X.noActual)return null;
  if(hor==="m"){if(!full(X,"A","m",[L1]))return null;cur=sel("A","m",[L1],p.label||"this period")}
  else{var y=ytdOf(X,L1);if(full(X,"A","ytd",[L1]))cur=sel("A","ytd",[L1]);else if(y.length>1&&full(X,"A","m",y))cur=sel("A","m",y);else return null;cur.label=ytdLabel(X,L1)}
  var W={B:"budget",F:"forecast",PM:X.kind==="quarter"?"prior quarter":"prior month",PY:"prior year"}[basis];
  if(basis==="B"||basis==="F"){if(basis==="F"&&X.fIsA)return null;if(cur.scope==="ytd"?!full(X,basis,"ytd",[L1]):!full(X,basis,"m",cur.ps))return null;base=sel(basis,cur.scope,cur.ps,cap(W))}
  else if(basis==="PY"){var i=X.kind==="none"?-1:back(X,L1,12);
    if(full(X,"PY",cur.scope,cur.ps))base=sel("PY",cur.scope,cur.ps);
    else if(cur.scope==="ytd"){if(i<0||!full(X,"A","ytd",[i]))return null;base=sel("A","ytd",[i])}
    else{var ps=hor==="m"?[i]:ytdOf(X,L1,true);if(X.kind==="none"||!full(X,"A","m",ps))return null;base=sel("A","m",ps)}
    base.label=hor==="ytd"?(p.y?ytdLabel(X,L1,p.y-1):"Prior year to date"):p.y?(X.kind==="year"?String(p.y-1):p.short+" "+(p.y-1)):"Prior year"}
  else{if(hor!=="m")return null;if(full(X,"PM","m",[L1])){var bp=X.kind==="month"&&p.y?p.m===1?"Dec "+(p.y-1):MON[p.m-2]+" "+p.y:null;base=sel("PM","m",[L1],bp||"Prior "+kindW)}
    else{var j=X.kind==="none"||X.kind==="year"?-1:back(X,L1,stepOf(X));if(j<0&&X.kind==="year")j=back(X,L1,12);if(j<0||!full(X,"A","m",[j]))return null;base=sel("A","m",[j],X.periods[j].label)}}
  if(X.lay.both&&basis==="PY"&&!X.lay.dates)base.label+=" combined";
  var dt=X.lay.dates;if(dt&&dt.A){cur.label=dt.A;base.label=dt[basis]||base.label;return {cur:cur,base:base,basis:basis,hor:hor,word:W,plan:basis==="B"||basis==="F",when:"on "+dt.A}}
  return {cur:cur,base:base,basis:basis,hor:hor,word:W,plan:basis==="B"||basis==="F",when:hor==="ytd"?(X.kind==="none"?"year to date":"for "+cur.label):X.kind==="none"?"this period":(X.kind==="year"?"in ":"in ")+cur.label};
}

/* ================= words ================= */
function M(v){return P().show(v,MONEY)}
function SM(v){return P().signed(v,MONEY)}
function pctOf(d,b){return b?100*d/Math.abs(b):null}
function pt(d,b){var x=pctOf(d,b);return x==null||Math.abs(x)>=1000?"n/m":P().signed(x,PCT,1)}
function rate(v){return P().show(v,PCT,2)}
function bps(d){var v=Math.round(d*100);return P().show(Math.abs(v),{t:"number"},0)+(Math.abs(v)===1?" bp":" bps")}
function sbps(d){var v=Math.round(d*100);return (v>0?"+":v<0?"\u2212":"")+bps(d)}
/* "deposits were", "earning assets were", "allowance was" */
function were(s){return /[^s]s$/i.test(String(s).replace(/\s*\([^)]*\)$/,""))?"were":"was"}
function flat(v){return !/[1-9]/.test(M(v))}
function fu(d,dir){return !dir||flat(d)?"":d*dir>0?"favorable":"unfavorable"}
function fuCell(d,dir){return flat(d)?"In line":!dir?(d>0?"Above":"Below"):d*dir>0?"Favorable":"Unfavorable"}
/* one line's part in a variance: "salaries and benefits, $210K over budget" */
function said(it,c,bare){var d=it.c==null?it.e:it.c-it.b,w=fu(it.c==null?it.e:d,it.c==null?1:it.dir),over=it.g==="nie"||it.g==="prov"||it.g==="tax"||it.line&&it.line.coef<0;
  if(it.c==null)return low(it.label)+", "+M(Math.abs(d))+(bare?"":" "+(d>0?"favorable":"unfavorable"));
  return low(it.label)+", "+(c.plan?M(Math.abs(d))+" "+(d>0?over?"over ":"above ":over?"under ":"below ")+c.word:(d>0?"up ":"down ")+M(Math.abs(d)))+(w&&!bare?" ("+w+")":"")}

/* table cells: the text on the page, with the unrounded number beside it for the workbook export. kind: m money, p percent, r ratio, b basis points */
function cell(t,v,z){return {t:t,v:v,z:z}}
function cM(v){return cell(M(v),v,"m")}
function cS(v){return cell(SM(v),v,"m")}
function cR(v){return cell(rate(v),v/100,"r")}
function cB(d){return cell(sbps(d),d*100,"b")}
function cPc(p){return cell(P().signed(p,PCT,1),p/100,"p")}
function cP(d,b){var x=pctOf(d,b);return x==null||Math.abs(x)>=1000?"n/m":cell(pt(d,b),x/100,"p")}
function plainTable(tb){if(!tb||!tb.rows)return;var is=function(c){return c&&typeof c==="object"};tb.raw=tb.rows.map(function(r){return r.map(function(c){return is(c)&&isFinite(c.v)?[c.v,c.z]:null})});tb.rows=tb.rows.map(function(r){return r.map(function(c){return is(c)?c.t:c})})}

/* ================= the reading: why, so what, now what =================
   Every sentence is worked out from the file. A cause the file does not hold is named as not identified, with the record that would settle it. */
function reading(w,s,n,first){var j=function(a){return (a||[]).filter(Boolean).join(" ")},r=[[first||"Why",j(w)],["So what",j(s)],["Now what",j(n)]].filter(function(x){return x[1]});return {read:r,deck:r.map(function(x){return x[1]}).join(" ")}}
/* what would explain a line that moved */
function settles(it){var t=low(it.label).replace(/\([^)]*\)/g," "),g=it.g;/* "(benefit from)" beside a provision is not employee benefits */
  if(/salar|personnel|compensation|wage|benefit|payroll|incentive|bonus/.test(t))return "headcount and the incentive accrual";
  if(/occupan|rent|premises|equipment/.test(t))return "the lease and depreciation schedule";
  if(/technolog|software|data processing|professional|consult|legal|audit|marketing|advertis/.test(t))return "the vendor invoices and accruals";
  if(/fdic|insurance|assessment/.test(t))return "the assessment base and rate";
  if(g==="nii")return "balances and yields by product";
  if(g==="fee")return "volumes and pricing by fee type";
  if(g==="prov")return "loan growth, charge-offs and reserve changes";
  if(g==="tax")return "the effective tax rate";
  return "the entries posted to it"}
/* closed periods in a row, back from the latest, on the same side of plan */
function streak(X,g,sc){var run=X.kind==="none"||X.noActual?[]:runOf(X),n=0,side=0,sum=0;for(var i=run.length-1;i>=0;i--){if(!full(X,sc,"m",[run[i]]))break;var a=gval(X,g,sel("A","m",[run[i]])),b=gval(X,g,sel(sc,"m",[run[i]]));if(a==null||b==null)break;var d=(a-b)*(GDIR[g]||1),z=flat(d)?0:d>0?1:-1;if(!z||side&&z!==side)break;side=z;n++;sum+=d}return {n:n,side:side,sum:sum}}
/* does one unit carry the variance, or is it broad */
function spreadOf(X,g,c,d){if(X.U.length<3||flat(d))return "";var its=X.U.map(function(u){var a=gval(X,g,c.cur,[u]),b=gval(X,g,c.base,[u]);return {n:X.units[u].name,d:(a||0)-(b||0)}}),same=its.filter(function(x){return x.d*d>0}).sort(function(a,b){return Math.abs(b.d)-Math.abs(a.d)}),noun=X.lay.noun||["","unit","units"],s=its.reduce(function(t,x){return t+x.d},0);
  if(!same.length||Math.abs(s-d)>Math.max(1,Math.abs(d)*.02))return "";var sh=same[0].d/d;return sh>=.6?same[0].n+(sh>1.005?" alone moved "+M(Math.abs(same[0].d))+" the same way, more than the net.":" explains "+Math.round(100*sh)+"% of it."):same.length+" of "+count(its.length,noun[1],noun[2])+" moved the same way."}
/* the other side of the comparison: plan beside time, time beside plan */
function otherView(X,g,c){var bs=c.plan?["PY","PM"]:["B","F"],o=null;bs.some(function(b){return o=compare(X,b,c.hor)});if(!o)return null;var a=gval(X,g,o.cur),b=gval(X,g,o.base);if(a==null||b==null)return null;return {c:o,d:a-b,w:fu(a-b,GDIR[g]),name:o.plan?o.word:o.base.label}}
function ordinal(n){return ["","first","second","third","fourth","fifth","sixth","seventh","eighth","ninth","tenth","eleventh","twelfth"][n]||n+"th"}
/* a month's variance to plan, set against what the rest of the year now needs */
function needed(X,g){var L1=X.last,p=X.periods[L1],st=stepOf(X),yr=[],rest=[];if(X.kind!=="month"&&X.kind!=="quarter")return null;for(var m=st;m<=12;m+=st){var i=idx(X,p.y,m);yr.push(i);if(m>p.m)rest.push(i)}var y=ytdOf(X,L1);if(!rest.length||!full(X,"B","m",yr)||!full(X,"A","m",y))return null;
  var B=gval(X,g,sel("B","m",yr)),a=gval(X,g,sel("A","m",y));return B==null||a==null?null:{n:rest.length,v:(B-a)/rest.length,avg:a/y.length,last:X.periods[rest[0]].label}}
function perWord(X){return X.kind==="quarter"?"quarter":X.kind==="year"?"year":"month"}
function askFor(its){var seen={},a=its.filter(function(x){if(x.rest||x.c==null)return false;var k=settles(x);if(seen[k])return false;seen[k]=1;return true}).slice(0,2);if(!a.length)return "";return "The cause is not in this file. For "+a.map(function(x,i){return low(x.label)+", "+(i?"":"ask for ")+settles(x)}).join("; for ")+"."}

/* ================= the note beside the ringed figure: a few words, from the same figures ================= */
/* the part drawn first: the largest, never the "all other" row */
function ringed(items){return items.filter(function(x){return !/^All other/.test(x.label)}).sort(function(a,b){return Math.abs(b.d)-Math.abs(a.d)})[0]||null}
function shareOf(e,d,what){if(flat(d)||flat(e))return "";var s=e/d;return s<0?"Opposite to the total":s>1.005?"More than the whole "+what:s>.995?"All of the "+what:Math.round(100*s)+"% of the "+what}
/* the one unit that holds most of a line's move */
function mostlyIn(X,it,c){if(!it||!it.line||X.U.length<2)return "";var d=it.c-it.b,a=X.U.map(function(u){var v=lv(X,it.line,c.cur,[u]),y=lv(X,it.line,c.base,[u]);return {n:X.units[u].name,d:(v||0)-(y||0)}}).sort(function(p,q){return q.d*d-p.d*d}),s=a.reduce(function(t,x){return t+x.d},0);if(flat(d)||Math.abs(s-d)>Math.max(1,Math.abs(d)*.02))return "";return a[0].d/d>=.6?"mostly in "+a[0].n:""}
/* the one line that holds most of a group's or a unit's move */
function mostlyLine(items,e){var y=items.filter(function(k){return k.e*e>0&&!k.rest}).sort(function(a,b){return Math.abs(b.e)-Math.abs(a.e)})[0];return y&&items.length>1&&y.e/e>=.6?"mostly "+low(y.label):""}
function noteOf(a){a=a.filter(Boolean);return a.length?cap(a.join(", ")):""}

/* ---- what is underneath the ringed figure ----
   The drawing already shows which part is the largest, so the comment beside it says what that part is made of: balances against rates, headcount
   against pay, the lines of a segment, the segments of a line. Every amount is a difference of two amounts in the file, or a rate in it.
   Each function returns {s: the comment, p: [every part, for Claude; empty when it is context and not a driver]} or null when the file has nothing underneath; then the plainer comment stands. */
var DR=null,NOTEMAX=64;
function near(a,b,t){return Math.abs(a-b)<=t*Math.max(Math.abs(a),Math.abs(b))}
function tidy(n){return String(n||"").toLowerCase().replace(/[^a-z0-9]+/g," ").replace(/\b(?:and|expenses?|total|the)\b/g," ").replace(/\s+/g," ").trim()}
/* a line's name, short enough to write by hand */
function brief(n,all){var s=String(n||"").replace(/\s*\([^)]*\)/g,"").replace(/^total\s+/i,"").trim(),m=/^interest (?:income |expense )?on (.+)$/i.exec(s);
  if(m)s=/^other earning/i.test(m[1])?"other interest income":m[1].replace(/^(investment )?securities$/i,"securities").replace(/^deposits$/i,"deposit").replace(/^loans$/i,"loan").replace(/^FHLB.*borrowings$/i,"borrowings").replace(/^fed funds.*/i,"fed funds")+" interest";
  else if(/^salar|^personnel/i.test(s))s="personnel";else if(/^commercial, financial/i.test(s))s="commercial and agricultural";else if(/^(?:investment )?securities gains/i.test(s))s="securities gains";else if(/^other (?:non-?interest )?(?:revenue|income)$/i.test(s))s="other fees";
  if(s.length>24){var c=s.split(/\s*(?:,|\u2014|\band\b)\s*/)[0];if(c.length>5&&!(all||[]).some(function(x){return x!==n&&String(x).toLowerCase().indexOf(c.toLowerCase())===0}))s=c}
  return low(s)}
function upBy(d,t){return (d>0?"up ":"down ")+t}
/* items: {t: the words, e: its effect on the ringed figure, amt: true when t is a name with a signed amount}. d: the way the ringed figure moved */
function drove(items,d,tail){var a=items.filter(function(x){return x.e}).sort(function(p,q){return Math.abs(q.e)-Math.abs(p.e)}),same=a.filter(function(x){return x.e*d>0}),off=a.filter(function(x){return x.e*d<0});if(!same.length)return null;
  var f=same[0],m=Math.abs(f.e),o=off[0]&&Math.abs(off[0].e)>=.25*m?off[0]:null,n=same[1]&&Math.abs(same[1].e)>=.2*m?same[1]:null,g=o&&(!n||Math.abs(o.e)>Math.abs(n.e))?o:n;tail=tail||"";
  var one=cap(f.t),two=g?one+(g===o&&g.amt?", offset by ":", ")+g.t:"",s=[two&&two+tail,one+tail,one].filter(function(x){return x&&x.length<=NOTEMAX})[0];
  return s?{s:s,p:a.slice(0,6).map(function(x){return cap(x.t)})}:null}
function amounts(its){var ns=its.map(function(x){return x.n});return its.filter(function(x){return !flat(x.v)}).map(function(x){return {t:brief(x.n,ns)+" "+SM(x.v),e:x.e,amt:true}})}
function days2(X,c){var i=c.cur.ps[0],j=c.basis==="PM"||c.basis==="PY"?back(X,i,c.basis==="PY"?12:stepOf(X)):i;var a=X.periods[i],n=function(y,m){return daysIn({periods:[{y:y,m:m}],kind:X.kind},0)};if(!a||!a.y)return null;
  if(c.plan)return [n(a.y,a.m),n(a.y,a.m)];var t=a.y*12+a.m-1-(c.basis==="PY"?12:stepOf(X));return [n(a.y,a.m),n(Math.floor(t/12),t%12+1)]}
function dayWords(n){return n>0?(n===1?"an extra day":n+" more days"):n===-1?"one fewer day":-n+" fewer days"}
/* interest on one kind of asset or debt: balances, the rate on them and the days, from the average balance table when its interest is the line's own */
function rateVolume(X,name,v1,v0,c){var T=DR&&DR.table;if(!T||c.hor!=="m"||c.plan)return null;var K=X.K,j=-1;T.per.forEach(function(p,i){if(i&&j<0&&String(p).replace(/ combined$/,"")===String(c.base.label).replace(/ combined$/,""))j=i});if(j<0)return null;
  var kind=[/loan/i,/securit/i,/deposit/i,/borrow|advance|debt/i].filter(function(k){return k.test(name)})[0];if(!kind)return null;
  var r=T.rows.filter(function(z){var a=z[1],b=z[1+3*j];return kind.test(z[0])&&a&&b&&z[2]&&z[2+3*j]&&z[3]&&z[3+3*j]&&near(z[2].v*K,Math.abs(v1),.05)&&near(z[2+3*j].v*K,Math.abs(v0),.05)})[0];if(!r)return null;
  var a1=r[1].v,a0=r[1+3*j].v,i1=r[2].v,i0=r[2+3*j].v,r1=Math.round(r[3].v*1e4),r0=Math.round(r[3+3*j].v*1e4),D=days2(X,c),vol=i0*(a1/a0-1),dy=D?i0*(D[0]/D[1]-1):0,rt=i1-i0-vol-dy;
  return drove([{t:"average balances "+upBy(a1-a0,M(Math.abs(a1-a0)*K)),e:vol},{t:(/deposit|borrow|advance|debt/i.test(r[0])?"rate paid ":"yield ")+upBy(r1-r0,bps((r1-r0)/100)),e:r1===r0?0:Math.abs(rt)*(r1>r0?1:-1)},{t:D?dayWords(D[0]-D[1]):"",e:dy}],v1-v0)}
/* net interest income as a whole: earning assets, the margin on them and the days */
function marginVolume(X,c){var Z=DR&&DR.more.nim||X,k=compare(Z,c.basis,c.hor),ea=k&&c.hor==="m"&&earning(Z);if(!ea)return null;var a1=lv(Z,ea,k.cur),a0=lv(Z,ea,k.base),n1=gval(Z,"nii",k.cur),n0=gval(Z,"nii",k.base),D=days2(Z,k);if(!(a1>0)||!(a0>0)||n1==null||n0==null||!D)return null;
  var y=yearDays(Z.periods[k.cur.ps[0]].y),r1=Math.round(1e4*n1/a1/D[0]*y),r0=Math.round(1e4*n0/a0/D[1]*y),vol=n0*(a1/a0-1),dy=n0*(D[0]/D[1]-1);
  return drove([{t:"earning assets "+upBy(a1-a0,M(Math.abs(a1-a0))),e:vol},{t:"margin "+upBy(r1-r0,bps((r1-r0)/100)),e:r1===r0?0:n1-n0-vol-dy},{t:dayWords(D[0]-D[1]),e:dy}],n1-n0)}
function payLine(l){return /salar|personnel|compensation|\bwages?\b|payroll|employee benefit/i.test(l.name)&&!/market value/i.test(l.name)}
function headcount(X,v1,v0,c){var h=fteLine(X),a=h&&lv(X,h,c.cur),b=h&&lv(X,h,c.base);if(!(a>0)||!(b>0)||!v0)return null;var n=Math.round(a-b),he=(a-b)*v0/b,re=v1-v0-he,p=100*(v1/a/(v0/b)-1);
  return drove([{t:"cost per person "+upBy(p,P().show(Math.abs(p),PCT,1)),e:Math.abs(p)<.05?0:re},{t:Math.abs(n).toLocaleString("en-US")+(n>0?" more ":" fewer ")+(Math.abs(n)===1?"person":"people"),e:n?he:0}],v1-v0)}
/* the segments behind one line of the bank, when they add up to it */
function bySegment(X,name,d,c){function of(Z,l){var k=Z===X?c:compare(Z,c.basis,c.hor);if(!k||Z.U.length<2||!l)return null;var its=Z.U.map(function(u){var a=lv(Z,l,k.cur,[u]),b=lv(Z,l,k.base,[u]);return {n:Z.units[u].name,v:(a||0)-(b||0),e:(a||0)-(b||0)}}),s=its.reduce(function(t,x){return t+x.v},0);
    if(flat(d)||Math.abs(s-d)>Math.max(Math.abs(d)*.05,1))return null;return drove(its.filter(function(x){return !flat(x.v)}).map(function(x){return {t:(/^other$/i.test(x.n)?"other segments":x.n)+" "+SM(x.v),e:x.e,amt:true}}),d)}
  var S=DR&&DR.more.seg,find=function(Z){return Z.lines.filter(function(l){return tidy(l.name)===tidy(name)&&l.kind==="flow"})[0]};return of(X,find(X))||S&&S!==X&&of(S,find(S))||null}
/* with nothing underneath, whether the move is there on the other comparison too: that is not on the drawing either */
function also(X,get,d,c){var o=null;(c.plan?["PM","PY"]:c.basis==="PM"?["PY"]:["PM"]).some(function(b){var k=compare(X,b,c.hor),a=k&&get(k.cur),y=k&&get(k.base);if(a==null||y==null||flat(a-y))return false;o={d:a-y,n:k.base.label};return true});if(!o||flat(d))return null;
  var s=(o.d*d>0?"Also ":"But ")+upBy(o.d,M(Math.abs(o.d)))+" from "+o.n;return s.length<=NOTEMAX?{s:s,p:[]}:null}
/* a year to date, by the periods in it */
function byPeriod(X,l,c,us){if(c.hor!=="ytd"||c.cur.scope!=="m"||c.base.scope!=="m"||c.cur.ps.length<2||c.cur.ps.length!==c.base.ps.length)return null;var d=0,its=c.cur.ps.map(function(p,i){var a=lv(X,l,sel(c.cur.sc,"m",[p]),us),b=lv(X,l,sel(c.base.sc,"m",[c.base.ps[i]]),us),v=(a||0)-(b||0);d+=v;return {t:X.periods[p].short+" "+SM(v),e:flat(v)?0:v,amt:true}});return drove(its,d)}
/* a group or a result between two selections, by its own lines */
function underGroup(X,g,c){var R=parts(X,g,c.cur,c.base),its=R.items.filter(function(x){return x.c!=null&&!x.rest});if(R.cur==null||R.base==null||flat(R.d))return null;if(its.length<2){if(g==="nii")return marginVolume(X,c);var S=DR&&DR.more.seg,k=S&&S!==X&&compare(S,c.basis,c.hor);if(!k||!S.S[g])return null;R=parts(S,g,k.cur,k.base);its=R.items.filter(function(x){return x.c!=null&&!x.rest});if(its.length<2)return null}
  return drove(amounts(its.map(function(x){return {n:x.label,v:x.c-x.b,e:x.e}})),R.d,c.tail)}
/* one line of a statement. it: {label, line, g, c, b}; us: the one unit it belongs to */
function underLine(X,it,c,us){if(!it||it.c==null||it.rest||flat(it.c-it.b))return null;var d=it.c-it.b,l=it.line;if(it.g==="tax")return {s:"Follows pre-tax income",p:[]};
  if(!l||l.sub)return !us&&underGroup(X,it.g,c)||null;
  return !us&&(rateVolume(X,l.name,it.c,it.b,c)||payLine(l)&&headcount(X,it.c,it.b,c)||bySegment(X,l.name,d,c))||byPeriod(X,l,c,us)||also(X,function(s){return lv(X,l,s,us)},d,c)}
/* loans or deposits by category */
function byCategory(role,basis,d,tail){var Z=DR&&DR.more.bal,k=Z&&compare(Z,basis,"m");if(!k)return null;var ls=Z.lines.filter(function(l){return l.role===role&&!l.sub&&l.group==="bal"}),its=ls.map(function(l){var a=lv(Z,l,k.cur),b=lv(Z,l,k.base);return a==null||b==null?null:{n:l.name,v:a-b,e:a-b}}).filter(Boolean);return its.length<2?null:drove(amounts(its),d,tail)}
/* the largest kinds of earning asset, or the yield earned against the rate paid */
function assetMix(X,c,d){var T=DR&&DR.table,j=-1;if(!T)return null;T.per.forEach(function(p,i){if(i&&j<0&&String(p).replace(/ combined$/,"")===String(c.base.label).replace(/ combined$/,""))j=i});if(j<0)return null;var end=T.rows.map(function(r){return /total (?:interest[ -])?earning assets/i.test(r[0])}).indexOf(true);if(end<2)return null;
  var rs=T.rows.slice(0,end),tot=rs.filter(function(r){return /^total/i.test(r[0])&&/securit/i.test(r[0])}).length>0,its=rs.filter(function(r){return r[1]&&r[1+3*j]&&!(tot&&/securit/i.test(r[0])&&!/^total|resale|federal funds/i.test(r[0]))}).map(function(r){var v=(r[1].v-r[1+3*j].v)*X.K;return {n:/^loans\b(?!.*held)/i.test(r[0])?"loans":/^total investment securities/i.test(r[0])?"securities":r[0].replace(/^interest-(?:earning|bearing) deposits.*/i,"cash at banks").replace(/^federal funds.*/i,"fed funds"),v:v,e:v}});return drove(amounts(its),d)}
function rates2(now,was,d,tail){function g(L,re){var m=(L||[]).filter(function(x){return re.test(x.n)})[0];return m?m.v:null}var y1=g(now,/^Yield on loans$/),y0=g(was,/^Yield on loans$/),k1=g(now,/^Cost of interest-bearing deposits$/),k0=g(was,/^Cost of interest-bearing deposits$/);if([y1,y0,k1,k0].some(function(x){return x==null||!isFinite(x)}))return null;
  var r=function(x){return Math.round(x*100)},a=r(y1)-r(y0),b=r(k1)-r(k0);return drove([{t:"loan yield "+upBy(a,bps(a/100)),e:a},{t:"deposit cost "+upBy(b,bps(b/100)),e:-b}],d,tail)}
function mixRates(basis,d,tail){var m=DR&&DR.mix,k=basis==="PM"?"pm":basis==="PY"?"was":"";if(!m||!k)return null;return rates2(m.map(function(x){return {n:x.name,v:parseFloat(x.now)}}),m.map(function(x){return {n:x.name,v:parseFloat(x[k])}}),d,tail)}
/* the kinds of deposit behind the average rate paid on them: a higher rate on one, or more money in the dearer one */
function depositRates(d,label,tail){var T=DR&&DR.table,j=T?T.per.indexOf(label):-1;if(j<1)return null;var at=function(re){return T.rows.map(function(r){return re.test(r[0])}).indexOf(true)},e=at(/total interest-bearing deposits/i),s=at(/total (?:interest[ -])?earning assets/i);if(e<0||s<0||s>e)return null;
  var rs=T.rows.slice(s+1,e).filter(function(r){return r[1]&&r[3]&&r[1+3*j]&&r[3+3*j]}),tt=T.rows[e],A1=tt[1]&&tt[1].v,A0=tt[1+3*j]&&tt[1+3*j].v,R0=tt[3+3*j]&&tt[3+3*j].v;if(rs.length<2||!A1||!A0||R0==null)return null;
  return drove(rs.map(function(r){var w1=r[1].v/A1,w0=r[1+3*j].v/A0,b=Math.round(1e4*r[3].v)-Math.round(1e4*r[3+3*j].v),byRate=w1*(r[3].v-r[3+3*j].v),mix=(w1-w0)*(r[3+3*j].v-R0),n=brief(r[0].replace(/\s+(?:accounts|deposits)$/i,""));return Math.abs(byRate)>=Math.abs(mix)?{t:n+" rate "+upBy(b,bps(b/100)),e:b?byRate+mix:0}:{t:n+" balances "+upBy(r[1].v-r[1+3*j].v,M(Math.abs(r[1].v-r[1+3*j].v)*DR.X.K)),e:mix+byRate}}),d,tail)}
/* the latest quarter of one line of the history */
function underPast(X,g,H,d){var n=H.per.length,c=compare(X,"PM","m"),was=H.per[n-2].label,tail=" since "+was.replace(/ \d{4}$/,function(y){return H.per[n-1].label.slice(-5)===y?"":y}),h=function(k,i){var r=H.rows[k];return r?r.v[n-1-i]:null};
  if(g==="nim")return rates2([{n:"Yield on loans",v:h("ly",0)},{n:"Cost of interest-bearing deposits",v:h("cib",0)}],[{n:"Yield on loans",v:h("ly",1)},{n:"Cost of interest-bearing deposits",v:h("cib",1)}],d,tail);
  if(g==="cib")return depositRates(d,was,tail);
  /* the cost of all deposits is the cost of the interest-bearing ones times their share */
  if(g==="cd"){var c1=h("cib",0),c0=h("cib",1),h1=h("cd",0)/c1,h0=h("cd",1)/c0,bd=Math.round(c1*100)-Math.round(c0*100),sd=100*(h1-h0);if(!isFinite(h1)||!isFinite(h0))return null;return drove([{t:"interest-bearing cost "+upBy(bd,bps(bd/100)),e:bd?h0*(c1-c0):0},{t:"interest-bearing share "+upBy(sd,P().show(Math.abs(sd),{t:"number"},1)+" points"),e:Math.abs(sd)<.05?0:c1*(h1-h0)}],d,tail)}
  if(g==="loans"||g==="deps"){var ds=DR&&DR.more.bal&&DR.more.bal.lay.dates;return ds&&ds.PM?byCategory(g==="loans"?"loan":"dep","PM",d,tail):null}
  if(g==="ltd"){var L=100*(h("loans",0)/h("loans",1)-1),D=100*(h("deps",0)/h("deps",1)-1);if(!isFinite(L)||!isFinite(D))return null;return drove([{t:"loans "+upBy(L,P().show(Math.abs(L),PCT,1)),e:L},{t:"deposits "+upBy(D,P().show(Math.abs(D),PCT,1)),e:-D}],d,tail)}
  /* a ratio to loans, turned back into its two amounts; not from a ratio the file has already rounded */
  if(/^(?:nco|npl|acl)$/.test(g)){var q1=h(g,0),q0=h(g,1),w1=h("loans",0),w0=h("loans",1),nm={nco:"net charge-offs",npl:"non-performing loans",acl:"allowance"}[g],ln="loans";if([q1,q0].some(function(x){return !x||near(x,Math.round(x*100)/100,1e-7)}))return null;
    if(g==="nco"){var T=DR&&DR.table,j=T?T.per.indexOf(was):-1,a9=j>0&&T.rows.filter(function(r){return /^(?:total )?loans\b(?!.*held for sale)/i.test(r[0])&&r[1]&&r[1+3*j]})[0],D9=c&&days2(X,c);if(!a9||!D9)return null;w1=a9[1].v*D9[0];w0=a9[1+3*j].v*D9[1];ln="average loans";return growth([[nm,q1*w1/(q0*w0),1],[ln,a9[1].v/a9[1+3*j].v,-1]],d,tail)}
    return w1&&w0?growth([[nm,q1*w1/(q0*w0),1],[ln,w1/w0,-1]],d,tail):null}
  if(!c||c.base.label!==was)return null;c=Object.assign({},c,{tail:tail});
  if(/^(nii|fee|nie)$/.test(g)){var a=gval(X,g,c.cur),b=gval(X,g,c.base);return a!=null&&b!=null&&near(a-b,d,.03)?underGroup(X,g,c):null}
  if(g==="ni"||g==="core"||g==="eff"){
    var skip=function(l){return g!=="ni"&&(l.group==="nie"?/\bmerger|restructur|\bintegration\b/i:/securities (?:gains|losses)/i).test(l.name)},sum=function(k,s){var G=X.S[k],v=gval(X,k,s);if(v==null)return null;G.leaf.forEach(function(l){if(skip(l))v-=lv(X,l,s)||0});return v},E={};
    ["nii","fee","nie","prov","tax"].forEach(function(k){var a=sum(k,c.cur),b=sum(k,c.base);if(a!=null&&b!=null)E[k]={a:a,b:b,d:a-b}});if(!E.nii||!E.fee||!E.nie)return null;
    if(g==="eff"){var r1=E.nii.a+E.fee.a,r0=E.nii.b+E.fee.b;if(!near(100*E.nie.a/r1,h("eff",0),.01)||!near(100*E.nie.b/r0,h("eff",1),.01))return null;var R=100*(r1/r0-1),X9=100*(E.nie.d/E.nie.b);return drove([{t:"revenue "+upBy(R,P().show(Math.abs(R),PCT,1)),e:-R},{t:"expense "+upBy(X9,P().show(Math.abs(X9),PCT,1)),e:X9}],d,tail)}
    var W={nii:"net interest income",fee:g==="core"?"core fees":"fees",nie:g==="core"?"core expense":"expense",prov:"provision",tax:"taxes"},ks=(g==="core"?["nii","fee","nie"]:["nii","fee","nie","prov","tax"]).filter(function(k){return E[k]}),tot=ks.reduce(function(t,k){return t+SIGN[k]*E[k].d},0);if(Math.abs(tot-d)>Math.max(.15*Math.abs(d),3*X.K))return null;
    return drove(ks.filter(function(k){return !flat(E[k].d)}).map(function(k){return {t:W[k]+" "+SM(E[k].d),e:SIGN[k]*E[k].d,amt:true}}),d,tail)}
  return null}
/* a ratio of two amounts: which of them moved */
function underRatio(X,r,c,d){var tail=" since "+c.base.label;if(c.plan)tail=" against "+c.word;if(r.id==="nim"||/net interest margin/i.test(r.name))return mixRates(c.basis,d,tail)||(function(){var ea=earning(X),a1=ea&&lv(X,ea,c.cur),a0=ea&&lv(X,ea,c.base),n1=gval(X,"nii",c.cur),n0=gval(X,"nii",c.base);if(!a1||!a0||!n1||!n0)return null;return growth([["net interest income",n1/n0,1],["earning assets",a1/a0,-1]],d,tail)})();
  if(r.id==="eff"){var e1=gval(X,"nie",c.cur),e0=gval(X,"nie",c.base),v1=gval(X,"rev",c.cur),v0=gval(X,"rev",c.base);return e1&&e0&&v1&&v0?growth([["expense",e1/e0,1],["revenue",v1/v0,-1]],d,tail):null}return null}
function growth(L,d,tail){return drove(L.map(function(x){var p=100*(x[1]-1);return {t:x[0]+" "+upBy(p,P().show(Math.abs(p),PCT,1)),e:Math.abs(p)<.05?0:x[2]*p}}),d,tail)}
/* the comment and its parts for a plate: the drivers when there are any, else the plainer words */
function noted(u,plain){return u?{note:u.s,under:u.p.length?u.p:undefined}:{note:plain||""}}

/* ---- the line under each drawing ----
   A reader of a finance report can read a chart. The line says what the drawing amounts to, worked out from the figures drawn, and never how to
   read it. It is left empty when there is nothing to add to the headline. */
function pc0(x){return P().show(Math.abs(x),PCT,1)}
function pair(a,b){return a+(/ and /.test(a)?" plus ":" and ")+b}
function acct(n){return were(n)==="were"?"account":"accounts"}
function pcOf(a,b){return Math.round(100*Math.abs(a/b))+"%"}
function plain(it){var s=String(it.label||it.name).replace(/\s*\([^)]*\)/g,"").replace(/,?\s+net$/i,"").replace(/\s+,/g,",").trim();return low(s)}
/* a run of periods. o: S shows a value, D a difference, same says a difference shows as nothing, lab names a period, pw the period word, cut the first period on a new basis */
function takeRun(v,o){
  var n=v.length;if(n<3)return "";var s=[],i,rng=Math.max.apply(null,v)-Math.min.apply(null,v),d=v[n-1]-v[0],D=o.D,L=o.lab,pw=o.pw;for(i=1;i<n;i++)s.push(o.same(v[i]-v[i-1])?0:v[i]-v[i-1]);
  var nz=s.filter(Boolean),up=nz.filter(function(x){return x>0}).length,dn=nz.length-up;if(!nz.length)return "There was no change in "+n+" "+pw+"s.";
  var sg=d>0?1:-1,opp=[];s.forEach(function(x,j){if(x*sg<0)opp.push(j)});
  var word=o.same(d)?"move":d>0?"rise":"decline",avg=function(a){return a.reduce(function(t,x){return t+x},0)/a.length};
  var b=0;s.forEach(function(x,j){if(Math.abs(x)>Math.abs(s[b]))b=j});var share=s[b]/d,after=v[n-1]-v[b+1];
  /* one period did most of it */
  if(!o.same(d)&&share>=.6&&Math.abs(d)>=.3*rng&&n>3){
    if(b===n-2){var before=v[n-2]-v[0];return (share>1.005?"All":pcOf(s[b],d))+" of the "+word+" came in the latest "+pw+". Over the "+(n-2)+" "+pw+"s before it, the "+(o.same(before)?"figure was level.":"change was only "+D(before)+(before*d<0?" the other way.":"."))}
    var first=o.cut&&b+1===o.cut?", the first after the "+o.ev:"",whole=share>=.995,at=L(b+1)+first+" ("+o.G(s[b])+")",has=o.nm+(were(o.nm)==="were"?" have ":" has ");
    return whole?"The "+word+" came in one "+pw+", "+at+(o.same(after)?", with no net change since.":after*d<0?", and "+D(after)+" of it has since reversed.":". "+has+(after>0?"risen ":"fallen ")+D(after)+" since."):
      pcOf(s[b],d)+" of the "+word+" came in one "+pw+", "+at+". "+has+(o.same(after)?"not changed on net since.":(after>0?"risen ":"fallen ")+D(after)+" since.")}
  /* a steady direction, or one small step back that is not the latest: the pace is the news */
  if(!o.same(d)&&(!opp.length||opp.length===1&&opp[0]<n-2&&Math.abs(s[opp[0]])<=.15*Math.abs(d))&&n>=5){
    var c=o.cut&&o.cut>=2&&n-o.cut>=3?o.cut:0,h=Math.floor(s.length/2),A=c?s.slice(0,c-1):s.slice(0,h),Z=c?s.slice(c):s.slice(-h),a=Math.abs(avg(A)),z=Math.abs(avg(Z)),noun=o.unit?word:d>0?"growth":"decline";
    var when=c?" since the "+o.ev+", against ":" over the last "+Z.length+" "+pw+"s, against ",then=c?" before it":" over the first "+A.length;
    if(avg(A)*sg>0&&avg(Z)*sg>0&&!o.same(a)&&!o.same(z)&&D(a)!==D(z))return (noun==="growth"?"Growth":"The "+noun)+" has "+(z>=1.2*a?"picked up":z<=a/1.2?"slowed":"been steady")+": "+D(z)+" a "+pw+" on average"+when+D(a)+then+"."}
  /* a sharp break against the direction, and how much of it has come back */
  if(b<n-2&&Math.abs(s[b])>=.5*rng&&s[b]*after<0&&(o.same(d)||share<.6)){var rec=Math.abs(after/s[b]);var f9=o.cut&&b+1===o.cut?", the first "+pw+" after the "+o.ev+",":"";return "The "+D(s[b])+" "+(s[b]>0?"jump":"drop")+" in "+L(b+1)+f9+" has "+(rec>=.995?"fully reversed.":rec>=.9?"almost fully reversed.":"partly reversed: "+pcOf(after,s[b])+" of it has come back.")}
  /* a turn: a run one way, then a run back */
  var t=0,best=0;for(i=1;i<n-1;i++){var p1=v[i]-v[0],p2=v[n-1]-v[i],m=Math.min(Math.abs(p1),Math.abs(p2));if(p1*p2<0&&m>best){best=m;t=i}}
  if(t&&!o.same(best)&&best>=.12*rng&&Math.abs(v[t]-v[0])>=.25*rng){var u=v[t]-v[0],w=v[n-1]-v[t],r=Math.abs(w/u);
    return "The "+(u>0?"rise":"decline")+" ended in "+L(t)+". "+(r>=.995?"All of it has since reversed.":"Since then "+D(w)+" of the "+D(u)+" has reversed.")}
  if(up&&dn&&Math.abs(d)<.35*rng)return "There is no lasting direction: "+up+" "+pw+(up===1?"":"s")+" up and "+dn+" down, for a net change of "+(o.same(d)?"zero":D(d))+".";
  if(opp.length===1&&opp[0]===n-2)return "The latest "+pw+" was the first "+(d>0?"decline":"rise")+" in the "+(n-1)+" "+pw+"s after "+L(0)+".";
  if(!opp.length&&nz.length===n-1)return "There was a "+word+" in every "+pw+", "+D(avg(s))+" on average.";
  return "The "+word+" came in "+(d>0?up:dn)+" of "+(n-1)+" "+pw+"s"+(opp.length?", with "+(opp.length===1?"a step":"steps")+" back in "+list(opp.slice(-2).map(function(j){return L(j+1)}))+(opp.length>2?" and "+(opp.length-2)+" earlier":""):"")+"."}
/* a bridge between two amounts: income against cost when the lines are a whole income statement, else how concentrated the move is */
function takeBridge(X,g,c,R,all){
  var d=R.d;if(flat(d))return "";
  if(PARTS[g]&&g!=="rev"){var p=["nii","fee","nie","prov"].map(function(k){if(!X.S[k]||!X.S[k].has||PARTS[g].indexOf(k)<0)return null;var a=gval(X,k,c.cur),b=gval(X,k,c.base);return a==null||b==null?null:{n:low(gname(X,k)),up:a>b,e:(a-b)*SIGN[k]}}).filter(function(x){return x&&!flat(x.e)}).sort(function(a,b){return Math.abs(b.e)-Math.abs(a.e)});
    if(p.length>1){var mx=Math.abs(p[0].e);p=p.filter(function(x){return Math.abs(x.e)>=.05*mx});var say=function(a){var q0="";return list(a.map(function(x){var h=x.up?"higher ":"lower ",t=(h===q0?"":h)+x.n+" ("+M(Math.abs(x.e))+")";q0=h;return t}))},u=p.filter(function(x){return x.e>0}),w=p.filter(function(x){return x.e<0}),su=u.reduce(function(t,x){return t+x.e},0),sw=-w.reduce(function(t,x){return t+x.e},0);
      if(!w.length)return cap(say(u))+(u.length===1?" was":" were all".replace(" all",u.length===2?" both":" all"))+" favorable.";if(!u.length)return cap(say(w))+(w.length===1?" was":w.length===2?" were both":" were all")+" unfavorable.";
      return su>=sw?cap(say(u))+" more than covered "+say(w)+".":cap(say(w))+" outweighed "+say(u)+"."}}
  /* the cost of a merger is not a running cost */
  if(g==="nie"){var mg=all.filter(function(x){return x.c!=null&&/\bmerger|restructur|\bintegration\b/i.test(x.label)})[0],md=mg&&mg.c-mg.b;if(mg&&!flat(md)&&Math.abs(md)>=.05*Math.abs(d)){var r=d-md,b0=R.base-mg.b,q9=pctOf(r,b0),t9=q9==null||Math.abs(q9)>=1000?"":" ("+pc0(q9)+")";return "Without "+plain(mg)+", "+(flat(r)?"expense would be level with "+(c.plan?c.word:c.base.label):c.plan?"expense would be "+M(Math.abs(r))+t9+(r>0?" over ":" under ")+c.word:r*d>0?"the "+(d>0?"increase":"decrease")+" would be "+M(Math.abs(r))+t9:"expense would have "+(r>0?"risen ":"fallen ")+M(Math.abs(r))+t9)+"."}}
  var ls=all.filter(function(x){return !x.rest&&x.c!=null}),same=ls.filter(function(x){return x.e*d>0}).sort(function(a,b){return Math.abs(b.e)-Math.abs(a.e)});if(ls.length<2||!same.length)return "";
  var what=c.plan?"variance":R.d>0?"increase":"decrease",one=same[0].e/d,two=same[1]?(same[0].e+same[1].e)/d:0;
  if(one>=.6&&one<=1.005)return cap(plain(same[0]))+" alone "+acct(plain(same[0]))+" for "+(one>.995?"all":pcOf(same[0].e,d))+" of the "+what+".";
  if(two>=.5&&two<=1.005)return cap(pair(plain(same[0]),plain(same[1])))+" together account for "+(two>.995?"all":pcOf(same[0].e+same[1].e,d))+" of the "+what+".";
  if(one>1.005||two>1.005){var k1=one>1.005?same[0].e:same[0].e+same[1].e;return cap(one>1.005?plain(same[0])+" alone "+acct(plain(same[0])):pair(plain(same[0]),plain(same[1]))+" together account")+" for "+SM(k1)+", and the other lines net to "+SM(d-k1)+"."}
  return "The "+what+" is spread over "+same.length+" lines, and none accounts for more than "+pcOf(same[0].e,d)+" of it."}
/* units of the bank side by side */
function takeUnits(its,d,c,noun,dir){var a=its.filter(function(x){return !flat(x.e)}).sort(function(x,y){return Math.abs(y.e)-Math.abs(x.e)});if(a.length<2)return "";var z=a[0],r=d-z.e,all=a.every(function(x){return x.e*z.e>0});
  if(all&&!flat(d)&&z.e/d<.6)return "The "+(c.plan?"variance":"change")+" is spread: "+(a.length===its.length?a.length===2?"both ":"all "+a.length+" "+noun[2]:a.length+" "+noun[2])+(a.length===2&&a.length===its.length?noun[2]:"")+" moved the same way, by "+M(Math.abs(a[a.length-1].e))+" to "+M(Math.abs(z.e))+".";
  return "The other "+(its.length===2?noun[1]+" was ":(its.length-1)+" "+noun[2]+" together were ")+(flat(r)?"level.":M(Math.abs(r))+" "+(fu(r,dir)||(r>0?"above":"below"))+".")}
/* the lines over a threshold, against the result they belong to */
function takeFlux(X,hit,all,netA,netH,c,drawn){var nm=low(gname(X,X.H)),w=c.plan?"variance":"change",tail=hit.length>drawn?" The "+drawn+" largest are drawn.":"";
  if(!hit.length){var m=all.slice().sort(function(a,b){return Math.abs(b.e)-Math.abs(a.e)})[0];return !m||flat(m.d)?"":"The largest variance, "+plain({label:m.l.name})+(m.un?" in "+m.un:"")+", was "+M(Math.abs(m.d))+(isFinite(m.p)?" ("+pc0(m.p)+")":"")+", inside the threshold."}
  if(flat(netA)||!all.some(function(x){return x.l.dir}))return tail.trim();var s=netH/netA,few=hit.length===1?"The flagged line":"The flagged lines";
  if(flat(netH))return few+" cancel out, so the "+SM(netA)+" "+w+" in "+nm+" came from lines under the threshold."+tail;
  if(s<0)return few+(hit.length===1?" is ":" net to ")+SM(netH)+", so lines under the threshold more than account for the "+SM(netA)+" "+w+" in "+nm+"."+tail;
  if(s<.5)return few+(hit.length===1?" explains":" explain")+" only "+pcOf(netH,netA)+" of the "+w+" in "+nm+". The rest is in lines under the threshold."+tail;
  if(s<=1.005)return few+(hit.length===1?" explains ":" explain ")+(s>.995?"all":pcOf(netH,netA))+" of the "+w+" in "+nm+"."+tail;
  return few+(hit.length===1?" is ":" net to ")+SM(netH)+", and lines under the threshold offset "+M(Math.abs(netH-netA))+" of that."+tail}
/* months against budget */
function takeTrack(rows,cum,worst,lab,pw){var hit=rows.filter(function(r){return r.v<0&&!flat(r.v)}),pos=rows.filter(function(r){return r.v>0&&!flat(r.v)}),sum=function(a){return a.reduce(function(t,r){return t+r.v},0)};
  if(!hit.length){var lo=pos.slice().sort(function(a,b){return a.v-b.v})[0];return pos.length<rows.length||!lo?"":"The average "+pw+" was "+M(sum(pos)/rows.length)+" favorable, and the narrowest margin was "+M(lo.v)+" in "+lab(lo.i)+"."}
  if(cum<0&&hit.length>1){var r=cum-worst.v;return "Without "+lab(worst.i)+", the year to date would be "+(flat(r)?"in line with budget.":M(Math.abs(r))+" "+(r>0?"favorable.":"unfavorable."))}
  if(!pos.length)return "";return (pos.length===1?"The favorable "+pw:"The "+pos.length+" favorable "+pw+"s")+" added "+M(sum(pos))+", against "+M(-sum(hit))+" lost in the "+(hit.length===1?"one that missed.":hit.length+" that missed.")}
/* one ratio against the others drawn beside it */
function takeMarks(r,cmp,pw){var I=function(d){return Math.round(d*100)},of=function(b){return cmp.filter(function(x){return x.c.basis===b})[0]},q=of("PM"),y=of("PY"),good=function(d){return d*r.dir>0};
  if(q&&y&&r.dir&&I(q.d)){var a=I(y.d)-I(q.d),b=I(q.d),B=function(n){return bps(n/100)},yn=y.name;
    if(a&&a*b<0)return Math.abs(b)>=Math.abs(a)?"The latest "+pw+" reversed all of the "+B(a)+" of "+(good(a)?"improvement":"deterioration")+" since "+yn+".":"The latest "+pw+" reversed "+Math.abs(b)+" of the "+B(a)+" of "+(good(a)?"improvement":"deterioration")+" since "+yn+".";
    if(a)return Math.abs(b)+" of the "+B(I(y.d))+" of "+(good(b)?"improvement":"deterioration")+" since "+yn+" came in the latest "+pw+".";
    return "All of the change since "+yn+" came in the latest "+pw+"."}
  if(!r.dir||cmp.length<2)return "";var up=cmp.filter(function(x){return I(x.d)&&good(x.d)}),dn=cmp.filter(function(x){return I(x.d)&&!good(x.d)}),N=function(a){return list(a.map(function(x){return x.name}))};
  return up.length&&dn.length?"Better than "+N(up)+", and worse than "+N(dn)+".":up.length===cmp.length?"Better than "+N(up)+".":dn.length===cmp.length?"Worse than "+N(dn)+".":""}
/* balances: what the growth is made of, else whether deposits paid for the loans */
function takeBalances(its,z,ln,ln0,dp,dp0,c){var by9=function(re){return its.filter(function(x){return re.test(x.label)})[0]},l9=ln==null&&by9(/^(?:total )?loans\b(?!.*held)/i),d9=dp==null&&by9(/^(?:total )?deposits$/i);if(l9&&d9){ln=l9.c;ln0=l9.b;dp=d9.c;dp0=d9.b}
  var gl=ln!=null&&ln0!=null?ln-ln0:null,gd=dp!=null&&dp0!=null?dp-dp0:null,role=z.l.role,G=role==="loan"?gl:role==="dep"?gd:null;
  if(!c.plan&&!z.l.sub&&G!=null&&!flat(G)){var L=its.filter(function(x){return x.l.role===role&&!x.l.sub&&x.d*G>0}).sort(function(a,b){return Math.abs(b.d)-Math.abs(a.d)}),n=its.filter(function(x){return x.l.role===role}).length,two=L.length>1?(L[0].d+L[1].d)/G:0,w=(role==="loan"?"loan":"deposit")+(G>0?" growth":" decline");
    if(n>2&&two>=.5&&two<=1.005)return cap(pair(plain(L[0]),plain(L[1])))+" together account for "+(two>.995?"all":pcOf(L[0].d+L[1].d,G))+" of the "+w+".";
    if(n>2&&two>1.005)return cap(pair(plain(L[0]),plain(L[1])))+" together "+(G>0?"added ":"fell ")+M(Math.abs(L[0].d+L[1].d))+", while all other "+(role==="loan"?"loans":"deposits")+(G>0?" fell ":" rose ")+M(Math.abs(L[0].d+L[1].d-G))+"."}
  if(gl==null||gd==null||!ln0||!dp0||!dp)return "";
  if(c.plan){var x=100*(ln/dp-ln0/dp0),pl=pctOf(gl,ln0),pd=pctOf(gd,dp0),V=function(p){return Math.abs(p)<.05?"in line":pc0(p)+(p>0?" over":" under")};return Math.round(x*100)?"The loan-to-deposit ratio was "+bps(x)+(x>0?" above ":" below ")+c.word+", with loans "+V(pl)+" and deposits "+V(pd)+".":""}
  if(flat(gl)&&flat(gd))return "";if(flat(gl)||flat(gd))return "";
  if(gl>0&&gd>=gl)return "Deposit growth of "+M(gd)+" covered all of the "+M(gl)+" of loan growth.";if(gl>0&&gd>0)return "Deposit growth covered "+pcOf(gd,gl)+" of the "+M(gl)+" of loan growth.";
  if(gl>0)return "Loans grew "+M(gl)+" while deposits fell "+M(-gd)+", which left "+M(gl-gd)+" to fund from other sources.";
  return gd>0?"Deposits grew "+M(gd)+" while loans fell "+M(-gl)+".":"Loans fell "+M(-gl)+" and deposits fell "+M(-gd)+"."}
/* earnings before credit cost: did revenue outrun expense */
function takeLeverage(ra,rb,ea,eb,c){if(!(rb>0)||!(eb>0))return "";var r=100*(ra-rb)/rb,e=100*(ea-eb)/eb,z=function(x){return Math.abs(x)<.05};
  if(c.plan){if(!z(r)&&r*e>0&&pc0(r)===pc0(e))return "Revenue and expense were each "+pc0(r)+(r>0?" over ":" under ")+c.word+".";var V=function(x){return z(x)?"in line with":pc0(x)+(x>0?" over":" under")};return "Revenue was "+V(r)+" "+c.word+" and expense was "+V(e)+" "+c.word+"."}
  if(z(r)&&z(e))return "";if(r>0&&e>0&&pc0(r)!==pc0(e))return r>e?"Revenue grew faster than expense, "+pc0(r)+" against "+pc0(e)+".":"Expense grew faster than revenue, "+pc0(e)+" against "+pc0(r)+".";
  var W=function(x){return z(x)?"was level":(x>0?"rose ":"fell ")+pc0(x)};return "Revenue "+W(r)+" and expense "+W(e)+"."}
function takeRateVol(k,d){if(flat(d))return "";var g=d>0?"gain":"decline",v=k.vol,r=k.rate;if(!flat(k.days)&&k.days*d>0&&k.days/d>=.4)return (k.days/d>1.005?"More than all":pcOf(k.days,d))+" of the "+g+" is day count, which does not change the run-rate.";
  if(flat(v)||flat(r))return "";var hv=v>0?"higher balances":"lower balances",hr=r>0?"a wider margin":"a lower margin",x=flat(k.days)?"":", before day count";
  if(v*r<0){var lead=Math.abs(v)>=Math.abs(r),x9=P().show(lead?Math.abs(v/r):Math.abs(r/v),{t:"number"},1),A=lead?hv:hr,B=lead?hr:hv,add=(lead?v:r)>0;return cap(A)+(add?" added ":" took away ")+x9+" times what "+B+(add?" took away.":" added.")}
  return cap(hv)+" account for "+pcOf(v,v+r)+" of the "+g+x+", and "+hr+" for "+(100-Math.round(100*v/(v+r)))+"%."}

/* ================= pages ================= */
function fact(k,l,v,t,x){return Object.assign({key:k,label:l,value:v,text:t},x||{})}
/* controls + a builder per state -> a finding in the shape the book, the page and the exports read */
function page(X,o){
  var ctl=(o.controls||[]).filter(function(c){return c.options.length>1}),states={},all=(o.controls||[]),facts=[],first=null;
  (function walk(i,ids){if(i===all.length){var s=o.state.apply(null,ids);if(!s)return;var key=all.map(function(c,k){return c.options.length>1?ids[k]:null}).filter(function(x){return x!=null}).join("|")||"main";
      plainTable(s.numbers&&s.numbers.table);if(s.facts){s.facts.forEach(function(f){facts.push(f)});}
      s.kind=s.kind||"observed";s.tag=s.kind==="scenario"?"Calculated scenario":"";s.text=String(s.head).replace(/\*/g,"");if(s.plate)s.plate.cap=s.take||"";states[key]=s;if(!first)first=key;return}
    all[i].options.forEach(function(op){walk(i+1,ids.concat(op.id))})})(0,[]);
  /* every combination must exist for the switches to work */
  var want=ctl.reduce(function(n,c){return n*c.options.length},1);if(!first||Object.keys(states).length!==want)return null;
  var init=first.split("|"),st=states[first];ctl.forEach(function(c,i){c.value=init[i]});
  var b={q:o.q,line:o.line||o.title,topic:o.topic||o.title,scope:o.scope||"",controls:ctl,states:states,initial:first,plate:{type:o.plate,stock:o.stock||null,caption:""},facts:facts,
    numbers:Object.assign({columns:X.colsSaid,included:count(X.rowsUsed,"row"),excluded:X.excluded,blanks:"Blank cells are not counted as zero",duplicates:X.dups?count(X.dups,"exact repeat")+", still counted":"No exact copies",caveat:""},o.numbers||{}),
    why:Object.assign({reason:"",alternative:"",limit:"",invalid:""},o.why||{}),labels:[]};
  if(o.pin)b.pin=o.pin;
  var f={id:o.id,kind:o.kind,score:o.score||50,title:o.title,headline:st.text,detail:st.deck||"",caveats:b.numbers.caveat?[b.numbers.caveat]:[],stat:{value:st.fig||"",label:st.figCap||""},cols:X.cols.slice(0,6),facts:st.sum||{},chart:o.chart?o.chart(st):null,conf:null,book:b};
  return f;
}
function controlOf(id,label,opts){return {id:id,label:label,options:opts}}
var HORS=function(X){return {m:X.kind==="quarter"?"Quarter":X.kind==="year"?"Year":X.kind==="none"?"Period":"Month",ytd:"Year to date"}};
/* a full rectangle of basis and horizon, or the bases alone for the first horizon that works */
function grid(X,bases,hors){
  var ok={},H=hors.filter(function(h){return bases.some(function(b){return ok[b+h]=compare(X,b,h)})});bases.forEach(function(b){hors.forEach(function(h){ok[b+h]=compare(X,b,h)})});
  var B=bases.filter(function(b){return H.length&&H.every(function(h){return ok[b+h]})});
  if(!B.length&&H.length){var h0=H[0];B=bases.filter(function(b){return ok[b+h0]});H=[h0]}
  else if(H.length>1){/* a basis that works only by month still matters more than a second horizon */
    var m=bases.filter(function(b){return ok[b+H[0]]});if(m.length>B.length&&m.length>1&&B.length===0){B=m;H=[H[0]]}}
  return {b:B,h:H,at:function(b,h){return ok[b+h]}};
}
function top(items,n){var s=items.filter(function(x){return !flat(x.e)}).sort(function(a,b){return Math.abs(b.e)-Math.abs(a.e)});return {top:s.slice(0,s.length>n?n-1:n),rest:s.length>n?s.slice(n-1):[],all:s}}
function lineTable(X,R,c){var rows=[],seen={};
  R.items.forEach(function(it){if(it.c==null)return;var d=it.c-it.b;rows.push([it.label,cM(it.c),it.isNew?"none":cM(it.b),cS(d),it.isNew?"new":cP(d,it.b),fuCell(d,it.dir)])});
  ["nii","fee","rev","nie","ppnr","pti"].forEach(function(g){if(g===X.H||R.g&&R.g!==X.H||!X.S[g]||/^(nii|fee|nie)$/.test(g)&&R.items.filter(function(x){return x.g===g}).length<2)return;var a=gval(X,g,c.cur),b=gval(X,g,c.base);if(a==null||b==null||rows.some(function(r){return r[0]===gname(X,g)})||seen[g])return;seen[g]=1;if((g==="ppnr"||g==="pti"||g==="rev")&&!PARTS[X.H])return;rows.push([gname(X,g)+" (total)",cM(a),cM(b),cS(a-b),cP(a-b,b),fuCell(a-b,GDIR[g])])});
  rows.push([gname(X,R.g||X.H)+(PARTS[R.g||X.H]?"":" (total)"),cM(R.cur),cM(R.base),cS(R.d),cP(R.d,R.base),fuCell(R.d,GDIR[R.g||X.H])]);
  return {head:["Line",cap(c.cur.label),cap(c.base.label),"Variance","%","Reading"],rows:rows}}
function waterfall(R,c,t,X){var s=t.top.map(function(x){return {label:x.label,delta:x.e}});if(t.rest.length)s.push({label:"All other",delta:t.rest.reduce(function(a,x){return a+x.e},0),other:true});var sum=s.reduce(function(a,x){return a+x.delta},0);if(!flat(R.d-sum))s.push({label:"Rounding",delta:R.d-sum,other:true});
  return {type:"waterfall",start:{label:cap(c.base.label),value:R.base},steps:s,end:{label:c.plan?"Actual":c.cur.label,value:R.cur},fmt:{t:"currency",sym:"$"}}}
/* the bridge shared by the period page and the budget page */
function bridge(X,o){
  var g=o.g||X.H,nm=gname(X,g),dir=GDIR[g],G=o.grid,H=HORS(X);if(!G.b.length)return null;
  var BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"};
  return page(X,{id:o.id,kind:o.kind,title:o.title,q:o.q,score:o.score,plate:"signed",stock:o.stock,topic:o.topic,
    controls:o.flat||[controlOf("basis","Against",G.b.map(function(b){return {id:b,label:BN[b]}})),controlOf("hor","Period",G.h.map(function(h){return {id:h,label:H[h]}}))],
    state:function(a,b){var c=o.flat?o.pick(a):G.at(a,b);if(!c)return null;var R=parts(X,g,c.cur,c.base);if(R.cur==null||R.base==null)return null;R.g=g;
      var t=top(R.items,7),w=fu(R.d,dir),p=pctOf(R.d,R.base),pa=p==null||Math.abs(p)>=1000?"":" ("+P().signed(p,PCT,1)+")",items=t.top.map(function(x){return {label:x.label,d:x.e}}),rest=t.rest.reduce(function(s,x){return s+x.e},0),sum=items.reduce(function(s,x){return s+x.d},0);
      if(t.rest.length)items.push({label:"All other, "+count(t.rest.length,"line"),d:R.d-sum});else if(items.length&&Math.abs(R.d-sum)>0){/* rounding in the source stays with the largest line */items[0].d+=R.d-sum}
      if(!items.length)items=[{label:nm,d:0}];
      var help=t.all.filter(function(x){return x.e*R.d>0}),hurt=t.all.filter(function(x){return x.e*R.d<0}),noTax=function(x){return x.g!=="tax"};
      /* tax follows the other lines, so it is drawn and tabled but not named as a cause */
      if(help.some(noTax))help=help.filter(noTax);hurt=hurt.filter(noTax);var lead=help[0],off=hurt[0];
      var hd=c.plan?nm+(flat(R.d)?" of "+M(R.cur)+" "+c.when+" was *in line* with "+c.word+".":" of "+M(R.cur)+" "+c.when+" was *"+M(Math.abs(R.d))+"* "+(w?w+" to ":(R.d>0?"above ":"below "))+c.word+pa+".")
        :nm+(flat(R.d)?" was *unchanged* from "+c.base.label+" at "+M(R.cur)+".":" "+(R.d>0?"rose":"fell")+" *"+M(Math.abs(R.d))+"*"+pa+" from "+c.base.label+", to "+M(R.cur)+" "+c.when+".");
      var solo=R.items.length===1&&!R.items[0].rest,dk=[];if(lead&&!solo)dk.push("The largest "+(w?w+" driver":R.d>0?"increase":"decrease")+" was "+said(lead,c,1)+(help[1]?", then "+said(help[1],c,1):"")+".");if(off)dk.push(hurt[1]?"The largest offsets were "+said(off,c,1)+", and "+said(hurt[1],c,1)+".":"The largest offset was "+said(off,c,1)+".");
      if(solo)dk.push("The file has no lines under "+low(nm)+", so the variance is not split further here.");if(!c.plan&&w&&(!lead||solo))dk.push("The change is "+w+".");
      if(!solo){var told=[help[0],help[1],hurt[0],hurt[1]].filter(Boolean),left=t.all.filter(function(x){return told.indexOf(x)<0}),lv9=left.reduce(function(s,x){return s+x.e},0);if(left.length>1&&!flat(lv9))dk.push("The other "+left.length+" lines net to "+SM(lv9)+".")}
      var so=[],ov=otherView(X,g,c),gf=t.all.filter(function(x){return x.e>0}).reduce(function(s,x){return s+x.e},0),gu=t.all.filter(function(x){return x.e<0}).reduce(function(s,x){return s+x.e},0);
      if(ov&&w&&ov.w)so.push(ov.w===w?"It is also "+M(Math.abs(ov.d))+" "+ov.w+" to "+ov.name+".":"It is "+M(Math.abs(ov.d))+" "+ov.w+" to "+ov.name+".");
      if(dir&&gf>0&&gu<0&&Math.min(gf,-gu)>2*Math.abs(R.d))so.push("Favorable lines total "+M(gf)+" and unfavorable lines total "+M(-gu)+".");
      so.push(spreadOf(X,g,c,R.d));
      var sk=c.plan&&c.hor==="m"&&dir?streak(X,g,c.basis):null;if(sk&&sk.n>=3)so.push("This is the "+ordinal(sk.n)+" "+perWord(X)+" in a row "+(sk.side>0?"ahead of ":"behind ")+c.word+", "+M(Math.abs(sk.sum))+" in all.");
      var nw=[],nd=c.basis==="B"&&dir?needed(X,g):null;if(nd)nw.push(nd.n===1?nd.last+" needs "+M(nd.v)+" to meet the full-year budget, against "+M(nd.avg)+" on average so far.":"The remaining "+nd.n+" "+perWord(X)+"s need "+M(nd.v)+" each to meet the full-year budget, against "+M(nd.avg)+" on average so far.");
      if(!solo)nw.push(askFor([lead,off].filter(function(x){return x&&!(X.lay.mix&&x.g==="nii")}))||(X.lay.mix?"See the rate and volume page for the interest lines.":""));var rd=reading(dk,so,nw);
      var kx=ringed(items),ki=kx&&t.all.filter(function(x){return x.label===kx.label})[0],note=!ki?noted(null,""):noted(underLine(X,ki,c),ki.g==="tax"?"Follows pre-tax income":noteOf([shareOf(ki.e,R.d,c.plan?"variance":R.d<0?"decrease":"increase"),mostlyIn(X,ki,c)]));
      var led=[[c.plan?"Actual":cap(c.cur.label),c.plan?c.cur.label:"actual",M(R.cur)],[c.plan?cap(c.word):cap(c.base.label),c.plan?c.cur.label:c.basis==="PM"?"prior period":"a year earlier",M(R.base)]];
      ["rev","nie","prov"].forEach(function(k){if(k===g||!PARTS[g]||!X.S[k])return;var x=gval(X,k,c.cur),y=gval(X,k,c.base);if(x==null||y==null)return;led.push([gname(X,k),fu(x-y,GDIR[k])||"in line",SM(x-y)])});
      if(!c.plan&&PARTS[g]){var ra=gval(X,"rev",c.cur),rb=gval(X,"rev",c.base),ea=gval(X,"nie",c.cur),eb=gval(X,"nie",c.base);if(ra!=null&&rb>0&&ea!=null&&eb>0){var ol=100*(ra-rb)/rb-100*(ea-eb)/eb;led.push(["Operating leverage","revenue growth less expense growth",P().signed(ol,{t:"number",suffix:" pts"},1)])}}
      var fs=[fact("cur",nm,R.cur,M(R.cur),{periods:[c.cur.label]}),fact("base",cap(c.word),R.base,M(R.base),{periods:c.plan?[c.cur.label]:[c.base.label]}),fact("var","Variance",R.d,M(Math.abs(R.d)),{periods:c.plan?[c.cur.label]:[c.cur.label,c.base.label],dir:R.d>0?1:-1})];
      if(p!=null)fs.push(fact("pct","Variance percent",p,P().show(Math.abs(p),PCT,1),{periods:c.plan?[c.cur.label]:[c.cur.label,c.base.label],dir:R.d>0?1:-1}));
      t.all.slice(0,8).forEach(function(x){var d=x.c==null?x.e:x.c-x.b;fs.push(fact("line."+x.label,x.label,d,M(Math.abs(d)),{periods:c.plan?[c.cur.label]:[c.cur.label,c.base.label],dir:d>0?1:-1}))});
      var sm={measure:nm,period:c.cur.label,compared_with:c.plan?c.word:c.base.label,actual:M(R.cur),base:M(R.base),variance:SM(R.d),variance_pct:pt(R.d,R.base),reading:w||"in line"};t.all.slice(0,4).forEach(function(x,i){sm["driver_"+(i+1)]=said(x,c)});
      return {fig:SM(R.d),figCap:c.plan?(w?w+" to ":"against ")+c.word+", "+c.cur.label:"from "+c.base.label,head:hd,deck:rd.deck,read:rd.read,ledger:led,facts:fs,sum:sm,take:solo?"":takeBridge(X,g,c,R,t.all),wf:waterfall(R,c,t,X),
        numbers:{values:[[c.plan?"Actual":cap(c.cur.label),M(R.cur)],[cap(c.base.label),M(R.base)],["Variance",SM(R.d)],["Variance percent",pt(R.d,R.base)]],table:lineTable(X,R,c),period:c.cur.label,comparison:c.plan?"Actual against "+c.word+" for "+c.cur.label:c.cur.label+" against "+c.base.label},
        plate:solo?{as:"bars",horizontal:true,labels:[c.plan?"Actual":cap(c.cur.label),cap(c.base.label)],values:[R.cur,R.base],hi:[0],fmt:MONEY}:{note:note.note,under:note.under,items:items,from:{label:cap(c.base.label),value:R.base},to:{label:c.plan?"Actual":c.cur.label,value:R.cur},fmt:MONEY}}},
    chart:function(s){return s.wf},numbers:{formula:PARTS[g]?"Effect on "+low(nm)+" = actual less base for income lines, base less actual for expense, provision and tax":"Actual less base, line by line",caveat:X.untiedSaid()},
    why:{reason:o.reason,alternative:"A list of every line's variance is in the numbers table.",limit:"It shows which lines moved, not why they moved."+(X.S.tax&&X.S.tax.has&&g==="ni"?" Income taxes follow pre-tax income, so they are drawn but not named as a driver.":""),invalid:"Subtotals are never added to the lines they include."},pin:o.pin});
}
function pagePop(X){
  var opt=[["PM","m",X.kind==="quarter"?"Prior quarter":"Prior month"],["PY","m",X.kind==="year"?"Prior year":"Same "+(X.kind==="quarter"?"quarter":"month")+" last year"],["PY","ytd","Year to date"]].map(function(x){return {id:x[0]+x[1],label:x[2],c:compare(X,x[0],x[1])}}).filter(function(x){return x.c});if(!opt.length)return null;
  if(X.kind==="none")opt.forEach(function(x){if(x.id==="PYm")x.label="Prior year";if(x.id==="PYytd")x.label="Prior year to date"});
  return bridge(X,{id:"bank|pop",kind:"pop",title:"Period over period",topic:"What moved "+low(gname(X,X.H)),q:"What changed from the prior period?",score:98,stock:"forest",grid:{b:["x"],h:["m"]},flat:[controlOf("basis","Compared with",opt.map(function(x){return {id:x.id,label:x.label}}))],pick:function(id){return opt.filter(function(x){return x.id===id})[0].c},
    reason:"The change between two periods is split by line, so the lines that caused it are seen before the total.",pin:"Did the largest driver repeat this period?"});
}
function pageBudget(X){
  var G=grid(X,["B","F"],["m","ytd"]);if(!G.b.length)return null;
  return bridge(X,{id:"bank|budget",kind:"budget",title:"Variance to "+(G.b[0]==="B"?"budget":"forecast"),topic:gname(X,X.H)+" against "+(G.b[0]==="B"?"budget":"forecast"),q:"Where are we against "+(G.b[0]==="B"?"budget":"forecast")+"?",score:96,stock:"rust",grid:G,reason:"The budget variance is split by line, so favorable and unfavorable lines are shown separately and not only as one net number.",pin:"Did the largest budget variance reverse?"});
}
/* ---- lines of business ---- */
function pageLob(X){
  if(X.U.length<2)return null;var g=X.H,nm=gname(X,g),dir=GDIR[g],BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"},H=HORS(X);
  var opt=[];["B","F","PY","PM"].forEach(function(b){["m","ytd"].forEach(function(h){var c=compare(X,b,h);if(c)opt.push({b:b,h:h,c:c})})});if(!opt.length)return null;
  var bs=["B","F","PY","PM"].filter(function(b){return opt.some(function(x){return x.b===b&&x.h==="m"})}),hs=["m","ytd"],full2=bs.filter(function(b){return opt.some(function(x){return x.b===b&&x.h==="ytd"})});if(full2.length>=2||full2.length===bs.length)bs=full2;else hs=["m"];if(!bs.length)return null;
  function pick(b,h){return opt.filter(function(x){return x.b===b&&x.h===h}).map(function(x){return x.c})[0]}
  var noun=X.lay.noun||["","unit","units"];
  return page(X,{id:"bank|lob",kind:"lob",title:"By "+noun[1],q:"Which "+noun[2]+" drove the variance?",topic:cap(noun[2]),score:92,plate:"signed",stock:"plum",
    controls:[controlOf("basis","Against",bs.map(function(b){return {id:b,label:BN[b]}})),controlOf("hor","Period",hs.map(function(h){return {id:h,label:H[h]}}))],
    state:function(b,h){var c=pick(b,h);if(!c)return null;var its=X.U.map(function(u){var R=parts(X,g,c.cur,c.base,[u]);if(R.cur==null&&R.base==null)return null;return {label:X.units[u].name,c:R.cur||0,b:R.base||0,e:R.d,R:R}}).filter(Boolean);if(its.length<2)return null;
      var A=its.reduce(function(s,x){return s+x.c},0),B=its.reduce(function(s,x){return s+x.b},0),d=A-B,w=fu(d,dir),t=top(its,7),up=its.filter(function(x){return x.e*(dir||1)>0&&!flat(x.e)}).sort(function(a,z){return Math.abs(z.e)-Math.abs(a.e)}),dn=its.filter(function(x){return x.e*(dir||1)<0&&!flat(x.e)}).sort(function(a,z){return Math.abs(z.e)-Math.abs(a.e)}),lead=t.all[0];
      function drv(x){var y=top(x.R.items,3).all.filter(function(k){return k.e*x.e>0})[0];return y&&(x.R.items.length>1)?" Within "+x.label+", the largest line was "+said(y,c)+".":""}
      var fz=c.plan?c.word:c.base.label,W=function(x){return fu(x.e,dir)||(x.e>0?"above":"below")},hd=!lead?"Every "+noun[1]+" was *in line* with "+fz+" "+c.when+".":lead.label+" had the largest "+(c.plan?"variance":"change")+" in "+low(nm)+" "+c.when+", *"+M(Math.abs(lead.e))+"* "+W(lead)+(c.plan?" to "+fz:" against "+fz)+".";
      if(lead&&!dir)hd=lead.label+" was furthest from "+fz+" "+c.when+": *"+M(Math.abs(lead.e))+"* "+W(lead)+".";
      var dk=[];if(lead)dk.push(up.length+" of "+count(its.length,noun[1],noun[2])+" "+(up.length===1?"was ":"were ")+(dir?"favorable":"above")+" and "+dn.length+" "+(dn.length===1?"was ":"were ")+(dir?"unfavorable":"below")+", for a net "+M(Math.abs(d))+(w?" "+w:d>0?" above":" below")+"."+drv(lead));
      var so=[],nw=[];if(lead&&!flat(d)&&its.length>2){var sh=lead.e/d;so.push(sh>=.6?(sh>1.005?lead.label+" moved more than the net, so the others partly offset it.":lead.label+" explains "+Math.round(100*sh)+"% of the net variance."):sh>0?"No "+noun[1]+" explains most of the net variance.":"The largest variance is in the opposite direction from the net.")}
      var rk=lead&&dir?its.filter(function(x){var o=null;(c.plan?["PY","PM"]:["B","F"]).some(function(q0){return o=compare(X,q0,c.hor)});if(!o||flat(x.e))return false;var u=X.U.filter(function(v){return X.units[v].name===x.label}),z=(gval(X,g,o.cur,u)||0)-(gval(X,g,o.base,u)||0);x.o=o;return x.e*dir<0&&!flat(z)&&z*dir<0}):[];if(rk.length)so.push(list(rk.slice(0,3).map(function(x){return x.label}))+(rk.length>3?" and "+(rk.length-3)+" more":"")+" "+(rk.length===1?"is":"are")+" also unfavorable to "+(rk[0].o.plan?rk[0].o.word:rk[0].o.base.label)+".");
      if(lead){var y9=top(lead.R.items,3).all.filter(function(k){return k.e*lead.e>0})[0];if(y9&&lead.R.items.length>1)nw.push("The cause is not in this file. For "+low(y9.label)+" in "+lead.label+", ask for "+settles(y9)+".")}
      var rd=reading(dk,so,nw,"What"),it=t.top.map(function(x){return {label:x.label,d:x.e}}),s=it.reduce(function(a,x){return a+x.d},0);if(t.rest.length)it.push({label:"All other, "+t.rest.length,d:d-s});if(!it.length)it=[{label:its[0].label,d:0}];
      var li9=lead?lead.R.items.filter(function(x){return x.c!=null&&!x.rest}):[],note=lead?noted(li9.length>1?drove(amounts(li9.map(function(x){return {n:x.label,v:x.c-x.b,e:x.e}})),lead.e):null,noteOf([shareOf(lead.e,d,c.plan?"net variance":"net change")])):noted(null,"");
      return {take:takeUnits(its,d,c,noun,dir),fig:lead?SM(lead.e):M(0),figCap:lead?lead.label:"",head:hd,deck:rd.deck,read:rd.read,ledger:its.slice().sort(function(a,z){return Math.abs(z.e)-Math.abs(a.e)}).slice(0,its.length>6?5:6).map(function(x){return [x.label,fu(x.e,dir)||(flat(x.e)?"in line":x.e>0?"above":"below"),SM(x.e)]}).concat(its.length>6?[["All other, "+(its.length-5),"",SM(its.slice().sort(function(a,z){return Math.abs(z.e)-Math.abs(a.e)}).slice(5).reduce(function(q0,x){return q0+x.e},0))]]:[]).concat([["Net",w||"",SM(d)]]),
        facts:its.map(function(x){return fact("lob."+x.label,x.label,x.e,M(Math.abs(x.e)),{periods:[c.cur.label],dir:x.e>0?1:-1})}).concat([fact("lob.net","Net",d,M(Math.abs(d)),{periods:[c.cur.label],dir:d>0?1:-1})]),
        sum:{measure:nm,period:c.cur.label,compared_with:fz,net_variance:SM(d),net_reading:w,largest:lead?lead.label+" "+SM(lead.e)+" "+W(lead):""},
        numbers:{values:its.map(function(x){return [x.label,SM(x.e)]}),table:{head:[cap(noun[1]),cap(c.cur.label),cap(c.base.label),"Variance","%","Reading"],rows:its.slice().sort(function(a,z){return Math.abs(z.e)-Math.abs(a.e)}).map(function(x){return [x.label,cM(x.c),cM(x.b),cS(x.e),cP(x.e,x.b),fuCell(x.e,dir)]}).concat([["All "+noun[2],cM(A),cM(B),cS(d),cP(d,B),fuCell(d,dir)]])},period:c.cur.label,comparison:c.plan?"Actual against "+c.word:c.cur.label+" against "+c.base.label},
        wf:{type:"waterfall",start:{label:cap(c.base.label),value:B},steps:it.map(function(x){return {label:x.label,delta:x.d,other:/^All other/.test(x.label)}}),end:{label:c.plan?"Actual":c.cur.label,value:A},fmt:{t:"currency",sym:"$"}},
        plate:{note:note.note,under:note.under,items:it,from:{label:cap(c.base.label),value:B},to:{label:c.plan?"Actual":c.cur.label,value:A},fmt:MONEY}}},
    chart:function(s){return s.wf},numbers:{formula:nm+" for each "+noun[1]+", actual less base"},why:{reason:"Several small gains can offset one large miss, and the net variance shows neither.",alternative:"The line detail for the whole bank is on the budget page.",limit:"Allocations and transfer pricing are taken as the file has them.",invalid:X.T.length?"The total row is not added to the "+noun[2]+" it includes.":"Each row is counted once."},pin:"Is the largest variance still in the same "+noun[1]+"?"});
}
/* ---- material variances: every line by unit, over a threshold ---- */
function nice(x){var k=Math.pow(10,Math.floor(Math.log10(x))),m=x/k;return (m<1.5?1:m<3.5?2.5:m<7.5?5:10)*k}
/* every line of every segment, in the order of the statement, totals included */
function segRows(X,c){var o=[];X.U.concat(X.T).forEach(function(u){X.lines.forEach(function(l){if(l.kind!=="flow"||l.group==="skip")return;var v=lv(X,l,c.cur,[u]),y=lv(X,l,c.base,[u]);if(v==null&&y==null)return;var d=(v||0)-(y||0);o.push([l.name,X.units[u].name,cM(v||0),y==null?"none":cM(y),cS(d),cP(d,y),fuCell(d,l.dir)])})});return o}
function pageFlux(X){
  var bs=["B","F","PY","PM"].filter(function(b){return compare(X,b,"m")});if(!bs.length)return null;
  var BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"},c0=compare(X,bs[0],"m"),byU=X.U.length>1,flows=X.lines.filter(function(l){var g=X.S[l.group];/* a total with no lines under it is itself the line */return l.kind==="flow"&&(!l.sub||/^(nii|fee|nie)$/.test(l.group)&&!g.leaf.length&&g.sub===l)&&l.group!=="memo"&&l.group!=="skip"});
  var cells=[];flows.forEach(function(l){(l.us===X.U&&byU?X.U:[null]).forEach(function(u){cells.push({l:l,u:u})})});if(cells.length<4)return null;
  var scale=Math.max(Math.abs(gval(X,"rev",c0.cur)||0),Math.abs(gval(X,"nie",c0.cur)||0),Math.abs(gval(X,X.H,c0.cur)||0));if(!scale)return null;
  var a=nice(scale*(byU?.002:.004)),T=[{id:"t1",p:5,d:a},{id:"t2",p:10,d:a*2}].concat(scale>=5e6&&!MONEY.step?[{id:"t3",p:5,d:25e4,low:5e4}]:[]),mixed=cells.some(function(x){return x.l.dir===0});
  var sg9=X.lay.segments;return page(X,{id:sg9?"bank|seglines":"bank|flux",kind:"flux",title:sg9?"Segment detail":"Material variances",topic:sg9?"Segment lines over the threshold":"Lines over the threshold",q:"Which lines need an explanation?",score:88,plate:"moves",stock:"navy",
    controls:[controlOf("basis","Against",bs.map(function(b){return {id:b,label:BN[b]}})),controlOf("thr","Flag a line over",T.map(function(t){return {id:t.id,label:t.low?M(t.d)+", or 5% over "+M(t.low):t.p+"% and "+M(t.d)}}))],
    state:function(b,tid){var c=compare(X,b,"m"),t=T.filter(function(x){return x.id===tid})[0],all=[];
      cells.forEach(function(x){var us=x.u==null?null:[x.u],v=lv(X,x.l,c.cur,us),y=lv(X,x.l,c.base,us);if(v==null&&y==null)return;var d=(v||0)-(y||0),pc=y?100*d/Math.abs(y):d?Infinity:0;all.push({label:x.l.name+(x.u==null?"":", "+X.units[x.u].name),l:x.l,un:x.u==null?"":X.units[x.u].name,u:x.u,c:v||0,b:y||0,none:y==null,d:d,e:x.l.dir?d*x.l.dir:d,p:pc,on:t.low?Math.abs(d)>=t.d||Math.abs(d)>=t.low&&Math.abs(pc)>=t.p:Math.abs(d)>=t.d&&Math.abs(pc)>=t.p})});
      if(!all.length)return null;var hit=all.filter(function(x){return x.on}).sort(function(p1,p2){return Math.abs(p2.e)-Math.abs(p1.e)}),un=hit.filter(function(x){return x.l.dir&&x.e<0}),fv=hit.filter(function(x){return x.l.dir&&x.e>0}),draw=(hit.length?hit:all.slice().sort(function(p1,p2){return Math.abs(p2.e)-Math.abs(p1.e)}).slice(0,3)).slice(0,8),fz=c.plan?c.word:c.base.label,over=t.low?M(t.d)+", or 5% where that is over "+M(t.low)+",":t.p+"% and "+M(t.d);
      function say(x){return low(x.l.name)+(x.un?" in "+x.un:"")+", "+M(Math.abs(x.d))+" "+(c.plan?x.d>0?"above ":"below ":x.d>0?"higher than ":"lower than ")+fz+(fu(x.d,x.l.dir)?" ("+fu(x.d,x.l.dir)+")":"")}
      var netA=all.reduce(function(s,x){return s+(x.l.dir?x.e:0)},0),netH=hit.reduce(function(s,x){return s+(x.l.dir?x.e:0)},0),byG={};all.forEach(function(x){if(x.l.dir&&x.un){var k=x.l.name;(byG[k]=byG[k]||{p:0,n:0});if(x.e>0)byG[k].p+=x.e;else byG[k].n-=x.e}});
      var hid=Object.keys(byG).map(function(k){return {k:k,m:Math.min(byG[k].p,byG[k].n),z:byG[k]}}).filter(function(z){return z.m>=t.d}).sort(function(p1,p2){return p2.m-p1.m})[0];
      var why=hit.length===1?"It is "+say(hit[0])+".":hit.length?(fv.length||un.length?(un.length&&fv.length?un.length+(un.length===1?" is":" are")+" unfavorable and "+fv.length+(fv.length===1?" is":" are")+" favorable. ":"All are "+(un.length?"unfavorable":"favorable")+". "):"")+"The largest is "+say(hit[0])+(hit[1]?". The next is "+say(hit[1]):"")+".":"The three largest are drawn for reference.",so=[],nw=[];if(hit.length&&!flat(netA)&&fv.length+un.length)so.push("Together the flagged lines are "+SM(netH)+" of the "+SM(netA)+" effect on "+low(gname(X,X.H))+".");
      if(hid)so.push(cap(low(hid.k))+" includes "+M(hid.z.p)+" of favorable and "+M(hid.z.n)+" of unfavorable variances by "+X.lay.noun[1]+".");
      if(hit.length)nw.push(askFor((un.length?un:hit).filter(function(x){return !(X.lay.mix&&x.l.group==="nii")}).map(function(x){return {label:x.l.name,g:x.l.group,c:x.c}})));var rd=reading([why],so,nw,"What");
      return {take:takeFlux(X,hit,all,netA,netH,c,draw.length),fig:String(hit.length),figCap:"of "+count(all.length,"line")+" over the threshold",head:hit.length?"*"+count(hit.length,"line")+"* of "+all.length+" differed from "+fz+" by more than "+over+" "+c.when+".":"*No line* differed from "+fz+" by more than "+over+" "+c.when+".",
        deck:rd.deck,read:rd.read,
        ledger:draw.slice(0,6).map(function(x){return [x.label,(isFinite(x.p)?P().signed(x.p,PCT,1):"no base")+(fu(x.d,x.l.dir)?", "+fu(x.d,x.l.dir):""),SM(x.d)]}),
        facts:[fact("flux.n","Lines over the threshold",hit.length,String(hit.length),{periods:[c.cur.label]}),fact("flux.all","Lines compared",all.length,String(all.length),{periods:[c.cur.label]}),fact("flux.t","Threshold",t.d,M(t.d)),fact("flux.p","Threshold percent",t.p,t.p+"%")].concat(hit.slice(0,8).map(function(x){return fact("flux."+x.label,x.label,x.d,M(Math.abs(x.d)),{periods:[c.cur.label],dir:x.d>0?1:-1})})),
        sum:{period:c.cur.label,compared_with:fz,threshold:over,lines_over:hit.length,lines_compared:all.length,unfavorable:un.length,favorable:fv.length,largest:hit[0]?say(hit[0]):"none"},
        numbers:{values:[["Lines compared",String(all.length)],["Over the threshold",String(hit.length)],["Unfavorable",String(un.length)],["Favorable",String(fv.length)]],table:{head:["Line"].concat(byU?[cap(X.lay.noun[1])]:[],[cap(c.cur.label),cap(c.base.label),"Variance","%","Reading"]),rows:sg9?segRows(X,c):(hit.length?hit:draw).slice(0,60).map(function(x){return [x.l.name].concat(byU?[x.un]:[],[cM(x.c),x.none?"none":cM(x.b),cS(x.d),isFinite(x.p)?cPc(x.p):"n/m",fuCell(x.d,x.l.dir)])})},period:c.cur.label,comparison:"Against "+fz+(t.low?", lines past "+M(t.d)+", or past 5% and "+M(t.low):", lines past both "+t.p+"% and "+M(t.d))},
        ch:{type:"col",labels:draw.map(function(x){return x.label}),values:draw.map(function(x){return x.e}),fmt:{t:"currency",sym:"$"}},
        plate:Object.assign({ring:hit.length?0:null},noted(hit.length&&!hit[0].none?underLine(X,{label:hit[0].l.name,line:hit[0].l,g:hit[0].l.group,c:hit[0].c,b:hit[0].b},c,hit[0].u==null?null:[hit[0].u]):null,!hit.length?"":noteOf([hit[0].none?"no "+(c.plan?c.word+" for this line":"base to compare"):!isFinite(hit[0].p)?"":hit[0].b>0&&hit[0].c/hit[0].b>=2?P().show(hit[0].c/hit[0].b,{t:"number"},1)+" times "+fz:P().show(Math.abs(hit[0].p),PCT,Math.abs(hit[0].p)<10?1:0)+(hit[0].d>0?" above ":" below ")+fz,hit.length>1?"the largest of "+hit.length:""])),{items:draw.map(function(x){return x.un?{label:x.l.name,sub:x.un,d:x.e}:{label:x.label,d:x.e}}),fmt:MONEY})}},
    chart:function(s){return s.ch},numbers:{formula:"A line is listed when its variance passes the threshold chosen on the page"},
    why:{reason:"Two thresholds together keep out small lines with large percentages and large lines with small ones.",alternative:"Either threshold alone lists many more lines.",limit:"The thresholds are set from the size of the file. Use your own policy where it differs.",invalid:"Subtotals are left out so that a variance is not listed twice."},pin:"Which flagged lines now have an explanation?"});
}
function some9(x){return x!=null}
/* ---- trend, with the budget and forecast behind it ---- */
function closed(X){var o=[];for(var i=0;i<=X.last;i++)if(full(X,"A","m",[i]))o.push(i);return o}
function runOf(X){/* the unbroken run of closed periods that ends at the latest */var o=[X.last],i=X.last;while(true){var j=X.kind==="year"?back(X,i,12):back(X,i,stepOf(X));if(j<0||!full(X,"A","m",[j]))break;o.unshift(j);i=j}return o}
function pageTrend(X){
  if(X.kind==="none"||X.noActual)return null;var run=runOf(X);if(run.length<4)return null;var ms=measures(X),pw=X.kind==="quarter"?"quarter":X.kind==="year"?"year":"month",win=run.slice(-13);
  var fut=[],k=X.last+1;while(k<X.periods.length&&fut.length<6&&(full(X,"B","m",[k])||full(X,"F","m",[k]))){fut.push(k);k++}
  return page(X,{id:"bank|trend",kind:"trend",title:"Trend",topic:"The trend in "+low(gname(X,X.H)),q:"Which way is it heading?",score:86,plate:"track",stock:"green",
    controls:[controlOf("measure","Measure",ms.map(function(g){return {id:g,label:gname(X,g)}}))],
    state:function(g){var nm=gname(X,g),dir=GDIR[g],V=function(sc,i){return full(X,sc,"m",[i])?gval(X,g,sel(sc,"m",[i])):null},all=win.concat(fut),a=all.map(function(i){return i<=X.last?V("A",i):null}),b=all.map(function(i){return V("B",i)}),f=all.map(function(i){return i>X.last||!X.fIsA?V("F",i):null}),v=run.map(function(i){return V("A",i)}).filter(function(x){return x!=null}),n=v.length;if(n<4)return null;
      if(X.fIsA&&f.some(function(x){return x!=null})){var li=win.length-1;f[li]=a[li]}
      function mean(z){return z.reduce(function(s,x){return s+x},0)/z.length}
      var k3=n>=6?3:2,r=mean(v.slice(-k3)),p=mean(v.slice(-2*k3,-k3)),d=r-p,pc=pctOf(d,p),st=1;while(st<n&&(v[n-st]-v[n-st-1])*(v[n-1]-v[n-2])>0)st++;st--;
      var hiI=0,loI=0,wv=win.map(function(i){return V("A",i)});wv.forEach(function(x,i){if(x>wv[hiI])hiI=i;if(x<wv[loI])loI=i});var yi=X.kind==="year"?-1:back(X,X.last,12),yv=yi>=0?V("A",yi):null,la=v[n-1];
      var w=fu(d,dir),num3=k3===3?"three":"two",hd=nm+" averaged *"+M(r)+"* a "+pw+" over the last "+num3+", "+(flat(d)?"the same as":(d>0?"up ":"down ")+M(Math.abs(d))+(pc!=null&&Math.abs(pc)<1000?" ("+P().signed(pc,PCT,1)+")":"")+" from")+" the "+num3+" before.";
      var dk=[];if(st>=2)dk.push("It has "+(la>v[n-2]?"risen":"fallen")+" "+st+" "+pw+"s in a row.");dk.push("The latest "+pw+", "+X.periods[X.last].label+", was "+M(la)+(yv!=null?", "+(flat(la-yv)?"level with":(la>yv?"up ":"down ")+M(Math.abs(la-yv))+" from")+" "+X.periods[yi].label:"")+".");
      dk.push("Over the last "+win.length+" closed "+pw+"s, the high was "+M(wv[hiI])+" in "+X.periods[win[hiI]].label+" and the low "+M(wv[loI])+" in "+X.periods[win[loI]].label+".");var so=[],nw=[];if(w&&!flat(d))so.push("The recent direction is "+w+".");if(b[win.length-1]!=null&&!flat(la-b[win.length-1])&&w){var vb=(la-b[win.length-1])*dir>0;so.push("The latest "+pw+" is "+M(Math.abs(la-b[win.length-1]))+(vb?" ahead of":" behind")+" budget"+(vb!==(w==="favorable")?", although the recent trend is "+w+".":"."))}
      if(yv!=null&&dir&&!flat(la-yv)&&!flat(d)&&(la-yv)*d<0)so.push("The recent change is in the opposite direction from the year-over-year change.");
      if(n>=6&&Math.abs(wv[hiI]-la)>0){var av=mean(wv.filter(function(x){return x!=null})),od=[hiI,loI].sort(function(p1,p2){return Math.abs(wv[p2]-av)-Math.abs(wv[p1]-av)})[0];if(Math.abs(wv[od]-av)>.15*Math.abs(av))nw.push("Check "+X.periods[win[od]].label+" for a one-time item before using it as a run rate.")}
      var rd=reading(dk,so,nw,"What");
      var per=[X.periods[X.last].label],sk=streak(X,g,"B"),bl=b[win.length-1],plain9=dir&&sk.n>=3?cap(ordinal(sk.n))+" "+pw+" in a row "+(sk.side>0?"favorable":"unfavorable")+" to budget":st>=3?(la>v[n-2]?"Up ":"Down ")+st+" "+pw+"s in a row":bl!=null&&!flat(la-bl)?M(Math.abs(la-bl))+" "+(w?fu(la-bl,dir)+" to":la>bl?"above":"below")+" budget":yv!=null&&!flat(la-yv)?(la>yv?"Up ":"Down ")+M(Math.abs(la-yv))+" from a year earlier":la===wv[hiI]?"The highest of "+win.length+" "+pw+"s":la===wv[loI]?"The lowest of "+win.length+" "+pw+"s":"",pv9=X.kind==="none"?-1:X.kind==="year"?back(X,X.last,12):back(X,X.last,stepOf(X)),k9=pv9<0?null:compare(X,"PM","m")||{cur:sel("A","m",[X.last],X.periods[X.last].label),base:sel("A","m",[pv9],X.periods[pv9].label),basis:"PM",hor:"m"},note=noted(k9?underGroup(X,g,Object.assign({},k9,{tail:" since "+k9.base.label})):null,plain9);
      return {take:takeRun(wv,{S:M,D:function(x){return M(Math.abs(x))},G:SM,same:flat,lab:function(i){return X.periods[win[i]].label},pw:pw,nm:nm}),fig:M(r),figCap:"average of the last "+num3+" "+pw+"s",head:hd,deck:rd.deck,read:rd.read,ledger:[["Latest",X.periods[X.last].label,M(la)],["Last "+num3+" "+pw+"s","average",M(r)],["The "+num3+" before","average",M(p)]].concat(yv!=null?[["A year earlier",X.periods[yi].label,M(yv)]]:[],b[win.length-1]!=null?[["Budget",X.periods[X.last].label,M(b[win.length-1])]]:[]),
        facts:[fact("tr.r","Recent average",r,M(r)),fact("tr.p","Earlier average",p,M(p)),fact("tr.d","Change",d,M(Math.abs(d)),{dir:d>0?1:-1}),fact("tr.l","Latest",la,M(la),{periods:per}),fact("tr.h","High",wv[hiI],M(wv[hiI]),{periods:[X.periods[win[hiI]].label]}),fact("tr.lo","Low",wv[loI],M(wv[loI]),{periods:[X.periods[win[loI]].label]})].concat(pc!=null?[fact("tr.pc","Change percent",pc,P().show(Math.abs(pc),PCT,1),{dir:d>0?1:-1})]:[],yv!=null?[fact("tr.y","A year earlier",yv,M(yv),{periods:[X.periods[yi].label]}),fact("tr.yd","Change from a year earlier",la-yv,M(Math.abs(la-yv)),{dir:la>yv?1:-1})]:[]),
        sum:{measure:nm,latest_period:X.periods[X.last].label,latest:M(la),recent_average:M(r),earlier_average:M(p),change:SM(d),reading:w||"flat",in_a_row:st},
        numbers:{values:[["Latest",M(la)],["Recent average",M(r)],["Earlier average",M(p)]],table:{head:[cap(pw),"Actual","Budget","Forecast"],rows:all.map(function(i,j){return [X.periods[i].label,a[j]==null?"":cM(a[j]),b[j]==null?"":cM(b[j]),f[j]==null?"":cM(f[j])]})},period:X.periods[win[0]].label+" to "+X.periods[X.last].label,comparison:"Average of the last "+num3+" "+pw+"s against the "+num3+" before"},
        ch:{type:"line",labels:win.map(function(i){return X.periods[i].label}),values:wv,hi:win.length-1,fmt:{t:"currency",sym:"$"},zero:false},
        topic:"The trend in "+low(nm),plate:{note:note.note,under:note.under,good:dir||0,labels:all.map(function(i){return X.periods[i].short}),ends:[X.periods[all[0]].label,X.periods[all[all.length-1]].label],a:a,b:b,f:f,fmt:MONEY,names:{a:"Actual",b:"Budget",f:"Forecast"}}}},
    chart:function(s){return s.ch},numbers:{formula:"Average of recent closed "+pw+"s, less the average of the same number before them",caveat:""},
    why:{reason:"An average of a few closes is steadier than one "+pw+" against the last.",alternative:"The year-over-year change is on the period page.",limit:"Averages smooth one-time items; they do not remove them.",invalid:"Open "+pw+"s are drawn from budget and forecast only."},pin:"Has the recent direction continued?"});
}
/* ---- the history: one line at a time over every quarter the workbook sets side by side (filing.js, lay.past) ---- */
var HIST={earn:{title:"Earnings by quarter",topic:"The earnings trend",q:"Where are earnings heading?",rows:[["core","Core PPNR","core pre-provision net revenue",1],["nii","Net interest income","",1],["fee","Non-interest revenue","",1],["eff","Expense ratio","expense before merger costs, as a share of revenue,",-1],["ni","Net income to common","net income to common shareholders",1]]},
  margin:{title:"Margin by quarter",topic:"The margin trend",q:"Is the margin stable?",rows:[["nim","Net interest margin","",1],["ly","Loan yield","",1],["cib","Interest-bearing deposit cost","the cost of interest-bearing deposits",-1],["cd","Total deposit cost","the cost of total deposits",-1]]},
  growth:{title:"Balances by quarter",topic:"The loan and deposit trend",q:"Are loans and deposits growing?",rows:[["loans","Loans","",0],["deps","Deposits","total deposits",0],["ltd","Loans to deposits","the ratio of loans to deposits",0]]},
  credit:{title:"Credit by quarter",topic:"The credit trend",q:"Is credit quality stable?",rows:[["nco","Net charge-offs","net charge-offs to average loans",-1],["npl","Non-performing loans","non-performing loans as a share of loans",-1],["acl","Allowance","the allowance as a share of loans",0]]}};
function pageHistory(X,id){
  var H=X.lay.past,D=HIST[id];if(!H)return null;var P9=H.per,n=P9.length,rs=D.rows.filter(function(z){return H.rows[z[0]]});if(!rs.length)return null;
  /* where combined quarters end and reported ones begin */
  var cut=0;P9.forEach(function(p,i){if(i&&P9[i-1].pf&&!p.pf)cut=i});var lab=function(i){return P9[i].label},ev=H.merger?"merger":"change of basis";
  return page(X,{id:"bank|"+id,kind:"trend",title:D.title,topic:D.topic,q:D.q,score:80,plate:"track",stock:"green",controls:[controlOf("measure","Measure",rs.map(function(z){return {id:z[0],label:z[1]}}))],
    state:function(g){var z=rs.filter(function(x){return x[0]===g})[0],isR=!/^(?:core|ni|nii|fee|nie|loans|deps)$/.test(g),v=H.rows[g].v.map(function(x){return isR?Math.round(x*100)/100:x}),dir=z[3],nm=z[2]||low(z[1]),many=!/^(?:the|expense) /.test(nm)&&/s$/.test(nm.replace(/ (?:to|as) .*$/,"")),la=v[n-1],pr=v[n-2],
        S9=isR?rate:M,DF=function(d){return isR?bps(d):M(Math.abs(d))},same=function(d){return isR?Math.round(d*100)===0:flat(d)},SG=function(d){return isR?sbps(d):SM(d)},pc=function(d,b){return isR?"":" ("+pt(d,b)+")"};
      var d=la-v[0],hi=0,lo=0,up=0,dn=0,run=1;v.forEach(function(x,i){if(x>=v[hi])hi=i;if(x<=v[lo])lo=i;if(i&&!same(x-v[i-1])){if(x>v[i-1])up++;else dn++}});while(run<n&&!same(v[n-run]-v[n-run-1])&&(v[n-run]-v[n-run-1])*(la-pr)>0)run++;run--;
      var hd=cap(nm)+(same(d)?" "+(many?"were":"was")+" *"+S9(la)+"* in "+lab(n-1)+", level with "+lab(0)+".":" "+(d>0?"rose":"fell")+" from "+S9(v[0])+" in "+lab(0)+" to *"+S9(la)+"* in "+lab(n-1)+(isR?", "+(d>0?"up ":"down ")+bps(d):pc(d,v[0]))+".");
      var w=[],so=[],nw=[],it=many?"They":"It",has=many?"have":"has";
      w.push(it+" "+(same(la-pr)?(many?"were":"was")+" level with "+lab(n-2)+".":(la>pr?"rose ":"fell ")+DF(la-pr)+" in the latest quarter"+(run>1?", the "+ordinal(run)+" "+(la>pr?"rise":"fall")+" in a row":"")+"."));
      if(hi!==n-1||lo!==0)w.push("The high was "+S9(v[hi])+" in "+lab(hi)+" and the low "+S9(v[lo])+" in "+lab(lo)+".");
      if(cut){var a=v[cut]-v[cut-1],b=la-v[cut];so.push(same(a)?"The first quarter after the "+ev+", "+lab(cut)+", was level with "+lab(cut-1)+" combined.":"The first quarter after the "+ev+", "+lab(cut)+", was "+DF(a)+" "+(a>0?"above ":"below ")+lab(cut-1)+" combined.");if(cut<n-1)so.push(same(b)?"There has been no change since.":"Since then "+(many?"they ":"it ")+has+" "+(b>0?"risen ":"fallen ")+DF(b)+(dir?", which is "+(b*dir>0?"favorable":"unfavorable"):"")+".")}
      else if(dir&&!same(d))so.push("Over the whole period the change is "+(d*dir>0?"favorable":"unfavorable")+".");
      if(!isR&&g!=="loans"&&g!=="deps"){var av=v.reduce(function(s,x){return s+x},0)/n,od=v.map(function(x,i){return i}).sort(function(p,q9){return Math.abs(v[q9]-av)-Math.abs(v[p]-av)})[0];if(od!==n-1&&od!==0&&Math.abs(v[od]-av)>.25*av)nw.push("Check "+lab(od)+" for one-time items before using it as a run rate.")}
      if(cut)nw.push("Quarters before "+lab(cut)+" add the two banks without purchase accounting, so the change into "+lab(cut)+" is not like for like.");
      var rd=reading(w,so,nw,"What"),b9=cut?la-v[cut]:0,note=noted(same(la-pr)?null:underPast(X,g,H,la-pr),same(v[hi]-v[lo])?"":hi===n-1?"The highest of "+n+" quarters":lo===n-1?"The lowest of "+n+" quarters":cut&&cut<n-1&&!same(b9)?(b9>0?"Up ":"Down ")+DF(b9)+" since "+lab(cut):!same(d)?(d>0?"Up ":"Down ")+DF(d)+" since "+lab(0):"");
      return {take:takeRun(v,{S:S9,D:DF,G:SG,same:same,lab:lab,pw:"quarter",nm:z[1],cut:cut,ev:ev,unit:isR}),topic:z[1],fig:S9(la),figCap:lab(n-1)+(same(la-pr)?", level on the quarter":", "+SG(la-pr)+" on the quarter"),head:hd,deck:rd.deck,read:rd.read,ledger:[["Latest",lab(n-1),S9(la)],["Change on the quarter","from "+lab(n-2),same(la-pr)?"level":SG(la-pr)]].concat(cut&&cut<n-1?[["Since the "+ev,"from "+lab(cut),same(b9)?"level":SG(b9)]]:[],n>4?[["A year earlier",lab(n-5)+(P9[n-5].pf?" combined":""),S9(v[n-5])]]:[],[["Start of the run",lab(0)+(P9[0].pf?" combined":""),S9(v[0])]]),
        facts:[fact("h.l","Latest",la,S9(la),{periods:[lab(n-1)]}),fact("h.f","First",v[0],S9(v[0]),{periods:[lab(0)]}),fact("h.d","Change",d,DF(d),{dir:d>0?1:-1}),fact("h.q","Change on the quarter",la-pr,DF(la-pr),{dir:la>pr?1:-1}),fact("h.h","High",v[hi],S9(v[hi]),{periods:[lab(hi)]}),fact("h.o","Low",v[lo],S9(v[lo]),{periods:[lab(lo)]})].concat(cut?[fact("h.c","Step after the "+ev,v[cut]-v[cut-1],DF(v[cut]-v[cut-1])),fact("h.s","Since the "+ev,b9,DF(b9))]:[]),
        sum:{measure:z[1],latest_period:lab(n-1),latest:S9(la),first:S9(v[0])+" in "+lab(0),change:SG(d)},
        numbers:{values:[["Latest",S9(la)],["High",S9(v[hi])],["Low",S9(v[lo])]],table:{head:["Quarter",z[1],"Change","Basis"],rows:v.map(function(x,i){return [lab(i),isR?cR(x):cM(x),!i?"":isR?cB(x-v[i-1]):cS(x-v[i-1]),P9[i].pf?"Both banks combined":"As reported"]})},period:lab(0)+" to "+lab(n-1),comparison:"Each quarter against the one before",formula:cap(H.rows[g].name)+", as set out on the "+q(H.tab)+" tab"},
        ch:{type:"line",labels:P9.map(function(p){return p.label}),values:v,hi:n-1,fmt:isR?{t:"percent",dp:2}:{t:"currency",sym:"$"},zero:false},
        plate:{note:note.note,under:note.under,vals:true,mark:cut?{at:cut-.5,text:H.merger?"Merger":"New basis"}:null,labels:P9.map(function(p){return p.q+"Q"+String(p.y).slice(2)}),a:v,fmt:isR?PCT:MONEY,dp:isR?2:undefined,names:{a:z[1]}}}},
    chart:function(s){return s.ch},numbers:{formula:"Each quarter as the workbook sets it out"},
    why:{reason:"Several quarters in a row show whether a move is a trend or a single quarter.",alternative:"The variance pages compare two periods line by line.",limit:cut?"Quarters to "+lab(cut-1)+" are the two banks added together, before purchase accounting. From "+lab(cut)+" they are as reported.":"It shows the direction, not the cause.",invalid:"Quarters on different bases are never averaged together."},pin:"Did the direction continue this quarter?"});
}
/* ---- month by month against budget ---- */
function pageTracking(X){
  if(X.kind==="none"||X.kind==="year"||X.noActual)return null;var ps=ytdOf(X,X.last).filter(function(i){return full(X,"A","m",[i])&&full(X,"B","m",[i])}),pw=X.kind==="quarter"?"quarter":"month";if(ps.length<3)return null;var ms=measures(X).slice(0,4),yr=X.periods[X.last].y;
  return page(X,{id:"bank|tracking",kind:"tracking",title:"Budget tracking",topic:"Tracking against budget",q:"How often have we met budget this year?",score:84,plate:"bars",stock:"brown",controls:[controlOf("measure","Measure",ms.map(function(g){return {id:g,label:gname(X,g)}}))],
    state:function(g){var nm=gname(X,g),dir=GDIR[g]||1,rows=ps.map(function(i){var a=gval(X,g,sel("A","m",[i])),b=gval(X,g,sel("B","m",[i]));return a==null||b==null?null:{i:i,a:a,b:b,v:(a-b)*dir}}).filter(Boolean);if(rows.length<3)return null;
      var ok=rows.filter(function(r){return r.v>=0||flat(r.v)}).length,cum=0;rows.forEach(function(r){cum+=r.v;r.cum=cum});var worst=rows.slice().sort(function(a,b){return a.v-b.v})[0],best=rows.slice().sort(function(a,b){return b.v-a.v})[0],l3=rows.slice(-3).reduce(function(s,r){return s+r.v},0),w=flat(cum)?"in line with":cum>0?"favorable to":"unfavorable to",lab=function(i){return X.periods[i].label},better=GDIR[g]===0?"at or above":"at or better than";
      var why="Year to date it is "+M(Math.abs(cum))+" "+w+" budget, and the last three "+pw+"s together were "+M(Math.abs(l3))+" "+(l3>=0?"favorable":"unfavorable")+"."+(worst.v<0?" The largest miss was "+lab(worst.i)+", "+M(Math.abs(worst.v))+" unfavorable.":" No "+pw+" missed."),so=[],nw=[],sk=streak(X,g,"B"),ex=worst.v<0&&cum<0&&worst.v/cum;
      if(sk.n>=3)so.push("The latest "+sk.n+" "+pw+"s in a row were "+(sk.side>0?"ahead of ":"behind ")+"budget"+(sk.side<0?".":"."));else if(ex>=.6)so.push(lab(worst.i)+(ex>1.005?" alone is more than the whole shortfall":" alone is "+Math.round(100*ex)+"% of the shortfall")+".");
      if(cum*l3<0&&!flat(cum)&&!flat(l3))so.push("The last three "+pw+"s were "+(l3>0?"favorable":"unfavorable")+", the opposite of the year to date.");
      var nd=GDIR[g]?needed(X,g):null;if(nd)nw.push("The full-year budget now "+(GDIR[g]<0?"allows ":"needs ")+M(nd.v)+(nd.n===1?" in "+nd.last:" in each of the remaining "+nd.n+" "+pw+"s")+", against "+M(nd.avg)+" on average so far.");
      if(worst.v<0&&cum<0)nw.push("Ask what was booked in "+lab(worst.i)+"; the file does not say.");var rg9=worst.v<0?worst:best,tn9=noted(underGroup(X,g,{cur:sel("A","m",[rg9.i]),base:sel("B","m",[rg9.i]),basis:"B",hor:"m",plan:true}),worst.v>=0?"No "+pw+" missed; this was the best":worst.i===X.last&&sk.n>=3&&sk.side<0?"The latest, and the "+ordinal(sk.n)+" miss in a row":cum<0?noteOf([shareOf(worst.v,cum,"year's shortfall")]):"The worst "+pw+", yet the year is still ahead");var rd=reading([why],so,nw,"What");
      return {take:GDIR[g]===0?"":takeTrack(rows,cum,worst,lab,pw),fig:ok+" of "+rows.length,figCap:pw+"s "+better+" budget",head:nm+" was "+better+" budget in *"+(ok?ok===rows.length?"all ":ok+" of ":"none of ")+rows.length+" "+pw+"s*"+(yr?" in "+yr:"")+".",
        deck:rd.deck,read:rd.read,
        topic:low(nm)==="net income"?"Net income against budget":nm+" against budget",ledger:[["Year to date","cumulative, + is "+(GDIR[g]?"favorable":"above"),SM(cum)],["Last three "+pw+"s","together, + is "+(GDIR[g]?"favorable":"above"),SM(l3)],["Best "+pw,lab(best.i),SM(best.v)],["Weakest "+pw,lab(worst.i),SM(worst.v)]],
        facts:[fact("tk.ok",cap(pw)+"s at or better",ok,String(ok)),fact("tk.c","Year-to-date variance",cum,M(Math.abs(cum))),fact("tk.3","Last three",l3,M(Math.abs(l3))),fact("tk.w","Largest miss",worst.v,M(Math.abs(worst.v)),{periods:[lab(worst.i)]}),fact("tk.b","Best",best.v,M(Math.abs(best.v)),{periods:[lab(best.i)]})],
        sum:{measure:nm,periods_at_or_better_than_budget:ok+" of "+rows.length,ytd_variance:SM(cum)+(cum>=0?" favorable":" unfavorable"),last_three:SM(l3),largest_miss:lab(worst.i)+" "+SM(worst.v)},
        numbers:{values:[["At or better than budget",ok+" of "+rows.length],["Year-to-date variance",SM(cum)]],table:{head:[cap(pw),"Actual","Budget","Variance (favorable +)","Cumulative"],rows:rows.map(function(r){return [lab(r.i),cM(r.a),cM(r.b),cS(r.v),cS(r.cum)]})},period:lab(rows[0].i)+" to "+lab(X.last),comparison:"Actual against budget, each "+pw},
        ch:{type:"col",labels:rows.map(function(r){return X.periods[r.i].short}),values:rows.map(function(r){return r.v}),fmt:{t:"currency",sym:"$"}},plate:{labels:rows.map(function(r){return X.periods[r.i].short}),values:rows.map(function(r){return r.v}),hi:[],signed:true,note:tn9.note,under:tn9.under,ring:rows.indexOf(worst.v<0?worst:best),fmt:MONEY}}},
    chart:function(s){return s.ch},numbers:{formula:"Actual less budget each "+pw+", with expense and provision turned over so that a favorable variance is positive"},
    why:{reason:"A year-to-date variance can come from one "+pw+" or from several; this page shows which.",alternative:"The line detail for one "+pw+" is on the budget page.",limit:"It depends on how the budget was spread across the year.",invalid:"Open "+pw+"s are left out."},pin:"Did the last three "+pw+"s continue in the same direction?"});
}
/* ---- where the year lands ---- */
function pageOutlook(X){
  if(X.noActual)return null;var g=X.H,nm=gname(X,g),dir=GDIR[g],L1=X.last,p=X.periods[L1],st=stepOf(X),pw=X.kind==="quarter"?"quarter":"month",opts=[],ytd=null,rest=[],yr=[],B=null,bi=null;
  if(X.kind==="month"||X.kind==="quarter"){for(var m=st;m<=12;m+=st){var i=idx(X,p.y,m);yr.push(i);if(m>p.m)rest.push(i)}var y=ytdOf(X,L1);if(full(X,"A","m",y))ytd=gval(X,g,sel("A","m",y))}
  if(ytd==null&&full(X,"A","ytd",[L1]))ytd=gval(X,g,sel("A","ytd",[L1]));
  if(yr.length&&full(X,"B","m",yr))B=gval(X,g,sel("B","m",yr)),bi="m";else if(full(X,"B","fy",[L1]))B=gval(X,g,sel("B","fy",[L1])),bi="fy";
  if(B==null||ytd==null)return null;var left=rest.length;if(yr.length&&!left)return null;var next=left&&rest[0]>=0?X.periods[rest[0]].label:"the last "+pw;
  var fut=function(sc){return left&&full(X,sc,"m",rest)?rest.map(function(i){return gval(X,g,sel(sc,"m",[i]))}):null},fF=fut("F"),fB=fut("B"),run=X.kind==="none"?[]:runOf(X).slice(-3),avg=run.length>=3?run.reduce(function(s,i){return s+gval(X,g,sel("A","m",[i]))},0)/run.length:null;
  var ffy=full(X,"F","fy",[L1])?gval(X,g,sel("F","fy",[L1])):null;
  if(fF)opts.push({id:"f",label:"Forecast",v:fF,say:"the forecast"});else if(ffy!=null)opts.push({id:"f",label:"Forecast",land:ffy,say:"the forecast"});
  if(fB)opts.push({id:"b",label:"Budget",v:fB,say:"the budget"});
  if(avg!=null&&left)opts.push({id:"r",label:"Recent run rate",v:rest.map(function(){return avg}),say:"the average of the last three "+pw+"s"});
  opts=opts.filter(function(o){return o.land!=null||o.v.every(function(x){return x!=null})});if(!opts.length)return null;var fyl=p.y?"full-year "+p.y:"full year";
  return page(X,{id:"bank|outlook",kind:"outlook",title:"Full-year outlook",topic:"Where the year lands",q:"Where does the full year land against budget?",score:80,plate:bi==="m"&&left&&opts.every(function(o){return o.v})?"track":"signed",stock:"burgundy",
    controls:[controlOf("rest","Rest of the year at",opts.map(function(o){return {id:o.id,label:o.label}}))],
    state:function(id){var o=opts.filter(function(x){return x.id===id})[0],land=o.land!=null?o.land:ytd+o.v.reduce(function(s,x){return s+x},0),d=land-B,w=fu(d,dir),need=left?(B-ytd)/left:null,pl;
      if(bi==="m"&&left&&opts.every(function(z){return z.v})){var c=0,A=[],F=[],sd=dir||1;yr.forEach(function(i,k){var bb=gval(X,g,sel("B","m",[i]))||0;if(i<=L1){c+=((gval(X,g,sel("A","m",[i]))||0)-bb)*sd;A.push(c);F.push(i===L1?c:null)}else{c+=(o.v[rest.indexOf(i)]-bb)*sd;A.push(null);F.push(c)}});pl={labels:yr.map(function(i){return X.periods[i].short}),ends:[X.periods[yr[0]].label,X.periods[yr[yr.length-1]].label],a:A,b:[],f:F,fmt:MONEY,sign:true,good:1,floor0:true,zeroName:"budget",names:{a:"Variance to date",f:"Projected"}}}
      else{var yb=full(X,"B","ytd",[L1])?gval(X,g,sel("B","ytd",[L1])):null;pl={items:yb!=null?[{label:"Variance to date",d:ytd-yb},{label:"Implied for the rest of the year",d:d-(ytd-yb)}]:[{label:"Full-year variance",d:d}],from:{label:"Full-year budget",value:B},to:{label:"Projected",value:land},fmt:MONEY}}
      var led=[["Actual to date",ytdLabel(X,L1),M(ytd)],["Rest of the year",o.land!=null?"implied by the forecast":count(left,pw)+" at "+o.say,M(land-ytd)],["Projected full year","",M(land)],["Full-year budget","",M(B)]];if(need!=null)led.push([(dir<0?"Most allowed ":"Needed ")+(left===1?"in "+next:"each remaining "+pw),"to meet budget",M(need)]);if(avg!=null)led.push(["Last three "+pw+"s","average",M(avg)]);
      var why=need!=null?"To meet the budget, "+(left===1?next+(dir<0?" must come in at or below ":" needs "):"the remaining "+left+" "+pw+"s "+(dir<0?"must average no more than ":"need to average "))+M(need)+(avg!=null?", against "+M(avg)+" a "+pw+" over the last three":"")+".":"",so=[],ls=opts.map(function(z){return (z.land!=null?z.land:ytd+z.v.reduce(function(q0,x){return q0+x},0))-B}),nw=[];
      if(dir&&opts.length>1){var bad=ls.filter(function(x){return x*dir<0&&!flat(x)}).length,mn9=ls.map(Math.abs).sort(function(p1,p2){return p1-p2});if(bad===ls.length||bad===0&&ls.every(function(x){return !flat(x)}))so.push((ls.length===2?"Both":"All "+["","","","three"][ls.length])+" assumptions for the rest of the year finish "+(bad?"unfavorable":"favorable")+" to budget, by "+M(mn9[0])+(M(mn9[0])===M(mn9[mn9.length-1])?"":" to "+M(mn9[mn9.length-1]))+".");else so.push("The full year could finish above or below budget, depending on the assumption for the rest of the year.")}
      if(need!=null&&dir&&X.kind!=="none"){var past=ytdOf(X,L1).filter(function(i){return full(X,"A","m",[i])}).map(function(i){return gval(X,g,sel("A","m",[i]))}),best9=past.length?(dir>0?Math.max:Math.min).apply(null,past):null;if(best9!=null&&past.length>=3)so.push((need-best9)*dir>0?"No "+pw+" this year has reached "+M(need)+"; the best was "+M(best9)+".":"The best "+pw+" this year was "+M(best9)+", which meets that amount.")}
      if(dir&&d*dir<0)nw.push("Identify what will close the "+M(Math.abs(d))+" shortfall, or include the shortfall in the next forecast.");var rd=reading([why],so,nw,"What");
      pl.noteAt="f";if(pl.a&&dir)pl.note=flat(d)?"":d*dir>0?"Finishes ahead of budget":need!=null&&left===1?cap(next)+(dir<0?" can be no more than ":" would need ")+M(need)+" to close this":need!=null?"Closing this "+(dir<0?"allows ":"takes ")+M(need)+" a "+pw:"";
      else if(pl.items&&pl.items.length>1)pl.note=Math.abs(pl.items[0].d)>=Math.abs(pl.items[1].d)?"Already booked":"Still to come";
      var vd9=pl.a?pl.a.filter(function(x){return x!=null}).pop()*(dir||1):pl.items.length>1?pl.items[0].d:null,tk9=vd9==null||flat(vd9)||flat(d)?"":vd9*d<0?"The rest of the year would more than reverse the "+M(Math.abs(vd9))+" variance to date.":vd9/d>1.005?"The rest of the year would recover "+M(Math.abs(vd9-d))+" of the "+M(Math.abs(vd9))+" variance to date.":(vd9/d>.995?"All":pcOf(vd9,d))+" of the projected variance is already in the results to date.";if(dir&&vd9*dir>0)tk9=tk9.replace("would recover","would give up");
      return {take:tk9,kind:"scenario",fig:SM(d),figCap:(w?w+" to ":"against ")+"full-year budget",head:"With the rest of the year at "+o.say+", "+low(nm)+" finishes at "+M(land)+", "+(flat(d)?"*in line* with":"*"+M(Math.abs(d))+"* "+(w?w+" to":d>0?"above":"below"))+" the "+fyl+" budget.",
        deck:rd.deck,read:rd.read,ledger:led,
        facts:[fact("ol.l","Projected full year",land,M(land)),fact("ol.b","Full-year budget",B,M(B)),fact("ol.d","Variance",d,M(Math.abs(d)),{dir:d>0?1:-1}),fact("ol.y","Actual to date",ytd,M(ytd))].concat(need!=null?[fact("ol.n","Needed",need,M(need))]:[],avg!=null?[fact("ol.a","Recent average",avg,M(avg))]:[]),
        sum:{measure:nm,basis:"calculated, rest of the year at "+o.say,projected_full_year:M(land),full_year_budget:M(B),variance:SM(d),reading:w||"in line",actual_to_date:M(ytd)},
        numbers:{values:led.map(function(x){return [x[0],x[2]]}),table:{head:["Rest of the year at","Projected full year","Budget","Variance","Reading"],rows:opts.map(function(z){var l=z.land!=null?z.land:ytd+z.v.reduce(function(s,x){return s+x},0);return [z.label,cM(l),cM(B),cS(l-B),fuCell(l-B,dir)]})},period:p.y?"Full year "+p.y:"Full year",comparison:"Projected full year against the full-year budget",caveat:"A calculation from the choice above, not a prediction."},
        ch:bi==="m"&&pl.a?{type:"line",labels:pl.labels,values:pl.a.map(function(x,k){return x!=null?x:pl.f[k]}),hi:pl.a.filter(function(x){return x!=null}).length-1,fmt:{t:"currency",sym:"$"},zero:true}:{type:"col",labels:["Full-year budget","Projected"],values:[B,land],fmt:{t:"currency",sym:"$"}},plate:pl}},
    chart:function(s){return s.ch},numbers:{formula:"Actual to date plus the remaining "+pw+"s on the chosen basis",caveat:"The fiscal year is taken as January to December."},
    why:{reason:"It projects the full-year result from the variance to date.",alternative:"Each basis gives a different full-year result; all are in the table.",limit:"One-time items to date are included in the total and in the run rate.",invalid:"It is not a forecast made by this page."},pin:"Did the year move toward or away from budget?"});
}
/* ---- ratios ---- */
function daysIn(X,i){var p=X.periods[i];if(!p.y||X.kind==="none")return 0;if(X.kind==="year")return new Date(Date.UTC(p.y,1,29)).getUTCMonth()===1?366:365;var n=0;for(var m=p.m-stepOf(X)+1;m<=p.m;m++)n+=new Date(Date.UTC(p.y,m,0)).getUTCDate();return n}
function yearDays(y){return new Date(Date.UTC(y,1,29)).getUTCMonth()===1?366:365}
function earning(X){var c=X.lines.filter(function(l){return l.role==="ea"});return c.filter(function(l){return l.avg})[0]||c[0]||null}
function ratioSeries(X){
  var out=[],eff=X.lines.filter(function(l){return l.role==="eff"})[0],nim=X.lines.filter(function(l){return l.role==="nim"})[0],ea=earning(X);
  function fromLine(l){return function(sc,scope,ps){return ps.length>1||l.us.length>1&&l.us.filter(function(u){return keyed(X,l.i,u)}).length>1?null:lv(X,l,sel(sc,scope,ps))}}
  function one(l){return l.us.filter(function(u){return keyed(X,l.i,u)}).length<=1}
  if(nim&&one(nim))out.push({id:"nim",name:nim.name,dir:1,get:fromLine(nim),how:"As the file reports it"});
  else if(ea&&X.S.nii.has&&X.kind!=="none")out.push({id:"nim",name:"Net interest margin",dir:1,get:function(sc,scope,ps){if(ps.length>1||scope!=="m")return null;var n=gval(X,"nii",sel(sc,"m",ps)),a=lv(X,ea,sel(sc,"m",ps)),d=daysIn(X,ps[0]);return n==null||!a||!d?null:100*n/a*yearDays(X.periods[ps[0]].y)/d},how:"Net interest income over "+low(ea.name)+", annualized by actual days"});
  if(X.S.nie.has&&(X.S.rev.has||X.S.nii.has&&X.S.fee.has))out.push({id:"eff",name:"Efficiency ratio",dir:-1,get:function(sc,scope,ps){var e=gval(X,"nie",sel(sc,scope,ps)),r=gval(X,"rev",sel(sc,scope,ps));return e==null||!(r>0)?null:100*e/r},how:"Noninterest expense over total revenue"});
  else if(eff&&one(eff))out.push({id:"eff",name:eff.name,dir:-1,get:fromLine(eff),how:"As the file reports it"});
  X.lines.forEach(function(l){if(l.kind!=="rate"||l===nim||l===eff||out.length>=5||!one(l))return;out.push({id:"r"+l.i,name:l.name,dir:l.dir,get:fromLine(l),how:"As the file reports it"})});
  return out;
}
function pageRatio(X){
  if(X.noActual)return null;var L1=X.last,rs=X.ratios.filter(function(r){return r.get("A","m",[L1])!=null&&["B","F","PM","PY"].some(function(b){var c=compare(X,b,"m");return c&&r.get(c.base.sc,"m",c.base.ps)!=null})});if(!rs.length)return null;
  var run=X.kind==="none"?[L1]:runOf(X).slice(-13),pw=X.kind==="quarter"?"quarter":"month",line=run.length>=4;
  return page(X,{id:"bank|ratio",kind:"ratio",title:"Key ratios",topic:rs[0].name,q:"Are margin and efficiency improving?",score:78,plate:line?"track":"span",stock:"navy",controls:[controlOf("ratio","Ratio",rs.map(function(r){return {id:r.id,label:r.name}}))],
    state:function(id){var r=rs.filter(function(x){return x.id===id})[0],v=r.get("A","m",[L1]),cmp=["PM","PY","B","F"].map(function(b){var c=compare(X,b,"m"),y=c?r.get(c.base.sc,"m",c.base.ps):null;return y==null?null:{c:c,y:y,d:v-y,name:c.plan?c.word:c.base.label}}).filter(Boolean);if(!cmp.length)return null;
      var FU=function(d){return !r.dir||Math.round(d*100)===0?"":d*r.dir>0?"favorable":"unfavorable"},m=cmp.filter(function(x){return x.c.basis==="B"})[0]||cmp[0],o=cmp.filter(function(x){return x!==m}),say=function(x){return Math.round(x.d*100)===0?"level with "+x.name:bps(x.d)+" "+(x.d>0?"above ":"below ")+x.name+(FU(x.d)?" ("+FU(x.d)+")":"")},pl;
      if(line)pl={good:r.dir||0,labels:run.map(function(i){return X.periods[i].short}),ends:[X.periods[run[0]].label,X.periods[L1].label],a:run.map(function(i){return r.get("A","m",[i])}),b:run.map(function(i){return r.get("B","m",[i])}),f:X.fIsA?[]:run.map(function(i){return r.get("F","m",[i])}),fmt:PCT,dp:2,names:{a:"Actual",b:"Budget",f:"Forecast"}};
      else pl={items:[{label:"Actual",value:v}].concat(cmp.map(function(x){return {label:cap(x.name),value:x.y}})),fmt:PCT,dp:2};
      if(line){var sv9=pl.a.filter(function(x){return x!=null}),rd9=function(x){return Math.round(x*100)},hi9=Math.max.apply(null,sv9),lo9=Math.min.apply(null,sv9),py=cmp.filter(function(x){return x.c.basis==="PY"})[0],o9=sv9.slice(0,-1);
        pl.note=rd9(hi9)===rd9(lo9)?"":o9.every(function(x){return rd9(x)<rd9(v)})?"The highest of "+sv9.length+" "+pw+"s":o9.every(function(x){return rd9(x)>rd9(v)})?"The lowest of "+sv9.length+" "+pw+"s":py&&rd9(py.d)?bps(py.d)+(py.d>0?" higher":" lower")+" than a year earlier":rd9(m.d)?bps(m.d)+(m.d>0?" above ":" below ")+m.name:"";
        var u9=cmp.filter(function(x){return /^P[MY]$/.test(x.c.basis)&&rd9(x.d)})[0]||(rd9(m.d)?m:null);if(u9&&pl.note){pl.note=noted(underRatio(X,r,u9.c,u9.d),pl.note);pl.under=pl.note.under;pl.note=pl.note.note}}
      var yt=compare(X,"B","ytd"),yv=yt?r.get("A",yt.cur.scope,yt.cur.ps):null,yb=yt?r.get("B",yt.base.scope,yt.base.ps):null,led=[["Actual",X.periods[L1].label||"this period",rate(v)]].concat(cmp.map(function(x){return [cap(x.name),FU(x.d)||"level",sbps(x.d)]}));if(yv!=null&&yb!=null)led.push(["Year to date","budget "+rate(yb),rate(yv)]);
      var ix9=line?run.map(function(q0,k){return k}).filter(function(k){return pl.a[k]!=null}):[];
      return {take:line?takeRun(ix9.map(function(k){return Math.round(pl.a[k]*100)/100}),{S:rate,D:bps,G:sbps,same:function(x){return !Math.round(x*100)},lab:function(k){return X.periods[run[ix9[k]]].label},pw:pw,nm:cap(r.name),unit:true}):takeMarks(r,cmp,pw),topic:r.name,fig:rate(v),figCap:r.name+(X.periods[L1].label?", "+X.periods[L1].label:""),head:cap(r.name)+" was *"+rate(v)+"* "+compare(X,m.c.basis,"m").when+", "+say(m)+".",deck:(o.length?"It was "+list(o.map(say))+". ":"")+r.how+".",ledger:led,
        facts:[fact("ra.v",r.name,v,rate(v),{periods:[X.periods[L1].label]})].concat(cmp.map(function(x){return fact("ra."+x.c.basis,"Against "+x.name,x.d,bps(x.d))})),sum:{ratio:r.name,period:X.periods[L1].label,actual:rate(v),changes:cmp.map(say).join("; "),worked_out:r.how},
        numbers:{values:led.map(function(x){return [x[0],x[2]]}),table:line?{head:[cap(pw),"Actual","Budget"],rows:run.map(function(i,k){return [X.periods[i].label,pl.a[k]==null?"":cR(pl.a[k]),pl.b[k]==null?"":cR(pl.b[k])]})}:{head:["","Ratio","Difference"],rows:[["Actual",cR(v),""]].concat(cmp.map(function(x){return [cap(x.name),cR(x.y),cB(x.d)]}))},period:X.periods[L1].label,comparison:"Differences are in basis points, from ratios before rounding",formula:r.how},
        ch:line?{type:"line",labels:run.map(function(i){return X.periods[i].label}),values:pl.a,hi:run.length-1,fmt:{t:"percent",dp:2},zero:false}:{type:"col",labels:pl.items.map(function(x){return x.label}),values:pl.items.map(function(x){return x.value}),fmt:{t:"percent",dp:2}},plate:pl}},
    chart:function(s){return s.ch},numbers:{formula:rs[0].how},why:{reason:"A ratio separates how well the bank ran from how large it was.",alternative:"The dollar variances are on the budget page.",limit:"One "+pw+" can move on day count or one-time items.",invalid:"Ratios are worked out from totals, never averaged across lines of business."},pin:"Did the ratio continue in the same direction?"});
}
/* average balances, interest and rates by product, as the filing sets them out */
function table11(X){var t=X.lay.table11,h=["Line"];t.per.forEach(function(p){h.push(p+" average balance",p+" interest",p+" yield or rate")});
  return {head:h,rows:t.rows.map(function(r){return r.map(function(c){return c==null?"":typeof c==="string"?c:c.k==="r"?cR(100*c.v):cM(c.v*X.K)})})}}
/* ---- net interest income: days, volume, rate ---- */
function pageRateVol(X){
  var ea=earning(X);if(!ea||!X.S.nii.has||X.kind==="none"||X.noActual)return null;var G=["PM","PY","B","F"].map(function(b){return compare(X,b,"m")}).filter(function(c){return c&&calc(c)});if(!G.length)return null;
  function calc(c){var i=c.cur.ps[0],j=c.base.sc==="A"?c.base.ps[0]:c.basis==="PM"||c.basis==="PY"?-1:i;if(j<0)return null;var n1=gval(X,"nii",c.cur),n0=gval(X,"nii",c.base),a1=lv(X,ea,c.cur),a0=lv(X,ea,c.base),t1=daysIn(X,i)/yearDays(X.periods[i].y),t0=daysIn(X,j)/yearDays(X.periods[j].y);if(n1==null||n0==null||!(a1>0)||!(a0>0)||!t0||!t1)return null;
    var r1=n1/a1/t1,r0=n0/a0/t0;return {n1:n1,n0:n0,a1:a1,a0:a0,r1:r1,r0:r0,days:a0*r0*(t1-t0),vol:(a1-a0)*r0*t1,rate:a1*(r1-r0)*t1,d1:daysIn(X,i),d0:daysIn(X,j)}}
  var BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"},nm=gname(X,"nii");
  return page(X,{id:"bank|ratevol",kind:"ratevol",title:"Rate and volume",topic:"Rate, volume and days",q:"Did net interest income move on rate or on volume?",score:74,plate:"signed",stock:"forest",controls:[controlOf("basis","Compared with",G.map(function(c){return {id:c.basis,label:BN[c.basis]}}))],
    state:function(id){var c=G.filter(function(x){return x.basis===id})[0],k=calc(c),d=k.n1-k.n0,fz=c.plan?c.word:c.base.label,its=[{label:"Volume: average earning assets",d:k.vol,s:"volume"},{label:"Rate: margin on those assets",d:k.rate,s:"rate"},{label:"Days in the period",d:k.days,s:"day count"}].filter(function(x){return !flat(x.d)}),big=its.slice().sort(function(a,b){return Math.abs(b.d)-Math.abs(a.d)})[0],same=its.filter(function(x){return x.d*d>0}).sort(function(a,b){return Math.abs(b.d)-Math.abs(a.d)})[0]||big;
      if(!its.length)its=[{label:"No change",d:0}];
      /* beside yields the file reports to two places, the margin moves by the difference of the margins shown */
      if(X.lay.mix){k.r1=Math.round(1e4*k.r1)/1e4;k.r0=Math.round(1e4*k.r0)/1e4}
      var why=["Volume changed net interest income by "+SM(k.vol)+(flat(k.days)?" and":",")+" rate by "+SM(k.rate)+(flat(k.days)?"":" and "+count(Math.abs(k.d1-k.d0),k.d1<k.d0?"fewer day":"more day")+" by "+SM(k.days))+". Earning assets were "+M(k.a1)+" against "+M(k.a0)+", and the margin "+rate(100*k.r1)+" against "+rate(100*k.r0)+", "+(Math.round(1e4*(k.r1-k.r0))?(Math.round(1e4*(k.r1-k.r0))===Math.round(1e4*k.r1)-Math.round(1e4*k.r0)?bps(100*(k.r1-k.r0))+" ":"slightly ")+(k.r1>k.r0?"wider.":"narrower."):"unchanged.")],so=[],nw=[],dn=Math.abs(k.d1-k.d0);
      if(!flat(k.days))so.push("Without the day count, net interest income changed by "+SM(d-k.days)+". The "+(k.d1<k.d0?"shorter "+perWord(X)+" does not lower":dn===1?"extra day does not add to":"extra days do not add to")+" the run-rate.");
      if(!flat(k.vol)&&!flat(k.rate))so.push(k.vol*k.rate<0?(k.vol>0?"Higher balances added income, and a lower margin reduced income.":"A higher margin added income, and lower balances reduced income."):k.vol>0?"Higher balances and a higher margin both added income.":"Lower balances and a lower margin both reduced income.");
      var mx=X.lay.mix,yl=mx&&mx.filter(function(m){return m.name==="Yield on loans"})[0],cd=mx&&mx.filter(function(m){return m.name==="Cost of interest-bearing deposits"})[0],r2=function(t){return rate(parseFloat(t))};var wk=c.basis==="PY"?"was":"pm";if(yl&&cd&&/^P[YM]$/.test(c.basis)&&yl[wk]&&cd[wk])so.push("Loans yielded "+r2(yl.now)+" against "+r2(yl[wk])+", and interest-bearing deposits cost "+r2(cd.now)+" against "+r2(cd[wk])+".");
      nw.push(mx&&mx.length>2?"See the key ratios page for each yield and cost.":Math.abs(k.rate)>=Math.abs(k.vol)?"To explain the rate effect, ask for yields and funding costs by product.":"To explain the volume effect, ask for average balances by product.");var rd=reading(why,so,nw);
      var rn9=noted(!big||flat(big.d)?null:big.s==="volume"?assetMix(X,c,k.a1-k.a0):big.s==="rate"?mixRates(c.basis,big.d):null,big?big.s==="day count"?count(dn,k.d1<k.d0?"fewer day":"more day")+", not run-rate":big.s==="rate"?"Margin "+(k.r1>k.r0?"widened ":"narrowed ")+(Math.round(1e4*(k.r1-k.r0))?bps(100*(k.r1-k.r0)):"slightly"):"Earning assets "+(k.a1>k.a0?"up ":"down ")+M(Math.abs(k.a1-k.a0)):"");
      return {take:takeRateVol(k,d),fig:SM(d),figCap:"net interest income, against "+fz,head:nm+" was "+(flat(d)?"level with ":M(Math.abs(d))+" "+(d>0?"above ":"below ")+fz)+(flat(d)?fz:"")+(same?", with *"+same.s+"* the largest part at "+SM(same.d):"")+".",
        deck:rd.deck,read:rd.read,
        ledger:[["Volume",fu(k.vol,1)||"flat",SM(k.vol)],["Rate",fu(k.rate,1)||"flat",SM(k.rate)],["Days",k.d1+" against "+k.d0,SM(k.days)],["Net interest income",fu(d,1)||"flat",SM(d)],["Margin","annualized",sbps(100*(k.r1-k.r0))]],
        facts:[fact("rv.d","Change",d,M(Math.abs(d)),{dir:d>0?1:-1}),fact("rv.v","Volume",k.vol,M(Math.abs(k.vol))),fact("rv.r","Rate",k.rate,M(Math.abs(k.rate))),fact("rv.t","Days",k.days,M(Math.abs(k.days))),fact("rv.a1","Earning assets",k.a1,M(k.a1)),fact("rv.a0","Earning assets before",k.a0,M(k.a0)),fact("rv.m1","Margin",100*k.r1,rate(100*k.r1)),fact("rv.m0","Margin before",100*k.r0,rate(100*k.r0))],
        sum:{period:c.cur.label,compared_with:fz,change:SM(d),volume:SM(k.vol),rate:SM(k.rate),days:SM(k.days),margin_change:sbps(100*(k.r1-k.r0))},
        numbers:{values:[["Volume",SM(k.vol)],["Rate",SM(k.rate)],["Days",SM(k.days)],["Total",SM(d)]],table:X.lay.table11&&(c.basis==="PY"||X.lay.both&&c.basis==="PM")?table11(X):{head:["",cap(c.cur.label),cap(c.base.label)],rows:[[nm,cM(k.n1),cM(k.n0)],[ea.name,cM(k.a1),cM(k.a0)],["Margin, annualized",cR(100*k.r1),cR(100*k.r0)],["Days",String(k.d1),String(k.d0)]]},period:c.cur.label,comparison:c.cur.label+" against "+fz},
        wf:{type:"waterfall",start:{label:cap(c.base.label),value:k.n0},steps:its.map(function(x){return {label:cap(x.s||x.label),delta:x.d}}),end:{label:c.plan?"Actual":c.cur.label,value:k.n1},fmt:{t:"currency",sym:"$"}},plate:{note:rn9.note,under:rn9.under,items:its.map(function(x){return {label:x.label,d:x.d}}),from:{label:cap(c.base.label),value:k.n0},to:{label:c.plan?"Actual":c.cur.label,value:k.n1},fmt:MONEY}}},
    chart:function(s){return s.wf},numbers:{formula:"Days at the old balance and margin, then volume at the old margin, then rate on the new balance",caveat:"Volume and rate moving together is counted in rate."},why:{reason:"Growth funded at a thinner margin and a better margin on a flat book need different responses.",alternative:"A split by product needs balances and yields for each product.",limit:"It uses total earning assets, so a change in mix shows up as rate. The file has no transfer pricing, so this is before any funding credit or charge.",invalid:"Balances are averages for the period and are never added across periods."},pin:"Is the rate effect still the larger part?"});
}
/* ---- pre-provision net revenue: the three-piece bridge, then the walk to pre-tax income ---- */
function pagePpnr(X){
  if(X.noActual||!X.S.nii.has||!X.S.fee.has||!X.S.nie.has)return null;var G=["B","F","PY","PM"].map(function(b){return compare(X,b,"m")||(/[BF]|PY/.test(b)?compare(X,b,"ytd"):null)}).filter(function(c){return c&&["nii","fee","nie"].every(function(g){return gval(X,g,c.cur)!=null&&gval(X,g,c.base)!=null})});if(!G.length)return null;
  var n0=parts(X,X.H,G[0].cur,G[0].base).items.length;if(n0<=3)return null; /* the first pages already show just these */
  var BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"},nm=gname(X,"ppnr"),heads=X.lines.filter(function(l){return /\b(ftes?|headcount|full[ -]?time equivalents?)\b/i.test(l.name)&&!/per |cost|expense|salar/i.test(l.name)})[0];
  return page(X,{id:"bank|ppnr",kind:"ppnr",title:"Pre-provision net revenue",topic:"The core earnings bridge",q:"What moved earnings before credit costs?",score:90,plate:"signed",controls:[controlOf("basis","Against",G.map(function(c){return {id:c.basis,label:BN[c.basis]}}))],
    state:function(id){var c=G.filter(function(x){return x.basis===id})[0],fz=c.plan?c.word:c.base.label,V=function(g){var a=gval(X,g,c.cur),b=gval(X,g,c.base);return a==null||b==null?null:{g:g,a:a,b:b,d:a-b,e:(a-b)*(SIGN[g]||1),w:fu(a-b,GDIR[g])}},P3=["nii","fee","nie"].map(V),A=P3[0].a+P3[1].a-P3[2].a,B=P3[0].b+P3[1].b-P3[2].b,d=A-B,w=fu(d,1),ord=P3.slice().sort(function(x,y){return Math.abs(y.e)-Math.abs(x.e)}),pv=X.S.prov.has?V("prov"):null,pt9=pv?{a:A-pv.a,b:B-pv.b}:null;
      var say=function(x){return low(gname(X,x.g))+", "+(flat(x.d)?"in line":M(Math.abs(x.d))+" "+(x.d>0?c.plan?"over ":"higher than ":c.plan?"under ":"lower than ")+fz+" ("+x.w+")")},pp=pctOf(d,B);
      var why=["The largest piece was "+say(ord[0])+", then "+say(ord[1])+"."],so=[],nw=[];
      if(pv)why.push("Provision was "+(flat(pv.d)?"in line":M(Math.abs(pv.d))+" "+pv.w)+". Pre-tax income was "+M(pt9.a)+", "+(flat(pt9.a-pt9.b)?"level with "+fz:M(Math.abs(pt9.a-pt9.b))+" "+fu(pt9.a-pt9.b,1)+(c.plan?" to ":" against ")+fz)+".");
      if(pv&&!flat(d)&&!flat(pt9.a-pt9.b)&&d*(pt9.a-pt9.b)<0)so.push("Core earnings and pre-tax income moved in different directions, because of provision.");
      if(pv&&!flat(pv.d)&&!flat(pt9.a-pt9.b)&&pv.e*(pt9.a-pt9.b)>0&&Math.abs(pv.e)>Math.abs(.5*(pt9.a-pt9.b)))so.push("More than half of the pre-tax variance is provision, which is not core earnings.");
      var ra=P3[0].a+P3[1].a,rb=P3[0].b+P3[1].b;if(ra>0&&rb>0){var e1=100*P3[2].a/ra,e0=100*P3[2].b/rb;so.push("Expense was "+Math.round(e1)+" cents per dollar of revenue, against "+Math.round(e0)+(c.plan?" in the "+c.word:" in "+fz)+".");
        /* the cost of a merger is not a running cost, so the same sum is given without it */
        var mg=X.S.nie.leaf.filter(function(l){return /\bmerger|restructur|\bintegration\b/i.test(l.name)})[0],m1=mg&&lv(X,mg,c.cur),m0=mg&&(lv(X,mg,c.base)||0);if(mg&&m1!=null&&!flat(m1-m0))so.push("Without "+low(mg.name)+" ("+M(m1)+" against "+M(m0)+"), expense was "+Math.round(100*(P3[2].a-m1)/ra)+" cents against "+Math.round(100*(P3[2].b-m0)/rb)+".")}
      if(heads){var h1=lv(X,heads,c.cur),h0=lv(X,heads,c.base);if(h1!=null&&h0!=null)so.push("Headcount was "+Math.round(h1).toLocaleString("en-US")+" against "+Math.round(h0).toLocaleString("en-US")+".")}
      else if(!flat(P3[2].d))nw.push("The file has no headcount, so the expense variance cannot be split into people and pay.");
      nw.unshift(ord[0].g==="nie"?"Start with expense.":ord[0].g==="nii"?"Start with net interest income and its split between rate and volume.":"Start with "+low(gname(X,"fee"))+".");var rd=reading(why,so,nw);
      var hd=nm+" of "+M(A)+" "+c.when+" was "+(flat(d)?"*in line* with "+fz+".":"*"+M(Math.abs(d))+"* "+w+(c.plan?" to ":" against ")+fz+(pp!=null&&Math.abs(pp)<1000?" ("+P().signed(pp,PCT,1)+")":"")+".");
      var led=P3.map(function(x){return [gname(X,x.g),x.w||"in line",SM(x.d)]}).concat([[nm,w||"in line",SM(d)]],pv?[[gname(X,"prov"),pv.w||"in line",SM(pv.d)],["Pre-tax income",fu(pt9.a-pt9.b,1)||"in line",SM(pt9.a-pt9.b)]]:[]);
      var its=ord.map(function(x){return {label:gname(X,x.g),d:x.e}}),rows=P3.map(function(x){return [gname(X,x.g),cM(x.a),cM(x.b),cS(x.d),cP(x.d,x.b),fuCell(x.d,GDIR[x.g])]}).concat([[nm,cM(A),cM(B),cS(d),cP(d,B),fuCell(d,1)]],pv?[[gname(X,"prov"),cM(pv.a),cM(pv.b),cS(pv.d),cP(pv.d,pv.b),fuCell(pv.d,-1)],["Pre-tax income",cM(pt9.a),cM(pt9.b),cS(pt9.a-pt9.b),cP(pt9.a-pt9.b,pt9.b),fuCell(pt9.a-pt9.b,1)]]:[]);
      return {take:takeLeverage(ra,rb,P3[2].a,P3[2].b,c),fig:SM(d),figCap:low(nm)+", "+(c.plan?(w?w+" to ":"against "):"against ")+fz,head:hd,deck:rd.deck,read:rd.read,ledger:led,facts:P3.map(function(x){return fact("pp."+x.g,gname(X,x.g),x.d,M(Math.abs(x.d)),{dir:x.d>0?1:-1})}).concat([fact("pp.d","Variance",d,M(Math.abs(d)),{dir:d>0?1:-1}),fact("pp.a",nm,A,M(A))]),
        sum:{measure:nm,period:c.cur.label,compared_with:fz,actual:M(A),variance:SM(d),reading:w||"in line",pieces:P3.map(say).join("; ")},
        numbers:{values:led.map(function(x){return [x[0],x[2]]}),table:{head:["Line",cap(c.cur.label),cap(c.base.label),"Variance","%","Reading"],rows:rows},period:c.cur.label,comparison:c.plan?"Actual against "+c.word:c.cur.label+" against "+c.base.label},
        wf:{type:"waterfall",start:{label:cap(c.base.label),value:B},steps:its.map(function(x){return {label:x.label,delta:x.d}}),end:{label:c.plan?"Actual":c.cur.label,value:A},fmt:{t:"currency",sym:"$"}},
        plate:Object.assign(noted(underGroup(X,ord[0].g,c),noteOf([shareOf(ord[0].e,d,c.plan?"variance":"change")])),{items:its,from:{label:cap(c.base.label),value:B},to:{label:c.plan?"Actual":c.cur.label,value:A},fmt:MONEY})}},
    chart:function(s){return s.wf},numbers:{formula:"Net interest income plus noninterest income less noninterest expense; provision is then taken off to reach pre-tax income",caveat:""},
    why:{reason:"It separates how the bank earned from what credit cost.",alternative:"Every line is on the variance pages.",limit:"It shows which piece moved, not why.",invalid:"Provision and taxes are never counted in this result."},pin:"Was the same piece the largest again?"});
}
/* ---- one side of the statement at a time: noninterest income, then noninterest expense ---- */
function pageSide(X,g){
  if(X.noActual||X.H===g||!X.S[g].has||X.S[g].leaf.length<2)return null;var G=grid(X,["PM","PY","B","F"],["m"]);if(!G.b.length)G=grid(X,["PY","B","F"],["ytd"]);if(!G.b.length)return null;var nm=gname(X,g),fee=g==="fee";
  return bridge(X,{g:g,id:"bank|"+g,kind:"flux",title:nm,topic:nm+" by line",q:fee?"Which fee lines moved?":"Where did expense move?",score:60,stock:fee?"sky":"rust",grid:G,
    reason:fee?"Fee income is split by line, because each line has its own volumes and pricing.":"Expense is split by line, so people, occupancy, technology and one-time costs are seen apart.",pin:fee?"Did the largest fee line repeat?":"Did the largest expense line come back down?"});
}
/* ---- people: headcount, and what personnel expense owes to headcount and to cost per person ---- */
function fteLine(X){return X.lines.filter(function(l){return /\b(ftes?|headcount|full[ -]?time equivalents?)\b/i.test(l.name)&&!/per |cost|expense|salar/i.test(l.name)})[0]||null}
function pagePeople(X){
  var hl=fteLine(X);if(!hl||X.noActual)return null;var pay=X.S.nie.leaf.filter(function(l){return /salar|personnel|compensation|\bwages?\b|payroll|employee benefit|^benefits|incentive|bonus|commissions/i.test(l.name)});
  function sum(s){var t=0,any=false;pay.forEach(function(l){var v=lv(X,l,s);if(v!=null){any=true;t+=v}});return any?t:null}
  var G=["PM","PY","B","F"].map(function(b){return compare(X,b,"m")}).filter(function(c){return c&&lv(X,hl,c.cur)>0&&lv(X,hl,c.base)>0});if(!G.length)return null;
  var BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"},N=function(v){return P().show(Math.abs(v),{t:"number"},Math.abs(v)<100&&Math.round(v)!==v?1:0)},SN=function(v){return (v>0?"+":v<0?"\u2212":"")+N(v)},hv=function(s){return Math.round(lv(X,hl,s)*10)/10},all=G.every(function(c){return sum(c.cur)!=null&&sum(c.base)!=null}),C9=function(v){return P().show(v,{t:"currency",sym:"$",auto:1})},pn=pay.length===1?low(pay[0].name):"personnel expense",pv=/s$/.test(pn)?"were":"was";
  return page(X,{id:"bank|people",kind:"people",title:"People and hiring",topic:"Headcount and cost per person",q:"Is expense moving on headcount or on pay?",score:58,plate:"signed",stock:"plum",controls:[controlOf("basis","Compared with",G.map(function(c){return {id:c.basis,label:BN[c.basis]}}))],
    state:function(id){var c=G.filter(function(x){return x.basis===id})[0],a=hv(c.cur),b=hv(c.base),d=Math.round((a-b)*10)/10,fz=c.plan?c.word:c.base.label,pc=100*d/b,A=all?sum(c.cur):null,B=all?sum(c.base):null,pd=all?A-B:null,he=all?d*B/b:null,re=all?pd-he:null,ca=all?A/a:null,cb=all?B/b:null,up=c.plan?" over ":" above ",dn=c.plan?" under ":" below ";
      var hd="Headcount was *"+N(a)+"* "+(c.hor==="ytd"?"at "+c.cur.label:c.when)+", "+(d?N(d)+(d>0?up:dn)+fz+" ("+P().signed(pc,PCT,1)+").":"level with "+fz+"."),w=[],so=[],nw=[];
      if(all){w.push(cap(pn)+" "+pv+" "+M(A)+", "+(flat(pd)?"level with "+fz:M(Math.abs(pd))+(pd>0?up:dn)+fz)+".");
        w.push("Headcount "+(d?"accounts for "+SM(he):"did not change the cost")+" and cost per person for "+SM(re)+".");
        so.push(cap(pn)+" per person was "+C9(ca)+" for the "+perWord(X)+", against "+C9(cb)+".");
        if(!flat(he)&&!flat(re)&&he*re<0)so.push(he<0?"Fewer people reduced the cost, and higher cost per person added to it.":"More people added to the cost, and lower cost per person reduced it.");
        nw.push("The file does not list hires, departures or open roles. Ask HR for them, with the start dates of the open roles.")}
      else nw.push("The file has no personnel expense line, so cost per person is not worked out.");
      var rd=reading(w,so,nw,"What"),led=[["Headcount",c.cur.label,N(a)],[cap(fz),"headcount",N(b)],["Change",P().signed(pc,PCT,1),SN(d)]].concat(all?[[cap(pn),fu(pd,-1)||"in line",SM(pd)],["Cost per person","for the "+perWord(X),C9(ca)]]:[]);
      return {take:!all||flat(pd)||flat(re)||flat(he)?"":he*re>0?"Cost per person accounts for "+pcOf(re,pd)+" of the "+(c.plan?"variance":pd>0?"increase":"decrease")+" in "+pn+", and headcount for "+(100-Math.round(100*re/pd))+"%.":Math.abs(re)>=Math.abs(he)?(re>0?"Higher":"Lower")+" cost per person ("+SM(re)+") outweighed "+(he<0?"the saving from fewer people":"the cost of more people")+" ("+SM(he)+").":(he>0?"The cost of more people":"The saving from fewer people")+" ("+SM(he)+") outweighed "+(re>0?"higher":"lower")+" cost per person ("+SM(re)+").",fig:SN(d),figCap:"people, against "+fz,head:hd,deck:rd.deck,read:rd.read,ledger:led,
        facts:[fact("pe.a","Headcount",a,N(a),{periods:[c.cur.label]}),fact("pe.b","Headcount before",b,N(b)),fact("pe.d","Change in headcount",d,N(d),{dir:d>0?1:-1})].concat(all?[fact("pe.p","Personnel expense",A,M(A)),fact("pe.pd","Change in personnel expense",pd,M(Math.abs(pd)),{dir:pd>0?1:-1}),fact("pe.h","Headcount effect",he,M(Math.abs(he))),fact("pe.r","Cost per person effect",re,M(Math.abs(re))),fact("pe.c","Cost per person",ca,C9(ca)),fact("pe.c0","Cost per person before",cb,C9(cb))]:[]),
        sum:{period:c.cur.label,compared_with:fz,headcount:N(a),change:SN(d)},
        numbers:{values:led.map(function(x){return [x[0],x[2]]}),table:{head:["",cap(c.cur.label),cap(c.base.label),"Change"],rows:[["Headcount",N(a),N(b),SN(d)]].concat(all?pay.map(function(l){var x=lv(X,l,c.cur)||0,y=lv(X,l,c.base)||0;return [l.name,cM(x),cM(y),cS(x-y)]}).concat([["Cost per person",cell(C9(ca),ca,"m"),cell(C9(cb),cb,"m"),cell((ca<cb?"\u2212":"+")+C9(Math.abs(ca-cb)),ca-cb,"m")]]):[])},period:c.cur.label,comparison:c.plan?"Actual against "+c.word:c.cur.label+" against "+c.base.label},
        ch:all?{type:"col",labels:["Headcount","Cost per person"],values:[he,re],fmt:{t:"currency",sym:"$"}}:{type:"col",labels:[cap(c.cur.label),cap(fz)],values:[a,b],fmt:{t:"number"}},
        plate:all?{note:flat(pd)?"":Math.abs(he)>=Math.abs(re)?d>0?N(d)+" more people":N(d)+" fewer people":"Cost per person "+(re>0?"up ":"down ")+P().show(Math.abs(100*(ca-cb)/cb),PCT,1),items:[{label:"Headcount",d:he},{label:"Cost per person",d:re}],from:{label:cap(c.base.label),value:B},to:{label:c.plan?"Actual":c.cur.label,value:A},fmt:MONEY}
          :{as:"bars",horizontal:true,labels:[cap(c.cur.label),cap(fz)],values:[a,b],hi:[0],fmt:{t:"number"}}}},
    chart:function(s){return s.ch},numbers:{formula:"Headcount effect is the change in people at the earlier cost per person; the rest is cost per person",caveat:hl.name+" is a count on one date, as the file reports it."},
    why:{reason:"Fewer people can offset a higher cost per person, so the two are shown apart.",alternative:"Personnel expense also has a line on the noninterest expense page.",limit:"Average headcount would match a full "+perWord(X)+" of expense better than a count on one date.",invalid:"No person's pay is shown or worked out."},pin:"Were the open roles filled?"});
}
/* ---- production against runoff: only from lines the file has, never worked out from balances ---- */
function pageFlows(X){
  if(X.noActual)return null;var ls=X.lines.filter(function(l){return l.role==="flow"&&!l.sub});if(!ls.length)ls=X.lines.filter(function(l){return l.role==="flow"});var sides=["loan","dep"].filter(function(k){return [true,false].every(function(o){return ls.some(function(l){return l.side===k&&!!l.out===o})})});if(!sides.length)return null;ls=ls.filter(function(l){return sides.indexOf(l.side)>=0});
  function tot(k,out,s){var t=0,any=false;ls.forEach(function(l){if(l.side!==k||!!l.out!==out)return;var v=lv(X,l,s);if(v!=null){any=true;t+=Math.abs(v)}});return any?t:null}
  var G=["PM","PY","B","F"].map(function(b){return compare(X,b,"m")}).filter(function(c){return c&&sides.every(function(k){return [true,false].every(function(o){return tot(k,o,c.cur)!=null&&tot(k,o,c.base)!=null})})});if(!G.length)return null;
  var BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"},WN={loan:"Loan",dep:"Deposit"};
  return page(X,{id:"bank|flows",kind:"balance",title:"Production and runoff",topic:"What was added and what left",q:"Is new business replacing what runs off?",score:62,plate:"moves",stock:"forest",controls:[controlOf("basis","Compared with",G.map(function(c){return {id:c.basis,label:BN[c.basis]}}))],
    state:function(id){var c=G.filter(function(x){return x.basis===id})[0],fz=c.plan?c.word:c.base.label,V9=sides.map(function(k){var i=tot(k,false,c.cur),o=tot(k,true,c.cur),i0=tot(k,false,c.base),o0=tot(k,true,c.base);return {k:k,n:WN[k],i:i,o:o,i0:i0,o0:o0,net:i-o,net0:i0-o0}}),z=V9[0],w=[],so=[],nw=[];
      function vs(a,b){return flat(a-b)?"level with "+fz:M(Math.abs(a-b))+(a>b?" above ":" below ")+fz}
      V9.forEach(function(x){w.push(x.n+" production was "+vs(x.i,x.i0)+" and runoff was "+vs(x.o,x.o0)+".")});
      V9.slice(1).forEach(function(x){so.push(x.n+" production of "+M(x.i)+" was "+(flat(x.net)?"level with":M(Math.abs(x.net))+(x.net>0?" above":" below"))+" runoff of "+M(x.o)+".")});
      V9.forEach(function(x){if(!flat(x.net-x.net0))so.push("Net "+low(x.n)+" production was "+SM(x.net)+", against "+SM(x.net0)+" in "+fz+".")});
      nw.push("Ask for the yield or cost on new and departing balances, to see what the turnover does to the margin.");
      var its=ls.map(function(l){var v=lv(X,l,c.cur);return v==null?null:{label:l.name,d:(l.out?-1:1)*Math.abs(v)}}).filter(Boolean).sort(function(a,b){return Math.abs(b.d)-Math.abs(a.d)}),rd=reading(w,so,nw,"What"),led=[];
      V9.forEach(function(x){led.push([x.n+" production","new business",M(x.i)],[x.n+" runoff","balances that left",M(x.o)],[x.n+"s, net",x.net>0?"added":"lost",SM(x.net)])});
      return {take:z.i>0&&z.i0>0?"For each dollar of new "+low(z.n)+"s, "+Math.round(100*z.o/z.i)+" cents ran off, against "+Math.round(100*z.o0/z.i0)+" cents in "+(c.plan?"the ":"")+fz+"."+(V9[1]&&V9[1].i>0&&V9[1].i0>0?" For "+low(V9[1].n)+"s it was "+Math.round(100*V9[1].o/V9[1].i)+" cents, against "+Math.round(100*V9[1].o0/V9[1].i0)+".":""):"",fig:SM(z.net),figCap:low(z.n)+" production less runoff, "+c.cur.label,head:z.n+" production of "+M(z.i)+" was "+(flat(z.net)?"*level* with":"*"+M(Math.abs(z.net))+"* "+(z.net>0?"above":"below"))+" runoff of "+M(z.o)+" "+c.when+".",deck:rd.deck,read:rd.read,ledger:led.slice(0,6),
        facts:[].concat.apply([],V9.map(function(x){return [fact("fl.i"+x.k,x.n+" production",x.i,M(x.i)),fact("fl.o"+x.k,x.n+" runoff",x.o,M(x.o)),fact("fl.n"+x.k,x.n+" net",x.net,M(Math.abs(x.net)),{dir:x.net>0?1:-1}),fact("fl.di"+x.k,x.n+" production change",x.i-x.i0,M(Math.abs(x.i-x.i0))),fact("fl.do"+x.k,x.n+" runoff change",x.o-x.o0,M(Math.abs(x.o-x.o0))),fact("fl.n0"+x.k,x.n+" net before",x.net0,M(Math.abs(x.net0)))]})),
        sum:{period:c.cur.label,compared_with:fz,net:V9.map(function(x){return x.n+" "+SM(x.net)}).join("; ")},
        numbers:{values:led.map(function(x){return [x[0],x[2]]}),table:{head:["Line",cap(c.cur.label),cap(c.base.label),"Change"],rows:ls.map(function(l){var a=Math.abs(lv(X,l,c.cur)||0),b=Math.abs(lv(X,l,c.base)||0);return [l.name,cM(a),cM(b),cS(a-b)]}).concat(V9.map(function(x){return [x.n+"s, net",cM(x.net),cM(x.net0),cS(x.net-x.net0)]}))},period:c.cur.label,comparison:c.cur.label+" against "+fz},
        ch:{type:"col",labels:its.slice(0,8).map(function(x){return x.label}),values:its.slice(0,8).map(function(x){return x.d}),fmt:{t:"currency",sym:"$"}},plate:{ring:0,note:flat(z.net)?"":"Net "+low(z.n)+"s "+SM(z.net),items:its.slice(0,8),fmt:MONEY}}},
    chart:function(s){return s.ch},numbers:{formula:"Production less runoff, from the lines in the file"},why:{reason:"The same balance growth can come from strong production or from low runoff.",alternative:"The change in balances is on the loans and deposits page.",limit:"Line draws, transfers and charge-offs also change balances, and are counted only where the file lists them.",invalid:"Production is never worked out from the change in a balance."},pin:"Did production exceed runoff again?"});
}
/* ---- balances ---- */
function pageBalances(X){
  if(X.noActual)return null;var all=X.lines.filter(function(l){return l.group==="bal"});if(all.length<1)return null;var leaf=all.filter(function(l){return !l.sub}),use=leaf.length>=2?leaf:all;
  var G=["B","PM","PY","F"].map(function(b){return compare(X,b,"m")}).filter(function(c){return c&&use.some(function(l){return lv(X,l,c.cur)!=null&&lv(X,l,c.base)!=null})});if(!G.length)return null;G.sort(function(a,b){return "PM PY B F".indexOf(a.basis)-"PM PY B F".indexOf(b.basis)});
  var BN={B:"Budget",F:"Forecast",PM:X.kind==="quarter"?"Prior quarter":"Prior month",PY:"Prior year"},sd=X.lay.said||{title:"Balances",id:"balances"};if(X.lay.dates)BN=X.lay.dates.names;
  function tot(role,s){var a=all.filter(function(l){return l.role===role}),t=a.filter(function(l){return l.sub})[0],ls=t?[t]:a.filter(function(l){return l.avg===a[0].avg}),v=0,any=false;ls.forEach(function(l){var x=lv(X,l,s);if(x!=null){v+=x;any=true}});return any?v:null}
  return page(X,{id:"bank|"+sd.id,kind:"balance",title:sd.title,topic:X.lay.said?sd.title:"Loans, deposits and other balances",q:"How did balances move?",score:70,plate:"moves",stock:"plum",controls:[controlOf("basis","Compared with",G.map(function(c){return {id:c.basis,label:BN[c.basis]}}))],
    state:function(id){var c=G.filter(function(x){return x.basis===id})[0],its=use.map(function(l){var v=lv(X,l,c.cur),y=lv(X,l,c.base);return v==null||y==null?null:{l:l,label:l.name,c:v,b:y,d:v-y}}).filter(Boolean).sort(function(a,b){return Math.abs(b.d)-Math.abs(a.d)});if(!its.length)return null;var z=its[0],fz=c.plan?c.word:c.base.label,ln=all.some(function(l){return l.role==="loan"})?tot("loan",c.cur):null,dp=all.some(function(l){return l.role==="dep"})?tot("dep",c.cur):null,ln0=ln!=null?tot("loan",c.base):null,dp0=dp!=null?tot("dep",c.base):null,led=its.slice(0,5).map(function(x){return [x.label,M(x.c),SM(x.d)]}),dk="";
      if(ln!=null&&dp>0){led.push(["Loans to deposits",ln0!=null&&dp0>0?rate(100*ln0/dp0)+(c.plan?" in the "+c.word:(X.lay.dates?" on ":" in ")+fz):"",rate(100*ln/dp)]);dk="Loans were "+rate(100*ln/dp)+" of deposits"+(ln0!=null&&dp0>0?", against "+rate(100*ln0/dp0)+(c.plan?" in the "+c.word:(X.lay.dates?" on ":" in ")+fz):"")+"."}
      if(c.plan){var nb=use.filter(function(l){return lv(X,l,c.cur)!=null&&lv(X,l,c.base)==null});if(nb.length)dk+=(dk?" ":"")+"The file has no "+c.word+" for "+list(nb.slice(0,4).map(function(l){return low(l.name)}))+(nb.length>4?" and "+(nb.length-4)+" more":"")+"."}
      if(its[1])dk=its[1].label+" "+were(its[1].label)+(flat(its[1].d)?" level with "+fz:c.plan?" "+M(Math.abs(its[1].d))+(its[1].d>0?" above ":" below ")+c.word:(its[1].d>0?" up ":" down ")+M(Math.abs(its[1].d)))+". "+dk;
      var big=its.filter(function(x){return Math.abs(x.d)>=1e6&&!flat(x.d)||x.b&&Math.abs(x.d/x.b)>=.025}),so=[],nw=[];if(its.length>1)so.push(X.lay.dates?(function(n){return (n===its.length?"Every one of the "+n+" balances":count(n,"balance")+" of "+its.length)+" moved by 2.5% or more."})(its.filter(function(x){return x.b&&Math.abs(x.d/x.b)>=.025}).length):big.length?count(big.length,"balance")+" of "+its.length+" moved by $1.0M or 2.5%, enough to need a reason.":"No balance moved by $1.0M or 2.5%.");
      if(ln!=null&&dp!=null&&ln0!=null&&dp0!=null&&!flat(ln-ln0)){var gl=ln-ln0,gd=dp-dp0;if(c.plan)so.push("Loans were "+M(Math.abs(gl))+(gl>0?" above ":" below ")+c.word+" and deposits were "+(flat(gd)?"level with "+c.word:M(Math.abs(gd))+(gd>0?" above":" below"))+".");else if(gl>0)so.push(gd>=gl?X.lay.dates?"Deposits grew by more than loans.":"Deposits grew by more than loans.":gd>0?"Deposits grew "+M(gd)+" and loans grew "+M(gl)+"; other funding paid for the difference.":"Loans grew and deposits did not, so other funding paid for the loan growth.")}
      if(big.length)nw.push("The file does not say what changed "+low(big[0].label)+". Ask for new, paid down and transferred balances.");var rd=reading([dk],so,nw,"What");
      var gr9=z.l.role==="loan"&&!z.l.sub&&ln0!=null?{d:ln-ln0,n:"loan"}:z.l.role==="dep"&&!z.l.sub&&dp0!=null?{d:dp-dp0,n:"deposit"}:null,wh9=/^(?:total )?loans\b(?!.*held)/i.test(z.label)?"loan":/^(?:total )?deposits$/i.test(z.label)?"dep":"",bu9=flat(z.d)?null:wh9&&(z.l.sub||X!==(DR&&DR.more.bal))?byCategory(wh9,c.basis,z.d):null,al9=flat(z.d)||bu9?null:also(X,function(s){return lv(X,z.l,s)},z.d,c),
        bs9=gr9&&its.length>1&&!flat(gr9.d)&&gr9.d*z.d>0&&z.d/gr9.d<=1?(z.d/gr9.d>.995?"All":Math.round(100*z.d/gr9.d)+"%")+" of the "+gr9.n+(gr9.d>0?" growth":" decline"):"",bj9=[[bs9,al9&&al9.s].filter(Boolean).map(function(t,i){return i?t.charAt(0).toLowerCase()+t.slice(1):t}).join(", "),al9&&al9.s,bs9].filter(function(t){return t&&t.length<=NOTEMAX})[0],bn9=noted(bu9||(bj9?{s:bj9,p:[]}:null),flat(z.d)?"":z.l.role==="ea"&&ln!=null&&ln0!=null&&(ln-ln0)/z.d>=.6&&(ln-ln0)/z.d<=1.005?"Loans are "+M(Math.abs(ln-ln0))+" of the change":z.l.role==="loan"&&ln!=null&&dp!=null&&dp0!=null&&ln-ln0>0&&z.d>0?(dp-dp0>=ln-ln0?"Deposits grew more":dp-dp0>0?"Deposits grew by only "+M(dp-dp0):"Deposits did not grow"):pctOf(z.d,z.b)!=null?P().show(Math.abs(pctOf(z.d,z.b)),PCT,1)+(z.d>0?" above ":" below ")+fz:"");
      return {take:takeBalances(its,z,ln,ln0,dp,dp0,c),fig:SM(z.d),figCap:z.label+", against "+fz,head:z.label+" "+were(z.label)+(flat(z.d)?" *level* with "+fz:" *"+M(Math.abs(z.d))+"* "+(z.d>0?"above ":"below ")+fz)+(pctOf(z.d,z.b)!=null&&!flat(z.d)?" ("+pt(z.d,z.b)+")":"")+", at "+M(z.c)+" "+c.when+".",deck:rd.deck,read:rd.read,ledger:led,
        facts:its.slice(0,8).map(function(x){return fact("bal."+x.label,x.label,x.d,M(Math.abs(x.d)),{dir:x.d>0?1:-1})}).concat(its.slice(0,8).map(function(x){return fact("balv."+x.label,x.label,x.c,M(x.c),{periods:[c.cur.label]})}),ln!=null&&dp>0?[fact("ld","Loans to deposits",100*ln/dp,rate(100*ln/dp))]:[]),
        sum:{period:c.cur.label,compared_with:fz,largest_move:z.label+" "+SM(z.d),loans_to_deposits:ln!=null&&dp>0?rate(100*ln/dp):null},
        numbers:{values:its.map(function(x){return [x.label,M(x.c)]}),table:{head:["Balance",cap(c.cur.label),cap(c.base.label),"Change","%"],rows:its.map(function(x){return [x.label,cM(x.c),cM(x.b),cS(x.d),cP(x.d,x.b)]})},period:c.cur.label,comparison:c.cur.label+" against "+fz},
        ch:{type:"col",labels:its.slice(0,8).map(function(x){return x.label}),values:its.slice(0,8).map(function(x){return x.d}),fmt:{t:"currency",sym:"$"}},plate:{ring:flat(z.d)?null:0,note:bn9.note,under:bn9.under,items:its.slice(0,8).map(function(x){return {label:x.label,d:x.d}}),fmt:MONEY}}},
    chart:function(s){return s.ch},numbers:{formula:"Balance less the balance it is compared with"},why:{reason:"Balances drive the next period's net interest income.",alternative:"Their effect on income is on the rate and volume page.",limit:"Average and period-end balances are shown as the file labels them.",invalid:"Balances are never added across periods."},pin:"Did the largest balance change reverse?"});
}

/* ================= headline numbers ================= */
function tiles(X){
  if(X.noActual)return [];var out=[],done={},L1=X.last,pl=X.periods[L1].label,cB=compare(X,"B","m")||compare(X,"F","m"),cP=compare(X,"PY","m")||compare(X,"PM","m");
  if(!full(X,"A","m",[L1]))cB=compare(X,"B","ytd"),cP=compare(X,"PY","ytd");var cur=(cB||cP||{}).cur;if(!cur)return [];
  function ch(d,b,dir){return {text:SM(d)+(b?", "+pt(d,b):"")+(fu(d,dir)?" "+fu(d,dir):"")}}
  [X.H].concat(X.H==="rev"?["nii","fee"]:["rev","nie"]).forEach(function(g){if(!X.S[g]||done[g]||out.length>=4||g==="rev"&&!X.S.rev.has&&!(X.S.nii.has&&X.S.fee.has))return;done[g]=1;var v=gval(X,g,cur);if(v==null)return;var t={name:gname(X,g),metric:gname(X,g),fmt:MONEY,value:v,period:cur.label,text:M(v),snapshot:true,noise:false};
    [["prev",cB],["yoy",cP]].forEach(function(z){if(!z[1])return;var b=gval(X,g,z[1].base);if(b!=null)t[z[0]]={label:z[1].plan?z[1].word:z[1].base.label,value:b,change:ch(v-b,b,GDIR[g])}});out.push(t)});
  X.ratios.slice(0,2).forEach(function(r){if(out.length>=4)return;var v=r.get("A",cur.scope,cur.ps);if(v==null)return;var t={name:r.name,metric:r.name,fmt:{t:"percent",dp:2},value:v,period:cur.label,text:rate(v),snapshot:true,noise:false};[["prev",cB],["yoy",cP]].forEach(function(z){if(!z[1])return;var b=r.get(z[1].base.sc,z[1].base.scope,z[1].base.ps);if(b==null)return;var d=v-b;t[z[0]]={label:z[1].plan?z[1].word:z[1].base.label,value:b,change:{text:sbps(d)+(r.dir&&Math.round(d*100)?d*r.dir>0?" favorable":" unfavorable":"")}}});out.push(t)});
  return out.slice(0,4);
}

/* ================= the whole report ================= */
var STOCKS=["forest","sand","rust","green","sky","brown","navy","plum","burgundy"];
function strings(b){var o=[],n=0;(function w(x,d){if(n>400||d>7||x==null)return;if(typeof x==="string"){if(x.length>1&&x.length<80){o.push(x);n++}return}if(Array.isArray(x)){x.forEach(function(y){w(y,d+1)});return}if(typeof x==="object")Object.keys(x).forEach(function(k){if(k!=="facts")w(x[k],d+1)})})([b.states],0);return o}
function hash(s){var h=5381;for(var i=0;i<s.length;i++)h=(h*33^s.charCodeAt(i))>>>0;return h.toString(36)}
function compose(rep,lay,config){
  config=config||{};if(!lay||config.book===false)return null;var force=config.recipe==="bank";if(config.recipe&&!/^(auto|bank)$/.test(config.recipe))return null;if(!lay.sure&&!force)return null;
  MONEY={t:"currency",sym:"$",auto:1};
  var X=cube(lay,config);if(!X||X.last<0)return null;if(lay.filed&&X.K===1e6&&![lay].concat(Object.keys(lay.more||{}).map(function(k){return lay.more[k]})).some(function(l){return l.rows.some(function(r){return /\d\.\d/.test(r[r.length-1])&&!/%/.test(r[r.length-1])})}))MONEY.step=1e6;statement(X);
  function ready(X,lay){X.cols=[lay.line,lay.unit,lay.period].concat(lay.values.slice(0,6).map(function(v){return v.c})).filter(Boolean).map(function(c){return c.name}).filter(function(n,i,a){return a.indexOf(n)===i});X.colsSaid=X.cols.map(q).join(", ");
  X.untiedSaid=function(){return X.untied?"The lines listed do not add up to every total in the file; the difference is shown as "+q("Other")+".":X.gap?"Part of the result is not itemized in the file and is shown as "+q("Not itemized")+".":""};
  X.excluded=[X.T.length?list(X.T.map(function(u){return q(X.units[u].name)}))+", which already includes the others":"",X.lines.some(function(l){return l.sub})?count(X.lines.filter(function(l){return l.sub}).length,"subtotal line")+", used to check the lines and never added to them":"",X.skipped?count(X.skipped,"row")+" with no amount":""].filter(Boolean).join("; ")||"None";
  X.ratios=ratioSeries(X);return X}
  ready(X,lay);
  /* a filing keeps its segments, margin table and balances as tables of their own (filing.js) */
  var more={};Object.keys(lay.more||{}).forEach(function(k){var l=lay.more[k],Z=null;try{Z=cube(l,config)}catch(e){Z=null}if(!Z||Z.last<0)return;statement(Z);more[k]=ready(Z,l)});
  DR={X:X,more:more,mix:lay.mix,table:lay.more&&lay.more.nim&&lay.more.nim.table11||lay.table11||null};
  var fs=[],errors=[];[pagePop,pageBudget,pageBalances,pagePpnr,pageRateVol,pageLob,pageFlux,pageTrend,pageTracking,pageOutlook,pageRatio].forEach(function(p){try{var Z=p===pageLob&&more.seg||p===pageRateVol&&more.nim||p===pageBalances&&more.bal||X,f=Z.H||p===pageRatio||p===pageBalances?p(Z):null;if(f)fs.push(f)}catch(e){errors.push(p.name+": "+(e&&e.message||e));if(typeof console!=="undefined"&&console.warn)console.warn("Sightline bank page",p.name,e)}});
  if(more.seg){var sl9=pageFlux(more.seg);if(sl9)fs.push(sl9)}
  if(more.sheet){var bs9=pageBalances(more.sheet);if(bs9)fs.push(bs9)}
  if(lay.past)Object.keys(HIST).forEach(function(k){try{var h9=pageHistory(X,k);if(h9)fs.push(h9)}catch(e){errors.push("history: "+(e&&e.message||e))}});
  if(!fs.length)return null;
  /* pages that belong to the standard order: in the report when that order is chosen, otherwise under Edit */
  var extra=[];[pageFlows,function sideFee(Z){return pageSide(Z,"fee")},function sideNie(Z){return pageSide(Z,"nie")},pagePeople].forEach(function(p){try{var f=X.H&&p(X);if(f)extra.push(f)}catch(e){errors.push(p.name+": "+(e&&e.message||e));if(typeof console!=="undefined"&&console.warn)console.warn("Sightline bank page",p.name,e)}});
  /* the bank as a whole and its segments come before the balances */
  if(more.seg){var at9=function(id){return fs.filter(function(f){return f.id==="bank|"+id})[0]},o9=["pop","budget","earn","lob","seglines","ppnr","ratevol","margin","balances","growth","credit","flux","ratio","sheet"].map(at9).filter(Boolean);fs=o9.concat(fs.filter(function(f){return o9.indexOf(f)<0}))}
  function isPlan(k,f){return /\|budget$/.test(f.id)||k.split("|").some(function(x){return x==="B"||x==="F"})}
  if(lay.caution||lay.madeUp||lay.both)fs.concat(extra).forEach(function(f){Object.keys(f.book.states).forEach(function(k){var s=f.book.states[k],pl=isPlan(k,f),t=pl?lay.madeUp?"The budget is illustrative, made up for testing.":"":lay.caution?"The file says "+lay.caution+" is pre-merger, so the two are not like for like.":lay.both&&/PY/.test(k)?f.id==="bank|sheet"?"Year end is pro forma, with both banks at fair value.":"2025 is both banks combined, before purchase accounting.":"",at=s.read&&s.read.filter(function(x){return x[0]==="So what"})[0];if(!s.read||!t)return;if(at)at[1]=t+" "+at[1];else s.read.splice(1,0,["So what",t]);s.deck=s.read.map(function(x){return x[1]}).join(" ");if(k===f.book.initial)f.detail=s.deck})});
  /* with nothing to itemize, the rate and volume split says more than the bridge */
  if(X.H==="nii"&&X.S.nii.leaf.length<2){var rv=fs.filter(function(f){return f.id==="bank|ratevol"})[0];if(rv){fs=fs.filter(function(f){return f!==rv});fs.splice(1,0,rv)}}
  /* the caveat about totals that do not tie is known only once every page has been worked out */
  var ck=config.book||{};if(ck.lead){var l0=fs.filter(function(f){return f.id===ck.lead})[0];if(l0)fs=[l0].concat(fs.filter(function(f){return f!==l0}))}
  var shown=Math.min(lay.past?15:11,fs.length);fs=fs.concat(extra);fs.forEach(function(f,i){f.book.plate.stock=STOCKS[i%STOCKS.length];f.book.labels=strings(f.book);var c=X.untiedSaid();if(c&&/pop|budget|\|fee$|\|nie$/.test(f.id)){f.book.numbers.caveat=c;f.caveats=[c]}});
  /* totals in the file, checked against their own lines */
  var ties=0,off=[];["nii","fee","rev","nie","ppnr","pti","ni"].forEach(function(g){var G=X.S[g];if(!G||!G.sub||X.noActual)return;var s=sel("A",full(X,"A","m",[X.last])?"m":"ytd",[X.last]),a=lv(X,G.sub,s),b;if(PARTS[g]){var t=0,n=0;PARTS[g].forEach(function(p){if(p===g||p==="rev"&&(X.S.nii.has||X.S.fee.has))return;var w=gval(X,p,s);if(w!=null){n++;t+=SIGN[p]*w}});b=n>1?t:null}else b=G.leaf.length>1?leafSum(X,g,s):null;if(a==null||b==null)return;if(Math.abs(a-b)<=tol(X,a,G.leaf.length||4))ties++;else off.push(q(G.sub.name)+" is "+M(a)+" but its lines add up to "+M(b))});
  if(ties)X.notes.unshift({level:"info",text:count(ties,"total")+" in the file "+(ties===1?"agrees":"agree")+" with the lines under "+(ties===1?"it":"them")+" for "+(X.periods[X.last].label||"the period")+"."});
  if(off.length)X.notes.unshift({level:"warn",text:off.slice(0,3).join("; ")+(X.periods[X.last].label?" for "+X.periods[X.last].label:"")+". The total in the file is used."});
  var unk=X.lines.filter(function(l){return !l.known&&!l.sub});if(unk.length)X.notes.push({level:"info",text:(X.H==="other"?"":"Not part of the income statement figures: ")+list(unk.slice(0,5).map(function(l){return q(l.name)}))+(unk.length>5?" and "+(unk.length-5)+" more":"")+". "+(unk.length===1?"Its":"Their")+" nature is not known, so no variance on "+(unk.length===1?"it":"them")+" is called favorable or unfavorable."});
  if(!X.noActual)[["B","budget"],["F","forecast"]].forEach(function(z){if(z[0]==="F"&&X.fIsA)return;var c=compare(X,z[0],"m")||compare(X,z[0],"ytd");if(!c)return;var no=X.lines.filter(function(l){return l.kind==="flow"&&!l.sub&&l.group!=="memo"&&lv(X,l,c.cur)&&lv(X,l,c.base)==null});if(no.length)X.notes.unshift({level:"warn",text:"The file has no "+z[1]+" for "+list(no.slice(0,5).map(function(l){return q(l.name)}))+(no.length>5?" and "+(no.length-5)+" more":"")+", so the whole amount counts as a variance."})});
  /* the units against the file's own total, and what the file does not hold */
  if(X.T.length===1&&X.U.length>1&&X.H&&!X.noActual){var s9=sel("A",full(X,"A","m",[X.last])?"m":"ytd",[X.last]),t9=gval(X,X.H,s9,[X.T[0]]),u9=gval(X,X.H,s9,X.U);if(t9!=null&&u9!=null){if(Math.abs(t9-u9)<=tol(X,t9,X.U.length))X.notes.push({level:"info",text:"The "+X.lay.noun[2]+" add up to "+q(X.units[X.T[0]].name)+" for "+low(gname(X,X.H))+"."});else X.notes.unshift({level:"warn",text:q(X.units[X.T[0]].name)+" is "+M(t9)+" for "+low(gname(X,X.H))+" but the "+X.lay.noun[2]+" add up to "+M(u9)+"."})}}
  if(!X.noActual){var has=function(b){return !!(compare(X,b,"m")||compare(X,b,"ytd"))},gone=[has("B")?"":"a budget",has("F")||X.fIsA?"":"a forecast",has("PY")?"":"the prior year",more.bal||more.sheet||X.lines.some(function(l){return l.group==="bal"})?"":"loan and deposit balances",more.seg||X.U.length>1?"":"lines of business",X.lines.some(function(l){return /\b(ftes?|headcount)\b|full[ -]?time equiv/i.test(l.name)})?"":"headcount"].filter(Boolean);if(gone.length)X.notes.push({level:"info",text:"Not in this file, so not covered: "+list(gone)+"."})}
  if(lay.madeUp)X.notes.unshift({level:"warn",text:"The budget in this file is marked as illustrative. Its variances are for testing only."});if(lay.tabs)X.notes.unshift({level:"info",text:"The tabs "+list(lay.tabs.map(q))+" were read together."+(lay.filed?" The other tabs are under Sheet.":"")});
  if(X.choice&&X.choice.status==="unresolved")X.notes.unshift({level:"warn",text:"The sheet does not say whether amounts are in dollars or thousands. They are shown as dollars; change it under how the file was read."});
  rep.findings=fs;rep.shown=shown;rep.kpis=tiles(X);rep.ratios=[];rep.recipe={id:"bank",label:"Bank financials",confidence:1};rep.quality=X.notes;
  var sc={A:0,B:0,F:0,PY:0,PM:0};Object.keys(X.cov).forEach(function(k){sc[k.split("|")[0]]=1});
  var SN={A:"actual",B:"budget",F:"forecast",PY:"prior year",PM:"prior period"},nl=X.lines.filter(function(l){return !l.sub}).length||X.lines.length,closedN=X.kind==="none"||X.noActual?0:closed(X).length,said=[["A","actual"],["B","budget"],["F","forecast"],["PY","prior year"],["PM","prior period"]].filter(function(z){return sc[z[0]]}).map(function(z){return z[1]});
  var KD={A:"actual",B:"budget",F:"forecast",PY:"prioryear",PM:"priormonth"},dec=[{field:"(row)",kind:lay.line?"one line of the statement"+(lay.unit&&!lay.wide?" for one "+lay.noun[1]:"")+(lay.period?" in one period":""):lay.values.some(function(v){return v.metric})?"one period, with a column for each line":"one "+(lay.unit?lay.noun[1]:"row"),status:"inferred",evidence:lay.line?[count(nl,"line")+" in "+q(lay.line.name)]:[],alt:null,unit:""}];
  lay.values.slice(0,14).forEach(function(v){var k=v.metric?classify(v.metric):null;dec.push({field:v.c.name,kind:k&&k.kind==="level"?"balancesheet":k&&k.kind==="rate"?"bankrate":KD[v.sc||"A"],status:"inferred",evidence:[v.sc?"the heading says so":lay.scenario?"the scenario is in "+q(lay.scenario.name):"no scenario is named, so it is read as actual"],alt:null,unit:""})});
  var line=[{text:X.rowsUsed.toLocaleString("en-US")+" rows, "+count(nl,"line"),edit:"grain"},{text:cap(list(said)),edit:"measure"}];if(more.seg)line.push({text:count(more.seg.U.length,more.seg.lay.noun[1],more.seg.lay.noun[2]),edit:"measure"});if(X.U.length>1)line.push({text:count(X.U.length,lay.noun[1],lay.noun[2]),edit:lay.unit?"dim":"measure",field:lay.unit?lay.unit.name:undefined});if(X.periods[X.last].label)line.push({text:"Latest close "+X.periods[X.last].label,edit:"measure"});if(X.choice)line.push({text:"Amounts in "+X.unitSaid,edit:"bank:units",field:"bank:units"});else line.push({text:"Amounts in "+X.unitSaid,edit:"measure"});
  var last=X.periods[X.last];
  rep.book={v:2,period:last&&last.y&&/^(?:month|quarter|year)$/.test(X.kind)?{kind:X.kind,y:last.y,m:last.m}:null,revision:hash([X.rowsUsed,X.periods.length,X.lines.length,X.H?gval(X,X.H,sel("A","m",[X.last])):0,lay.values.length].join("|")),grain:{kind:"bank",text:dec[0].kind,status:"inferred",clue:dec[0].evidence[0]||"",noun:"line"},importLine:line,decisions:dec,relations:[],choices:X.choice?[X.choice]:[],
    rejected:[{claim:"Why a variance happened",reason:"The file shows which lines moved, not the cause.",rule:"unsound"}].concat(X.fIsA?[{claim:"Actual against forecast for closed periods",reason:"The forecast repeats the actuals there, so the difference is always zero.",rule:"unsound"}]:[]),lead:fs[0].id,order:fs.slice(0,shown).map(function(f){return f.id}),summary:fs.slice(0,4).map(function(f){return f.headline}),pin:ck.pin||null,stale:[],errors:errors,source:{rows:X.rowsUsed,columns:lay.cols.length,skipped:[],wide:null}};
  fs.forEach(function(f){Object.keys(f.book.states).forEach(function(k){var s=f.book.states[k];delete s.wf;delete s.ch;delete s.sum;delete s.facts})});
  rep.bank={closed:closedN};
  return X;
}
EA.bank={sniff:sniff,join:join,scenarioTab:scenarioTab,cube:cube,compose:compose,classify:classify,head:head,num:num,period:peelPeriod,_:{statement:statement,gval:gval,sel:sel,parts:parts,compare:compare}};
if(typeof module!=="undefined"&&module.exports)module.exports=EA;
})(typeof self!=="undefined"?self:globalThis);
