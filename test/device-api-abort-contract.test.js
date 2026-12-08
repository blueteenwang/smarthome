const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('index-world.html','utf8'),start=html.indexOf('const $=s=>document.querySelector(s),api=async'),end=html.indexOf(';let state=',start);
function fixture(fetch){let timer;const c=vm.createContext({document:{querySelector(){}},location:{origin:'http://synthetic.invalid'},URL,AbortController,fetch,setTimeout:cb=>(timer=cb,1),clearTimeout(){}});vm.runInContext(html.slice(start,end)+';globalThis.api=api;',c);return{api:c.api,timeout:()=>timer()};}
test('actual workspace API retains explicit rejection status for bounded manual retry',async()=>{
 const f=fixture(async()=>({ok:false,status:403,text:async()=>JSON.stringify({error:'Synthetic rejection'})}));
 await assert.rejects(f.api('/api/ha/service',{}),e=>e.status===403&&e.message==='Synthetic rejection');
});
test('caller cancellation reaches the real fetch signal and remains distinct from timeout',async()=>{
 let received;const f=fixture((_url,options)=>new Promise((_resolve,reject)=>{received=options.signal;received.addEventListener('abort',()=>reject(Object.assign(Error('Synthetic cancellation'),{name:'AbortError'})),{once:true})}));
 const caller=new AbortController(),pending=f.api('/api/ha/states/synthetic',{signal:caller.signal});caller.abort();
 await assert.rejects(pending,e=>e.name==='AbortError'&&!e.code);assert.equal(received.aborted,true);
});
test('internal timeout aborts fetch and gives a readable retryable timeout rather than confirming state',async()=>{
 let received;const f=fixture((_url,options)=>new Promise((_resolve,reject)=>{received=options.signal;received.addEventListener('abort',()=>reject(Object.assign(Error('Synthetic timeout'),{name:'AbortError'})))}));
 const pending=f.api('/api/ha/states/synthetic');f.timeout();await assert.rejects(pending,e=>e.code==='REQUEST_TIMEOUT');assert.equal(received.aborted,true);
});
