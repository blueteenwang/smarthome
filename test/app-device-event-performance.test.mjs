import {deviceGroups as laundryGroups} from '../home3d/device-groups.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {observeCatalog,observeDevice,displayCatalog,observationLabel,failObservation} from '../home3d/state-observation.mjs';
const source=readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const inspectorMethod=source.slice(source.indexOf('  deviceInspectorKey(id) {'),source.indexOf('  renderProperties() {'));
const methods=source.slice(source.indexOf('  async refresh(feedback = true) {'),source.indexOf('\n  commit(',source.indexOf('  projectCatalog() {')));
function harness({focused=false,editing=false,active=true,autoFlush=true}={}){
 let now=1000;const calls=[],frames=new Map();let frameId=0;const document={activeElement:{},hidden:false};
 const proto=vm.runInNewContext('(class Tested {'+methods+inspectorMethod+'}).prototype',{supported:new Set(['light','sensor']),document,requestAnimationFrame:fn=>{frames.set(++frameId,fn);return frameId;},cancelAnimationFrame:id=>frames.delete(id),
  laundryGroups,observeDevice:(catalog,event)=>observeDevice(catalog,event,{receivedAt:now}),observeCatalog:(incoming,options)=>observeCatalog(incoming,{...options,receivedAt:now}),failObservation,displayCatalog:catalog=>displayCatalog(catalog,{now}),observationLabel});
 const properties={contains:()=>focused},connection={};
 const app=Object.assign(Object.create(proto),{catalogSource:observeCatalog({sourceRevision:'fictional-source',devices:[{entity_id:'light.synthetic',state:'off',available:true,attributes:{brightness:100}}],spaces:[]},{receivedAt:now}),
  active,cameraSpatialSource:'fictional-source',edit:editing,selected:{type:'device',id:'light.synthetic'},
  el:key=>key==='properties'?properties:connection,
  updatePinStates:()=>calls.push('pins'),updateInlineStates:()=>calls.push('inline'),
  experience:{context:{tick(){},invalidate(){}},updateStates:()=>calls.push('experience')},
  scene:{layout:{},updateDevices:()=>calls.push('meshes'),refreshObservations:()=>calls.push('observation')},
  renderProperties:()=>calls.push('details'),onDevice:()=>calls.push('callback'),renderDeviceResult:()=>calls.push('feedback')});
 app.projectCatalog();calls.length=0;
 return{app,calls,frames,document,flush:()=>{for(const [id,fn] of [...frames]){frames.delete(id);fn();}},refresh:state=>{now+=1000;app.api=async()=>({...app.catalogSource,devices:[{...app.catalogSource.devices[0],state}]});return app.refresh(false);},event:state=>{now+=1000;app.updateDevice({entity_id:'light.synthetic',state,available:true,attributes:{brightness:100}});if(autoFlush)for(const [id,fn]of [...frames]){frames.delete(id);fn();}}};
}
test('one selected-device state event renders details once while preserving callbacks and inline feedback',()=>{
 const h=harness();h.event('on');
 assert.equal(h.calls.filter(x=>x==='details').length,1);
 for(const call of ['pins','inline','callback','feedback','meshes'])assert.equal(h.calls.filter(x=>x===call).length,1,call);
 assert.equal(h.app.catalog.devices[0].state,'on');assert.equal(h.app.catalog.devices[0].stateObservation.status,'fresh');
});
test('device events never overwrite a focused property editor or a layout editing session',()=>{
 for(const options of [{focused:true},{editing:true}]){const h=harness(options);h.event('on');assert.ok(!h.calls.includes('details'));assert.ok(h.calls.includes('inline'));assert.ok(h.calls.includes('callback'));}
});
test('unchanged-state freshness events refresh observation and feedback without rebuilding details or meshes',()=>{
 const h=harness(),before=h.app.catalog.devices[0].stateObservation.confirmedAt;h.event('off');
 assert.ok(h.app.catalog.devices[0].stateObservation.confirmedAt>before);
 assert.ok(!h.calls.includes('meshes'));assert.ok(!h.calls.includes('details'));
 for(const call of ['pins','inline','observation','callback','feedback'])assert.ok(h.calls.includes(call),call);
});

