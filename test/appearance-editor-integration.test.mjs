import {windowOpeningMetrics} from '../home3d/window-opening-metrics.mjs';
import {isSleepingMatSupportedByBed} from '../home3d/bed-surface-support.mjs';
import {isDecorativeLightFixture,isInDecorativeLightFixture} from '../home3d/decorative-light-fixtures.mjs';
import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath,pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as THREE from '../vendor/three/three.module.min.js';
import {reconcileSave} from '../home3d/display-policy.mjs';
import {footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),dir=fs.mkdtempSync(path.join(os.tmpdir(),'appearance-integration-'));
function browserModule(name){const from=path.join(root,'home3d',name+'.mjs');let source=fs.readFileSync(from,'utf8');source=source.replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>before+(spec.startsWith('/vendor/')?pathToFileURL(path.join(root,spec.slice(1))).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(from),spec)).href:spec)+after);const target=path.join(dir,name+'.mjs');fs.writeFileSync(target,source);return import(pathToFileURL(target));}
const objects=await browserModule('objects');
// The placement module must share the rewritten browser objects dependency.
let placement=fs.readFileSync(path.join(root,'home3d/model-placement.mjs'),'utf8').replaceAll("'./window-opening-metrics.mjs'",JSON.stringify(pathToFileURL(path.join(root,'home3d/window-opening-metrics.mjs')).href)).replaceAll("'./bed-surface-support.mjs'",JSON.stringify(pathToFileURL(path.join(root,'home3d/bed-surface-support.mjs')).href)).replaceAll("'./objects.mjs'",JSON.stringify(pathToFileURL(path.join(dir,'objects.mjs')).href)).replaceAll("'./decorative-light-fixtures.mjs'",JSON.stringify(pathToFileURL(path.join(root,'home3d/decorative-light-fixtures.mjs')).href)).replaceAll("'../vendor/three/three.module.min.js'",JSON.stringify(pathToFileURL(path.join(root,'vendor/three/three.module.min.js')).href)).replaceAll("'./device-presentation.mjs'",JSON.stringify(pathToFileURL(path.join(root,'home3d/device-presentation.mjs')).href));fs.writeFileSync(path.join(dir,'placement.mjs'),placement);
const measurements=await import(pathToFileURL(path.join(dir,'placement.mjs')));
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=()=>({id:'appearance-room',name:'演示空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[{id:'appearance_sofa',model:'sofa',x:0,z:0,rotation:0,scale:1}]}});
const layout=()=>Layout.validate({...Layout.empty(),rooms:[room()],devices:[{entityId:'light.appearance_fixture',roomId:'appearance-room',x:2,z:2,y:2,rotation:0}]});
const strip=source=>source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp').replace('export class HomeScene','class HomeScene');
const context=vm.createContext({windowOpeningMetrics,isSleepingMatSupportedByBed,HomeLayout:{...Layout,validate:value=>Layout.validate(JSON.parse(JSON.stringify(value)))},FurnitureLibrary,structuredClone,console,THREE,reconcileSave,...objects,...measurements,footprintInRoom,footprintsOverlap});
vm.runInContext(strip(fs.readFileSync(path.join(root,'home3d/app.mjs'),'utf8'))+'\nglobalThis.App=Home3DApp;',context);
const App=context.App;
function appFixture(){const app=Object.create(App.prototype),inputs=[],messages=[],current=layout();Object.assign(app,{layout:current,saved:structuredClone(current),selected:{type:'furniture',id:'appearance-room::appearance_sofa'},edit:true,busy:false,pendingProperties:false,undo:[],redo:[],propertyValues:new Map(),el:()=>({querySelectorAll:()=>inputs,querySelector:()=>null}),render(){},renderButtons(){},status:(message,error)=>messages.push({message,error}),scene:{furnitureFits:()=>true,setDraft(){}}});return {app,inputs,messages};}
function field(key,value,type='text',valid=true){return {dataset:{prop:key},value:String(value),type,checkValidity:()=>valid};}

test('device appearance edits persist locally while preserving HA entity identity and capability source',()=>{
 const initial=layout(),selected={type:'device',id:'light.appearance_fixture'};
 let next=Layout.updateProperty(initial,selected,'appearance.model','fan');next=Layout.updateProperty(next,selected,'appearance.color','#a1b2c3');next=Layout.updateProperty(next,selected,'rotation',37.25);
 const loaded=Layout.validate(JSON.parse(JSON.stringify(next))),device=loaded.devices[0];
 assert.equal(device.entityId,initial.devices[0].entityId);assert.deepEqual(device.appearance,{type:'fan',style:'standard',material:'default',color:'#a1b2c3'});assert.equal(device.rotation,37.25);
 assert.equal(initial.devices[0].appearance,undefined);assert.equal(initial.devices[0].rotation,0);
 assert.throws(()=>Layout.updateProperty(next,selected,'appearance.color','url(private)'));
 assert.throws(()=>Layout.updateProperty(next,selected,'appearance.model','javascript:invalid'));
});

test('fractional furniture angle applies through the real property pipeline and survives undo, redo, save and load',async()=>{
 const {app,inputs}=appFixture();inputs.push(field('rotation',37.25,'number'));app.pendingProperties=true;
 assert.equal(app.applyProperties(),true);assert.equal(app.layout.rooms[0].decor.items[0].rotation,37.25);
 app.history(-1);assert.equal(app.layout.rooms[0].decor.items[0].rotation,0);app.history(1);assert.equal(app.layout.rooms[0].decor.items[0].rotation,37.25);
 let writes=0,saved;app.api=async(url,options)=>{assert.equal(url,'/api/home3d/layout');assert.equal(options.method,'PUT');writes++;saved=Layout.validate({...JSON.parse(options.body).layout,revision:1});return saved};
 await app.save();assert.equal(writes,1);assert.equal(Layout.validate(JSON.parse(JSON.stringify(saved))).rooms[0].decor.items[0].rotation,37.25);
});

test('invalid appearance form retains input and draft, and cannot trigger device execution',()=>{
 const {app,inputs}=appFixture();inputs.push(field('name','演示新名称'),field('rotation','not-a-number','number',false));app.pendingProperties=true;
 const before=JSON.stringify(app.layout);app.api=()=>{throw Error('must not call any API while editing properties')};
 assert.equal(app.applyProperties(),false);assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);assert.equal(app.pendingProperties,true);assert.equal(inputs[1].value,'not-a-number');
});

test('every validated furniture catalogue type renders at a finite metre size and color persists without changing siblings',()=>{
 assert.ok(Layout.furnitureCatalog.length>15);
 for(const entry of Layout.furnitureCatalog){
  const source=layout();source.rooms[0].decor.items=[{id:'catalog_item',model:entry.id,color:'#aabbcc',x:0,z:0,rotation:23.125,scale:1}];
  const roundTrip=Layout.validate(JSON.parse(JSON.stringify(source))),group=objects.furnishingObject(roundTrip.rooms[0]);
  try{const shape=measurements.objectFootprint(group.children[0]);assert.ok(shape,entry.id);assert.ok(Object.values(shape).every(Number.isFinite),entry.id);assert.equal(roundTrip.rooms[0].decor.items[0].color,'#aabbcc');assert.ok(Math.abs(shape.rotation+23.125)<1e-5,entry.id);}
  finally{objects.disposeTree(group);}
 }
});

function materialColors(object){const result=[];object.traverse(node=>{if(node.isMesh)for(const material of [node.material].flat())if(material.color)result.push(material.color.getHexString())});return result;}
test('recoloring one preset furniture object isolates materials and preserves all other objects',()=>{
 const source=room();source.name='演示客厅';source.decor={kind:'living'};
 const baseline=objects.furnishingObject(source);assert.ok(baseline?.children.length>1);
 const key=baseline.children[0].userData.key,original=new Map(baseline.children.map(object=>[object.userData.key,materialColors(object)]));
 const edited=objects.furnishingObject({...source,decor:{...source.decor,items:[{id:key,color:'#ee4488'}]}});
 try{for(const object of edited.children){const colors=materialColors(object);if(object.userData.key===key)assert.notDeepEqual(colors,original.get(key));else assert.deepEqual(colors,original.get(object.userData.key));}
  assert.deepEqual(materialColors(baseline.children[0]),original.get(key));
 }finally{objects.disposeTree(baseline);objects.disposeTree(edited);}
});

test('pointer rotation preview changes only live geometry, clears before validation and preserves invalid form input',()=>{
 const {app,inputs}=appFixture(),previews=[];let writes=0;app.api=()=>{writes++;throw Error('must not execute or save')};
 app.scene.furnitureData=()=>({rotation:0});app.scene.previewObjectRotation=(selection,rotation)=>{previews.push({selection,rotation});return true};
 const before=JSON.stringify(app.layout);assert.equal(app.previewAngle(32.75),true);assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);
 inputs.push(field('name','演示名称'),field('rotation','invalid','number',false));app.pendingProperties=true;
 assert.equal(app.applyProperties(),false);assert.equal(previews.at(-1).rotation,0);assert.equal(JSON.stringify(app.layout),before);assert.equal(inputs[1].value,'invalid');assert.equal(app.pendingProperties,true);assert.equal(app.anglePreview,null);assert.equal(writes,0);
});

