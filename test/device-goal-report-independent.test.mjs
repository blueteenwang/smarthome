import test from 'node:test';import assert from 'node:assert/strict';import Model from '../device-model.js';import {devicePanelMarkup,deviceOperationGoal,syncDevicePanelControls,bindDevicePanelControls} from '../home3d/device-panel-controls.mjs';
const devices=()=>[
 {entity_id:'light.synthetic_goal',state:'on',attributes:{supported_color_modes:['brightness'],brightness:128}},
 {entity_id:'cover.synthetic_goal',state:'open',attributes:{supported_features:15,current_position:20}},
 {entity_id:'fan.synthetic_goal',state:'on',attributes:{supported_features:51,percentage:25,percentage_step:25,oscillating:false}},
 {entity_id:'climate.synthetic_goal',state:'cool',attributes:{supported_features:1,temperature:24,current_temperature:27.5,min_temp:16,max_temp:30,target_temp_step:.5,hvac_modes:['off','cool','heat']}}
];
const keys=['brightness','position','speed','temperature'],targets=[75,50,75,25.5];
test('each of four device ranges shows actual report and requested goal separately without mutating source state',()=>{
 for(const [i,d]of devices().entries())for(const phase of ['pending','accepted','warning','error']){
  const before=structuredClone(d),range=Model.panelControls(d).ranges.find(r=>r.key===keys[i]),record={id:d.entity_id,actionKey:keys[i],value:targets[i],phase,at:Date.now(),goalLabel:'Synthetic goal',goalValue:targets[i]};const html=devicePanelMarkup(d,{model:Model,presentation:'full',operation:record});
  assert.ok(html.includes('设备报告 '+range.value+range.unit));assert.ok(html.includes((phase==='error'?'未完成目标':phase==='warning'?'待核对目标':'待确认目标')+' '+targets[i]+range.unit));assert.deepEqual(d,before);
  assert.equal(deviceOperationGoal({...record,phase:'confirmed'},d,range),null);for(const patch of [{id:'light.other'},{value:Infinity},{value:range.max+1},{at:Date.now()+100000},{actionKey:'other'}])assert.equal(deviceOperationGoal({...record,...patch},d,range),null);
 }
});
function controlsFixture(d,key){const range=Model.panelControls(d).ranges.find(r=>r.key===key),listeners=new Map(),input={dataset:{panelRange:key},value:String(range.value),style:{setProperty(){}},attrs:{},setAttribute(k,v){this.attrs[k]=v},matches:()=>false},output={textContent:''},cancel={hidden:true,addEventListener(k,fn){listeners.set(k,fn)}},root={isConnected:true,dataset:{deviceId:d.entity_id},setAttribute(){},addEventListener(){},querySelector:s=>s.includes('data-panel-output')?output:s.includes('data-panel-cancel')?cancel:null,querySelectorAll:s=>s==='[data-panel-range]'?[input]:[]};return{root,input,output,cancel,listeners}}
test('draft cancel and later change never send while submitted goal survives authoritative readback without becoming the report',()=>{
 for(const [i,d]of devices().entries()){
  const key=keys[i],f=controlsFixture(d,key),calls=[];let record=null;
  bindDevicePanelControls(f.root,{model:Model,getDevice:()=>d,getOperation:()=>record,execute:(k,v)=>{calls.push([k,v]);record={id:d.entity_id,actionKey:k,value:v,phase:'pending',at:Date.now()}}});
  f.input.value=String(targets[i]);f.input.oninput();assert.match(f.output.textContent,/拟设/);f.input.onpointercancel();f.input.onchange();assert.equal(calls.length,0);
  f.input.value=String(targets[i]);f.input.oninput();f.input.onchange();assert.equal(calls.length,1);assert.match(f.output.textContent,/待确认目标/);
  const report=Model.panelControls(d).ranges.find(r=>r.key===key);syncDevicePanelControls(f.root,{model:Model,device:d,operation:record});assert.equal(f.input.value,String(targets[i]));assert.ok(f.output.textContent.includes('设备报告 '+report.value+report.unit));assert.ok(f.output.textContent.includes('待确认目标 '+targets[i]+report.unit));
 }
});
test('unknown and unavailable source reports never retain a current-report label on cached numeric attributes',()=>{
 for(const d of devices())for(const state of ['unknown','unavailable']){
  const current={...d,state,stateObservation:{status:'fresh',confirmedAt:Date.now()}},html=devicePanelMarkup(current,{model:Model,presentation:'full'});assert.equal(Model.panelControls(current).available,false);assert.doesNotMatch(html,/设备报告 (?:\d|—)/);assert.match(html,/上次报告|未报告|待确认|不可用/);
 }
});
test('panel refresh is a single read delegation guarded by ownership and busy state, never a service operation',()=>{
 const d=devices()[3],f=controlsFixture(d,'temperature'),refreshButton={closest:()=>refreshButton},handlers=[],calls=[];let current=d,busy=false,reads=0;
 f.root.addEventListener=(type,fn)=>handlers.push(fn);f.root.contains=node=>node===refreshButton;
 for(let i=0;i<10;i++)bindDevicePanelControls(f.root,{model:Model,getDevice:()=>current,isBusy:()=>busy,execute:(...args)=>calls.push(args),refresh:()=>reads++});assert.equal(handlers.length,1);
 handlers[0]({target:refreshButton});assert.equal(reads,1);busy=true;handlers[0]({target:refreshButton});assert.equal(reads,1);busy=false;current={...d,entity_id:'climate.foreign'};handlers[0]({target:refreshButton});assert.equal(reads,1);current=d;f.root.isConnected=false;handlers[0]({target:refreshButton});assert.equal(reads,1);assert.equal(calls.length,0);
});
test('a submitted target cannot be cancelled as an unsent draft; late capability loss cannot submit a new target',()=>{
 const d=devices()[3],f=controlsFixture(d,'temperature'),calls=[];bindDevicePanelControls(f.root,{model:Model,getDevice:()=>d,execute:(...args)=>calls.push(args)});
 f.input.value='25.5';f.input.oninput();f.input.onchange();assert.equal(calls.length,1);assert.equal(f.input.dataset.panelSubmitted,'true');f.input.onpointercancel();assert.equal(f.input.dataset.panelSubmitted,'true');assert.equal(calls.length,1);
 d.attributes.supported_features=0;f.input.value='26';f.input.oninput();f.input.onchange();assert.equal(calls.length,1);
});
import fs from 'node:fs';import vm from 'node:vm';
function controllerFixture(){const source=fs.readFileSync(new URL('../device-controls.js',import.meta.url),'utf8'),list=devices(),listeners=new Map(),document={body:{},activeElement:null,addEventListener(){}},window={DeviceModel:Model,addEventListener:(name,fn)=>listeners.set(name,fn)},sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]},calls=[];let confirm=false,reads=0;
 vm.runInNewContext(source,{window,document,setTimeout,clearTimeout,AbortController});const controller=window.DeviceControls.create({getDevices:()=>list,canPanelControl:()=>true,sheet,dialog:{open:false,addEventListener(){}},wait:async()=>{},request:async(path,options)=>{calls.push({path,body:JSON.parse(options.body)});return{ok:true}},refresh:async id=>{reads++;const d=list.find(d=>d.entity_id===id);if(!confirm){d.state='unknown';return}d.state=id.startsWith('climate.')?'cool':id.startsWith('cover.')?'open':'on';const b=calls.findLast(c=>c.body.entity_id===id)?.body||{};if(b.brightness_pct!==undefined)d.attributes.brightness=b.brightness_pct/100*255;if(b.position!==undefined)d.attributes.current_position=b.position;if(b.percentage!==undefined)d.attributes.percentage=b.percentage;if(b.temperature!==undefined)d.attributes.temperature=b.temperature;}});return{controller,list,calls,confirm:()=>confirm=true,get reads(){return reads}};}
