import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import * as lightCircuit from '../home3d/light-circuit.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {RoomExperience} from '../home3d/room-experience.mjs';
import {observeCatalog,observeDevice,failObservation,displayCatalog,observationLabel} from '../home3d/state-observation.mjs';
import {RoomPhotosDialog} from '../home3d/room-photos.mjs';
const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const context=vm.createContext({...fridgeBinding,...lightCircuit,...laundryPolicy,HomeLayout:Model,console:{info(){}},HomeUI:{confirm:async()=>true},document:{activeElement:null},structuredClone,observeCatalog,observeDevice,failObservation,displayCatalog,observationLabel});
vm.runInContext(appSource+'\nglobalThis.App=Home3DApp;',context);
const App=context.App;
function element(){return {hidden:false,inert:false,value:'',textContent:'',children:[],dataset:{},style:{},setAttribute(){},removeAttribute(){},replaceChildren(...items){this.children=items;},append(...items){this.children.push(...items);},querySelector(){return null;}};}
function room(id,name=id){return {id,name,spaceId:'area-'+id,x:0,z:0,rotation:0,height:2.7,color:'#40586b',points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}],openings:[]};}
function experience(){const elements=new Map();const buttons=[{dataset:{mode:'3d'},setAttribute(){}},{dataset:{mode:'photo'},setAttribute(){}},{dataset:{mode:'live'},setAttribute(){}}];const f=Object.create(RoomExperience.prototype);Object.assign(f,{sequence:0,active:false,mode:'3d',layoutSignature:null,app:{root:{dataset:{}},layout:{...Model.empty(),rooms:[room('a'),room('b')]},catalog:{spaces:[],devices:[]},edit:false,dirty:false,select(){},scene:{fit(){},setPresentation(){},setActive(){},focusRoom(){}},viewButtons(){}},header:{...element(),querySelector:()=>element(),querySelectorAll:()=>buttons},panel:element(),stage:element(),navigation:element(),status:element(),selectionBar:element(),q(selector){if(!elements.has(selector))elements.set(selector,element());return elements.get(selector);},stopLive(){},render(){},renderPhoto(){},renderSelection(){},renderAngles(){}});return f;}
function globals(t){const saved={Option:globalThis.Option,document:globalThis.document,HomeUI:globalThis.HomeUI,DeviceModel:globalThis.DeviceModel};globalThis.Option=class{constructor(text,value){this.text=text;this.value=value;}};globalThis.document={hidden:false,activeElement:null,createElement:()=>({...element(),setPointerCapture(){},releasePointerCapture(){}})};globalThis.HomeUI={confirm:async()=>true,error(){}};globalThis.DeviceModel=DeviceModel;t.after(()=>Object.assign(globalThis,saved));}
const state=()=>({photos:[{id:'photo-a'}],cameras:[],preferences:{mode:'live'},views:[],objects:[],deviceIds:[],contextToken:'context-a',needsAnalysis:true,sendPhotoCount:1,includesPlan:true});

