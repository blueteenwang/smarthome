import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as THREE from '../vendor/three/three.module.min.js';
import {tintOwlnestFurniture} from '../home3d/owlnest-scene.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'appearance-geometry-'));
for(const file of fs.readdirSync('home3d').filter(name=>name.endsWith('.mjs'))){const source=fs.readFileSync(path.join('home3d',file),'utf8').replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../lib/camera-floor-map.js'",JSON.stringify(new URL('../lib/camera-floor-map.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_q,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(url.startsWith('/')?'.'+url:'home3d/'+url)).href));fs.writeFileSync(path.join(dir,file),source);}
const {furnishingObject,deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
const {placementForModel}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=()=>({id:'synthetic-room',name:'演示空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#456789',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[]}});
const layout=r=>Layout.validate({...Layout.empty(),rooms:[r]});
function colors(object){const result=[];object.traverse(node=>{for(const m of Array.isArray(node.material)?node.material:node.material?[node.material]:[])if(m.color)result.push(m.color.getHexString())});return result;}
test('new model types replace a preset once, reject oversized replacements and leave the old scene untouched',()=>{
 const r=room();r.decor={kind:'living',items:[]};const initial=layout(r),group=furnishingObject(initial.rooms[0]);
 try{const source=group.children.find(o=>o.userData.key==='living_sofa');assert.ok(source);const moved=Layout.setFurniture(initial,source.userData.id,{model:'bookcase',x:0,z:0,color:'#b74455'}),next=furnishingObject(moved.rooms[0]);try{assert.equal(next.children.filter(o=>o.userData.id===source.userData.id).length,1);assert.equal(next.children.find(o=>o.userData.id===source.userData.id).userData.model,'bookcase');}finally{disposeTree(next);}
 }finally{disposeTree(group)}
 const narrow=room();narrow.points=[{x:-.5,z:-1.2},{x:.5,z:-1.2},{x:.5,z:1.2},{x:-.5,z:1.2}];narrow.decor.items=[{id:'chosen',model:'chair',x:0,z:0,rotation:17.5,scale:1}];const small=layout(narrow),furniture=furnishingObject(small.rooms[0]);
 try{const scene=Object.assign(Object.create(HomeScene.prototype),{layout:small,furnitureNodes:new Map(furniture.children.map(o=>[o.userData.id,o]))});const old=JSON.stringify(scene.furnitureData('synthetic-room::chosen'));assert.equal(scene.furnitureFits('synthetic-room::chosen',{model:'bed'}),false);assert.equal(JSON.stringify(scene.furnitureData('synthetic-room::chosen')),old);}
 finally{disposeTree(furniture);}
});
test('furniture color reset restores the original geometry palette and strict invalid appearance fails validation',()=>{
 const r=room();r.decor.items=[{id:'chosen',model:'armchair',x:0,z:0,rotation:35.5,scale:1}];const initial=layout(r),selected={type:'furniture',id:'synthetic-room::chosen'},colored=Layout.updateProperty(initial,selected,'color','#1188cc');
 const normal=furnishingObject(initial.rooms[0]),tinted=furnishingObject(colored.rooms[0]),restored=furnishingObject(Layout.updateProperty(colored,selected,'color',null).rooms[0]);
 try{assert.notDeepEqual(colors(tinted),colors(normal));assert.deepEqual(colors(restored),colors(normal));assert.equal(colored.rooms[0].decor.items[0].rotation,35.5);assert.throws(()=>Layout.updateProperty(colored,selected,'color','red'));assert.throws(()=>Layout.updateProperty(colored,selected,'model','file:///unknown'));}
 finally{[normal,tinted,restored].forEach(disposeTree)}
});
test('manual rugs can sit below furniture but do not authorize geometry outside the room',()=>{
 const r=room();r.decor.items=[{id:'synthetic_rug',model:'rug',x:0,z:0,rotation:0,scale:1}];const current=layout(r),at=placementForModel(current,r.id,'chair');assert.ok(at);assert.equal(at.x,0);assert.equal(at.z,0);
 const group=furnishingObject(r);try{const scene=Object.assign(Object.create(HomeScene.prototype),{layout:current,furnitureNodes:new Map(group.children.map(o=>[o.userData.id,o]))});assert.equal(scene.furnitureFits('synthetic-room::synthetic_rug',{x:8}),false);}finally{disposeTree(group)}
});
test('each device appearance has finite geometry, preserves entity identity and supports an arbitrary view-only angle',()=>{
 for(const entry of Layout.deviceAppearanceCatalog){const device={entity_id:'light.synthetic_appearance',state:'off',attributes:{}},placement={entityId:device.entity_id,x:0,z:0,y:.5,rotation:37.5,appearance:{model:entry.id,color:'#4477cc'}};const object=deviceObject(device,placement);try{const size=new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());assert.ok([size.x,size.y,size.z].every(n=>Number.isFinite(n)&&n>0),entry.id);assert.equal(object.userData.id,device.entity_id);assert.ok(Math.abs(object.rotation.y-37.5*Math.PI/180)<1e-10);}finally{disposeTree(object)}}
});
test('asynchronous replacement tint isolates the model clone and leaves the cached template unchanged',()=>{
 const template=new THREE.Group(),material=new THREE.MeshStandardMaterial({color:'#bbbbbb'});template.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1),material));const model=template.clone(true);model.children[0].material=material.clone();const before=colors(template);tintOwlnestFurniture(model,'tvstand','#2244aa');assert.notDeepEqual(colors(model),before);assert.deepEqual(colors(template),before);disposeTree(model);disposeTree(template);
});