test('successful catalog refresh shares the one detail-render owner and respects focused editors',async()=>{
 for(const focused of [false,true]){const h=harness({focused});await h.refresh('on');assert.equal(h.calls.filter(x=>x==='details').length,focused?0:1);assert.ok(h.calls.includes('meshes'));assert.ok(h.calls.includes('inline'));assert.equal(h.app.catalog.devices[0].state,'on');}
});


test('visible event bursts update every source immediately but project only once with latest per-device callback',()=>{
 const h=harness({active:true,autoFlush:false});h.app.catalogSource.devices.push({entity_id:'light.second',state:'off',observationAt:1000});
 const seen=[];h.app.onDevice=d=>seen.push([d.entity_id,d.state]);
 h.event('on');h.app.updateDevice({entity_id:'light.second',state:'on'});h.event('off');
 assert.equal(h.frames.size,1);assert.equal(h.calls.length,0);
 assert.equal(h.app.catalogSource.devices[1].state,'on');assert.equal(h.app.catalogSource.devices[0].state,'off');
 h.flush();assert.deepEqual(seen,[['light.synthetic','off'],['light.second','on']]);
 assert.equal(h.calls.filter(x=>x==='pins').length,1);assert.equal(h.calls.filter(x=>x==='feedback').length,1);assert.equal(h.frames.size,0);
});
test('explicit projection drains once while stop and hidden transitions defer frames until one resume',()=>{
 const direct=harness({active:true,autoFlush:false});direct.event('on');assert.equal(direct.frames.size,1);direct.app.projectCatalog();assert.equal(direct.frames.size,0);assert.equal(direct.app.catalog.devices[0].state,'on');assert.equal(direct.calls.filter(x=>x==='callback').length,1);direct.flush();assert.equal(direct.calls.filter(x=>x==='callback').length,1);
 for(const mode of ['stop','hidden']){
  const h=harness({active:true,autoFlush:false});h.event('on');assert.equal(h.frames.size,1);
  if(mode==='stop')h.app.active=false;else h.document.hidden=true;
  h.flush();assert.equal(h.calls.length,0);assert.equal(h.app.catalogSource.devices[0].state,'on');assert.equal(h.app.catalog.devices[0].state,'off');assert.equal(h.app.pendingDeviceObservations.size,1);
  h.app.active=true;h.document.hidden=false;h.app.scheduleDeviceProjection();assert.equal(h.frames.size,1);h.flush();assert.equal(h.app.catalog.devices[0].state,'on');assert.equal(h.calls.filter(x=>x==='callback').length,1);assert.equal(h.calls.filter(x=>x==='pins').length,1);assert.equal(h.app.pendingDeviceObservations,null);
 }
 const h=harness({active:true,autoFlush:false});h.document.hidden=true;h.event('on');assert.equal(h.frames.size,0);assert.equal(h.app.catalogSource.devices[0].state,'on');assert.equal(h.app.catalog.devices[0].state,'off');h.document.hidden=false;h.app.scheduleDeviceProjection();h.flush();assert.equal(h.app.catalog.devices[0].state,'on');assert.equal(h.calls.filter(x=>x==='callback').length,1);
 assert.match(source,/pagehide[^\n]*this\.scene\?\.setActive\(false,\{preserveInterior:true\}\)/);
});
test('refresh racing a queued event retains newer HA state and delivers only present source devices',async()=>{
 const h=harness({active:true,autoFlush:false}),newer='2026-01-01T00:00:02Z';h.app.updateDevice({entity_id:'light.synthetic',state:'on',last_updated:newer});
 h.app.api=async()=>({...h.app.catalogSource,devices:[{entity_id:'light.synthetic',state:'off',last_updated:'2026-01-01T00:00:01Z'}]});
 await h.app.refresh(false);assert.equal(h.frames.size,0);assert.equal(h.app.catalog.devices[0].state,'on');assert.equal(h.calls.filter(x=>x==='callback').length,1);
 h.app.updateDevice({entity_id:'light.synthetic',state:'off',last_updated:'2026-01-01T00:00:00Z'});h.flush();assert.equal(h.app.catalog.devices[0].state,'on');
});

