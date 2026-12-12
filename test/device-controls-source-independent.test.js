const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),model=require('../device-model');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
async function until(check){for(let i=0;i<60&&!check();i++)await Promise.resolve();assert.ok(check(),'synthetic deferred boundary reached');}
function fixture(request,refresh=async()=>{},mediaFactory){
 const listeners=new Map(),document={body:{},activeElement:null,addEventListener(){}},dialog={open:false,addEventListener(){}},feedback={dataset:{}},sheet={ownerDocument:document,contains:()=>false,querySelector:s=>s==='.device-close'?{}:s==='[data-device-feedback]'?feedback:null,querySelectorAll:()=>[]};
 const window={DeviceModel:model,addEventListener:(name,fn)=>listeners.set(name,fn),HomeUI:{open:()=>dialog.open=true,close:()=>dialog.open=false}};
 if(mediaFactory)window.TelevisionMedia={create:mediaFactory};
 let tick;vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),{window,document,setTimeout,clearTimeout,AbortController,setInterval:fn=>(tick=fn,1),clearInterval(){}});
 const devices=[{entity_id:'light.synthetic',state:'off',attributes:{}}],results=[],busy=[];
 const controls=window.DeviceControls.create({getDevices:()=>devices,request,refresh,sheet,dialog,wait:async()=>{},onResult:(...args)=>results.push(args),onBusy:(...args)=>busy.push(args),onToast(){}});
 return{controls,devices,results,busy,reset:()=>listeners.get('homesense-media-context-reset')?.(),tick:()=>tick(),sheet};
}
test('old accepted service cannot read or emit into a replacement source and cannot clear its new busy',async()=>{
 const gates=[deferred(),deferred()];let calls=0,reads=0;const f=fixture(()=>gates[calls++].promise,async()=>reads++);
 const old=f.controls.toggle('light.synthetic');await until(()=>calls===1);f.reset();
 const newer=f.controls.toggle('light.synthetic');await until(()=>calls===2);const count=f.results.length;
 gates[0].resolve({ok:true});await old;assert.equal(reads,0);assert.equal(f.results.length,count);assert.equal(f.controls.isBusy('light.synthetic'),true);
 gates[1].resolve({ok:true});await newer;assert.equal(f.controls.isBusy('light.synthetic'),false);
 assert.ok(!f.results.some(r=>/撤回.*设备|未向设备发送/.test(r[1])),'reset cannot claim to undo an already sent physical command');
});
test('queued cover stop is discarded at source reset rather than sent to the new source',async()=>{
 const gate=deferred(),calls=[];const f=fixture(async path=>{calls.push(path);if(calls.length===1)await gate.promise;return{ok:true}});
 f.devices[0]={entity_id:'cover.synthetic',state:'closed',attributes:{supported_features:15,current_position:0}};
 const old=f.controls.quickAction('cover.synthetic','open');await until(()=>calls.length===1);await f.controls.quickAction('cover.synthetic','stop');f.reset();gate.resolve();await old;await Promise.resolve();
 assert.deepEqual(calls,['/api/ha/services/cover/open_cover']);assert.equal(f.controls.result('cover.synthetic'),null);
});
test('old preflight read is aborted and cannot turn a replacement source on',async()=>{
 const gate=deferred();let calls=0,reads=0,signal;const f=fixture(async()=>{calls++;return{ok:true}},async(id,options)=>{if(++reads===5){signal=options.signal;await gate.promise;}});
 await f.controls.toggle('light.synthetic');assert.equal(reads,4);
 const old=f.controls.toggle('light.synthetic');await until(()=>reads===5);f.reset();assert.equal(signal.aborted,true);f.devices[0].state='on';gate.resolve();await old;assert.equal(calls,1);assert.equal(f.controls.result('light.synthetic'),null);
});
test('late refreshResult does not publish feedback or release a new same-ID operation',async()=>{
 const readGate=deferred(),requestGate=deferred();let reads=0,calls=0,signal;const f=fixture(async()=>{if(++calls===2)await requestGate.promise;return{ok:true}},async(id,options)=>{if(++reads===5){signal=options.signal;await readGate.promise;}});
 await f.controls.toggle('light.synthetic');const old=f.controls.refreshResult('light.synthetic');await until(()=>reads===5);f.reset();assert.equal(signal.aborted,true);
 const newer=f.controls.toggle('light.synthetic');await until(()=>calls===2);const count=f.results.length;readGate.resolve();await old;assert.equal(f.results.length,count);assert.equal(f.controls.isBusy('light.synthetic'),true);requestGate.resolve();await newer;
});
test('drawer poll is aborted at source reset and cannot repaint the replacement drawer',async()=>{
 const gate=deferred();let reads=0,signal;const f=fixture(async()=>({ok:true}),async(id,options)=>{reads++;signal=options.signal;await gate.promise});
 f.controls.open('light.synthetic');const old=f.tick();await until(()=>reads===1);f.reset();assert.equal(signal.aborted,true);f.devices[0].state='on';f.controls.open('light.synthetic');const markup=f.sheet.innerHTML;gate.resolve();await old;assert.equal(f.sheet.innerHTML,markup);assert.equal(f.controls.result('light.synthetic'),null);
});

test('an old poll finally cannot unlock a replacement poll',async()=>{
 const gates=[deferred(),deferred()];let reads=0;const f=fixture(async()=>({ok:true}),async()=>{const n=reads++;if(gates[n])await gates[n].promise});
 f.controls.open('light.synthetic');const old=f.tick();await until(()=>reads===1);f.reset();f.controls.open('light.synthetic');const current=f.tick();await until(()=>reads===2);
 gates[0].resolve();await old;await f.tick();assert.equal(reads,2);gates[1].resolve();await current;
});
test('reset at every read-resolution microtask boundary prevents late accepted or confirmed feedback',async()=>{
 for(const operation of ['action','refresh'])for(let depth=0;depth<14;depth++){
  const gate=deferred();let reads=0,armed=operation==='action',resetAt=-1;
  const f=fixture(async()=>({ok:true}),async()=>{reads++;if(armed){armed=false;await gate.promise;}});
  let pending;if(operation==='refresh'){await f.controls.toggle('light.synthetic');armed=true;pending=f.controls.refreshResult('light.synthetic');await until(()=>reads===5);}else{pending=f.controls.toggle('light.synthetic');await until(()=>reads===1);}
  f.devices[0].state='on';gate.resolve();
  let resetDone;const resetFinished=new Promise(resolve=>resetDone=resolve);
  const schedule=n=>queueMicrotask(()=>{if(n)schedule(n-1);else{f.reset();resetAt=f.results.length;resetDone();}});schedule(depth);
  await resetFinished;await pending;await Promise.resolve();
  assert.equal(f.results.length,resetAt,operation+' must not emit after reset at microtask depth '+depth);
  assert.equal(f.controls.result('light.synthetic'),null);
 }
});

test('accepted media playback readback also aborts before a replaced-source read can commit',async()=>{
 const gate=deferred();let mediaRefresh,signal,entered=false;
 const f=fixture(async()=>({ok:true}),async(id,options={})=>{entered=true;signal=options.signal;await gate.promise;},options=>{mediaRefresh=options.refresh;return{close(){}}});
 const old=mediaRefresh('light.synthetic');await until(()=>entered);f.reset();assert.ok(signal?.aborted,'media read must carry an aborted source-bound signal');gate.resolve();await old.catch(()=>{});
});