test('actual controller accepts four goals without claiming unknown readback succeeded and retries only the authoritative read',async()=>{
 for(let i=0;i<4;i++){
  const f=controllerFixture(),d=f.list[i];await f.controller.panelAction(d.entity_id,keys[i],targets[i]);const first=f.controller.result(d.entity_id);assert.equal(first.phase,'accepted');assert.equal(first.goalValue,targets[i]);assert.equal(first.retryKind,'read');assert.equal(f.calls.length,1);
  await f.controller.retry(d.entity_id);assert.equal(f.calls.length,1);assert.equal(f.controller.result(d.entity_id).phase,'warning');f.confirm();await f.controller.retry(d.entity_id);const final=f.controller.result(d.entity_id);assert.equal(final.phase,'confirmed');assert.equal(final.goalValue,targets[i]);assert.equal(final.requestId,first.requestId);assert.equal(f.calls.length,1);
 }
});
test('actual controller initial refresh creates no goal or service request',async()=>{
 const f=controllerFixture(),d=f.list[3];assert.equal(f.controller.result(d.entity_id),null);await f.controller.refreshState(d.entity_id);assert.equal(f.calls.length,0);assert.equal(f.controller.result(d.entity_id).goalValue,undefined);assert.equal(f.controller.result(d.entity_id).actionKey,undefined);assert.equal(f.controller.result(d.entity_id).phase,'warning');f.confirm();await f.controller.refreshState(d.entity_id);assert.equal(f.calls.length,0);assert.equal(f.controller.result(d.entity_id).message,'设备状态已刷新');
});
test('a new unsent draft survives ordinary readback alongside an older unresolved goal and cancel returns to that goal',()=>{
 const d=devices()[3],f=controlsFixture(d,'temperature'),calls=[],old={id:d.entity_id,actionKey:'temperature',value:25.5,phase:'accepted',at:Date.now()};bindDevicePanelControls(f.root,{model:Model,getDevice:()=>d,getOperation:()=>old,execute:(...args)=>calls.push(args)});f.input.value='26';f.input.oninput();syncDevicePanelControls(f.root,{model:Model,device:d,operation:old});assert.equal(f.input.value,'26');assert.match(f.output.textContent,/拟设 26/);assert.match(f.output.textContent,/待确认目标 25\.5/);assert.match(f.output.textContent,/设备报告 24/);
 f.input.onpointercancel();assert.equal(f.input.value,'25.5');assert.match(f.output.textContent,/待确认目标 25\.5/);assert.doesNotMatch(f.output.textContent,/拟设/);f.input.onchange();assert.equal(calls.length,0);
});
test('pressing cancel handles pointerdown before native blur-change so keyboard draft is never submitted by cancellation',()=>{
 for(const [i,d]of devices().entries()){
  const f=controlsFixture(d,keys[i]),calls=[];bindDevicePanelControls(f.root,{model:Model,getDevice:()=>d,execute:(...args)=>calls.push(args)});f.input.value=String(targets[i]);f.input.oninput();let prevented=false;
  f.listeners.get('pointerdown')?.({button:0,pointerType:'mouse',preventDefault(){prevented=true}});
  // Native range edits can emit change on blur after the cancel pointerdown.
  // A handler must either prevent that blur or mark cancellation before it.
  if(!prevented)f.input.onchange();f.listeners.get('click')?.({preventDefault(){}});assert.equal(calls.length,0,'cancel must win over native change for '+keys[i]);
 }
});
