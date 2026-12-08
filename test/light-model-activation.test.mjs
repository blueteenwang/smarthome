import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import DeviceModel from '../device-model.js';

const sceneSource=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=(source,name,next)=>source.slice(source.indexOf('  '+name+'('),source.indexOf('  '+next+'('));
function fixture(patch={}){
 let clock=1000;const calls=[],selections=[],drag=[],entity={entity_id:'light.synthetic_model',state:'off',available:true,stateObservation:{status:'fresh'},attributes:{},...patch};
 const context=vm.createContext({DeviceModel,performance:{now:()=>clock},setTimeout,clearTimeout}),methods=vm.runInContext('({'+[['doubleClick','down'],['down','move'],['move','up'],['up','cancelDrag'],['cancelDrag','listFurniture'],['cancelInteriorEntry','setInteriorFov']].map(([a,b])=>method(sceneSource,a,b)).join(',')+'})',context);
 const activate=vm.runInContext('({'+method(appSource,'activateLight','activateDevice')+'}).activateLight',context);
 const app={active:true,edit:false,controlBusy:new Set(),catalog:{devices:[entity]},experience:{},openControl(id,options){calls.push({id,options});return true;}};
 const f={calls,selections,drag,entity,app,hit:{type:'device',id:entity.entity_id},advance(n=100){clock+=n;}};
 const scene={...methods,active:true,edit:false,drawing:false,controls:{enabled:true},renderer:{domElement:{setPointerCapture(){},releasePointerCapture(){},style:{}}},pick:()=>f.hit,point:()=>({x:0,z:0}),focusRoom(){},positionFloor:()=>null,navigatePosition(){},cb:{control:id=>selections.push(id),select:hit=>selections.push(hit),drag:phase=>drag.push(phase),point(){},finishDrawing(){f.finished=true;},quickLight:id=>activate.call(app,id)}};
 const event=extra=>({button:0,isPrimary:true,pointerId:1,clientX:10,clientY:10,...extra});
 f.scene=scene;f.event=event;f.tap=(extra={})=>{const e=event(extra);scene.down(e);scene.up(e);};f.pair=()=>{f.tap();f.advance();f.tap();};f.double=()=>scene.doubleClick(event());return f;
}
test('two pointer-up events plus a double-click select the model and dispatch one existing quick-control intent',()=>{
 const f=fixture();f.pair();assert.equal(f.calls.length,0);assert.equal(f.selections.length,1);f.double();f.double();assert.equal(f.calls.length,1);assert.equal(f.calls[0].id,f.entity.entity_id);assert.equal(f.calls[0].options.quick,true);assert.equal(f.entity.state,'off');
});
test('single click only selects and an expired, different-target or non-device pair never activates',()=>{
 const single=fixture();single.tap();single.double();assert.equal(single.calls.length,0);assert.equal(single.selections.length,1);
 const expired=fixture();expired.pair();expired.advance(601);expired.double();assert.equal(expired.calls.length,0);
 const other=fixture();other.pair();other.hit={type:'device',id:'light.synthetic_other'};other.double();assert.equal(other.calls.length,0);
 const furniture=fixture();furniture.hit={type:'furniture',id:'synthetic-room::lamp-model'};furniture.pair();furniture.double();assert.equal(furniture.calls.length,0);
});
test('editing, drawing, movement, a second pointer and cancellation never dispatch a light action',()=>{
 const edit=fixture();edit.scene.edit=true;edit.app.edit=true;edit.pair();edit.double();assert.equal(edit.calls.length,0);
 const drawing=fixture();drawing.scene.drawing=true;drawing.pair();drawing.double();assert.equal(drawing.calls.length,0);assert.equal(drawing.finished,true);
 const moved=fixture();moved.tap();moved.advance();moved.scene.down(moved.event());moved.scene.move(moved.event({clientX:30}));moved.scene.up(moved.event({clientX:30}));moved.double();assert.equal(moved.calls.length,0);
 const multi=fixture();multi.tap();multi.advance();multi.scene.down(multi.event());multi.scene.down(multi.event({pointerId:2,isPrimary:false}));multi.scene.up(multi.event());multi.double();assert.equal(multi.calls.length,0);
 const cancelled=fixture();cancelled.pair();cancelled.scene.cancelDrag();cancelled.double();assert.equal(cancelled.calls.length,0);
});
test('reported light state and the existing capability policy gate every model action',()=>{
 for(const patch of [{state:'unknown'},{state:'unavailable'},{state:'on',available:false},{state:'on',stateObservation:{status:'stale'}},{entity_id:'fan.synthetic_model',state:'on'},{entity_id:'sensor.synthetic_model',state:'on',appearance:{type:'light'}},{entity_id:'switch.synthetic_model',state:'on'}]){
  const f=fixture(patch);f.pair();f.double();assert.equal(f.calls.length,0,JSON.stringify(patch));
 }
 for(const state of ['on','off']){const f=fixture({state});f.pair();f.double();assert.equal(f.calls.length,1);assert.equal(f.entity.state,state);}
 const blocked=fixture();blocked.app.controlBusy.add(blocked.entity.entity_id);blocked.pair();blocked.double();assert.equal(blocked.calls.length,0);
 const overlay=fixture();overlay.app.experience.overlayEditor={active:true};overlay.pair();overlay.double();assert.equal(overlay.calls.length,0);
 const inactive=fixture();inactive.app.active=false;inactive.scene.active=false;inactive.pair();inactive.double();assert.equal(inactive.calls.length,0);
});
test('a stationary model tooltip follows current on off and stale observations without pointer movement or device requests',()=>{
 const context=vm.createContext({DeviceModel});
 vm.runInContext(appSource.slice(appSource.indexOf('const deviceDisplayName='),appSource.indexOf('const clone =')),context);
 const methods=vm.runInContext('({'+method(appSource,'syncHoveredDevice','hover')+','+method(appSource,'hover','activateLight')+'})',context);
 const tip={hidden:true,dataset:{},style:{},textContent:''},entity={entity_id:'light.synthetic_hover',state:'off',available:true,stateObservation:{status:'fresh'},attributes:{friendly_name:'Synthetic lamp'}};
 let requests=0;const app={...methods,edit:false,catalog:{devices:[entity]},layout:{devices:[{entityId:entity.entity_id,name:'Synthetic custom name',nameSource:'custom'}]},el:key=>key==='hover'?tip:{getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})},api(){requests++;throw Error('No tooltip requests permitted');},openControl(){requests++;throw Error('No tooltip control permitted');}};
 app.hover({type:'device',id:entity.entity_id},{clientX:100,clientY:100});assert.equal(tip.dataset.deviceId,entity.entity_id);assert.equal(tip.hidden,false);const position={...tip.style};
 for(const patch of [{state:'on'},{state:'off'},{state:'on',stateObservation:{status:'stale'}}]){
  const current={...entity,...patch};app.catalog.devices=[current];app.syncHoveredDevice();assert.equal(tip.textContent,'Synthetic custom name · '+DeviceModel.describe(current).value);assert.equal(tip.hidden,false);assert.deepEqual(tip.style,position);
 }
 app.catalog.devices=[];app.syncHoveredDevice();assert.equal(tip.hidden,true);
 app.catalog.devices=[entity];app.hover({type:'device',id:entity.entity_id},{clientX:100,clientY:100});app.edit=true;app.syncHoveredDevice();assert.equal(tip.hidden,true);assert.equal(requests,0);
 const update=method(appSource,'updatePinStates','projectLabels');assert.match(update,/updatePinStates\(\)\s*\{\s*this\.syncHoveredDevice\??\.\(/);
});