test('observed furniture model overrides replace one object without duplicating IDs and keep source observations immutable',()=>{
 const r=room();r.decor={kind:'none',reconstruction:{items:[{kind:'sofa',name:'演示照片沙发',x:0,z:0,y:0,width:2.4,depth:.9,height:.8,rotation:0,color:'#bbaa99'}]},items:[]};
 const initial=Layout.validate({...Layout.empty(),rooms:[r]});
 const next=Layout.setFurniture(initial,'appearance-room::observed_0',{model:'chair',color:'#224488',rotation:17.5});
 const group=objects.furnishingObject(next.rooms[0]);
 try{assert.equal(group.children.length,1);assert.equal(new Set(group.children.map(o=>o.userData.id)).size,1);assert.equal(group.children[0].userData.model,'chair');assert.equal(group.children[0].userData.color,'#224488');assert.equal(initial.rooms[0].decor.reconstruction.items[0].kind,'sofa');assert.equal(initial.rooms[0].decor.items.length,0);}
 finally{objects.disposeTree(group);}
});

const sceneContext=vm.createContext({windowOpeningMetrics,isSleepingMatSupportedByBed,HomeLayout:{...Layout,validate:value=>Layout.validate(JSON.parse(JSON.stringify(value)))},FurnitureLibrary,THREE,...objects,...measurements,footprintInRoom,footprintsOverlap});
vm.runInContext(strip(fs.readFileSync(path.join(root,'home3d/scene.mjs'),'utf8'))+'\nglobalThis.Scene=HomeScene;',sceneContext);
function measuredScene(source){const group=objects.furnishingObject(source.rooms[0]),scene=Object.create(sceneContext.Scene.prototype);scene.layout=source;scene.furnitureNodes=new Map(group.children.map(node=>[node.userData.id,node]));return {scene,group};}
test('changing a chair to a larger sofa validates replacement geometry rather than the old chair footprint',()=>{
 const source=layout();source.rooms[0].decor.items=[{id:'edge_chair',model:'chair',x:4.6,z:0,rotation:0,scale:1}];
 const {scene,group}=measuredScene(source),id='appearance-room::edge_chair',before=JSON.stringify(source);
 try{assert.equal(scene.furnitureFits(id,{}),true);assert.equal(scene.furnitureFits(id,{model:'sofa'}),false);assert.equal(scene.furnitureFits(id,{model:'sofa',x:0,z:0}),true);assert.equal(JSON.stringify(source),before);}
 finally{objects.disposeTree(group);}
});

