/* What the reader wants out of a report: the comparisons to make, and the areas to cover.
   Plain functions over a finished report: nothing is computed again, the pages are only chosen, ordered and set to a view they already have.
   A focus is {order:"" | "std", seq:[page ids], vs:[any of "PM", "PY", "B"], on:[area ids], note:"" }. An empty one is the general report.
   order "" lets AI decide: seq is the order Claude chose, and without it the pages stay as Sightline ranked them. */
(function(root){"use strict";
var MODES=[{id:"PM",ok:function(o){return /^PMm?$/.test(o.id)&&/^prior (quarter|month)/i.test(o.label)},miss:"no prior period"},
  {id:"PY",ok:function(o){return /^PYm?$/.test(o.id)&&/year/i.test(o.label)&&!/year end|to date/i.test(o.label)},miss:"no year-ago figure"},
  {id:"B",label:"Budget",ok:function(o){return o.id==="B"},miss:"no budget"}];
var AREAS=[{id:"earnings",label:"Earnings",pages:["pop","budget","ppnr","earn","trend","tracking","outlook"]},
  {id:"margin",label:"Net interest margin",pages:["ratevol","margin","ratio"]},
  {id:"lines",label:"Revenue and expense lines",pages:["flux","seglines","fee","nie","people"]},
  {id:"units",label:"Segments",pages:["lob","seglines"]},
  {id:"balances",label:"Loans and deposits",pages:["balances","growth","sheet","flows"]},
  {id:"credit",label:"Credit quality",pages:["credit"]}];
/* the order of a variance narrative (the variance-analysis skill): balance sheet, growth, production against runoff, then PPNR and each of its parts, then people; credit and the plan close it.
   miss: what to say when the file has no page for that part */
var STD=[{p:["sheet"],miss:"balance sheet"},{p:["balances","growth"],miss:"loan and deposit balances"},{p:["flows"],miss:"production and runoff"},{p:["ppnr"],or:["pop"],miss:""},{p:["ratevol","margin"],miss:"average balances for rate and volume"},{p:["fee"],miss:"noninterest income by line"},{p:["nie"],miss:"noninterest expense by line"},{p:["people"],miss:"headcount"},{p:["credit"],miss:""},{p:["budget"],miss:""},{p:["tracking"],miss:""},{p:["outlook"],miss:""},{p:["lob"],miss:""}];
var MON=["January","February","March","April","May","June","July","August","September","October","November","December"];
function isBank(f){return !!(f&&f.book&&/^bank\|/.test(f.id))}
function name(f){return f.id.slice(5)}
/* the view of one page that makes a comparison, or null when the file gives that page no such figure */
function modeKey(f,m){var bk=f.book,k=null;if(isBank(f))(bk.controls||[]).forEach(function(c,i){(c.options||[]).forEach(function(o){if(k||!m.ok(o))return;var p=String(bk.initial).split("|");p[i]=o.id;p=p.join("|");if(bk.states[p])k=p})});return k}
function modes(rep){var fs=rep.findings.filter(isBank),mon=fs.some(function(f){return (f.book.controls||[]).some(function(c){return (c.options||[]).some(function(o){return /month/i.test(o.label)})})});
  return {fs:fs,list:MODES.map(function(m){return {m:m,label:m.label||(m.id==="PM"?mon?"MoM":"QoQ":"YoY"),on:fs.some(function(f){return modeKey(f,m)})}})}}
function mode(id){return MODES.filter(function(m){return m.id===id})[0]||null}
/* the comparisons asked for, in the order the sheet lists them; reports saved before several could be picked have one, as text */
function picked(v){v=Array.isArray(v)?v:[v];return MODES.map(function(m){return m.id}).filter(function(id){return v.indexOf(id)>=0})}
/* only what the saved text can be trusted to be */
function clean(x){x=x&&typeof x==="object"?x:{};var o={order:x.order==="std"?"std":"",seq:Array.isArray(x.seq)&&x.order!=="std"?x.seq.filter(function(id,i,a){return typeof id==="string"&&/^bank\|[a-z]{2,20}$/.test(id)&&a.indexOf(id)===i}).slice(0,30):[],vs:picked(x.vs),on:AREAS.map(function(a){return a.id}).filter(function(id){return Array.isArray(x.on)&&x.on.indexOf(id)>=0}),note:typeof x.note==="string"?x.note.replace(/\s+/g," ").trim().slice(0,300):""};return o}
function general(x){return !x||!picked(x.vs).length&&!(x.on&&x.on.length)&&x.order!=="std"&&!(x.seq&&x.seq.length)}
/* the areas this report has a page for */
function areas(rep){var have={},lob=null;rep.findings.forEach(function(f){if(isBank(f)){have[name(f)]=1;if(f.id==="bank|lob")lob=f}});
  return AREAS.map(function(a){var n=a.pages.filter(function(p){return have[p]}).length,l=a.label,u=a.id==="units"&&lob&&/^By (.+)$/.exec(lob.title||"");
    if(u)l=/^line of business$/i.test(u[1])?"Lines of business":u[1].charAt(0).toUpperCase()+u[1].slice(1)+"s";return {id:a.id,label:l,pages:a.pages,n:n}}).filter(function(a){return a.n&&(a.id!=="units"||lob)})}
/* is there anything to ask? A sheet that is not bank financials has one reading only */
function choices(rep){var M=modes(rep),A=areas(rep);
  /* between two years there is one step back, not two */
  if(rep.book&&rep.book.period&&rep.book.period.kind==="year")M.list=M.list.filter(function(x){return x.m.id!=="PM"});
  var on=M.list.filter(function(x){return x.on});return M.fs.length&&(on.length>1||A.length>1)?{modes:M.list,areas:A}:null}
/* the standard order over the pages this file has, and the parts of it the file has nothing for */
function standard(rep){var at={},ids=[],miss=[];rep.findings.forEach(function(f){if(isBank(f))at[name(f)]=f});
  STD.forEach(function(s){var got=s.p.filter(function(p){return at[p]});if(!got.length&&s.or)got=s.or.filter(function(p){return at[p]});if(s.p[0]==="sheet"&&!got.length)return miss.push(at.balances?"":s.miss);got.forEach(function(p){if(ids.indexOf(at[p])<0)ids.push(at[p])});if(!got.length&&s.miss)miss.push(s.miss)});
  /* one balances page is the whole of that part, so its two names are not both reported */
  miss=miss.filter(function(m,i){return m&&miss.indexOf(m)===i});if(miss.indexOf("balance sheet")>=0)miss=miss.filter(function(m){return m!=="loan and deposit balances"});
  /* a file with no profit and loss of a bank (one expense ledger, say) is not told all it lacks */
  if(!at.ppnr&&!at.pop&&!at.balances&&!at.growth)miss=[];return {fs:ids,miss:miss}}
/* the pages in the report, in order, and the view each one opens on */
function plan(rep,focus){var F=clean(focus),base=rep.findings.slice(),n=rep.shown,M=modes(rep),ms=F.vs.map(mode).filter(function(m){return M.list.some(function(x){return x.m===m&&x.on})}),A=areas(rep).filter(function(a){return F.on.indexOf(a.id)>=0}),map={},ids;
  /* of several comparisons a page opens on the one it would have chosen itself, else on the first it has; the others are named beside its figure (also) */
  M.fs.forEach(function(f){var ks=ms.map(function(m){return modeKey(f,m)}).filter(Boolean);if(ks.length)map[f.id]=ms.length>1&&ks.indexOf(f.book.initial)>=0?f.book.initial:ks[0]});
  /* a page that is about the budget by nature has no switch for it */
  function has(f){return !!map[f.id]||ms.some(function(m){return m.id==="B"})&&/^bank\|(budget|tracking|outlook)$/.test(f.id)}
  function sorted(fs){var lead=ms.map(function(m){return m.id==="B"?"bank|budget":"bank|pop"}),r=function(f){return lead.indexOf(f.id)>=0?0:has(f)?1:2};return ms.length?fs.map(function(f,i){return {f:f,i:i}}).sort(function(a,b){return r(a.f)-r(b.f)||a.i-b.i}).map(function(x){return x.f}):fs}
  var std=F.order==="std"?standard(rep):null,seq=F.seq.map(function(id){return base.filter(function(f){return f.id===id})[0]}).filter(Boolean);
  function by(list,fs){return list.filter(function(f){return fs.indexOf(f)>=0}).concat(fs.filter(function(f){return list.indexOf(f)<0}))}
  if(std&&std.fs.length){var pick=base.filter(function(f){return isBank(f)&&A.some(function(a){return a.pages.indexOf(name(f))>=0})});ids=A.length&&pick.length?by(std.fs,pick):std.fs}
  else if(seq.length){var inA=base.filter(function(f){return isBank(f)&&A.some(function(a){return a.pages.indexOf(name(f))>=0})});ids=A.length&&inA.length?by(seq,inA):seq}
  else if(A.length){var want=base.filter(function(f){return isBank(f)&&A.some(function(a){return a.pages.indexOf(name(f))>=0})}),top=sorted(base)[0];
    ids=sorted(want);if(top&&ids.indexOf(top)<0)ids.push(top)}
  else ids=sorted(base.slice(0,n));
  return {ids:ids.map(function(f){return f.id}),map:map,total:Math.max(n,ids.length),miss:std&&!A.length?std.miss:[]}}
/* the pages the order can draw on: every page, or those of the areas asked for */
function open(rep,focus){var F=clean(focus),A=areas(rep).filter(function(a){return F.on.indexOf(a.id)>=0});return rep.findings.filter(function(f){return isBank(f)&&(!A.length||A.some(function(a){return a.pages.indexOf(name(f))>=0}))})}
/* the periods a comparison sets side by side, from the last closed period */
function against(rep,id){var p=rep.book&&rep.book.period;if(!p||!p.y)return "";
  function say(y,m){return p.kind==="year"?String(y):p.kind==="quarter"?"Q"+Math.ceil(m/3)+" "+y:MON[m-1]+" "+y}
  var y=p.y,mo=p.m,st=p.kind==="quarter"?3:1;if(id==="B")return say(y,mo)+" against its budget";
  if(id==="PY"||p.kind==="year")y--;else{mo-=st;if(mo<1){mo+=12;y--}}return say(p.y,p.m)+" against "+say(y,mo)}
function label(rep,focus){var F=clean(focus),o=[];if(F.order==="std")o.push("Standard order");modes(rep).list.forEach(function(x){if(F.vs.indexOf(x.m.id)>=0&&x.on)o.push(x.label)});areas(rep).forEach(function(a){if(F.on.indexOf(a.id)>=0)o.push(a.label)});return o}
/* the figure of one page on the other comparisons asked for: [{key, label, fig}] */
function also(rep,f,key,focus){var F=clean(focus),bk=f&&f.book;if(F.vs.length<2||!isBank(f))return [];return modes(rep).list.filter(function(x){return F.vs.indexOf(x.m.id)>=0&&x.on}).map(function(x){var k=modeKey(f,x.m),st=k&&k!==key&&bk.states[k],now=bk.states[key];return st&&st.fig&&now&&!(st.fig===now.fig&&st.figCap===now.figCap)?{key:k,id:x.m.id,label:x.label,fig:st.fig,cap:st.figCap}:null}).filter(Boolean)}
root.Focus={also:also,MODES:MODES,modeKey:modeKey,modes:modes,clean:clean,general:general,areas:areas,choices:choices,plan:plan,standard:standard,open:open,against:against,label:label};
})(typeof self!=="undefined"?self:globalThis);
