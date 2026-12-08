const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),http=require('node:http');
const model=require('../device-model');
function fixture({request,refresh=async()=>{},clock=false}={}){
 let time=10000,next=0,poll;const timers=new Map(),events=[],toasts=[],listeners={};
 const later=(fn,ms)=>{const token={id:++next,unref(){},close(){timers.delete(token)}};timers.set(token,{at:time+ms,fn});return token};
 const document={addEventListener(){},body:{},activeElement:null};
 const feedback={textContent:'',dataset:{},hidden:false},close={};
 const sheet={ownerDocument:document,contains:()=>false,querySelector:s=>s==='[data-device-feedback]'?feedback:s==='.device-close'?close:null,querySelectorAll:()=>[]};
 const dialog={open:false,addEventListener:(name,fn)=>listeners[name]=fn};
 const window={DeviceModel:model,console:{info(){}},HomeUI:{open(){dialog.open=true},close(){dialog.open=false;listeners.close()}}};
 const sandbox={window,globalThis:window,document,setTimeout:clock?later:setTimeout,clearTimeout:clock?t=>timers.delete(t):clearTimeout,setInterval:fn=>(poll=fn,1),clearInterval(){},AbortController};
 const policyPath=require('node:path').join(__dirname,'../device-feedback-policy.js');
 if(fs.existsSync(policyPath))vm.runInNewContext(fs.readFileSync(policyPath,'utf8'),sandbox);
 vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),sandbox);
 const devices=[{entity_id:'light.quiet_fixture',state:'off',attributes:{}},{entity_id:'light.other_quiet_fixture',state:'off',attributes:{}}];
 const controls=window.DeviceControls.create({getDevices:()=>devices,request,refresh,dialog,sheet,wait:async()=>{},now:()=>time,onResult:(...args)=>events.push(args),onToast:message=>toasts.push(message)});
 return {controls,devices,feedback,dialog,events,toasts,sheet,timers,policy:window.DeviceFeedbackPolicy,poll:()=>poll(),close:()=>window.HomeUI.close(),tick(ms){time+=ms;for(const [token,timer] of [...timers])if(timer.at<=time&&timers.delete(token))timer.fn();}};
}
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
test('quick confirmed actions retain pending/accepted/confirmed evidence without any success notice or toast',async()=>{
 let f;f=fixture({request:async()=>({ok:true}),refresh:async()=>f.devices[0].state='on',clock:true});
 f.controls.open(f.devices[0].entity_id);assert.doesNotMatch(f.sheet.innerHTML,/显示设备回读状态/);
 await f.controls.toggle(f.devices[0].entity_id);
 assert.deepEqual(f.events.map(e=>e[2]),['pending','accepted','confirmed']);
 assert.equal(f.controls.result(f.devices[0].entity_id).settled,true);assert.equal(f.toasts.length,0);
 assert.match(f.sheet.innerHTML,/data-device-feedback[^>]*hidden>/);assert.equal(f.timers.size,0);
 f.tick(2000);assert.equal(f.events.length,3);
});
test('slow requests publish only one delayed projection with original timestamp and clear it on confirmation',async()=>{
 let release,calls=0,f;f=fixture({clock:true,request:async()=>{calls++;return new Promise(r=>release=r)},refresh:async()=>f.devices[0].state='on'});
 f.controls.open(f.devices[0].entity_id);const pending=f.controls.toggle(f.devices[0].entity_id);await flush();
 const original=f.controls.result(f.devices[0].entity_id);assert.equal(original.settled,false);assert.equal(f.feedback.hidden,true);
 f.tick(1499);assert.equal(f.events.length,1);f.tick(1);
 assert.equal(f.events.length,2);assert.equal(f.events[1][3].at,original.at);assert.equal(f.feedback.hidden,false);assert.match(f.feedback.textContent,/正在发送/);assert.equal(calls,1);
 release({ok:true});await pending;assert.equal(f.timers.size,0);assert.match(f.sheet.innerHTML,/data-device-feedback[^>]*hidden>/);
 f.tick(5000);assert.equal(f.events.at(-1)[2],'confirmed');assert.equal(calls,1);
});
test('fast accepted-only completion is immediately actionable and refresh retry never resends',async()=>{
 let posts=0,reads=0;const f=fixture({clock:true,request:async()=>{posts++;return {ok:true}},refresh:async()=>{reads++}});
 f.controls.open(f.devices[0].entity_id);await f.controls.toggle(f.devices[0].entity_id);
 const record=f.controls.result(f.devices[0].entity_id);assert.equal(record.phase,'accepted');assert.equal(record.settled,true);assert.equal(record.startedAt,record.at);
 assert.match(f.sheet.innerHTML,/尚未确认完成/);assert.match(f.sheet.innerHTML,/data-result-retry/);assert.doesNotMatch(f.sheet.innerHTML,/data-device-feedback[^>]*hidden>/);
 await f.controls.retry(f.devices[0].entity_id);assert.equal(posts,1);assert.ok(reads>=2);assert.equal(f.toasts.length,0);assert.equal(f.timers.size,0);
});
test('failed and uncertain operations appear immediately in place with correct retry direction and no duplicate toast',async()=>{
 for(const status of [400,undefined]){
  const f=fixture({clock:true,request:async()=>{throw Object.assign(Error('Synthetic failure'),{status})}});f.controls.open(f.devices[0].entity_id);
  await f.controls.toggle(f.devices[0].entity_id);const record=f.controls.result(f.devices[0].entity_id);
  assert.equal(record.phase,status?'error':'warning');assert.equal(record.retryKind,status?'action':'read');assert.equal(record.settled,true);
  assert.doesNotMatch(f.sheet.innerHTML,/data-device-feedback[^>]*hidden>/);assert.equal(f.toasts.length,0);assert.equal(f.timers.size,0);
 }
});
test('a delayed projection does not reopen a closed drawer or overwrite a different selection',async()=>{
 let release;const f=fixture({clock:true,request:async()=>new Promise(r=>release=r)});f.controls.open(f.devices[0].entity_id);
 const pending=f.controls.toggle(f.devices[0].entity_id);await flush();f.close();f.controls.open(f.devices[1].entity_id);
 f.feedback.textContent='Different selection';f.tick(1500);assert.equal(f.feedback.textContent,'Different selection');
 f.close();release({ok:true});await pending;assert.equal(f.dialog.open,false);assert.equal(f.feedback.textContent,'Different selection');assert.equal(f.timers.size,0);
});
test('real isolated HTTP control confirms readback without emitting a success toast',async t=>{
 let state='off',posts=0,reads=0;const server=http.createServer(async(req,res)=>{
  for await(const chunk of req){}if(req.method==='POST'){posts++;state='on'}else reads++;
  res.setHeader('content-type','application/json');res.end(JSON.stringify(req.method==='POST'?{ok:true}:{state}));
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});
 const base='http://127.0.0.1:'+server.address().port;let f;f=fixture({request:async(path,options)=>(await fetch(base+path,options)).json(),refresh:async()=>{f.devices[0].state=(await(await fetch(base+'/synthetic-state')).json()).state}});
 await f.controls.toggle(f.devices[0].entity_id);assert.equal(posts,1);assert.equal(reads,1);assert.equal(f.controls.result(f.devices[0].entity_id).phase,'confirmed');assert.equal(f.toasts.length,0);
});

test('the production shared policy also receives an identity for local polling failures',async()=>{
 const f=fixture({clock:true,request:async()=>({ok:true}),refresh:async()=>{throw Error('Synthetic polling failure')}});
 assert.equal(typeof f.policy?.notice,'function');f.controls.open(f.devices[0].entity_id);await f.poll();
 assert.equal(f.feedback.hidden,false);assert.match(f.feedback.textContent,/暂时无法读取最新状态/);assert.equal(f.toasts.length,0);
});