test('equivalent observation projections avoid pin and inline DOM mutations while expiry and busy changes remain live',()=>{
 let writes=0,hint=null;
 const tracked=initial=>new Proxy(initial,{set(object,key,value){writes++;object[key]=value;return true;},deleteProperty(object,key){writes++;delete object[key];return true;}});
 function node(dataset={}){
  const attributes=new Map(),classes=new Set();
  return tracked({dataset:tracked(dataset),disabled:false,textContent:'',title:'',
   getAttribute:key=>attributes.get(key)??null,setAttribute(key,value){writes++;attributes.set(key,value);},
   classList:{contains:key=>classes.has(key),toggle(key,on){writes++;if(on)classes.add(key);else classes.delete(key);}},closest:()=>null});
 }
 const caption=node(),pin=node(),button=node({deviceId:'light.synthetic',deviceAction:'power'}),laundry=node({laundryState:'light.synthetic'});
 pin.querySelector=()=>caption;
 const device={entity_id:'light.synthetic',state:'on',available:true,stateObservation:{status:'fresh'},attributes:{}};
 const context={...fridgeBinding,syncFridgePanel,document:{hidden:false},DeviceChangeFeedback:class{},
  pinState:d=>({kind:d.stateObservation.status,label:d.stateObservation.status}),deviceDisplayName:()=>device.attributes.friendly_name||'Synthetic',
  deviceVisualKind:()=>({label:'Light'}),deviceSelectionSummary:()=>({label:'Synthetic room'}),
  globalThis:{DeviceModel:{describe:d=>({name:'Synthetic',value:d.stateObservation.status}),primaryIntent:()=> 'toggle',inlineActions:d=>[{key:'power',label:d.stateObservation.status==='fresh'?'关闭':'状态待确认',disabled:d.stateObservation.status!=='fresh'}]}}};
 const pinMethod=source.slice(source.indexOf('  updatePinStates() {'),source.indexOf('  projectLabels() {'));
 const inlineMethod=source.slice(source.indexOf('  updateInlineStates() {'),source.indexOf('  controlsDevice('));
 const proto=vm.runInNewContext('(class Tested {'+pinMethod+inlineMethod+'}).prototype',context);
 const app=Object.assign(Object.create(proto),{active:true,edit:false,controlBusy:new Set(),catalog:{devices:[device]},layout:{rooms:[{id:'room'}]},
  pinNodes:[{placement:{entityId:device.entity_id,roomId:'room'},node:pin}],deviceChanges:{update:()=>new Map(hint?[[device.entity_id,hint]]:[])},
  root:{querySelectorAll:selector=>selector==='[data-device-action]'?[button]:selector==='[data-laundry-state]'?[laundry]:[]}});
 const update=()=>{app.updatePinStates();app.updateInlineStates();};
 update();writes=0;update();assert.equal(writes,0,'stable observations must not mutate DOM');
 hint={token:1};update();assert.match(caption.textContent,/fresh/);writes=0;update();assert.equal(writes,0);
 hint=null;update();assert.equal(caption.textContent,'Synthetic');assert.equal(pin.dataset.changeToken,undefined);
 app.controlBusy.add(device.entity_id);update();assert.equal(pin.disabled,true);assert.equal(button.disabled,true);assert.equal(button.getAttribute('aria-busy'),'true');
 app.controlBusy.clear();device.stateObservation.status='stale';update();assert.equal(pin.dataset.state,'stale');assert.equal(button.disabled,true);assert.equal(laundry.textContent,'stale');
 device.stateObservation.status='fresh';device.attributes.friendly_name='Renamed';update();assert.equal(button.disabled,false);assert.equal(caption.textContent,'Renamed');
 writes=0;update();assert.equal(writes,0);
});

