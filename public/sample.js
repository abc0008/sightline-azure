/* Invented sample data: five sheets a bank finance team would recognize, all for one made-up bank, Cedar Ridge Bank.
   Everything comes from one small model with a fixed seed, so every visitor sees the same report and the sheets agree with each other.
   No real bank, person or customer. The latest close is November 2026; December is budget and forecast only.
   Planted so the pages have something to find:
   - technology runs over budget from August, when a contract renews at a higher price;
   - commercial real estate takes a larger provision in the latest month;
   - deposit costs ease through 2026, so net interest margin widens;
   - wealth fees run ahead of budget while consumer interchange runs behind. */
(function(root){
function rng(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function csv(rows){return rows.map(function(r){return r.map(function(v){v=v==null?"":String(v);return /[",]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}).join(",")}).join("\n")}
function two(n){return (n<10?"0":"")+n}
function normal(R){return Math.sqrt(-2*Math.log(1-R()))*Math.cos(6.283185307*R())}
var BANK="Cedar Ridge Bank",MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],LAST=22;
var LOBS=["Commercial Banking","Commercial Real Estate","Consumer Banking","Wealth Management","Treasury and Corporate"];
var LINES=[["Interest income","Net interest income"],["Interest expense","Net interest income"],["Funds transfer pricing, net","Net interest income"],["Service charges on deposits","Noninterest income"],["Card and interchange fees","Noninterest income"],["Wealth management fees","Noninterest income"],["Treasury management fees","Noninterest income"],["Mortgage banking income","Noninterest income"],
  ["Salaries and benefits","Noninterest expense"],["Occupancy and equipment","Noninterest expense"],["Technology","Noninterest expense"],["Professional fees","Noninterest expense"],["Marketing","Noninterest expense"],["FDIC assessment","Noninterest expense"],["Other operating expense","Noninterest expense"],
  ["Provision for credit losses","Provision"],["Income taxes","Income taxes"],["Average loans","Balance sheet"],["Average earning assets","Balance sheet"],["Average deposits","Balance sheet"]];
/* loans, deposits ($000s) and monthly fees and costs for each line of business at the start of 2025 */
var B0={"Commercial Banking":{loan:2650000,dep:2100000,yld:6.55,cost:2.62,"Service charges on deposits":310,"Treasury management fees":1180,"Card and interchange fees":190,"Salaries and benefits":3150,"Occupancy and equipment":310,"Technology":420,"Professional fees":120,"Marketing":60,"FDIC assessment":190,"Other operating expense":330,prov:640},
  "Commercial Real Estate":{loan:2150000,dep:420000,yld:6.35,cost:2.7,"Treasury management fees":140,"Salaries and benefits":1120,"Occupancy and equipment":95,"Technology":130,"Professional fees":85,"Marketing":15,"FDIC assessment":80,"Other operating expense":120,prov:520},
  "Consumer Banking":{loan:1750000,dep:4300000,yld:5.95,cost:1.72,"Service charges on deposits":1620,"Card and interchange fees":1840,"Mortgage banking income":690,"Salaries and benefits":4250,"Occupancy and equipment":1480,"Technology":760,"Professional fees":70,"Marketing":390,"FDIC assessment":330,"Other operating expense":760,prov:780},
  "Wealth Management":{loan:310000,dep:640000,yld:5.7,cost:2.35,"Wealth management fees":2480,"Salaries and benefits":1390,"Occupancy and equipment":120,"Technology":170,"Professional fees":60,"Marketing":55,"FDIC assessment":35,"Other operating expense":140,prov:20},
  "Treasury and Corporate":{loan:0,dep:350000,yld:0,cost:4.4,sec:1450000,"Salaries and benefits":2050,"Occupancy and equipment":260,"Technology":880,"Professional fees":340,"Marketing":35,"FDIC assessment":40,"Other operating expense":210,prov:0}};
var MODEL=null;
function model(){
  if(MODEL)return MODEL;var R=rng(20261),cells={},m,FTP=4.15;
  function put(l,n,m,sc,v){cells[l+"|"+n+"|"+m+"|"+sc]=Math.round(v)}
  for(m=0;m<24;m++){var y=2025+Math.floor(m/12),mo=m%12,days=new Date(Date.UTC(y,mo+1,0)).getUTCDate(),yf=days/365,q=mo%3===2;
    /* each run below makes the actual and the budget for one month; December 2026 gets a forecast in place of an actual */
    ["A","B"].forEach(function(sc){var act=sc==="A",ftp=0;
      LOBS.forEach(function(l){var b=B0[l],nz=function(s){return act?1+s*normal(R):1},g=act?.0052:.0053,loan=b.loan*Math.pow(1+g,m)*(act&&l==="Commercial Real Estate"?1-.0007*m:1)*nz(.002),dep=b.dep*Math.pow(1+(act?.0046:.0043),m)*nz(.003),ea=loan+(b.sec||0)*(1+.001*m);
        var yl=b.yld-(act?.0112:.0108)*m,cost=b.cost-(act?.0205*m:.0175*m),sec=(b.sec||0)*(1+.001*m)*3.55/100*yf,ii=loan*yl/100*yf+sec,ie=dep*Math.max(.4,cost)/100*yf,f=(dep-loan)*FTP/100*yf*.82;
        put(l,"Interest income",m,sc,ii);put(l,"Interest expense",m,sc,ie);if(l!=="Treasury and Corporate"){f=Math.round(f);ftp+=f;put(l,"Funds transfer pricing, net",m,sc,f)}else put(l,"Funds transfer pricing, net",m,sc,-ftp);
        ["Service charges on deposits","Card and interchange fees","Wealth management fees","Treasury management fees","Mortgage banking income"].forEach(function(n){if(!b[n])return;var v=b[n]*Math.pow(1.0036,m)*nz(.018);if(n==="Card and interchange fees")v*=(mo===11?1.09:mo===10?1.05:1)*(act&&m>=14?.955:1);if(n==="Wealth management fees"&&act)v*=1+.0032*Math.max(0,m-8);if(n==="Mortgage banking income")v*=[.78,.82,1,1.1,1.18,1.2,1.14,1.08,1,.94,.86,.8][mo];put(l,n,m,sc,v)});
        ["Salaries and benefits","Occupancy and equipment","Technology","Professional fees","Marketing","FDIC assessment","Other operating expense"].forEach(function(n){var v=b[n]*Math.pow(n==="Salaries and benefits"?1.0029:1.0022,m)*nz(n==="Professional fees"?.06:.014);if(n==="Salaries and benefits"&&mo<2)v*=1.05;if(n==="Technology"&&act&&m>=19)v*=1.17;if(n==="Professional fees"&&act&&l==="Treasury and Corporate"&&m>=20)v*=1.32;if(n==="Marketing"&&q)v*=1.12;put(l,n,m,sc,v)});
        var pv=b.prov*Math.pow(1.003,m)*nz(.09);if(act&&m===LAST&&l==="Commercial Real Estate")pv+=1450;put(l,"Provision for credit losses",m,sc,pv);
        var get=function(n){return cells[l+"|"+n+"|"+m+"|"+sc]||0},pre=0;LINES.forEach(function(x){var v=get(x[0]);if(x[1]==="Net interest income")pre+=x[0]==="Interest expense"?-v:v;else if(x[1]==="Noninterest income")pre+=v;else if(x[1]==="Noninterest expense"||x[1]==="Provision")pre-=v});
        put(l,"Income taxes",m,sc,pre*.218);if(b.loan)put(l,"Average loans",m,sc,loan);put(l,"Average earning assets",m,sc,ea);put(l,"Average deposits",m,sc,dep)})})}
  /* the forecast is the actuals to date, then a view of December that carries the recent run rate */
  LOBS.forEach(function(l){LINES.forEach(function(x){var n=x[0],k=l+"|"+n+"|";for(m=0;m<24;m++){var a=cells[k+m+"|A"];if(a==null)continue;cells[k+m+"|F"]=m<=LAST?a:Math.round(.65*a+.35*cells[k+m+"|B"])}delete cells[k+"23|A"]})});
  return MODEL={at:function(l,n,m,sc){var v=cells[l+"|"+n+"|"+m+"|"+sc];return v==null?null:v},
    sum:function(n,m,sc){var t=0,any=false;LOBS.forEach(function(l){var v=cells[l+"|"+n+"|"+m+"|"+sc];if(v!=null){t+=v;any=true}});return any?t:null}};
}
function days(m){var y=2025+Math.floor(m/12);return new Date(Date.UTC(y,m%12+1,0)).getUTCDate()}
function ym(m){return (2025+Math.floor(m/12))+"-"+two(m%12+1)}
/* the statement for the whole bank, with its subtotals. ms = the months added together */
function whole(ms,sc){
  var M=model(),v={},f=function(n){return ms.reduce(function(t,m){return t+(M.sum(n,m,sc)||0)},0)},grp=function(g){return LINES.filter(function(x){return x[1]===g}).reduce(function(t,x){return t+v[x[0]]},0)};
  LINES.forEach(function(x){v[x[0]]=x[1]==="Balance sheet"?Math.round(f(x[0])/ms.length):f(x[0])});
  v["Net interest income"]=v["Interest income"]-v["Interest expense"];v["Total noninterest income"]=grp("Noninterest income");v["Total revenue"]=v["Net interest income"]+v["Total noninterest income"];v["Total noninterest expense"]=grp("Noninterest expense");
  v["Pre-provision net revenue"]=v["Total revenue"]-v["Total noninterest expense"];v["Pre-tax income"]=v["Pre-provision net revenue"]-v["Provision for credit losses"];v["Net income"]=v["Pre-tax income"]-v["Income taxes"];
  var d=ms.reduce(function(t,m){return t+days(m)},0);v["Net interest margin"]=(100*v["Net interest income"]/v["Average earning assets"]*365/d).toFixed(2)+"%";v["Efficiency ratio"]=(100*v["Total noninterest expense"]/v["Total revenue"]).toFixed(1)+"%";
  return v;
}
/* 1. the monthly package: every line of business, line and month, with actual, budget and forecast */
function makePackage(){
  var M=model(),rows=[["Period","Line of business","Category","Line item","Actual ($000s)","Budget ($000s)","Forecast ($000s)"]];
  for(var m=0;m<24;m++)LOBS.forEach(function(l){LINES.forEach(function(x){if(M.at(l,x[0],m,"B")==null)return;rows.push([ym(m),l,x[1],x[0],M.at(l,x[0],m,"A"),M.at(l,x[0],m,"B"),M.at(l,x[0],m,"F")])})});
  return csv(rows);
}
var STATEMENT=["Interest income","Interest expense","Net interest income","Service charges on deposits","Card and interchange fees","Wealth management fees","Treasury management fees","Mortgage banking income","Total noninterest income","Total revenue","Salaries and benefits","Occupancy and equipment","Technology","Professional fees","Marketing","FDIC assessment","Other operating expense","Total noninterest expense","Pre-provision net revenue","Provision for credit losses","Pre-tax income","Income taxes","Net income"];
/* 2. the flash: one month on one page, as it would be typed for a committee */
function makeFlash(){
  function r(a,b){var o=[];for(;a<=b;a++)o.push(a);return o}
  var cols=[whole([22],"A"),whole([22],"B"),whole([21],"A"),whole([10],"A"),whole(r(12,22),"A"),whole(r(12,22),"B"),whole(r(12,23),"F"),whole(r(12,23),"B")];
  var rows=[[BANK+" flash report, November 2026 ($000s)"],["Line item","Actual","Budget","Prior month","Prior year","YTD actual","YTD budget","Full-year forecast","Full-year budget"]];
  STATEMENT.concat(["Average loans","Average earning assets","Average deposits","Net interest margin","Efficiency ratio"]).forEach(function(n){rows.push([n].concat(cols.map(function(c){return c[n]})))});
  return csv(rows);
}
/* 3. expense by cost center, with actual and budget on separate rows, in whole dollars */
function makeExpense(){
  var R=rng(618),C=[["Commercial lending",410,38,12],["Branch network",690,212,31],["Digital banking",265,14,148],["Loan operations",330,31,44],["Credit risk",285,16,27],["Finance",240,13,22],["Human resources",150,9,11],["Information security",205,8,96]],A=[["Salaries",1],["Benefits",.21],["Occupancy",0],["Software",0],["Professional services",.06],["Travel",.022],["Training",.012]],rows=[["Month","Cost center","Account","Scenario","Amount (in dollars)"]];
  for(var m=0;m<12;m++)C.forEach(function(c){A.forEach(function(a){var b=1000*(a[0]==="Occupancy"?c[2]:a[0]==="Software"?c[3]:c[1]*a[1])*(1+.0025*m),v=b*(1+(a[0]==="Salaries"?.012:.055)*normal(R));
      if(a[0]==="Software"&&c[0]==="Digital banking"&&m>=7)v*=1.24;if(a[0]==="Professional services"&&c[0]==="Information security"&&m>=8)v*=1.9;if(a[0]==="Salaries"&&c[0]==="Loan operations")v*=.955;if(a[0]==="Travel"&&m>=9)v*=.8;
      if(m<11)rows.push([MON[m]+" 2026",c[0],a[0],"Actual",Math.round(v)]);rows.push([MON[m]+" 2026",c[0],a[0],"Budget",Math.round(b)])})});
  return csv(rows);
}
/* 4. margin and balances: a row for each month and a column for each measure */
function makeMargin(){
  var M=model(),rows=[["Month","Net interest income ($000s)","Net interest income budget ($000s)","Average earning assets ($000s)","Average earning assets budget ($000s)","Average loans ($000s)","Average deposits ($000s)","Loan yield","Cost of deposits"]];
  for(var m=0;m<=LAST;m++){var a=whole([m],"A"),b=whole([m],"B"),yf=days(m)/365,li=0;LOBS.forEach(function(l){if(l!=="Treasury and Corporate")li+=M.at(l,"Interest income",m,"A")});
    rows.push([ym(m)+"-"+days(m),a["Net interest income"],b["Net interest income"],a["Average earning assets"],b["Average earning assets"],a["Average loans"],a["Average deposits"],(100*li/a["Average loans"]/yf).toFixed(2)+"%",(100*a["Interest expense"]/a["Average deposits"]/yf).toFixed(2)+"%"])}
  return csv(rows);
}
/* 5. the income statement with its months across, actuals only */
function makeAcross(){
  var ms=[],m;for(m=10;m<=LAST;m++)ms.push(m);var cols=ms.map(function(k){return whole([k],"A")}),rows=[["Income statement (in thousands)"].concat(ms.map(function(k){return MON[k%12]+" "+(2025+Math.floor(k/12))}))];
  STATEMENT.forEach(function(n){rows.push([n].concat(cols.map(function(c){return c[n]})))});
  return csv(rows);
}
/* two samples are offered: a real filing, kept in a file of its own and read as an Excel workbook, and the mock bank. The other mock sheets stay for reports that name them. */
var LIST=[{id:"pnfp",label:"PNFP sample",name:"PNFP sample.xlsx",title:"Pinnacle Financial Partners",src:"sample-pnfp.js",real:true},
  {id:"package",label:"Cedar Ridge Bank (mock)",name:"Cedar Ridge Bank monthly package",title:"Cedar Ridge Bank: November close",make:makePackage},
  {id:"flash",more:true,label:"Flash report",name:"Cedar Ridge Bank flash report",title:"Cedar Ridge Bank: November flash",make:makeFlash},
  {id:"expense",more:true,label:"Expense by cost center",name:"Expense by cost center",title:"Expense by cost center, January to November 2026",make:makeExpense},
  {id:"margin",more:true,label:"Margin and balances",name:"Margin and balances",title:"Margin and balances through November 2026",make:makeMargin},
  {id:"across",more:true,label:"P&L by month",name:"Income statement by month",title:"Income statement by month, November 2026",make:makeAcross}];
var S={name:LIST[1].name,make:LIST[1].make,list:LIST};
if(typeof module==="object"&&module.exports)module.exports=S;else root.SampleData=S;
})(typeof self!=="undefined"?self:this);
