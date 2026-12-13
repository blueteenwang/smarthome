import {spatialDeviceNavigationTarget} from '../home3d/spatial-device-navigation.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../device-model.js';
function fixture(input,canPanel){
 const devices=[input],requests=[],results=[];let panel=true,refreshes=0,readHook=null;
 const document={addEventListener(){},body:{},activeElement:null};
 const window={DeviceModel:Model},sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]};
 const context=vm.createContext({spatialDeviceNavigationTarget,...fridgeBinding,syncFridgePanel,window,document,setTimeout,clearTimeout,setInterval,clearInterval,Date});
 vm.runInContext(fs.readFileSync(new URL('../device-controls.js',import.meta.url),'utf8'),context);
 const controls=window.DeviceControls.create({getDevices:()=>devices,sheet,dialog:{open:false,addEventListener(){}},canPanelControl:id=>panel&&id===input.entity_id&&(!canPanel||canPanel(id)),wait:async()=>{},onToast(){},onResult:(...args)=>results.push(args),request:async(path,options)=>{requests.push({path,body:JSON.parse(options.body)});return {ok:true}},refresh:async()=>{refreshes++;if(readHook)await readHook();}});
 return {devices,requests,results,controls,setPanel:value=>panel=value,setReadHook:value=>readHook=value,get refreshes(){return refreshes}};
}
const switcher=()=>({entity_id:'switch.synthetic_room_power',state:'off',attributes:{friendly_name:'演示普通开关'},stateObservation:{status:'fresh'}});
test('explicit room switch needs panel context and retains bounded quick policy',async()=>{
 const f=fixture(switcher());
 await f.controls.quickAction(f.devices[0].entity_id,'power');assert.equal(f.requests.length,0);
 f.setPanel(false);await f.controls.panelAction(f.devices[0].entity_id,'power');assert.equal(f.requests.length,0);
 f.setPanel(true);await f.controls.panelAction(f.devices[0].entity_id,'power');assert.deepEqual(f.requests,[{path:'/api/ha/services/switch/turn_on',body:{entity_id:'switch.synthetic_room_power'}}]);
 assert.notEqual(f.results.at(-1)[2],'confirmed');
});
test('accepted but unconfirmed room power retries readback without repeating service',async()=>{
 const f=fixture(switcher()),id=f.devices[0].entity_id;
 await f.controls.panelAction(id,'power');const record=f.controls.result(id);assert.equal(record.retryKind,'read');assert.equal(record.phase,'accepted');
 const reads=f.refreshes;await f.controls.retry(id);assert.equal(f.requests.length,1);assert.ok(f.refreshes>reads);assert.notEqual(f.controls.result(id).phase,'confirmed');
});
test('unknown, unavailable, stale and absent room power cannot send a service',async()=>{
 for(const patch of [{state:'unknown'},{state:'unavailable'},{available:false},{stateObservation:{status:'stale'}}]){
  const f=fixture({...switcher(),...patch});await f.controls.panelAction(f.devices[0].entity_id,'power');assert.equal(f.requests.length,0);
 }
 const f=fixture(switcher());await f.controls.panelAction('switch.synthetic_other','power');assert.equal(f.requests.length,0);
});

test('leaving room during preflight read prevents delayed second power dispatch',async()=>{
 const f=fixture(switcher()),id=f.devices[0].entity_id;
 await f.controls.panelAction(id,'power');assert.equal(f.requests.length,1);
 let release;const gate=new Promise(resolve=>release=resolve);f.setReadHook(()=>gate);
 const pending=f.controls.panelAction(id,'power');await Promise.resolve();f.setPanel(false);release();await pending;
 assert.equal(f.requests.length,1);
});

