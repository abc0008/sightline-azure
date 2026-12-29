/* Parses and analyzes the file off the main thread so the page never freezes. */
importScripts("stats.js","ingest.js","analyze.js","insights.js","recipes.js","semantics.js","book.js","pages.js","opening.js","everyday.js","compose.js","bank.js","filing.js","engine.js");
/* Excel support loads only when a workbook arrives: the bundled SheetJS core. */
var XL=null,XLSX_SOURCES=["vendor/xlsx.core.min.js"];
function getXLSX(){
  if(XL)return XL;
  for(var i=0;i<XLSX_SOURCES.length&&!XL;i++){try{importScripts(XLSX_SOURCES[i]);XL=self.XLSX||null}catch(e){XL=null}}
  return XL;
}
self.onmessage=function(e){Engine.handle(e.data,function(m){self.postMessage(m)},getXLSX)};
