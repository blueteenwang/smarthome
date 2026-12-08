import test from 'node:test';
import assert from 'node:assert/strict';
import DeviceModel from '../device-model.js';
import {RoomExperience} from '../home3d/room-experience.mjs';
test('live state refresh updates photo button accessible state without replacing an active click target',()=>{
 const beforeModel=globalThis.DeviceModel,beforeDocument=globalThis.document;
 globalThis.DeviceModel=DeviceModel;globalThis.document={activeElement:null};
 try{
  const attributes={},pin={dataset:{anchor:'0'},setAttribute:(key,value)=>{attributes[key]=value}},anchor={entityId:'light.fixture',verified:true,origin:'user'};
  const fixture={app:{catalog:{devices:[{entity_id:'light.fixture',state:'on',attributes:{friendly_name:'Fixture lamp'}}]},controlBusy:new Set()},currentView:()=>({anchors:[anchor]}),renderDevices(){},renderSelection(){},selectionBar:{contains:()=>false},q:()=>({children:[pin]})};
  RoomExperience.prototype.updateStates.call(fixture);assert.match(attributes['aria-label'],/已点亮/);assert.equal(pin.disabled,false);
  anchor.verified=false;fixture.app.controlBusy.add('light.fixture');RoomExperience.prototype.updateStates.call(fixture);assert.match(attributes['aria-label'],/在3D中定位/);assert.match(pin.title,/待核对/);assert.equal(pin.disabled,true);
 }finally{globalThis.DeviceModel=beforeModel;globalThis.document=beforeDocument;}
});
test('space transitions block old controls and discard a superseded room response',async()=>{
 let resolve;const pending=new Promise(r=>resolve=r),elements=new Map(),modes=[];
 const f={header:{},navigation:{},status:{setAttribute(){}},app:{layout:{rooms:[{id:'first'},{id:'second'}]},select(){}},panel:{setAttribute(){}},stage:{},selectionBar:{},q:s=>{if(!elements.has(s))elements.set(s,{});return elements.get(s)},stopLive(){},refresh:()=>pending,setMode:mode=>modes.push(mode),intent:'real'};
 const request=RoomExperience.prototype.chooseRoom.call(f,'first');assert.equal(f.panel.inert,true);assert.equal(f.stage.inert,true);assert.equal(f.selectionBar.hidden,true);
 f.roomId='second';resolve();await request;assert.deepEqual(modes,[],'an old response cannot change the newer room view');
});
