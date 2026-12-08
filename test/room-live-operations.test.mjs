import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../device-model.js';
import {RoomLiveView} from '../home3d/room-live.mjs';
function element(tag='div'){
 const node={tagName:tag.toUpperCase(),children:[],style:{},dataset:{},attributes:{},hidden:false,
  append(...children){this.children.push(...children);for(const child of children)child.parentElement=this;},
  replaceChildren(...children){this.children=[];this.append(...children);},
  removeAttribute(name){delete this.attributes[name];},setAttribute(name,value){this.attributes[name]=String(value);},
  contains(child){return child===this||this.children.some(node=>node.contains?.(child));},
  querySelectorAll(selector){const all=this.children.flatMap(child=>[child,...child.querySelectorAll(selector)]);return all.filter(child=>selector==='input[type=range]'?child.tagName==='INPUT'&&child.type==='range':selector==='[data-live-device-state]'?child.dataset.liveDeviceState==='true':false);},
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}};return node;
}
function fixture(t,{domain='light',count=1}={}){
 const previous={document:globalThis.document,DeviceModel:globalThis.DeviceModel};globalThis.document={hidden:false,activeElement:null,createElement:element};globalThis.DeviceModel=Model;t.after(()=>Object.assign(globalThis,previous));
 let clock=100000;t.mock.method(Date,'now',()=>clock);
 const devices=Array.from({length:count},(_,i)=>({entity_id:domain+'.synthetic_live_'+i,state:'on',attributes:{friendly_name:'演示设备 '+i,supported_color_modes:['brightness'],brightness:128,supported_features:49,percentage:40}}));
 const list=element('details');list.summary=element('summary');list.querySelector=()=>list.summary;list.summary.focus=()=>{list.focused=true;};
 const calls=[],feedbacks=[],anchor={entityId:devices[0].entity_id,objectId:'synthetic-object',verified:true,origin:'user',x:.4,y:.5};
 const view=Object.create(RoomLiveView.prototype),host={active:true,mode:'live',roomId:'synthetic-room',pressed:false,state:{objects:[]},selection:{type:'device',id:devices[0].entity_id},
  app:{edit:false,catalog:{devices},controlBusy:new Set(),openControl:(...args)=>calls.push(args)},
  q:selector=>selector==='.rx-devices'?list:null,devices:()=>devices,matches:(a,s)=>s?.id===a.entityId,renderSelection(){},setMode(mode){host.mode=mode;},
  appendDeviceActions(container,device,{allowed}={}){const button=element('button');button.textContent='原控制链';button.onclick=()=>{if(allowed())host.app.openControl(device.entity_id,{quick:true});};container.append(button);},
  appendDeviceFeedback(container,device,{allowed}){feedbacks.push({container,id:device.entity_id,allowed});},renderPins(){}};
 Object.assign(view,{host,running:true,showingLive:true,generation:3,camera:{id:'synthetic-camera',primary:true},playbackAt:clock,lastCheck:clock,validated:{status:'ready',captureReady:true,anchors:[anchor]},
  controls:element(),popover:element(),pins:element(),image:element(),restoreScene(){},updateStates(){}});host.video=view;
 return {view,host,devices,anchor,calls,feedbacks,list,advance:ms=>clock+=ms};
}
test('video actions capture camera, room and generation; hidden/stopped/expired playback never activates old controls',t=>{
 const cases=[f=>f.view.generation++,f=>f.host.roomId='other',f=>f.view.camera.id='other',f=>f.host.mode='photo',f=>f.host.active=false,()=>globalThis.document.hidden=true,f=>f.advance(7000)];
 for(const mutate of cases){
  const f=fixture(t);f.view.renderControls([]);const old=f.view.controls.children[0].children[0];old.oncontextmenu({preventDefault(){}});assert.equal(f.calls.length,1);
  mutate(f);old.oncontextmenu({preventDefault(){}});assert.equal(f.calls.length,1,'retained DOM action must recheck this exact context mutation');
 }
 const f=fixture(t);assert.equal(f.view.canControlAnchor(f.anchor),true);f.view.stop();assert.equal(f.view.showingLive,false);assert.equal(f.view.playbackAt,null);assert.equal(f.view.validated,null);assert.equal(f.view.canControlAnchor(f.anchor),false);
});
test('unlocated shortcuts stay compact, default to four and open the existing list without duplicating verified anchors',t=>{
 const f=fixture(t,{count:6});f.view.renderControls([]);assert.equal(f.view.controls.children.length,5);assert.match(f.view.controls.children[0].children[0].attributes['aria-label'],/尚未定位/);
 const expand=f.view.controls.children.at(-1);expand.onclick();assert.equal(f.view.controls.children.length,5);assert.equal(f.list.open,true);assert.equal(f.list.focused,true);
 f.view.renderControls([f.anchor]);assert.equal(f.view.controls.children.length,5);assert.equal(f.view.controls.children.filter(row=>row.className==='rx-video-device').length,4);
});
for(const [domain,key,value] of [['light','brightness',73],['fan','speed',60]])test(`${domain} focused popover adjusts ${key} on release using the existing action entry`,t=>{
 const f=fixture(t,{domain});f.view.renderPopover([f.anchor]);const input=f.view.popover.querySelector('input[type=range]');assert.ok(input);assert.equal(input.min,domain==='light'?1:0);assert.equal(input.max,100);
 input.value=String(value);input.oninput();assert.equal(f.calls.length,0);assert.equal(f.host.pressed,true);
 input.onchange();assert.deepEqual(f.calls,[[f.devices[0].entity_id,{action:{key,value}}]]);assert.equal(f.host.pressed,false);assert.equal(f.feedbacks[0].id,f.devices[0].entity_id);
});
test('queued range changes cannot execute after source change, stale frames, busy state or unsupported input',t=>{
 const f=fixture(t);f.view.renderPopover([f.anchor]);const input=f.view.popover.querySelector('input[type=range]');
 input.value='73';f.view.generation++;input.onchange();assert.equal(f.calls.length,0);
 f.view.renderPopover([f.anchor]);const current=f.view.popover.querySelector('input[type=range]');current.value='60';f.host.app.controlBusy.add(f.devices[0].entity_id);current.onchange();assert.equal(f.calls.length,0);
 f.host.app.controlBusy.clear();current.value='1000';current.onchange();assert.equal(f.calls.length,0);
 current.value='50';f.advance(7000);current.onchange();assert.equal(f.calls.length,0);
});
test('focused adjustment remains intact while current HA state and busy availability update in place',t=>{
 const f=fixture(t);f.view.renderPopover([f.anchor]);const input=f.view.popover.querySelector('input[type=range]');globalThis.document.activeElement=input;
 input.value='73';f.devices[0].state='off';f.host.app.controlBusy.add(f.devices[0].entity_id);f.view.renderPopover([f.anchor]);
 assert.equal(f.view.popover.querySelector('input[type=range]'),input);assert.equal(input.value,'73');assert.equal(input.disabled,true);assert.match(f.view.popover.querySelector('[data-live-device-state]').textContent,/已关闭/);
});