test('default initialization keeps whole-home 3D without selecting a room, reading photos, starting video or analyzing',async t=>{globals(t);const f=experience();let requests=0;f.app.api=async()=>{requests++;return state();};await f.initialize();assert.equal(requests,0);assert.equal(f.roomId,null);assert.equal(f.app.root.dataset.spaceView,'3d');assert.equal(f.stage.hidden,false);assert.equal(f.panel.hidden,true);assert.equal(f.header.hidden,true);});
test('explicit room reads never auto-analyze pending photos or restore a previously saved camera preference',async t=>{globals(t);const f=experience(),calls=[];f.app.api=async(path,options)=>{calls.push({path,options});return state();};await f.chooseRoom('a');assert.equal(f.mode,'3d');assert.equal(f.stage.hidden,false);assert.equal(calls.length,1);assert.equal(calls[0].options,undefined);assert.equal(f.state.needsAnalysis,true);});
test('removing a room while its request is pending refreshes the directory and discards the late response',async t=>{globals(t);const f=experience();let resolve;f.app.api=()=>new Promise(done=>resolve=done);const pending=f.chooseRoom('a');f.app.layout.rooms=[room('b','新房间名')];f.reconcileLayout();resolve(state());await pending;assert.equal(f.roomId,null);assert.equal(f.state,null);const options=f.q('[data-rx-room]').children;assert.ok(options.some(o=>o.value==='b'&&o.text==='新房间名'));assert.ok(!options.some(o=>o.value==='a'));});
test('layout rename and geometry changes invalidate room context without fetching or analyzing while editing',t=>{globals(t);const f=experience();f.roomId='a';f.state=state();f.app.edit=true;let calls=0;f.app.api=()=>{calls++;};f.app.layout.rooms[0].name='已重命名';f.reconcileLayout();assert.equal(f.state,null);assert.equal(calls,0);assert.ok(f.q('[data-rx-room]').children.some(o=>o.text==='已重命名'));assert.equal(f.stage.hidden,false);});
test('reload refuses invalid pending form inputs and preserves draft and dirty leave protection',async()=>{const draft={...Model.empty(),name:'未保存草稿'},saved=Model.empty();let requests=0;const f={pendingProperties:true,applyProperties(){return false;},layout:draft,saved,undo:[saved],redo:[],selected:{type:'room',id:'a'},dirty:true,api:async()=>{requests++;throw Error('synthetic 503');},status(){},render(){throw Error('must not rebuild or discard form');}};await App.prototype.reload.call(f);assert.equal(requests,0);assert.equal(f.pendingProperties,true);assert.equal(f.layout,draft);assert.equal(f.undo.length,1);assert.equal(Object.getOwnPropertyDescriptor(App.prototype,'dirty').get.call(f),true);});
test('leaving dirty edit mode requires explicit save and save failure keeps editing',async()=>{const f={edit:true,dirty:true,pendingProperties:false,save:async()=>{},status(){}};context.HomeUI.confirm=async()=>false;assert.equal(await App.prototype.setEdit.call(f,false),false);assert.equal(f.edit,true);context.HomeUI.confirm=async()=>true;assert.equal(await App.prototype.setEdit.call(f,false),false);assert.equal(f.edit,true);});
test('device body uses the shared drawer, explicit quick action may toggle, and editor selection never actuates',()=>{const device={entity_id:'light.synthetic',state:'on',attributes:{friendly_name:'示例灯'}};const calls=[];const f={catalog:{devices:[device]},edit:false,control:(d,intent)=>calls.push(intent),select:selection=>calls.push(selection.type)};context.DeviceModel=DeviceModel;App.prototype.openControl.call(f,device.entity_id);App.prototype.openControl.call(f,device.entity_id,{quick:true});f.edit=true;App.prototype.openControl.call(f,device.entity_id,{quick:true});assert.deepEqual(calls,['details','toggle','device']);});
test('canceling visual consent or changing context during consent sends zero analysis posts',async t=>{globals(t);for(const changed of [false,true]){const f=experience();f.roomId='a';f.state=state();const posts=[];f.app.api=async(path,options)=>{posts.push({path,options});};f.app.getVisualConsent=async()=>{if(changed){f.state.contextToken='changed';return true;}return false;};await f.analyze();assert.equal(posts.length,0);}});
test('accepted photo analysis carries one-use consent and context token; refresh does not repost',async t=>{globals(t);const f=experience();f.roomId='a';f.state=state();const calls=[];let consent;f.app.getVisualConsent=async input=>{consent=input;return true;};f.app.api=async(path,options)=>{calls.push({path,options});return state();};f.refresh=async()=>true;await f.analyze();assert.equal(consent.includesFloorPlan,true);assert.equal(calls.length,1);const body=JSON.parse(calls[0].options.body);assert.equal(body.consent,true);assert.equal(body.contextToken,'context-a');assert.ok(body.requestId);});
test('old model-verified or originless pins cannot control; explicitly user-bound safe light pin requests quick action',t=>{globals(t);for(const origin of ['model',undefined,'user']){const f=experience(),pins=element(),calls=[];f.active=true;f.mode='photo';f.roomId='a';f.state={...state(),deviceIds:['light.synthetic']};f.app.catalog.devices=[{entity_id:'light.synthetic',state:'off',attributes:{friendly_name:'示例灯'}}];f.app.controlBusy=new Set();f.app.openControl=(...args)=>calls.push(args);f.matches=()=>false;f.selectAnchor=()=>{};f.renderPins(pins,[{entityId:'light.synthetic',verified:true,origin,x:.5,y:.5}]);pins.children[0].onclick({detail:0});assert.equal(calls.length,origin==='user'?1:0);if(calls.length){assert.equal(calls[0].length,2);assert.deepEqual(calls[0][1],{quick:true});}}});
test('photo generation cancellation sends zero posts; accepted generation sends explicit consent and prepared token',async t=>{globals(t);for(const approved of [false,true]){const calls=[];const f=Object.create(RoomPhotosDialog.prototype);Object.assign(f,{app:{dirty:false,saved:{revision:4},layout:{rooms:[room('a')]},getVisualConsent:async()=>approved,api:async(path,options)=>{calls.push({path,options});return {job:{status:'running'}};}},roomId:'a',photos:[{id:'photo-a'}],dialog:{},q:()=>element(),render(){},refresh:async()=>{f.contextToken='generation-context';f.sendPhotoCount=1;f.includesPlan=true;}});await f.generate();assert.equal(calls.length,approved?1:0);if(approved){const body=JSON.parse(calls[0].options.body);assert.equal(body.contextToken,'generation-context');assert.equal(body.consent,true);assert.equal(body.revision,4);}}});

