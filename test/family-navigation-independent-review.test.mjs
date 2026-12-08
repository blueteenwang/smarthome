import test from 'node:test';
import assert from 'node:assert/strict';
import Navigation from '../family-navigation.js';
import DeviceModel from '../device-model.js';
import {RoomExperience} from '../home3d/room-experience.mjs';
const rooms=[{id:'synthetic-layout-a',spaceId:'synthetic-area-a',name:'同名空间'},{id:'synthetic-layout-b',spaceId:'synthetic-area-b',name:'同名空间'}];
test('independent contradictory room and HA space selections cannot expose devices from either scope',()=>{
 const selection={spaceId:'synthetic-area-a',roomId:'synthetic-layout-b'},device={entity_id:'light.synthetic_b'};
 assert.equal(Navigation.resolve(selection,rooms).kind,'conflict');
 assert.equal(Navigation.deviceMatches(selection,device,{rooms,spaceOf:()=> 'synthetic-area-b'}),false);
});
test('independent same-named HA regions and orphan layout rooms preserve exact identity',()=>{
 const orphan={id:'synthetic-orphan',spaceId:null,name:'同名空间'},all=[...rooms,orphan],spaces=rooms.map(r=>({id:r.spaceId,name:r.name}));
 const options=Navigation.options(spaces,all);assert.notEqual(options[1].label,options[2].label);
 for(const room of all){const chosen={spaceId:room.spaceId,roomId:room.id};assert.equal(Navigation.resolve(chosen,all).room.id,room.id);}
 const device={entity_id:'fan.synthetic_orphan'};assert.equal(Navigation.deviceMatches({roomId:orphan.id},device,{rooms:all,placements:[{entityId:device.entity_id,roomId:orphan.id}],spaceOf:()=>null}),true);
});
function experienceFixture({failure=false}={}){
 const modes=[],node={hidden:false,inert:false,value:'',textContent:'',setAttribute(){},removeAttribute(){}},app={edit:false,layout:{rooms},selected:null,select(value){this.selected=value},scene:{focusRoom(){}}};
 const experience=Object.assign(Object.create(RoomExperience.prototype),{app,roomId:'synthetic-old-room',mode:'photo',state:{},sequence:0,header:node,navigation:node,panel:node,stage:node,selectionBar:node,status:node,q:()=>node,stopLive(){},cancelOwnedAnalysis(){},setMode(mode){modes.push(mode);this.mode=mode},async refresh(){this.sequence++;this.state=failure?null:{preferences:{},photos:[],cameras:[]};this.cameraId=null;}});
 return {experience,modes};
}
for(const failure of [false,true])test('independent requested camera intent never silently falls back to a 3D source when '+(failure?'room read fails':'camera is missing'),async()=>{
 const f=experienceFixture({failure});await f.experience.chooseRoom('synthetic-layout-a',{familyMode:'live'});
 assert.ok(!f.modes.includes('3d'),'an unavailable camera intent needs its own empty/error state instead of automatic source substitution');
});
function bridgeFixture(t){
 const previous={window:globalThis.window,document:globalThis.document},bus=new EventTarget(),stage={hidden:false},inserted=[];
 const root={dataset:{},querySelector:selector=>selector==='.h3-stage-shell'?stage:selector==='.h3-family-empty'?inserted.find(n=>n.isConnected&&n.className==='h3-family-empty'):null,lastElementChild:{}};
 stage.before=node=>{node.isConnected=true;inserted.push(node)};root.lastElementChild.before=stage.before;
 globalThis.window=bus;globalThis.document={createElement:tag=>({tagName:tag,className:'',children:[],isConnected:false,setAttribute(){},append(...children){this.children.push(...children);for(const c of children)c.isConnected=true},remove(){this.isConnected=false;for(const c of this.children)c.isConnected=false}})};t.after(()=>Object.assign(globalThis,previous));
 const app={root,active:true,initialized:true,layout:{rooms:[...rooms,{id:'synthetic-layout-a2',spaceId:'synthetic-area-a',name:'另一房间'}],devices:[]},el:()=>({}),status(){},scene:{lock(){}},navigate(){},experience:{roomId:null,state:{},mode:'3d',overlayEditor:{active:false},showOverview(){this.roomId=null},stopLive(){},async chooseRoom(id){this.roomId=id},setMode(mode){this.mode=mode}}};
 Navigation.bindSpatialApp(app);app.familyNavigationInitialize();
 return {app,bus,inserted,async request(selection){bus.dispatchEvent(new CustomEvent('homesense-family-request',{cancelable:true,detail:{selection,view:'plan'}}));await new Promise(r=>setImmediate(r));}};
}
test('independent detached ambiguous-room controls cannot change the current family selection',async t=>{
 const f=bridgeFixture(t);await f.request({spaceId:'synthetic-area-a'});const oldButton=f.inserted.at(-1).children.find(n=>n.tagName==='button');assert.ok(oldButton);
 await f.request({spaceId:'synthetic-area-b'});let staleSelections=0;f.bus.addEventListener('homesense-family-select',()=>staleSelections++);
 oldButton.onclick();assert.equal(staleSelections,0,'removed room-choice controls must no longer dispatch a navigation selection');
});

test('independent production space resolver prioritizes a real HA ID over an earlier coincident name',()=>{
 const spaces=[{id:'synthetic-area-a',name:'同名空间'},{id:'synthetic-area-b',name:'同名空间'}],device={entity_id:'light.synthetic_b',space:{id:'synthetic-area-b',name:'同名空间'}};
 const spaceOf=d=>DeviceModel.roomId(d,spaces);
 assert.equal(spaceOf(device),'synthetic-area-b');
 assert.equal(Navigation.deviceMatches({spaceId:'synthetic-area-a'},device,{rooms,spaceOf}),false);
 assert.equal(Navigation.deviceMatches({spaceId:'synthetic-area-b'},device,{rooms,spaceOf}),true);
});
test('independent removed room device rows cannot open a previous-room control after scope changes',t=>{
 const previous={document:globalThis.document,DeviceModel:globalThis.DeviceModel},calls=[];globalThis.DeviceModel=DeviceModel;
 const list={children:[],replaceChildren(){for(const c of this.children)c.isConnected=false;this.children=[]},append(node){node.isConnected=true;this.children.push(node)}};
 globalThis.document={createElement(){const controls=new Map();return {isConnected:false,querySelector(selector){if(!controls.has(selector))controls.set(selector,{});return controls.get(selector)}}}};t.after(()=>Object.assign(globalThis,previous));
 const d={entity_id:'light.synthetic_a',state:'off',attributes:{friendly_name:'Synthetic lamp'}};
 const view=Object.assign(Object.create(RoomExperience.prototype),{active:true,roomId:'synthetic-layout-a',sequence:1,pressed:false,app:{edit:false,openControl:id=>calls.push(id)},q:selector=>selector==='[data-rx-devices]'?list:{},devices:()=>[d],appendDeviceActions(){}});
 view.renderDevices();const old=list.children[0];view.roomId='synthetic-layout-b';view.sequence++;list.replaceChildren();old.querySelector('[data-main]').onclick();
 assert.deepEqual(calls,[],'a stale detached row must not even open the previous-room device drawer');
});
