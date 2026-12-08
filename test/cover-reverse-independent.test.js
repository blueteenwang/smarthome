const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),Model=require('../device-model');
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve()};
const cover=(state,position)=>({entity_id:'cover.synthetic_reverse_review',state,attributes:{friendly_name:'Synthetic cover',supported_features:15,current_position:position},stateObservation:{status:'fresh'}});
function fixture(){
 const devices=[cover('closed',0)],calls=[],gates=[],rejects=[];let gateReads=false,poll,reported=cover('opening',10);
 const document={body:{},activeElement:null,addEventListener(){}},window={DeviceModel:Model,console:{info(){}}},sheet={ownerDocument:document,contains:()=>false,querySelector:selector=>selector==='.device-close'?{}:null,querySelectorAll:()=>[]},dialog={open:false,addEventListener(){}};window.HomeUI={open(){dialog.open=true}};
 vm.runInNewContext(fs.readFileSync('device-controls.js','utf8'),{window,document,setTimeout,clearTimeout,AbortController,setInterval:fn=>(poll=fn,1),clearInterval(){}});
 const controls=window.DeviceControls.create({getDevices:()=>devices,request:async path=>{calls.push(path);return {ok:true}},refresh:async()=>{if(gateReads&&calls.length===1)await new Promise((resolve,reject)=>{gates.push(resolve);rejects.push(reject)});devices[0]=reported;},wait:async()=>{},onToast(){},dialog,sheet});
 return {devices,calls,gates,rejects,controls,gate:()=>gateReads=true,poll:()=>poll(),report:value=>{reported=value;gateReads=false}};
}
test('two reverse clicks awaiting readback cannot let an older continuation resend after the first reverse settled',async()=>{
 const f=fixture(),id=f.devices[0].entity_id;await f.controls.quickAction(id,'open');assert.equal(f.calls.length,1);f.gate();
 const first=f.controls.quickAction(id,'close'),second=f.controls.quickAction(id,'close');await flush();assert.equal(f.gates.length,2);
 f.gates[0]();await first;assert.equal(f.calls.length,2);f.gates[1]();await second;
 assert.equal(f.calls.length,2,'a superseded preflight must not send a second reverse or erase the newer pending command');
});