test('projection expires old values, failed background refresh marks unknown, and a single event restores only its device',async()=>{
 const elements=new Map();const el=key=>{if(!elements.has(key))elements.set(key,{textContent:'',contains:()=>false});return elements.get(key);};let updates=0;
 const raw={spaces:[{id:'area-a',occupancy:'occupied'}],devices:[{entity_id:'light.a',state:'on',attributes:{friendly_name:'示例A'}},{entity_id:'light.b',state:'off',attributes:{friendly_name:'示例B'}}]};
 const f={catalogSource:observeCatalog(raw,{receivedAt:Date.now()-70000}),catalog:raw,labelNodes:[],edit:false,selected:null,el,root:{querySelectorAll:()=>[]},syncRoomPowerIcons(){},renderRoomDeviceFeedback(){},scheduleDeviceProjection(){return App.prototype.scheduleDeviceProjection.call(this);},updateInlineStates(){return App.prototype.updateInlineStates.call(this);},updatePinStates(){},experience:{updateStates(){updates++;}},scene:{layout:Model.empty(),updateDevices(){}},projectCatalog(){return App.prototype.projectCatalog.call(this);},renderProperties(){},status(message,error){this.message=message;this.error=error;},api:async()=>{throw Error('synthetic background outage');}};
 f.projectCatalog();assert.deepEqual(f.catalog.devices.map(d=>d.state),['unknown','unknown']);assert.equal(f.catalogSource.devices[0].state,'on');assert.equal(f.catalog.spaces[0].occupancy,'unknown');assert.match(el('connection').textContent,/待确认/);const before=updates;f.projectCatalog();assert.equal(updates,before,'unchanged projection must not rebuild active controls');
 f.catalogSource=observeCatalog(raw);f.projectCatalog();await App.prototype.refresh.call(f,false);assert.ok(f.catalog.devices.every(d=>d.state==='unknown'));assert.equal(f.error,true);assert.match(f.message,/读取失败/);
 await new Promise(resolve=>setTimeout(resolve,2));App.prototype.updateDevice.call(f,{entity_id:'light.a',state:'off',attributes:{friendly_name:'示例A'}});assert.equal(f.catalog.devices[0].state,'off');assert.equal(f.catalog.devices[1].state,'unknown');assert.equal(f.catalog.spaces[0].occupancy,'unknown');assert.match(el('connection').textContent,/部分状态待确认/);
});
test('analysis and generation lifecycle cancellation use old unique job tokens rather than new room consent tokens',async t=>{
 globals(t);const f=experience(),calls=[];f.roomId='a';f.state={...state(),contextToken:'new-material',job:{contextToken:'unique-old-job'}};f.app.api=async(path,options)=>{calls.push({path,options});return {};};f.refresh=async()=>true;await f.cancelAnalysis();assert.deepEqual(JSON.parse(calls[0].options.body),{contextToken:'unique-old-job'});
 f.ownedJob={roomId:'a',id:'old-id',contextToken:'owned-old-job'};f.roomId='b';f.cancelOwnedAnalysis();assert.match(calls[1].path,/\/rooms\/a\/experience\/cancel$/);assert.deepEqual(JSON.parse(calls[1].options.body),{contextToken:'owned-old-job'});
 const g=Object.create(RoomPhotosDialog.prototype);g.roomId='b';g.ownedJob={roomId:'a',id:'generation-old',contextToken:'unique-generation-token'};g.app={api:async(path,options)=>{calls.push({path,options});return {};}};g.cancelOwnedGeneration();assert.match(calls[2].path,/\/rooms\/a\/generation\/cancel$/);assert.deepEqual(JSON.parse(calls[2].options.body),{contextToken:'unique-generation-token'});
});
test('shared visual consent always asks anew and describes the actual sources without posting',async()=>{
 const prompts=[];context.HomeUI.confirm=async options=>{prompts.push(options);return false;};const input={purpose:'分析当前画面',roomName:'示例空间',photoCount:1,includesFloorPlan:true,modelLabel:'示例模型'};assert.equal(await App.prototype.getVisualConsent.call({},input),false);assert.equal(await App.prototype.getVisualConsent.call({},input),false);assert.equal(prompts.length,2);assert.match(prompts[0].message,/当前摄像头画面.*额外 1 张历史参考照片.*当前户型图.*示例模型.*不发送 HA 凭据或真实设备标识.*仅同意本次/);
});

