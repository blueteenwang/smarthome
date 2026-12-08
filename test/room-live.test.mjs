import test from 'node:test';import assert from 'node:assert/strict';
import {RoomLiveView} from '../home3d/room-live.mjs';
function fixture(){const label={},root={dataset:{}},stage={},fallback={};let fallbackRenders=0,pinRenders=0;
 const state={running:true,camera:{primary:true},good:2,frameKind:'ready',validated:{captureReady:true,status:'ready'},lastCheck:Date.now(),playbackAt:Date.now(),host:{q:s=>s==='.rx-live'?root:label},toolbar:{querySelector:()=>({})},stage,fallback,pins:{replaceChildren(){}},popover:{},renderFallback(){fallbackRenders++},renderPins(){pinRenders++},restoreScene(){},fallbackView:()=>({photo:{id:"fixture"}}),fit(){}};
 return {state,root,stage,fallback,label,counts:()=>({fallbackRenders,pinRenders})};}
test('live presentation keeps the selected video mode; no prior frame shows a waiting state without changing source',()=>{
 const f=fixture();RoomLiveView.prototype.present.call(f.state);assert.equal(f.root.dataset.presentation,'live');assert.equal(f.fallback.hidden,true);
 f.state.frameKind='recovering';RoomLiveView.prototype.present.call(f.state);assert.equal(f.root.dataset.presentation,'waiting');assert.equal(f.stage.hidden,true);assert.equal(f.state.popover.hidden,true);assert.ok(f.counts().fallbackRenders>0);
 f.state.frameKind='ready';f.state.good=1;RoomLiveView.prototype.present.call(f.state);assert.equal(f.root.dataset.presentation,'live','fresh playback need not await repeated alignment polls');
 f.state.good=2;f.state.playbackAt=Date.now()-7000;RoomLiveView.prototype.present.call(f.state);assert.equal(f.root.dataset.presentation,'waiting');
 f.state.playbackAt=Date.now();RoomLiveView.prototype.present.call(f.state);assert.equal(f.root.dataset.presentation,'live');
 f.state.frameKind='recovering';f.state.fallbackView=()=>({});RoomLiveView.prototype.present.call(f.state);assert.equal(f.root.dataset.presentation,'waiting');
});
test('unaligned video keeps device controls; verified pins avoid duplicate shortcuts',()=>{
 const previousDocument=globalThis.document,previousModel=globalThis.DeviceModel,calls=[];
 const element=()=>({children:[],attributes:{},dataset:{},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},setAttribute(k,v){this.attributes[k]=v}});
 globalThis.document={createElement:element,hidden:false};globalThis.DeviceModel={describe:d=>({name:d.entity_id,value:d.state,available:true}),primaryIntent:d=>d.entity_id.startsWith('light.')?'toggle':'adjust'};
 try{
  const devices=[{entity_id:'light.fixture',state:'off'},{entity_id:'climate.fixture',state:'off'}],controls=element();
  const state=Object.assign(Object.create(RoomLiveView.prototype),{running:true,showingLive:true,playbackAt:Date.now(),generation:1,camera:{id:'synthetic-camera'},controls,renderPopover(){},host:{active:true,mode:'live',roomId:'synthetic-room',devices:()=>devices,app:{controlBusy:new Set(),openControl:(...args)=>calls.push(args)},appendDeviceActions(container){container.append(element());}}});
  RoomLiveView.prototype.renderControls.call(state,[]);assert.equal(controls.children.length,2);
  controls.children[0].children[0].onclick({detail:0});assert.equal(calls.length,0);assert.equal(state.expandedDeviceId,'light.fixture');
  controls.children[1].children[0].onclick({detail:0});assert.equal(calls.length,0);assert.equal(state.expandedDeviceId,'climate.fixture');
  RoomLiveView.prototype.renderControls.call(state,[{entityId:'light.fixture',verified:true,origin:'user'},{entityId:'climate.fixture',verified:false}]);assert.equal(controls.children.length,1);assert.match(controls.children[0].children[0].attributes['aria-label'],/尚未定位/);
  state.host.app.controlBusy.add('climate.fixture');RoomLiveView.prototype.renderControls.call(state,[]);assert.equal(controls.children[1].children[0].disabled,false,'busy device feedback must remain inspectable');
 }finally{globalThis.document=previousDocument;globalThis.DeviceModel=previousModel}
});