test('projection telemetry is opt-in and records only bounded numeric stage keys without extra projections',()=>{
 const h=harness(),v=h.app;let reads=0,enabled=false;const work=[],counts=[];
 Object.assign(v.scene,{isPerformanceCaptureActive:()=>enabled,performanceClock:()=>{reads++;return reads;},recordPerformanceWork:(key,ms)=>work.push({key,ms}),countPerformance:key=>{if(enabled)counts.push(key);}});
 v.projectCatalog();assert.equal(reads,0);assert.equal(work.length,0);enabled=true;h.calls.length=0;h.event('on');
 assert.deepEqual(counts,['deviceEvents']);assert.deepEqual(work.map(x=>x.key).sort(),['catalogDomMs','catalogFilterMs','catalogProjectionMs','deviceProjectionMs']);assert.ok(work.every(x=>Number.isFinite(x.ms)&&x.ms>=0));assert.equal(h.calls.filter(x=>x==='meshes').length,1);assert.equal(h.calls.filter(x=>x==='callback').length,1);assert.doesNotMatch(JSON.stringify(work),/entity_id|synthetic|light\./);
});
test('projection total timing is recorded on unchanged early return and UI failure without swallowing errors',()=>{
 const h=harness(),work=[];let clock=0;Object.assign(h.app.scene,{isPerformanceCaptureActive:()=>true,performanceClock:()=>++clock,recordPerformanceWork:(key,ms)=>work.push({key,ms})});
 h.app.projectCatalog();assert.equal(work.filter(x=>x.key==='catalogProjectionMs').length,1);assert.ok(work.some(x=>x.key==='deviceProjectionMs'));work.length=0;
 h.app.updateInlineStates=()=>{throw Error('synthetic UI failure');};assert.throws(()=>h.app.projectCatalog(),/synthetic UI failure/);assert.equal(work.filter(x=>x.key==='catalogProjectionMs').length,1);assert.ok(work.some(x=>x.key==='catalogDomMs'));
});

test('unrelated live device changes do not rebuild the open inspector while selected and same-hardware updates do',()=>{
 const h=harness();h.app.catalogSource=observeCatalog({sourceRevision:'fictional-source',devices:[{entity_id:'light.synthetic',deviceId:'fictional-lamp',state:'off',attributes:{}},{entity_id:'sensor.synthetic_aux',deviceId:'fictional-lamp',state:'20',attributes:{}},{entity_id:'light.synthetic_elsewhere',state:'off',attributes:{}}],spaces:[]},{receivedAt:1000});h.app.projectCatalog();h.calls.length=0;
 h.app.inspectorFingerprint=h.app.deviceInspectorKey(h.app.selected.id);h.app.renderProperties=()=>{h.calls.push('details');h.app.inspectorFingerprint=h.app.deviceInspectorKey(h.app.selected.id);};
 for(let i=0;i<50;i++)h.app.updateDevice({entity_id:'light.synthetic_elsewhere',state:i%2?'on':'off',attributes:{}});h.flush();
 assert.equal(h.calls.filter(x=>x==='details').length,0);assert.ok(h.calls.includes('inline'));assert.ok(h.calls.includes('meshes'));
 h.app.updateDevice({entity_id:'sensor.synthetic_aux',deviceId:'fictional-lamp',state:'21',attributes:{}});h.flush();assert.equal(h.calls.filter(x=>x==='details').length,1);
 h.app.updateDevice({entity_id:'light.synthetic',deviceId:'fictional-lamp',state:'on',attributes:{}});h.flush();assert.equal(h.calls.filter(x=>x==='details').length,2);
 h.app.updateDevice({entity_id:'light.synthetic',deviceId:'fictional-lamp',state:'on',attributes:{supported_color_modes:['brightness']}});h.flush();assert.equal(h.calls.filter(x=>x==='details').length,3);
});