test('unfinished room drawing remains protected and cannot be silently dropped by ending edit or saving',async()=>{
 const drawing={points:[{x:0,z:0},{x:1,z:0}]},layout=Model.empty(),messages=[];const f={edit:true,drawing,pendingProperties:false,layout,saved:structuredClone(layout),status:message=>messages.push(message),api(){throw Error('must not save an unfinished outline');}};
 assert.equal(Object.getOwnPropertyDescriptor(App.prototype,'dirty').get.call(f),true);assert.equal(await App.prototype.setEdit.call(f,false),false);assert.equal(f.drawing,drawing);assert.equal(f.edit,true);await App.prototype.save.call(f);assert.equal(f.drawing.points.length,2);assert.ok(messages.every(message=>/轮廓/.test(message)));
});

test('video consent describes frozen time and actual historical-photo count including zero without implying a floor-plan upload',async()=>{
 const prompts=[];context.HomeUI.confirm=async input=>{prompts.push(input);return false;};const capturedAt=1700000000000;
 for(const count of [0,4]){const accepted=await App.prototype.getVisualConsent.call({},{purpose:'分析当前画面',roomName:'示例空间',photoCount:count,includesFloorPlan:false,modelLabel:'示例模型',capturedAt});assert.equal(accepted,false);const text=prompts.at(-1).message;assert.ok(text.includes(new Date(capturedAt).toLocaleString()));assert.ok(text.includes('额外 '+count+' 张历史参考照片'));assert.match(text,/本次不发送户型图/);assert.doesNotMatch(text,/以及当前户型图/);if(count===0)assert.doesNotMatch(text,/额外 1 张/);}
});

test('first activation before scene.setLayout retains observation data without projecting into an uninitialized scene',()=>{
 const originalSet=context.setInterval,originalClear=context.clearInterval;context.setInterval=()=>1;context.clearInterval=()=>{};let initialization=0,visualUpdates=0;const nodes=new Map();
 const f={active:false,cancelPlanDetection:App.prototype.cancelPlanDetection,catalogSource:{spaces:[],devices:[]},catalog:{spaces:[],devices:[]},labelNodes:[],edit:false,selected:null,el:key=>{if(!nodes.has(key))nodes.set(key,{textContent:'',hidden:false,contains:()=>false,querySelector:()=>null});return nodes.get(key);},clearLightPreview(){App.prototype.clearLightPreview.call(this);},scene:{setActive(){},updateDevices(){assert.ok(this.layout,'setLayout must precede scene updates');visualUpdates++;}},projectCatalog(){App.prototype.projectCatalog.call(this);},root:{querySelectorAll:()=>[]},syncRoomPowerIcons(){},renderRoomDeviceFeedback(){},scheduleDeviceProjection(){return App.prototype.scheduleDeviceProjection.call(this);},updateInlineStates(){return App.prototype.updateInlineStates.call(this);},updatePinStates(){},initialize(){initialization++;},connect(){},renderProperties(){}};
 try{assert.doesNotThrow(()=>App.prototype.setActive.call(f,true));assert.equal(initialization,1);assert.equal(visualUpdates,0);assert.ok(f.catalog.stateObservation);f.scene.layout=Model.empty();f.projectCatalog();assert.equal(visualUpdates,1);App.prototype.setActive.call(f,false);assert.equal(f.localDetectionToken,null);assert.equal(f.recognitionAttempt,null);}finally{context.setInterval=originalSet;context.clearInterval=originalClear;}
});

