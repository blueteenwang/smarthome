import test from 'node:test';import assert from 'node:assert/strict';
import {RoomLiveView} from '../home3d/room-live.mjs';import DeviceModel from '../device-model.js';
function fixture(t){
 const before={document:globalThis.document,DeviceModel:globalThis.DeviceModel};const doc={hidden:false,activeElement:null};globalThis.document=doc;globalThis.DeviceModel=DeviceModel;t.after(()=>Object.assign(globalThis,before));
 function element(){return{children:[],dataset:{},attributes:{},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},setAttribute(k,v){this.attributes[k]=v},contains(node){return this===node||this.children.some(c=>c.contains?.(node))},focus(){doc.activeElement=this}};}doc.createElement=element;
 const devices=Array.from({length:6},(_,i)=>({entity_id:'light.fiction_'+i,state:i===0?'on':'off',attributes:{friendly_name:'演示灯 '+i,supported_color_modes:['brightness']}}));
 const commands=[],controls=element(),summary=element(),list={open:false,scrollIntoView(){},querySelector:()=>summary};
 const v=Object.assign(Object.create(RoomLiveView.prototype),{running:true,showingLive:true,frameKind:'ready',playbackAt:Date.now(),generation:1,camera:{id:'fiction-camera'},controls,renderPopover(){},host:{active:true,mode:'live',roomId:'fiction-room',devices:()=>devices,q:()=>list,app:{controlBusy:new Set(),openControl:(...args)=>commands.push(args)},appendDeviceFeedback(row){const feedback=element();feedback.hidden=true;row.append(feedback)},appendDeviceActions(row){row.append(element())}}});
 return{v,devices,commands,controls,list,summary,doc,render(){v.renderControls([])}};
}
test('independent: four shortcuts stay compact and all-devices opens the existing list instead of covering the video',t=>{
 const f=fixture(t);f.render();assert.equal(f.controls.children.length,5);for(const row of f.controls.children.slice(0,4)){assert.equal(row.children[0].children.length,2);assert.doesNotMatch(row.children[0].children[1].textContent,/尚未.*定位/);}
 const more=f.controls.children.at(-1);more.onclick();assert.equal(f.list.open,true);assert.equal(f.doc.activeElement,f.summary);f.render();assert.equal(f.controls.children.length,5);
});
test('independent: busy controls remain inspectable while shortcuts and retained callbacks cannot dispatch in stale contexts',t=>{
 const f=fixture(t);f.v.host.app.controlBusy.add(f.devices[0].entity_id);f.render();let row=f.controls.children[0];assert.equal(row.children[0].disabled,false);assert.equal(row.children[1].disabled,true);assert.equal(row.children.length,3);
 f.v.host.app.controlBusy.clear();f.render();const power=f.controls.children[0].children[1];power.onclick({detail:0});assert.equal(f.commands.length,1);f.v.generation++;power.onclick({detail:0});assert.equal(f.commands.length,1);
 f.render();const oldPower=f.controls.children[0].children[1];f.devices[0].state='off';oldPower.onclick({detail:0});assert.equal(f.commands.length,1,'a stale close label cannot turn a now-off lamp on');
});
test('independent: authoritative rerenders preserve keyboard focus on the same named shortcut and do not steal outside focus',t=>{
 const f=fixture(t);f.render();const button=f.controls.children[1].children[1];button.focus();const key=button.dataset.videoFocus;f.render();assert.equal(f.doc.activeElement.dataset.videoFocus,key);assert.notEqual(f.doc.activeElement,button);
 const outside={};f.doc.activeElement=outside;f.render();assert.equal(f.doc.activeElement,outside);
});