test('unlocated chips expand only one device and keep it across state updates, without dispatching a device action',t=>{
 const f=fixture(t,{count:3});f.host.selection=null;f.view.renderControls([]);
 assert.ok(f.view.controls.children.every(row=>row.children.length===2));
 f.view.controls.children[0].children[0].onclick({detail:0});assert.equal(f.calls.length,0);assert.equal(f.view.expandedDeviceId,f.devices[0].entity_id);assert.equal(f.view.controls.children[0].dataset.expanded,'true');assert.ok(f.feedbacks.some(item=>item.id===f.devices[0].entity_id));
 f.devices[0].state='off';f.view.renderControls([]);assert.equal(f.view.expandedDeviceId,f.devices[0].entity_id);assert.match(f.view.controls.children[0].children[0].children[1].textContent,/已关闭/);
 f.view.controls.children[1].children[0].onclick({detail:0});assert.equal(f.view.expandedDeviceId,f.devices[1].entity_id);assert.equal(f.view.controls.children[0].children.length,2);assert.equal(f.view.controls.children[1].dataset.expanded,'true');
 f.view.controls.children[1].children.at(-1).onclick();assert.equal(f.view.expandedDeviceId,null);assert.ok(f.view.controls.children.every(row=>row.children.length===2));
});


test('separate power target uses the original action entry and rechecks camera, busy state and membership',t=>{
 const f=fixture(t,{count:2});f.host.selection=null;f.view.renderControls([]);const row=f.view.controls.children[0],power=row.children[1];
 assert.equal(row.dataset.on,'true');assert.equal(row.children[0].children[1].textContent,'50%');assert.doesNotMatch(row.children[0].children[1].textContent,/定位/);
 power.onclick({detail:0});assert.deepEqual(f.calls,[[f.devices[0].entity_id,{action:{key:'power',value:undefined}}]]);
 f.host.app.controlBusy.add(f.devices[0].entity_id);power.onclick({detail:0});assert.equal(f.calls.length,1);
 f.host.app.controlBusy.clear();f.devices[0].state='off';power.onclick({detail:0});assert.equal(f.calls.length,1,'a retained close label cannot become an open command after state changes');f.devices[0].state='on';f.view.camera.id='other';power.onclick({detail:0});assert.equal(f.calls.length,1);
 const g=fixture(t);g.view.renderControls([]);const old=g.view.controls.children[0].children[1];g.devices.length=0;old.onclick({detail:0});assert.equal(g.calls.length,0);
});