function calibrationFixture(consent=true){
 const calls=[];const state=Object.create(RoomLiveView.prototype);state.running=true;state.generation=1;state.camera={id:"synthetic-camera",primary:false};state.visible=()=>true;state.toolbar={querySelector:()=>({})};state.message=()=>{};state.check=async()=>{};
 state.host={roomId:'room',path:s=>'/rooms/room/experience'+s,app:{layout:{rooms:[{id:'room',name:'演示空间'}]},
  getVisualConsent:async()=>consent,api:async(path,options)=>{calls.push({path,options});return path.endsWith('&prepare=1')?{contextToken:'synthetic-frame',capturedAt:100,referencePhotoCount:2}:{};}}};
 return {state,calls};
}
test('video calibration sends only the explicitly prepared frame after one-time agreement',async()=>{
 const {state,calls}=calibrationFixture();await state.calibrate();
 assert.equal(calls[0].path,'/rooms/room/experience/video?cameraId=synthetic-camera&prepare=1');
 const sent=JSON.parse(calls[1].options.body);assert.equal(sent.consent,true);assert.equal(sent.contextToken,'synthetic-frame');
});
test('declining video calibration clears that preparation without making a model start request',async()=>{
 const {state,calls}=calibrationFixture(false);await state.calibrate();
 assert.equal(calls.filter(c=>c.path.split('?')[0].endsWith('/calibrate')).length,0);
 assert.deepEqual(JSON.parse(calls.at(-1).options.body),{contextToken:'synthetic-frame'});
});
test('a late preparation only cancels its own token and cannot start calibration in the next room',async()=>{
 const {state,calls}=calibrationFixture();const api=state.host.app.api;
 state.host.app.api=async(...args)=>{const result=await api(...args);if(args[0].endsWith('&prepare=1'))state.generation++;return result};
 await state.calibrate();assert.equal(calls.filter(c=>c.path.split('?')[0].endsWith('/calibrate')).length,0);
 assert.deepEqual(JSON.parse(calls.at(-1).options.body),{contextToken:'synthetic-frame'});
});

test('live quick controls require recent playback, current calibration and explicit user binding at action time',t=>{
 const previousDocument=globalThis.document;globalThis.document={hidden:false};t.after(()=>globalThis.document=previousDocument);
 const anchor={entityId:'light.fixture',objectId:'object-fixture',verified:true,origin:'user',x:.4,y:.5};
 const state={running:true,showingLive:true,playbackAt:Date.now(),lastCheck:Date.now(),validated:{status:'ready',captureReady:true,anchors:[anchor]},host:{active:true,mode:'live',app:{edit:false}}};
 const allows=()=>RoomLiveView.prototype.canControlAnchor.call(state,anchor);
 assert.equal(allows(),true);state.lastCheck=Date.now()-7000;assert.equal(allows(),false);state.lastCheck=Date.now();
 state.playbackAt=Date.now()-7000;assert.equal(allows(),false);state.playbackAt=Date.now();
 state.host.app.edit=true;assert.equal(allows(),false);state.host.app.edit=false;
 state.host.overlayEditor={active:true};assert.equal(allows(),false);state.host.overlayEditor.active=false;
 state.validated.anchors=[{...anchor,origin:'model'}];assert.equal(allows(),false);
 state.validated.anchors=[{...anchor,x:.6}];assert.equal(allows(),false);
 state.validated.anchors=[anchor];state.showingLive=false;assert.equal(allows(),false);
});