test('completed device drag preserves a manual location while cancelled drag leaves inferred source unchanged', () => {
 const layout={...Model.empty(),rooms:[room('a')],devices:[{entityId:'light.synthetic',roomId:'a',x:1,z:1,y:1,rotation:0,inferredPosition:true,featured:false}]};
 const committed=[];const f={layout,snap:false,scene:{preview(){},setDraft(){}},commit(next){committed.push(Model.validate(next));},renderScene(){},status(){}};
 const start={phase:'start',hit:{type:'device',id:'light.synthetic'},point:{x:1,z:1}};
 App.prototype.drag.call(f,start);
 App.prototype.drag.call(f,{phase:'move',hit:start.hit,start:start.point,point:{x:2,z:2}});
 assert.equal(committed.length,0);assert.equal(layout.devices[0].inferredPosition,true);
 App.prototype.drag.call(f,{phase:'cancel'});assert.equal(committed.length,0);
 App.prototype.drag.call(f,start);
 App.prototype.drag.call(f,{phase:'end',hit:start.hit,start:start.point,point:{x:2,z:2}});
 assert.equal(committed.length,1);assert.equal(committed[0].devices[0].inferredPosition,undefined);
 assert.equal(committed[0].devices[0].featured,false);assert.equal(committed[0].devices[0].x,2);
 assert.equal(layout.devices[0].x,1);
});

test('manual placement handoff focuses the existing workspace, creates only an inferred draft and never actuates', async () => {
 const r=room('a'),device={entity_id:'climate.synthetic',attributes:{friendly_name:'虚构空调'},space:{registryId:r.spaceId,provenance:'registry'}};
 let focused,selected,edits=0,commits=0;
 const f={dirty:false,layout:{...Model.empty(),rooms:[r]},catalog:{devices:[device]},scene:{focusRoom(id){focused=id;selected={type:'room',id};}},async setEdit(value){assert.equal(value,true);edits++;},commit(next){this.layout=Model.validate(next);commits++;},select(value){selected=value;},status(){}};
 await App.prototype.focusDeviceForPlacement.call(f,device.entity_id,r.id);
 assert.equal(commits,1);assert.equal(edits,1);assert.equal(focused,r.id);assert.equal(selected.id,device.entity_id);
 assert.equal(f.layout.devices[0].inferredPosition,true);assert.ok(Model.inside(f.layout.devices[0],r.points));
 const before=structuredClone(f.layout);await App.prototype.focusDeviceForPlacement.call(f,device.entity_id,r.id);
 assert.equal(commits,1);assert.deepEqual(JSON.parse(JSON.stringify(f.layout)),before,'reopening never resets an existing draft position');
});

test('manual placement handoff refuses hidden, foreign, uncertain, stale or dirty contexts without creating a draft', async () => {
 const r=room('a'),base={entity_id:'climate.synthetic',space:{registryId:r.spaceId,provenance:'registry'}};
 for(const change of ['hidden','foreign','inferred-area','unavailable','duplicate','missing-room','dirty','cancelled-editor','changed-during-edit']){
  const f={dirty:change==='dirty',layout:{...Model.empty(),rooms:[r]},catalog:{devices:[structuredClone(base)]},async setEdit(){if(change==='changed-during-edit')this.catalog=structuredClone(this.catalog);return change==='cancelled-editor'?false:undefined;},commit(){throw Error('must not commit');},select(){throw Error('must not select');},status(){}};
  if(change==='hidden')f.layout.hiddenDevices=[base.entity_id];
  if(change==='foreign')f.catalog.devices[0].space.registryId='other';
  if(change==='inferred-area')f.catalog.devices[0].space.provenance='name-inference';
  if(change==='unavailable')f.catalog.devices[0].space.sourceArea={available:false};
  if(change==='duplicate')f.catalog.devices.push(structuredClone(base));
  const before=structuredClone(f.layout);
  await assert.rejects(App.prototype.focusDeviceForPlacement.call(f,base.entity_id,change==='missing-room'?'missing':r.id));
  assert.deepEqual(f.layout,before,change);
 }
});