test('reverse readbacks released in the opposite order still admit only the first completed fresh preflight',async()=>{
 const f=fixture(),id=f.devices[0].entity_id;await f.controls.quickAction(id,'open');f.gate();
 const first=f.controls.quickAction(id,'close'),second=f.controls.quickAction(id,'close');await flush();
 f.gates[1]();await second;const latest=f.controls.result(id);f.gates[0]();await first;
 assert.equal(f.calls.length,2);assert.deepEqual(f.controls.result(id),latest,'the late read must not replace the newer result record');
});
test('drawer polling that confirms the original command invalidates an earlier reverse continuation',async()=>{
 const f=fixture(),id=f.devices[0].entity_id;await f.controls.quickAction(id,'open');f.controls.open(id);f.gate();
 const old=f.controls.quickAction(id,'close');await flush();assert.equal(f.gates.length,1);
 f.report(cover('open',100));await f.poll();assert.equal(f.controls.result(id).phase,'confirmed');const confirmed=f.controls.result(id);
 f.gates[0]();await old;assert.equal(f.calls.length,1);assert.deepEqual(f.controls.result(id),confirmed);
});
test('fresh readback becoming unknown never grants the pending reverse even when the old position was explicit',async()=>{
 const f=fixture(),id=f.devices[0].entity_id;await f.controls.quickAction(id,'open');f.gate();
 const reverse=f.controls.quickAction(id,'close');await flush();f.report(cover('unknown',10));f.gates[0]();await reverse;
 assert.equal(f.calls.length,1);assert.equal(f.controls.result(id).phase,'warning');
});
test('a detached previous-device drawer action cannot target the newly selected curtain',async()=>{
 const devices=[cover('opening',50),{...cover('open',50),entity_id:'cover.synthetic_other_review'}],calls=[],document={body:{},activeElement:null,addEventListener(){}};
 let nodes;const dialog={open:false,addEventListener(){}},window={DeviceModel:Model,console:{info(){}},HomeUI:{open(){dialog.open=true}}};
 const sheet={ownerDocument:document,contains:()=>false,set innerHTML(value){for(const old of nodes||[])old.isConnected=false;nodes=['open','stop','close'].map(action=>({dataset:{action},isConnected:true}));},querySelector:selector=>selector==='.device-close'?{}:null,querySelectorAll:selector=>selector==='[data-action]'||selector.includes('[data-range]')?nodes:[]};
 vm.runInNewContext(fs.readFileSync('device-controls.js','utf8'),{window,document,setTimeout,clearTimeout,AbortController,setInterval:()=>1,clearInterval(){}});
 const controls=window.DeviceControls.create({getDevices:()=>devices,request:async path=>{calls.push(path);return {ok:true}},refresh:async()=>{},wait:async()=>{},onToast(){},dialog,sheet});
 controls.open(devices[0].entity_id);const oldClose=nodes.find(node=>node.dataset.action==='close');controls.open(devices[1].entity_id);await oldClose.onclick();
 assert.equal(calls.length,0,'an old A-drawer callback must never dispatch a service against current selection B');
});
function drawerFixture(domain){
 const attributes=domain==='climate'?{supported_features:1,temperature:22,min_temp:16,max_temp:30,target_temp_step:1,hvac_modes:['heat','cool','off']}:domain==='light'?{supported_color_modes:['rgb'],brightness:128}: {supported_features:15,current_position:50};
 const devices=['a','b'].map(key=>({entity_id:domain+'.synthetic_drawer_'+key,state:domain==='climate'?'cool':domain==='cover'?'open':'on',attributes:{...attributes}}));
 const document={body:{},activeElement:null,addEventListener(){}},calls=[],frames=[],dialogListeners={};let nodes=[],current,reads=0;
 const make=dataset=>{const n={dataset,isConnected:true,value:'24',setAttribute(){},listeners:{},addEventListener(name,fn){this.listeners[name]=fn}};nodes.push(n);return n};
 const sheet={ownerDocument:document,contains:()=>false,set innerHTML(html){for(const n of nodes)n.isConnected=false;nodes=[];
  current={close:make({}),actions:['open','close','stop'].map(action=>make({action})),range:make({range:domain==='climate'?'temperature':domain==='light'?'brightness':'position'}),step:make({step:'1',rangeKey:'temperature'}),select:make({select:'mode'}),color:make({}),output:{textContent:'Current'},retry:html.includes('data-result-retry')?make({resultRetry:''}):null};
  current.select.value='heat';current.color.value='#112233';current.stage=make({});current.stage.style={getPropertyValue:()=> '10%',setProperty(){current.stage.styleWrites=(current.stage.styleWrites||0)+1}};current.stage.getBoundingClientRect=()=>({});current.stage.querySelector=()=>({});},
  querySelector(s){return s==='.device-close'?current.close:s==='.curtain-stage'&&domain==='cover'?current.stage:s==='[data-color]'&&domain==='light'?current.color:s==='[data-result-retry]'?current.retry:s.startsWith('[data-output=')?current.output:null},
  querySelectorAll(s){if(s==='[data-action]')return domain==='cover'?current.actions:[];if(s==='[data-range]')return[current.range];if(s==='[data-step]')return domain==='climate'?[current.step]:[];if(s==='[data-select]')return domain==='climate'?[current.select]:[];return[];}};
 const dialog={open:false,addEventListener:(name,fn)=>dialogListeners[name]=fn},window={DeviceModel:Model,console:{info(){}},HomeUI:{open(){dialog.open=true},close(){dialog.open=false;dialogListeners.close?.()}}};
 vm.runInNewContext(fs.readFileSync('device-controls.js','utf8'),{window,document,setTimeout,clearTimeout,AbortController,setInterval:()=>1,clearInterval(){},requestAnimationFrame:fn=>frames.push(fn)});
 const controls=window.DeviceControls.create({getDevices:()=>devices,request:async(path,options)=>{calls.push({path,body:JSON.parse(options.body)});return {ok:true}},refresh:async()=>{reads++},wait:async()=>{},onToast(){},dialog,sheet});
 return {controls,devices,calls,frames,get:()=>current,reads:()=>reads,close:()=>window.HomeUI.close()};
}
test('detached climate range, step and select callbacks cannot affect a different drawer or the closed dialog',async()=>{
 const f=drawerFixture('climate');f.controls.open(f.devices[0].entity_id);const old=f.get();f.controls.open(f.devices[1].entity_id);
 old.range.oninput();await old.range.onchange();await old.step.onclick();await old.select.onchange();assert.equal(f.calls.length,0);assert.equal(f.get().output.textContent,'Current');
 const current=f.get();f.close();await current.range.onchange();await current.step.onclick();await current.select.onchange();assert.equal(f.calls.length,0);
});
test('detached light color and brightness cannot redirect to the next selected light',async()=>{
 const f=drawerFixture('light');f.controls.open(f.devices[0].entity_id);const old=f.get();f.controls.open(f.devices[1].entity_id);old.range.oninput();await old.range.onchange();await old.color.onchange();assert.equal(f.calls.length,0);assert.equal(f.get().output.textContent,'Current');
});
test('stale retry, close and scheduled curtain animation cannot alter a newly selected drawer',async()=>{
 const f=drawerFixture('cover'),id=f.devices[0].entity_id;await f.controls.quickAction(id,'open');f.controls.open(id);const old=f.get();assert.ok(old.retry);
 f.controls.open(id);assert.ok(f.frames.length);f.controls.open(f.devices[1].entity_id);const latest=f.get(),reads=f.reads();
 await old.retry.listeners.click();old.close.onclick();for(const frame of f.frames)frame();assert.equal(f.reads(),reads);assert.equal(f.calls.length,1);assert.equal(latest.stage.styleWrites,undefined);
});
test('the current live drawer still permits explicitly supported temperature and color changes',async()=>{
 const climate=drawerFixture('climate');climate.controls.open(climate.devices[0].entity_id);await climate.get().step.onclick();assert.equal(climate.calls.length,1);assert.equal(climate.calls[0].body.entity_id,climate.devices[0].entity_id);assert.equal(climate.calls[0].body.temperature,23);
 const light=drawerFixture('light');light.controls.open(light.devices[0].entity_id);await light.get().color.onchange();assert.equal(light.calls.length,1);assert.equal(light.calls[0].body.entity_id,light.devices[0].entity_id);assert.deepEqual(light.calls[0].body.rgb_color,[17,34,51]);
});

test('a superseded reverse preflight failure cannot overwrite the newer accepted operation result',async()=>{
 const f=fixture(),id=f.devices[0].entity_id;await f.controls.quickAction(id,'open');f.gate();
 const first=f.controls.quickAction(id,'close'),second=f.controls.quickAction(id,'close');await flush();f.gates[0]();await first;const latest=f.controls.result(id);
 f.rejects[1](Error('Synthetic late read failure'));await second;assert.equal(f.calls.length,2);assert.deepEqual(f.controls.result(id),latest);
});
