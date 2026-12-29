/* A quarterly filing in a workbook: the income statement on one tab, segments, average balances and period-end balances on others, with
   headings such as "Three Months Ended September 30," over the years. The tabs are read together. Each amount becomes one row (line, segment,
   period, scenario), and those rows go through the same bank reader as any other file, so every figure stays the one in the workbook.
   The statement, the segments, the margin table and the balances are kept apart, because adding them together would count money twice. */
(function(root){
"use strict";
var EA=root.EA=root.EA||{},B=EA.bank;if(!B)return;
var MON=["january","february","march","april","may","june","july","august","september","october","november","december"],SHORT=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
var RE_M="("+MON.join("|")+"|"+SHORT.join("|").toLowerCase()+")\\.?";
var SPAN=new RegExp("\\b(three|six|nine|twelve|3|6|9|12)[ -]months?(?: period)? ended(?: "+RE_M+"(?: (\\d{1,2}))?)?","i"),YEARS=new RegExp("\\byears?(?: |-)ended(?: "+RE_M+"(?: (\\d{1,2}))?)?","i"),DAY=new RegExp("\\b"+RE_M+" (\\d{1,2}),? (20\\d\\d)\\b","i");
var N={three:3,six:6,nine:9,twelve:12,"3":3,"6":6,"9":9,"12":12};
function txt(v){return v==null?"":String(v).replace(/[\u00a0\s]+/g," ").trim()}
function mon(s){return s?SHORT.map(function(x){return x.toLowerCase()}).indexOf(s.slice(0,3).toLowerCase())+1:0}
function isNum(v){var s=txt(v);return !!s&&!/^20\d\d$/.test(s)&&!/^[-\u2013\u2014]+$/.test(s)&&B.num(v)!=null}
/* footnote marks, and words that only say a figure can go either way */
function clean(s){return txt(s).replace(/(?:\s*\(\d{1,2}\))+\s*$/,"").replace(/ \((?:loss(?:es)?|expense|benefit|reversal of|deficit)\)(?= )/gi,"").replace(/\bfor \(reversal of\) /i,"for ").replace(/\s*:$/,"").trim()}
/* what one column of headings says: a span of months or a date, and whatever words are left */
function column(parts){
  var s=parts.join(" | "),m,o={span:0,m:0,d:0,y:0,rest:""};
  if((m=SPAN.exec(s))){o.span=N[m[1].toLowerCase()];o.m=mon(m[2]);o.d=+m[3]||0}
  else if((m=YEARS.exec(s))){o.span=12;o.m=mon(m[1]);o.d=+m[2]||0}
  if(m)s=s.replace(m[0]," ");
  var d=DAY.exec(s);if(d&&!o.span){o.m=mon(d[1]);o.d=+d[2];o.y=+d[3];s=s.replace(new RegExp(d[0].replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"g")," ")}
  var y=/\b(20\d\d)\b/.exec(s);if(y&&!o.y){o.y=+y[1];s=s.replace(y[0]," ")}
  o.rest=s.replace(/\bas of\b/gi," ").replace(/\((?:\d{1,2}|unaudited)\)/gi," ").split("|").map(function(x){return x.replace(/^[\s,]+|[\s,]+$/g,"")}).filter(Boolean).filter(function(x,i,a){return a.indexOf(x)===i});
  /* "Actual" and "Budget" under a period or a segment say which figure it is; a column of differences is not a figure of its own */
  o.sc="A";o.diff=o.rest.some(function(x){return /\bbetter\b|\bworse\b|\bvariance\b|^above\b/i.test(x)});
  o.rest=o.rest.filter(function(x){var k=/^(?:actuals?|(?:as )?reported)$/i.test(x)?"A":/^(?:budget|plan)$/i.test(x)?"B":/^(?:forecast|outlook)$/i.test(x)?"F":"";if(k){o.sc=k;o.told=true}return !k}).join(" ");
  return o;
}
/* a tab as blocks: rows of headings, then the rows under them */
function blocks(tab){
  var rows=tab.rows,out=[],cur=null,inHead=false;
  rows.forEach(function(r){
    var right=r.slice(1).filter(function(c){return txt(c)});if(!right.length){inHead=false;if(cur&&txt(r[0]))cur.body.push({name:txt(r[0]),head:true});return}
    if(!right.some(isNum)&&right.some(function(c){return /[a-z]|^20\d\d$/i.test(txt(c))})&&!right.every(function(c){return /^(?:nm|n\/?[am]|[-\u2013\u2014]+)$/i.test(txt(c))})){if(!inHead){cur={tab:tab.name,heads:[],body:[],unit:""};out.push(cur)}inHead=true;cur.heads.push(r);if(txt(r[0]))cur.unit=txt(r[0]);return}
    inHead=false;if(cur&&txt(r[0]))cur.body.push({name:txt(r[0]),r:r})});
  return out.filter(function(b){return b.body.some(function(x){return x.r})}).map(function(b){
    var W=0,f=b.heads.map(function(h){var l="";W=Math.max(W,h.length);return h.map(function(c,j){if(!j)return "";var t=txt(c);if(t)l=t;return l})});
    b.body.forEach(function(x){if(x.r)W=Math.max(W,x.r.length)});b.cols=[];
    for(var j=1;j<W;j++){var c=column(f.map(function(h){return h[j]!=null?h[j]:h[h.length-1]||""}).filter(Boolean));c.j=j;if(c.y&&(c.m||c.span)&&!c.diff)b.cols.push(c)}
    b.plan=b.cols.some(function(c){return c.sc!=="A"});if(b.plan)b.cols=b.cols.filter(function(c){return c.told});
    b.text=b.tab+" | "+b.unit;return b});
}
function scaleSaid(s){return /\bmillions\b|\$ ?mm\b/i.test(s)?1e6:/\bthousands\b|\$000/i.test(s)?1e3:/\bbillions\b/i.test(s)?1e9:0}
function key(c){return c.y*100+c.m}
function keysOf(cs){return cs.map(key).filter(function(k,i,a){return a.indexOf(k)===i})}
/* the history on one tab: a line to a row, a quarter to a column. Only quarters in a row that end with the latest close are used. */
var RUN=[["core",/^pre-provision net revenue (?:before|excluding|adjusted)\b/i],["ni",/^net income (?:available|attributable) to common/i],["nii",/^net interest income$/i],["fee",/^total non-?interest (?:revenue|income)$/i],["nie",/^total non-?interest expense$/i],["eff",/^expense before merger costs/i],
  ["nim",/^net interest margin/i],["ly",/^yield on loans/i],["cd",/^cost of total deposits/i],["cib",/^cost of interest[ -]bearing deposits/i],
  ["loans",/^(?:total )?loans, net of|^total loans$/i],["deps",/^total deposits$/i],["ltd",/^loans to deposits/i],
  ["nco",/^net charge-offs to average loans/i],["npl",/^non-?performing loans to loans/i],["acl",/^allowance for (?:loan|credit) losses to loans/i],["fte",/^full[ -]?time equiv/i]];
function history(runs,end){
  var PF=/^\(?(?:combined|pro ?forma)\)?$/i,best=null;
  runs.forEach(function(t){var H={tab:t.tab,at:{},rows:{}};
    t.bl.forEach(function(b){var cs=b.cols.filter(function(c){return (c.span===3||!c.span&&c.d)&&c.m%3===0&&c.sc==="A"&&(!c.rest||PF.test(c.rest))});if(keysOf(cs).length!==cs.length||cs.length<4)return;var K=scaleSaid(b.unit)||1;
      b.body.forEach(function(x){if(!x.r)return;var n=clean(x.name);RUN.forEach(function(z){if(H.rows[z[0]]||!z[1].test(n))return;var v={},any=0;
          cs.forEach(function(c){var q=x.r[c.j],p=isNum(q)?B.num(q):null;if(!p)return;any++;H.at[key(c)]=H.at[key(c)]||{y:c.y,m:c.m,pf:PF.test(c.rest)};var isR=p.pct||/%/.test(txt(q))||/^(?:eff|nim|ly|cd|cib|ltd|nco|npl|acl)$/.test(z[0]);
            v[key(c)]=isR?(p.pct?p.v:p.v*100):(PF.test(c.rest)&&K===1e6?Math.round(p.v):p.v)*K});
          if(any===cs.length)H.rows[z[0]]={name:n,v:v}})})});
    var ks=Object.keys(H.at).map(Number).sort(function(a,b){return a-b}),n=ks.length;if(n<4||ks[n-1]!==end)return;
    for(var i=n-1;i>0;i--){var a=H.at[ks[i-1]],b2=H.at[ks[i]];if(b2.y*12+b2.m-a.y*12-a.m!==3)break}ks=ks.slice(i);if(ks.length<4)return;
    var o={tab:t.tab,per:ks.map(function(k){var a=H.at[k];return {y:a.y,m:a.m,q:a.m/3,label:"Q"+a.m/3+" "+a.y,pf:a.pf}}),rows:{}};
    Object.keys(H.rows).forEach(function(g){var r=H.rows[g],vs=ks.map(function(k){return r.v[k]});if(vs.every(function(v){return v!=null&&isFinite(v)}))o.rows[g]={name:r.name,v:vs}});
    if(!best||Object.keys(o.rows).length>Object.keys(best.rows).length)best=o});
  return best&&Object.keys(best.rows).length?best:null;
}
/* the section every line of a statement sits in: from the heading above it, or from the total that closes a run of lines */
function sections(body){
  var sec="",run=[],out=[];
  function whole(n){var s=n.toLowerCase().replace(/non-interest/g,"noninterest").replace(/^total /,"");return /^noninterest (?:revenue|income)s?$/.test(s)?"fee":/^noninterest expenses?$/.test(s)?"nie":/^interest (?:income|revenue)$/.test(s)?"intinc":/^interest expenses?$/.test(s)?"intexp":""}
  body.forEach(function(x){var n=clean(x.name),w=whole(n);
    if(x.head){sec=w;run=[];return}
    var k=B.classify(n),o={name:n,r:x.r,sec:"",sub:false};out.push(o);
    if(/^total /i.test(n)&&w){run.forEach(function(p){if(!p.sec)p.sec=w});run=[];sec="";o.total=w;o.sub=true;return}
    if(w){o.total=w;o.sub=true;run=[];sec="";return}
    if(!sec&&k&&(k.sub&&/^(nii|ni|pti|ppnr|skip)$/.test(k.group)||/^(prov|tax)$/.test(k.group))){run=[];return}
    o.sec=sec;run.push(o)});
  return out;
}
var CL={fee:{group:"fee",kind:"flow",coef:1,dir:1},nie:{group:"nie",kind:"flow",coef:1,dir:-1},intinc:{group:"nii",kind:"flow",coef:1,dir:1,part:"intinc"},intexp:{group:"nii",kind:"flow",coef:-1,dir:-1,part:"intexp"}};
function lower(s){return /^[A-Z][a-z]/.test(s)&&!/^(?:Federal Home)/.test(s)?s.charAt(0).toLowerCase()+s.slice(1):s}
/* "Deposits" inside interest expense is the interest paid on them */
/* a bare "Other" is one line in fee income and a different one in expense */
function named(o){if(/^other$/i.test(o.name)&&/^(?:fee|nie)$/.test(o.sec))return "Other non-interest "+(o.sec==="fee"?"income":"expense");var n=o.name.replace(/^Federal funds (purchased|sold).*$/i,"fed funds "+"$1"+" and repurchase agreements");return /^int(?:inc|exp)$/.test(o.sec)&&!/\binterest\b/i.test(n)?"Interest on "+lower(n.replace(/, including fees$/i,"")):n}
function force(F,name,c,more){F[name.toLowerCase()]=Object.assign({sub:false,maybe:false,known:true,role:null},c,more||{})}
var BAL={group:"bal",kind:"level",coef:1,dir:0};

/* tabs: [{name, rows}] -> {grid, lay} or null when this is not a filing */
function filing(tabs,env){
  var all=[],plans=[],runs=[],words=[],caution="",madeUp=false,merged=false;
  tabs.forEach(function(t){if(!t.rows)return;var few=t.rows.length<40,bl=blocks(t);
    /* a tab with four quarters or more across is a history of its own. It feeds the trend pages and never the comparison of two periods. */
    if(bl.some(function(b){return keysOf(b.cols.filter(function(c){return c.span===3&&c.m})).length>=4})){runs.push({tab:t.name,bl:bl});if(t.rows.slice(0,8).some(function(r){return /\bmerger\b/i.test(txt(r[0]))}))merged=true;return}
    bl.forEach(function(b){
      /* a budget beside the actuals: its actuals repeat the statement tabs, so only the plan is taken from it */
      if(b.plan){b.cols=b.cols.filter(function(c){return c.sc!=="A"});plans.push(b);if(t.rows.slice(0,6).some(function(r){return /\billustrative\b|\bmade up\b|\bhypothetical\b/i.test(txt(r[0]))}))madeUp=true}else all.push(b)});
    t.rows.forEach(function(r){r.forEach(function(c){var s=txt(c);if(!s)return;var m=!caution&&/\b(20\d\d)\b[^.]{0,60}\bpre-?merger\b/i.exec(s);if(m)caution=m[1];if(few&&words.length<60&&s.length<200)words.push(s)})})});
  var spans=function(b){return b.cols.filter(function(c){return c.span&&c.m})},dates=function(b){return b.cols.filter(function(c){return !c.span&&c.d})},plain=function(c){return !c.rest||/^(?:amounts?|balances?)$/i.test(c.rest)};
  /* a tab that sets this year against a combined or pro forma year is the fair comparison after a merger, so it is read before the tabs as reported */
  var like={},PF=/^\(?(?:combined|pro ?forma)\)?(?=\s|$)\s*/i,both=false;
  all.forEach(function(b){var f=b.cols.filter(function(c){return PF.test(c.rest)}),y=Math.max.apply(null,b.cols.map(function(c){return c.y}));if(f.length&&b.cols.some(function(c){return !PF.test(c.rest)&&c.y===y})&&f.every(function(c){return c.y<y}))like[b.tab]=1});
  all.forEach(function(b){if(like[b.tab])b.cols.forEach(function(c){if(PF.test(c.rest)){c.pf=/pro/i.test(c.rest)?"pro forma":"combined";c.rest=c.rest.replace(PF,"")}})});
  all=all.filter(function(b){return like[b.tab]}).concat(all.filter(function(b){return !like[b.tab]}));
  /* the income statement: the block that runs from interest income to net income, by period */
  /* the latest quarter, the one before it and the same one last year: the tab that has all three is read first */
  function run3(cs){var q=cs.filter(function(c){return c.span===3}).map(function(c){return c.y*12+c.m}),e=Math.max.apply(null,q);return q.indexOf(e-3)>=0&&q.indexOf(e-12)>=0}
  var IS=null,lines=0;all.forEach(function(b){var cs=spans(b).filter(plain);if(cs.length<2)return;var s=sections(b.body),has=function(g){return s.some(function(o){var k=B.classify(o.name);return k&&k.group===g&&k.sub})};
    if(has("nii")&&has("ni")&&s.some(function(o){return o.total==="nie"})&&(IS&&like[IS.b.tab]?like[b.tab]&&s.length>lines:like[b.tab]||(run3(cs)!==(IS?run3(IS.cs):false)?run3(cs):s.length>lines))){IS={b:b,cs:cs,s:s};lines=s.length}});
  if(!IS)return null;
  var end=Math.max.apply(null,IS.cs.map(key)),Y=Math.floor(end/100),Mo=end%100,year=!IS.cs.some(function(c){return c.span<12}),qs=IS.cs.some(function(c){return c.span===3});
  if(!year&&Mo%3)return null;
  var K=scaleSaid(IS.b.unit)||scaleSaid(words.join(" | "))||0,used={};
  function per(c){return year?String(c.y):"Q"+Math.ceil(c.m/3)+" "+c.y}
  both=IS.cs.some(function(c){return c.pf&&c.y===Y-1});
  function sc(c){return {A:"Actual",B:"Budget",F:"Forecast"}[c.sc]+(!year&&c.span>3?" YTD":"")}
  function val(r,c,pct){var v=r[c.j],x=isNum(v)?B.num(v):null;/* a combined year adds figures kept to the thousand; it is read to the million like the columns beside it */
    if(x&&c.pf&&K===1e6&&!pct&&!x.pct)return String(Math.round(x.v));return x==null?"":pct&&!/%/.test(txt(v))?(Math.round(x.v*1e6)/1e4)+"%":txt(v)}
  function same(b){var k=scaleSaid(b.unit);return !k||!K||k===K}
  function use(b){used[b.tab]=1}
  /* one long table, read by the same reader as any other file */
  function make(rows,noun,F,o){
    var h=["Line item"].concat(noun?[noun]:[],["Period","Scenario",K===1e6?"Amount ($ in millions)":K===1e3?"Amount ($000s)":"Amount"]),lay=B.sniff([h].concat(rows),{name:"",tab:""});
    if(!lay)return null;lay.force=F;return Object.assign(lay,o||{})}
  /* 1. the statement for the whole bank, to net income */
  var main=[],F={},done=false;IS.s.forEach(function(o){if(done)return;var k=B.classify(o.name),nm=named(o);if(/per (?:common |diluted |basic )*share|shares outstanding/i.test(o.name))return;
    if(o.sec)force(F,nm,CL[o.sec]);IS.cs.forEach(function(c){var v=val(o.r,c);if(v!=="")main.push([nm,per(c),sc(c),v])});if(k&&k.group==="ni")done=true});
  use(IS.b);
  var has={};main.forEach(function(x){has[x[0].toLowerCase()]=1});
  plans.forEach(function(b){var cs=spans(b).filter(plain);if(!cs.length||!same(b))return;var over=false;sections(b.body).forEach(function(o){var nm=named(o);if(over||!has[nm.toLowerCase()])return;use(b);cs.forEach(function(c){var v=val(o.r,c);if(v!=="")main.push([nm,per(c),sc(c),v])});var k=B.classify(o.name);if(k&&k.group==="ni")over=true})});
  /* 2. the margin table: average balances, yields and rates */
  var mix=[],nim=null;all.forEach(function(b){if(nim||!same(b))return;var cs=b.cols.filter(function(c){return c.span===(qs?3:IS.cs[0].span)}),pick=function(re){return cs.filter(function(c){return re.test(c.rest)})},bal=pick(/average balance/i),rt=pick(/yield|rate/i),it=pick(/^interest\b/i).filter(function(c){return !/rate|yield/i.test(c.rest)});
    if(bal.length<2||rt.length<2||!it.length)return;var F4={},rows=[],find=function(re){return b.body.filter(function(x){return x.r&&re.test(clean(x.name))})[0]},ea=find(/total (?:interest[ -])?earning assets/i),te=find(/net interest income.*margin/i);if(!ea||!te)return;
    var was=function(vs,y,m){var x=vs.filter(function(x){return x.c.y===y&&x.c.m===m})[0];return x?x.v:""};
    var tx=/taxable[ -]equivalent/i.test(te.name),nn="Net interest income"+(tx?" (taxable equivalent)":"");
    bal.forEach(function(c){rows.push(["Average earning assets",per(c),"Actual",val(ea.r,c)])});it.forEach(function(c){rows.push([nn,per(c),"Actual",val(te.r,c)])});
    if(rows.some(function(r){return !r[3]}))return;
    force(F4,"Average earning assets",BAL,{role:"ea",avg:true});
    nim={rows:rows,F:F4};use(b);
    /* the table itself, for the numbers under the rate and volume page */
    if(cs.length>=6){var two=bal.slice(0,both?3:2),grid=[];b.body.forEach(function(x){if(!x.r)return;var line=[clean(x.name)],any=false;two.forEach(function(c,i){[c,it[i],rt[i]].forEach(function(q,j){var v=q?x.r[q.j]:"",z=isNum(v)?B.num(v):null;if(z)any=true;line.push(z?{v:z.v*(j===2&&z.pct?.01:1),k:j===2?"r":"m"}:null)})});if(any)grid.push(line)});nim.table={per:two.map(function(c){return per(c)+(c.pf?" "+c.pf:"")}),rows:grid}}
    plans.forEach(function(q){var c=spans(q).filter(plain).filter(function(c){return c.span===bal[0].span&&key(c)===end})[0];if(!c||!same(q))return;var on9=function(re){return q.body.filter(function(x){return x.r&&re.test(clean(x.name))&&val(x.r,c)!==""})[0]},e=on9(/^average (?:interest[ -])?earning assets$/i),t=on9(/^net interest income,? \(?taxable/i),m=on9(/^net interest margin/i);
      if(e&&t){rows.push(["Average earning assets",per(c),sc(c),val(e.r,c)],[nn,per(c),sc(c),val(t.r,c)]);use(q)}if(m)main.push(["Net interest margin"+(tx?" (taxable equivalent)":""),per(c),sc(c),val(m.r,c,true)])});
    [["Net interest margin"+(tx?" (taxable equivalent)":""),te,{dir:1,role:"nim"}],["Yield on loans",find(/^(?:total )?loans\b(?!.*held for sale)/i),{dir:1}],["Yield on earning assets",ea,{dir:1}],["Cost of interest-bearing deposits",find(/total interest[ -]bearing deposits/i),{dir:-1}],["Cost of interest-bearing liabilities",find(/total interest[ -]bearing liabilities/i),{dir:-1}]].slice(0,5).forEach(function(z){if(!z[1])return;var vs=rt.map(function(c){return {c:c,v:val(z[1].r,c,true)}}).filter(function(x){return x.v});if(vs.length<2)return;force(F,z[0],{group:"rate",kind:"rate",coef:1},z[2]);vs.forEach(function(x){main.push([z[0],per(x.c),"Actual",x.v])});mix.push({name:z[0],now:vs[0].v,was:was(vs,Y-1,Mo)||(both?"":vs[1].v),pm:Mo===3?was(vs,Y-1,12):was(vs,Y,Mo-3)})})});
  /* 3. segments across the top, one block to a period */
  var seg=[],FS={},fte=[],got={},seen={};
  /* "Other expenses (benefit)" in one table and "Other expenses (benefits)" in the next are one line */
  function alike(n){var k=n.toLowerCase().replace(/\s*\((?:loss|losses|benefit|benefits|expense|expenses)\)/g,"");return seen[k]||(seen[k]=n)}all.concat(plans).forEach(function(b){var cs=spans(b).filter(function(c){return !plain(c)}),nm=cs.map(function(c){return c.rest}),tot=nm.filter(function(n){return /\bconsolidated\b|\btotal\b/i.test(n)});
    if(same(b)&&cs.length>=3&&tot.length&&!/balance|yield|change|%/i.test(nm.join(" "))){var s=sections(b.body);if(!s.some(function(o){var k=B.classify(o.name);return k&&k.group==="nii"}))return;
      /* one bank of two is not a year to compare with, and a period is read from one tab only */
      cs=cs.filter(function(c){var k=per(c)+"|"+sc(c)+"|"+c.rest;if(both&&c.y<Y&&!c.pf||got[k]&&got[k]!==b)return false;got[k]=b;return true});if(!cs.length)return;use(b);
      s.forEach(function(o){var nm9=alike(o.name);if(o.sec)force(FS,nm9,CL[o.sec]);cs.forEach(function(c){var v=val(o.r,c);if(v!=="")seg.push([nm9,c.rest,per(c),sc(c),v])})});return}
    dates(b).forEach(function(c){var ago=(Y-c.y)*12+Mo-c.m;/* the latest date and the quarter before it; a year ago only when it is the same bank */if(ago&&ago!==3&&(ago!==12||both)||!/\bconsolidated\b|\btotal\b/i.test(c.rest))return;b.body.forEach(function(x){if(x.r&&/full[ -]?time equiv|headcount/i.test(x.name)&&val(x.r,c)&&!fte.some(function(q){return q[1]===per(c)&&q[2]===sc(c)}))fte.push(["Full-time equivalent employees",per(c),sc(c),val(x.r,c)])})})});
  main=main.concat(fte);
  /* 4. balances on a date: loans and deposits by product, then the balance sheet */
  function on(b){return dates(b).filter(plain).sort(function(x,y){return key(y)-key(x)})}
  /* with the prior quarter in the file, that is the one earlier date; year end is a second one and the two cannot share a column */
  var linked=Mo!==3&&all.some(function(b){return same(b)&&on(b).some(function(c){return key(c)===end})&&on(b).some(function(c){return c.y===Y&&c.m===Mo-3})});
  function when(c){if(both&&key(c)===(Y-1)*100+12&&Mo!==3)return c.pf?"Prior year":"";if(both&&c.y<Y&&!c.pf)return "";if(linked&&c.y===Y-1&&c.m===12&&Mo!==3)return "";return key(c)===end?"Actual":key(c)===end-100?"Prior year":c.y===Y-1&&c.m===12||c.y===Y&&c.m===Mo-3||Mo===3&&c.y===Y-1&&c.m===12?"Prior month":""}
  function dated(c){return SHORT[c.m-1]+" "+c.d+", "+c.y+(c.pf?" "+c.pf:"")}
  var BS=null;all.forEach(function(b){if(!BS&&same(b)&&on(b).length>=2&&b.body.some(function(x){return x.r&&/^total assets$/i.test(clean(x.name))})&&b.body.some(function(x){return x.r&&/^total deposits$/i.test(clean(x.name))}))BS={b:b,cs:on(b)}});
  var detail=[],FD={},D={},sheet=[],FB={},dn=[];
  if(BS&&key(BS.cs[0])===end){var row=function(re){return BS.b.body.filter(function(x){return x.r&&re.test(clean(x.name))})[0]},loan=row(/^(?:total )?loans(?:, net of (?:deferred|unearned).*)?$/i)||row(/^loans\b(?!.*held for sale)/i),dep=row(/^total deposits$/i);
    BS.cs.forEach(function(c){var w=when(c);if(w)D[w]=dated(c)});
    [["loan",loan,"Loans"],["dep",dep,"Total deposits"]].forEach(function(z){if(!z[1])return;var t=val(z[1].r,BS.cs[0]),b=all.filter(function(b){var cs=on(b);if(b===BS.b||!same(b)||cs.length<2||key(cs[0])!==end)return false;var x=b.body.filter(function(x){return x.r}).slice(-1)[0];return x&&b.body.length>=4&&val(x.r,cs[0])===t})[0];if(!b)return;
      use(b);dn.push(z[0]);var rs=b.body.filter(function(x){return x.r});rs.forEach(function(x,i){var n=clean(x.name).replace(/\bdemand deposits$/i,"demand"),last=i===rs.length-1,sub=last||/^total /i.test(n);if(last)n=z[2];force(FD,n,BAL,{sub:sub,role:sub&&!last?null:z[0]});on(b).forEach(function(c){var w=when(c),v=val(x.r,c);if(!w||v==="")return;D[w]=dated(c);detail.push([n,per({y:Y,m:Mo}),w,v])})});
      plans.forEach(function(q){var c=on(q).filter(function(c){return key(c)===end})[0],qs9=q.body.filter(function(x){return x.r});if(!c||!same(q))return;var from=qs9.map(function(x){return clean(x.name)}),to=from.indexOf(clean(rs[rs.length-1].name));if(to<0||from.indexOf(clean(rs[0].name))<0)return;use(q);
        rs.forEach(function(x,i){var at=from.indexOf(clean(x.name));if(at<0)return;var v=val(qs9[at].r,c),n=i===rs.length-1?z[2]:clean(x.name).replace(/\bdemand deposits$/i,"demand");if(v!=="")detail.push([n,per({y:Y,m:Mo}),sc(c),v])})})});
    /* the balance sheet in its main lines; a total stands for the lines inside it */
    var pickB=[[/^total cash\b/i,"Cash and equivalents"],[/held to maturity/i,"Securities held to maturity"],[/available for sale/i,"Securities available for sale"],[loan&&loan.name,"Loans"],[/^goodwill/i,"Goodwill"],[/^total deposits$/i,"Deposits"],[/advances|long-term debt|other borrowings/i,"Borrowings"],[/^total (?:shareholders'? |stockholders'? )?equity$/i,"Total equity"],[/^total assets$/i,"Total assets"]];
    pickB.forEach(function(z){if(!z[0])return;var x=typeof z[0]==="string"?loan:row(z[0]);if(!x)return;force(FB,z[1],BAL,{sub:z[1]==="Total assets"});BS.cs.forEach(function(c){var w=when(c),v=val(x.r,c);if(w&&v!=="")sheet.push([z[1],per({y:Y,m:Mo}),w,v])})});use(BS.b)}
  var lay=make(main,"",F,{filed:true,mix:mix});if(!lay||!lay.line||!lay.values.length)return null;lay.sure=true;lay.could=true;lay.name=env&&env.name||"";
  lay.tabs=tabs.map(function(t){return t.name}).filter(function(n){return used[n]});if(caution&&IS.cs.some(function(c){return String(c.y)===caution}))lay.caution=caution;
  var names={PM:Mo===3||D["Prior month"]&&/^Dec 31/.test(D["Prior month"])?"Year end":"Prior quarter",PY:/^Dec 31/.test(D["Prior year"]||"")&&Mo!==12?"Year end":"Prior year",B:"Budget",F:"Forecast"};lay.more={};if(both){lay.both=true;lay.caution=""};if(madeUp)lay.madeUp=true;
  if(seg.length){var s1=make(seg,"Segment",FS,{segments:true});if(s1)lay.more.seg=s1}
  if(nim){var s2=make(nim.rows,"",nim.F,{mix:mix,filed:true,table11:nim.table});if(s2)lay.more.nim=s2}
  var dt={A:D.Actual,PM:D["Prior month"],PY:D["Prior year"],names:names};
  if(dn.length){var s3=make(detail,"",FD,{dates:dt,said:{title:dn.length===2?"Loans and deposits":dn[0]==="loan"?"Loans":"Deposits",id:"balances"}});if(s3)lay.more.bal=s3}
  if(sheet.length){var s4=make(sheet,"",FB,{dates:dt,said:{title:"Balance sheet",id:"sheet"}});if(s4)lay.more.sheet=s4}
  Object.keys(lay.more).forEach(function(k){lay.more[k].filed=true;if(both)lay.more[k].both=true});
  var past=runs.length&&!year?history(runs,end):null;if(past){past.merger=merged;lay.past=past;if(lay.tabs)lay.tabs.push(past.tab)}
  return lay;
}
B.filing=filing;B._.blocks=blocks;
if(typeof module!=="undefined"&&module.exports)module.exports=EA;
})(typeof self!=="undefined"?self:globalThis);