test('3D marker directly toggles safe binary devices and selects complex/unknown devices without commands',()=>{
 context.DeviceModel=DeviceModel;
 const devices=[{entity_id:'light.synthetic',state:'off',attributes:{}},{entity_id:'cover.synthetic',state:'open',attributes:{supported_features:15}},{entity_id:'switch.synthetic',state:'on',attributes:{}},{entity_id:'light.unknown',state:'unknown',attributes:{}}];
 const calls=[],f={catalog:{devices},edit:false,openControl:(id,options)=>calls.push(['control',id,options]),select:s=>calls.push(['select',s.id])};
 for(const d of devices)App.prototype.activateDevice.call(f,d.entity_id);
 assert.equal(calls[0][0],'select');assert.equal(calls[1][0],'control');assert.equal(calls[1][2].quick,true);
 assert.deepEqual(calls.slice(2).map(c=>c[0]),['select','select','select']);
 f.edit=true;App.prototype.activateDevice.call(f,devices[0].entity_id);assert.equal(calls.at(-1)[0],'select');
});
test('3D inline action validates latest capabilities and editing cannot send an action',()=>{
 context.DeviceModel=DeviceModel;
 const device={entity_id:'cover.synthetic',state:'open',attributes:{supported_features:15}},calls=[];
 const f={catalog:{devices:[device]},edit:false,control:(...args)=>calls.push(args),select:s=>calls.push(s.type)};
 App.prototype.openControl.call(f,device.entity_id,{action:{key:'close'}});assert.equal(calls[0][1],'action');assert.equal(calls[0][2].key,'close');
 App.prototype.openControl.call(f,device.entity_id,{action:{key:'power'}});assert.equal(calls.length,1);
 device.available=false;App.prototype.openControl.call(f,device.entity_id,{action:{key:'open'}});assert.equal(calls.length,1);
 f.edit=true;App.prototype.openControl.call(f,device.entity_id,{action:{key:'close'}});assert.equal(calls.at(-1),'device');
});
test('3D quick strip separates explicit capability actions from the visible details target',()=>{
 context.DeviceModel=DeviceModel;
 const device={entity_id:'cover.synthetic',state:'open',attributes:{friendly_name:'示例窗帘',supported_features:15}};
 const html=App.prototype.inlineDeviceActions.call(Object.assign(Object.create(App.prototype),{edit:false,catalog:{devices:[device]},controlBusy:new Set()}),device);
 assert.match(html,/data-device-action="open"/);assert.match(html,/data-device-action="stop"/);assert.match(html,/data-device-action="close"/);assert.doesNotMatch(html,/data-device-action="power"/);
 const busy=App.prototype.inlineDeviceActions.call(Object.assign(Object.create(App.prototype),{edit:false,catalog:{devices:[device]},controlBusy:new Set([device.entity_id])}),device);
 assert.match(busy,/data-device-action="stop"[^>]*>停止/);
 assert.equal(App.prototype.inlineDeviceActions.call({edit:true,catalog:{devices:[device]},controlBusy:new Set()},device),'');
});

test('a clean active photo position editor cannot dispatch 3D quick commands',()=>{
 context.DeviceModel=DeviceModel;
 const device={entity_id:'light.synthetic',state:'off',attributes:{}},calls=[];
 const f={catalog:{devices:[device]},edit:false,experience:{overlayEditor:{active:true,canLeave:()=>true}},control:(...args)=>calls.push(args),select:s=>calls.push(s.type)};
 App.prototype.openControl.call(f,device.entity_id,{quick:true});
 App.prototype.openControl.call(f,device.entity_id,{action:{key:'power'}});
 assert.equal(calls.length,0);
 App.prototype.openControl.call(f,device.entity_id);assert.equal(calls[0][1],'details');
});

test('entering the 3D view while editing hands off without replacing the selected device',t=>{
 globals(t);const f=experience(),selection={type:'device',id:'light.synthetic'};f.app.edit=true;f.app.selected=selection;f.roomId='a';
 f.stopLive=()=>{};f.updateActive=()=>{};f.renderSelection=()=>{};f.renderAngles=()=>{};f.app.scene.focusRoom=(id,options)=>{assert.equal(id,'a');if(options?.select!==false)f.app.selected={type:'room',id};};
 f.setMode('3d',{persist:false});assert.equal(f.app.selected,selection);
});

test('a late room read cannot replace a newer catalog selection or refocus its view',async t=>{
 globals(t);const f=experience();let release,modes=0;f.app.api=()=>new Promise(resolve=>release=resolve);f.setMode=()=>modes++;
 const pending=f.chooseRoom('a',{from3d:true});const selected={type:'catalog',id:'catalog'};f.app.selected=selected;release(state());await pending;
 assert.equal(f.app.selected,selected);assert.equal(modes,0);assert.ok(f.state);
});
test('an explicit return to 3D focuses without changing a selected device',t=>{
 globals(t);const f=experience();f.roomId='a';f.state=state();f.updateActive=()=>{};f.renderSelection=()=>{};f.renderAngles=()=>{};const selected={type:'device',id:'light.synthetic'};f.app.selected=selected;
 let focus=0;f.app.scene.focusRoom=(id,options)=>{focus++;if(options?.select!==false)f.app.selected={type:'room',id};};
 f.setMode('3d',{persist:false});assert.equal(focus,1);assert.equal(f.app.selected,selected);
});
