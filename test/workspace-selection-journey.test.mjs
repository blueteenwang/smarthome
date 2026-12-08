import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {DEFAULT_MAX_AGE_MS} from '../home3d/state-observation.mjs';
const source=file=>fs.readFileSync(new URL('../home3d/'+file,import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'');
const context=vm.createContext({HomeLayout:Model,DeviceModel,performance,matchMedia:()=>({matches:false})});
vm.runInContext(source('app.mjs').replace('export class Home3DApp','class Home3DApp')+'\nglobalThis.App=Home3DApp;',context);
context.Scene=vm.runInNewContext(source('scene.mjs').replace('export class HomeScene','class HomeScene')+'\nHomeScene;',{HomeLayout:Model,performance});
const event=(extra={})=>({pointerId:7,button:0,isPrimary:true,clientX:10,clientY:10,...extra});
function sceneFixture(){
 const captured=new Set(),selected=[],dragged=[],controlled=[];
 const scene=Object.create(context.Scene.prototype);
 Object.assign(scene,{edit:false,pick:()=>({type:'device',id:'light.synthetic_selection'}),point:()=>({x:0,z:0}),controls:{enabled:true},renderer:{domElement:{style:{},setPointerCapture:id=>captured.add(id),releasePointerCapture:id=>captured.delete(id)}},cb:{select:s=>selected.push(s),drag:e=>dragged.push(e),control:id=>controlled.push(id)}});
 return {scene,captured,selected,dragged,controlled};
}
test('rejected actual property validation prevents the actual scene from starting a different object drag',()=>{
 const f=sceneFixture(),app={selected:{type:'device',id:'light.original'},pendingProperties:true,applyProperties:()=>false};
 f.scene.edit=true;f.scene.cb.select=s=>context.App.prototype.select.call(app,s);
 f.scene.down(event());assert.equal(f.dragged.length,0);assert.equal(f.scene.pointer,null);assert.equal(f.captured.size,0);assert.equal(app.selected.id,'light.original');
});
test('unpaired, secondary and moved-away-then-returned releases cannot select or activate',()=>{
 const f=sceneFixture();f.scene.up(event());assert.equal(f.controlled.length,0);
 f.scene.down(event());f.scene.up(event({pointerId:8}));assert.ok(f.scene.pointer);
 f.scene.move(event({clientX:100}));f.scene.move(event());f.scene.up(event());assert.equal(f.controlled.length,0);
 f.scene.down(event({button:2}));f.scene.up(event({button:2}));assert.equal(f.controlled.length,0);
});
test('accepted pointer is captured even without an editing hit and an outside release cannot leave the scene stuck',()=>{
 const f=sceneFixture();f.scene.pick=()=>null;f.scene.down(event());assert.equal(f.captured.has(7),true);
 f.scene.up(event({clientX:1000}));assert.equal(f.scene.pointer,null);
 f.scene.pick=()=>({type:'device',id:'light.synthetic_selection'});f.scene.down(event());f.scene.up(event());assert.equal(f.controlled.length,1);
});
test('choosing a device outside the marker budget rebuilds candidates; existing markers retain keyboard identity',()=>{
 let rebuilds=0,states=0;const app={selected:null,pendingProperties:false,pinNodes:[],scene:{setSelection(){}},clearLightPreview(){},renderProperties(){},renderSpaces(){},renderLabels(){rebuilds++;this.pinNodes=[{placement:{entityId:this.selected.id}}]},updatePinStates(){states++}};
 assert.equal(context.App.prototype.select.call(app,{type:'device',id:'light.synthetic_last'}),true);assert.equal(rebuilds,1);
 context.App.prototype.select.call(app,{type:'device',id:'light.synthetic_last'});assert.equal(rebuilds,1);assert.equal(states,1);
});
test('a rejected device selection cannot reach quick execution and editing only selects',()=>{
 const device={entity_id:'light.synthetic_selection',state:'off',attributes:{}};let selected=0,commands=0;
 const app={catalog:{devices:[device]},edit:false,select:()=>false,openControl:()=>commands++};
 context.App.prototype.activateDevice.call(app,device.entity_id);assert.equal(commands,0);
 app.edit=true;app.select=()=>{selected++;return true};context.App.prototype.activateDevice.call(app,device.entity_id);assert.equal(selected,1);assert.equal(commands,0);
});
test('flat canvas captures all accepted gestures, rejects invalid selection and recovers after outside release',()=>{
 const handlers={},captured=new Set(),canvas={setAttribute(){},getContext:()=>({}),setPointerCapture:id=>captured.add(id),releasePointerCapture:id=>captured.delete(id),addEventListener:(name,cb)=>handlers[name]=cb},calls=[];
 const c=vm.createContext({HomeLayout:Model,DEFAULT_MAX_AGE_MS,document:{createElement:()=>canvas},ResizeObserver:class{observe(){}},performance});
 vm.runInContext(source('flat-scene.mjs').replace('export class FlatScene','class FlatScene')+'\nglobalThis.Flat=FlatScene;',c);
 const flat=new c.Flat({append(){}},{select:()=>false,drag:e=>calls.push(e),control:()=>calls.push('control')});flat.point=()=>({x:0,z:0});flat.pick=()=>({type:'device',id:'light.synthetic_flat'});
 flat.edit=true;handlers.pointerdown(event());assert.equal(flat.start,null);assert.equal(captured.size,0);assert.equal(calls.length,0);
 flat.edit=false;handlers.pointerdown(event());assert.equal(captured.has(7),true);handlers.pointerup(event({clientX:1000}));assert.equal(flat.start,null);assert.equal(calls.length,0);
 handlers.pointerdown(event());handlers.pointerup(event());assert.equal(calls.at(-1),'control');
});