import HomeLayout from '../home-layout-model.js';
import {devicesForRoom} from '../home3d/display-policy.mjs';
import {devicePanelMarkup} from '../home3d/device-panel-controls.mjs';
import {feedbackMarkup} from '../home3d/device-action-feedback.mjs';
function appFixture(){
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const events=[],realm=vm.createContext({spatialDeviceNavigationTarget,...fridgeBinding,syncFridgePanel,HomeLayout,DeviceModel:Model,devicesForRoom,devicePanelMarkup,feedbackMarkup,console:{info(){}},window:{dispatchEvent:e=>events.push(e)},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}}});
 vm.runInContext(source+'\nglobalThis.App=Home3DApp;',realm);
 const a={...switcher(),attributes:{friendly_name:'同名示例灯'}},b={...switcher(),entity_id:'switch.synthetic_other',attributes:{friendly_name:'同名示例灯'}};
 const feedbackNode={dataset:{roomFeedback:a.entity_id},hidden:true,innerHTML:'',retry:{addEventListener(type,fn){this.listener=fn}},querySelector(){return this.innerHTML.includes('data-device-result-retry')?this.retry:null}};
 const app=Object.assign(Object.create(realm.App.prototype),{active:true,edit:false,busy:false,familyTransition:false,selected:{type:'room',id:'room-a'},showAux:false,layout:{rooms:[{id:'room-a'},{id:'room-b'}],devices:[{entityId:a.entity_id,roomId:'room-a',featured:true},{entityId:b.entity_id,roomId:'room-b',featured:true}]},catalog:{devices:[a,b]},experience:{},controlBusy:new Set(),deviceFeedback:new Map(),root:{querySelectorAll:()=>[feedbackNode]},control:(...args)=>events.push(args)});
 return {app,a,b,events,node:feedbackNode};
}
test('room app scope uses exact current room membership, not same name or stale markup',()=>{
 const {app,a,b,events}=appFixture();
 assert.equal(app.controlsDevice(a.entity_id),true);assert.equal(app.controlsDevice(b.entity_id),false);
 app.openControl(b.entity_id,{panelAction:{key:'power'}});assert.equal(events.length,0);
 app.openControl(a.entity_id,{panelAction:{key:'power'}});assert.equal(events.length,1);assert.equal(events[0][1],'panel-action');
 for(const patch of [{edit:true},{active:false},{busy:true},{familyTransition:true},{experience:{overlayEditor:{active:true}}},{selected:{type:'room',id:'missing'}}]){
  const f=appFixture();Object.assign(f.app,patch);assert.equal(f.app.controlsDevice(f.a.entity_id),false);f.app.openControl(f.a.entity_id,{panelAction:{key:'power'}});assert.equal(f.events.length,0);
 }
 app.selected={type:'room',id:'room-b'};assert.equal(app.controlsDevice(a.entity_id),false);assert.equal(app.controlsDevice(b.entity_id),true);
});
test('room markup does not infer light semantics from arbitrary switch names and escapes metadata',()=>{
 const {app,a}=appFixture();a.attributes.friendly_name='<img src=x onerror=alert(1)> 灯';
 const html=app.roomPowerMarkup(a);assert.match(html,/开启开关/);assert.doesNotMatch(html,/>开启灯光</);assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img/);
 assert.match(html,/data-panel-controls/);assert.match(html,/data-device-id="switch.synthetic_room_power"/);assert.doesNotMatch(html,/data-panel-range|data-panel-select/);
 assert.equal(Model.quickActionAllowed(a,'power'),false);
});
test('room feedback keeps pending and accepted distinct from confirmation and reuses read retry',()=>{
 const {app,a,node,events}=appFixture();
 for(const phase of ['pending','accepted']){
  app.deviceFeedback.set(a.entity_id,{id:a.entity_id,phase,message:'<script>待回报</script>',at:Date.now(),startedAt:Date.now(),settled:false});app.renderRoomDeviceFeedback();
  assert.equal(node.hidden,false);assert.match(node.innerHTML,new RegExp('data-phase="'+phase+'"'));assert.doesNotMatch(node.innerHTML,/设备已确认|<script>/);
 }
 app.deviceFeedback.set(a.entity_id,{id:a.entity_id,phase:'accepted',message:'等待回报',at:Date.now(),settled:true,retryKind:'read'});app.renderRoomDeviceFeedback();assert.match(node.innerHTML,/刷新状态/);node.retry.listener();assert.equal(events.at(-1).type,'homesense-device-result-retry');assert.equal(events.at(-1).detail.id,a.entity_id);
 app.deviceFeedback.set(a.entity_id,{id:a.entity_id,phase:'confirmed',message:'confirmed',at:Date.now()});app.renderRoomDeviceFeedback();assert.match(node.innerHTML,/设备已确认/);
 app.deviceFeedback.get(a.entity_id).at=Date.now()-7000;app.renderRoomDeviceFeedback();assert.equal(node.hidden,true);
});
test('room marker cannot broaden the room-only power action into brightness or parameter payloads',()=>{
 const {app,a,events}=appFixture(),old=a.entity_id;a.entity_id='light.synthetic_room_power';a.attributes={supported_color_modes:['brightness'],brightness:100};app.layout.devices.find(p=>p.entityId===old).entityId=a.entity_id;
 assert.equal(app.controlsDevice(a.entity_id),true);assert.equal(Model.panelActionAllowed(a,'brightness',50),true);
 app.openControl(a.entity_id,{panelAction:{key:'brightness',value:50}});app.openControl(a.entity_id,{panelAction:{key:'power',value:null}});assert.equal(events.length,0);
 app.openControl(a.entity_id,{panelAction:{key:'power'}});assert.equal(events.length,1);
});
function pagePanelGate(panels){
 const page=fs.readFileSync(new URL('../index-world.html',import.meta.url),'utf8');
 const begin=page.indexOf('const deviceController=DeviceControls.create({canPanelControl:')+'const deviceController=DeviceControls.create({canPanelControl:'.length;
 const expression=page.slice(begin,page.indexOf(',onResult:',begin));
 const document={hidden:false,documentElement:{dataset:{view:'home3d'}},querySelector:()=>({dataset:{edit:'false'}}),querySelectorAll:()=>panels};
 return vm.runInNewContext('('+expression+')',{document});
}
test('actual page panel guard rejects room membership and overlay changes during awaited preflight despite retained marker',async()=>{
 for(const mutate of [app=>app.layout.devices.splice(0,1),app=>app.experience.overlayEditor={active:true}]){
  const {app,a}=appFixture(),panel={dataset:{deviceId:a.entity_id},homeSenseCanControl:()=>app.controlsDevice(a.entity_id)};
  const canPanel=pagePanelGate([panel]),f=fixture(a,canPanel);
  assert.equal(canPanel(a.entity_id),true);await f.controls.panelAction(a.entity_id,'power');assert.equal(f.requests.length,1);
  let release;const gate=new Promise(resolve=>release=resolve);f.setReadHook(()=>gate);
  const pending=f.controls.panelAction(a.entity_id,'power');await Promise.resolve();mutate(app);assert.equal(canPanel(a.entity_id),false);release();await pending;assert.equal(f.requests.length,1);
 }
 const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');assert.match(appSource,/devicePanel\.homeSenseCanControl=\(\)=>this\.controlsDevice\(devicePanel\.dataset\.deviceId\)/);
});
test('actual page panel guard exceptions fail closed inside shared controller while unguarded legacy panels remain compatible',async()=>{
 const device=switcher(),panel={dataset:{deviceId:device.entity_id},homeSenseCanControl(){throw Error('stale app')}};
 const gate=pagePanelGate([panel]),f=fixture(device,gate);await f.controls.panelAction(device.entity_id,'power');assert.equal(f.requests.length,0);
 delete panel.homeSenseCanControl;assert.equal(gate(device.entity_id),true);
});
