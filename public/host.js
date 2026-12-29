/* Connects the page to its own server. The app asks window.claude.use(name) for a service and works without any it does not get:
   sample (questions to Claude: /api/claude), user and db (saved reports: /api/status, /api/store), downloads (the browser's own).
   Opened from a disk or an email there is no server, and this file does nothing. */
(function(){
"use strict";
if(!/^https?:$/.test(location.protocol)||window.claude)return;
function err(code,reason){var e=new Error(code);e.code=code;if(reason)e.reason=reason;return e}
function call(path,o){
  o=o||{};var h={"x-sightline":"1"};if(o.body!==undefined)h["content-type"]="application/json";
  return fetch(path,{method:o.method||"GET",headers:h,body:o.body===undefined?undefined:JSON.stringify(o.body),signal:o.signal,credentials:"same-origin",cache:"no-store",redirect:"manual"})
    .then(function(r){if(r.type==="opaqueredirect")throw err("session_expired");
      return r.json().then(null,function(e){if(e&&e.name==="AbortError")throw e;throw err(r.status===401||r.status===403?"session_expired":"failed")})},
      function(e){throw e&&e.name==="AbortError"?err("cancelled"):err("failed")})
    .then(function(v){if(v&&v.error)throw err(v.error.code||"failed",v.error.reason);return v},function(e){throw e&&e.name==="AbortError"?err("cancelled"):e});
}
var status=call("/api/status").then(function(s){return s&&s.app==="sightline"?s:null},function(){return null});

/* ---------- Claude ---------- */
function b64(blob){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){var s=String(r.result);res({media_type:blob.type,data:s.slice(s.indexOf(",")+1)})};r.onerror=function(){rej(err("image_rejected"))};r.readAsDataURL(blob)})}
function ask(prompt,o,json){o=o||{};
  return Promise.all((o.images||[]).map(b64)).then(function(im){var b={prompt:String(prompt),json:json};if(im.length)b.images=im;return call("/api/claude",{method:"POST",body:b,signal:o.signal})})}
function sample(prompt,o){return ask(prompt,o,false).then(function(v){return v.text})}
sample.json=function(prompt,o){return ask(prompt,o,true).then(function(v){return v.json})};
sample.limits=function(){return Promise.resolve({images:{maxCount:1}})};

/* ---------- saved reports, one private folder per signed-in user ---------- */
function ref(id){var u="/api/store/"+encodeURIComponent(id);return {id:id,
  get:function(){return list().then(function(s){return s.docs.filter(function(d){return d.id===id})[0]||{id:id,data:function(){return undefined}}})},
  set:function(v){return call(u,{method:"PUT",body:v})},
  update:function(v){return this.get().then(function(d){return call(u,{method:"PUT",body:Object.assign({},d.data(),v)})})},
  delete:function(){return call(u,{method:"DELETE"})}}}
function list(){return call("/api/store").then(function(r){return {metadata:{fromCache:false},docs:r.docs.map(function(d){return {id:d.id,ref:ref(d.id),data:function(){return d.data}}})}})}
var db={collection:function(){return {get:list,doc:ref}}};

/* ---------- saving a file ---------- */
var downloads={save:function(f){var u=URL.createObjectURL(f.data),a=document.createElement("a");a.href=u;a.download=f.filename;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u)},5000);return Promise.resolve()}};

window.claude={use:function(name){
  if(name==="downloads")return Promise.resolve(downloads);
  return status.then(function(s){if(!s)return null;
    if(name==="sample")return s.claude?sample:null;
    if(name==="user")return {isOwner:function(){return Promise.resolve(s.signedIn)},id:function(){return Promise.resolve("me")}};
    if(name==="db")return s.signedIn?db:null;
    return null})}};
})();