function classModule(name,className,extras={}){const c=vm.createContext({windowOpeningMetrics,isSleepingMatSupportedByBed,THREE,console,...extras});let source=fs.readFileSync(path.join(root,'home3d',name+'.mjs'),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace(/\bexport /g,'');vm.runInContext(source+`\nglobalThis.Class=${className};`,c);return c.Class;}
const Owlnest=classModule('owlnest-scene','OwlnestScene',{isDecorativeLightFixture,isInDecorativeLightFixture});
const Details=classModule('detail-scene','DetailScene',{softenFurniture(){}});
function syntheticModel(){const g=new THREE.Group(),material=new THREE.MeshStandardMaterial({color:'#dddddd'});g.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1),material));return g;}
function observedRoom(model){const r=room();r.decor={kind:'none',reconstruction:{items:[{kind:'sofa',name:'演示观察沙发',width:2,depth:.8,height:.8,x:0,z:0,y:0,rotation:0,color:'#bbaa99'}]},items:[{id:'observed_0',...(model?{model}:{}),color:'#ee2244'}]};return r;}
test('asynchronous local asset upgrade honors observed model override and custom color without touching another owned instance',async()=>{
 const r=observedRoom('chair'),group=objects.furnishingObject(r),other=syntheticModel(),before=materialColors(other),requests=[];
 const adapter=new Owlnest({details:{enabled:false}},objects.disposeTree,{loadModel:async options=>{requests.push(options);return syntheticModel()}});adapter.modelCount=0;
 try{adapter.furniture(r,group);await adapter.settled();assert.equal(requests.length,1);assert.equal(requests[0].kind,'chair');assert.equal(group.children[0].userData.openFurniture,'chair');
  let color;group.children[0].traverse(node=>{if(node.isMesh)color=node.material.color});assert.ok(color.r>color.g*2&&color.r>color.b*2);assert.deepEqual(materialColors(other),before);
 }finally{adapter.dispose();objects.disposeTree(group);objects.disposeTree(other);}
});

test('detail asset upgrade cannot replace a user-selected chair with the original observed sofa',async()=>{
 const r=observedRoom('chair'),group=objects.furnishingObject(r);let loads=0;
 const adapter=new Details({},objects.disposeTree,{loadModel:async()=>{loads++;return syntheticModel()}});adapter.enabled=true;adapter.roomId=r.id;adapter.count=0;
 try{adapter.furniture(r,group);await adapter.settled();assert.equal(loads,0);assert.equal(group.children[0].userData.model,'chair');}
 finally{adapter.enabled=false;objects.disposeTree(group);}
});

test('late local asset result after invalidation is disposed and cannot overwrite the current appearance',async()=>{
 const r=observedRoom(),group=objects.furnishingObject(r);let release,disposed=0;
 const adapter=new Owlnest({details:{enabled:false}},object=>{disposed++;objects.disposeTree(object)},{loadModel:()=>new Promise(resolve=>release=resolve)});adapter.modelCount=0;
 const original=group.children[0].children[0];adapter.furniture(r,group);adapter.dispose();release(syntheticModel());await adapter.settled();
 assert.equal(group.children[0].children[0],original);assert.equal(group.children[0].userData.openFurniture,undefined);assert.equal(disposed,1);objects.disposeTree(group);
});

test('furniture color follows the actual apply, undo, redo and save pipeline and can be reset',async()=>{
 const {app,inputs}=appFixture();inputs.push(field('color','#3377aa','color'));app.pendingProperties=true;
 assert.equal(app.applyProperties(),true);assert.equal(app.layout.rooms[0].decor.items[0].color,'#3377aa');
 app.history(-1);assert.equal(app.layout.rooms[0].decor.items[0].color,undefined);app.history(1);assert.equal(app.layout.rooms[0].decor.items[0].color,'#3377aa');
 let saved;app.api=async(url,options)=>{assert.equal(url,'/api/home3d/layout');saved=Layout.validate({...JSON.parse(options.body).layout,revision:1});return saved};await app.save();
 assert.equal(Layout.validate(JSON.parse(JSON.stringify(saved))).rooms[0].decor.items[0].color,'#3377aa');
 const reset=Layout.updateProperty(saved,app.selected,'color',null);assert.equal(reset.rooms[0].decor.items[0].color,undefined);assert.throws(()=>Layout.updateProperty(saved,app.selected,'color','#bad-color'));
});

test('every device appearance catalogue entry renders finite geometry and stays independent of real device domain',()=>{
 assert.ok(Layout.deviceAppearanceCatalog.length>15);
 for(const entry of Layout.deviceAppearanceCatalog){const current=layout(),d=current.devices[0];d.appearance={model:entry.id,color:'#dd7755'};d.rotation=24.125;
  const stored=Layout.validate(JSON.parse(JSON.stringify(current))),entity={entity_id:d.entityId,state:'off',attributes:{friendly_name:'演示灯'}};
  const group=objects.deviceObject(entity,stored.devices[0]);
  try{const shape=measurements.objectFootprint(group);assert.ok(shape,entry.id);assert.ok(Object.values(shape).every(Number.isFinite),entry.id);assert.equal(stored.devices[0].entityId,'light.appearance_fixture');assert.equal(Layout.deviceAppearanceModel(stored.devices[0].appearance),entry.id);}
  finally{objects.disposeTree(group);}
 }
});
