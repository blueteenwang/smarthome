import {syncVacuumVisual} from '../home3d/vacuum-visual.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {deviceModelDimensions,devicePresentations,modelAxisScale} from '../home3d/device-presentation.mjs';
import {OwlnestScene,localFurnitureBounds} from '../home3d/owlnest-scene.mjs';
globalThis.HomeLayout=Model;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-axis-renderer-'));
for(const name of fs.readdirSync('home3d').filter(name=>name.endsWith('.mjs'))){
 const source=fs.readFileSync(path.join('home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_m,_q,url)=>JSON.stringify(pathToFileURL(path.resolve(url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),source);
}
const {furnishingObject,deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {DetailScene}=await import(pathToFileURL(path.join(dir,'detail-scene.mjs')));
const {roomLighting}=await import(pathToFileURL(path.join(dir,'lighting.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const axis={x:1.7,y:.6,z:1.25};
const room=()=>({id:'synthetic-axis-room',name:'示例空间',height:3,spaceId:null,x:0,z:0,rotation:0,color:'#445566',points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[]}});
const bounds=object=>{object.updateWorldMatrix(true,true);return new THREE.Box3().setFromObject(object)};
const near=(a,b,label='')=>assert.ok(Math.abs(a-b)<1e-5,`${label}: ${a} ≈ ${b}`);
function ratios(a,b,factors){const one=bounds(a).getSize(new THREE.Vector3()),two=bounds(b).getSize(new THREE.Vector3());for(const key of ['x','y','z'])near(two[key]/one[key],factors[key],key);}

test('manual and preset furniture stretch each local axis once while preserving their floor and neighbors',()=>{
 for(const kind of ['none','living']){
  const r=room();r.decor.kind=kind;
  if(kind==='none')r.decor.items=[{id:'synthetic_manual',model:'sofa',x:0,z:0,scale:1.1,rotation:0}];
  const original=furnishingObject(r);const chosen=kind==='none'?'synthetic_manual':'living_sofa';
  const next=structuredClone(r);next.decor.items=[...(r.decor.items||[]).filter(item=>item.id!==chosen),{...(r.decor.items?.find(item=>item.id===chosen)||{}),id:chosen,axisScale:axis}];
  const edited=furnishingObject(next);
  try{
   const first=original.children.find(node=>node.userData.key===chosen),second=edited.children.find(node=>node.userData.key===chosen);
   assert.ok(first&&second);ratios(first,second,axis);near(bounds(first).min.y,bounds(second).min.y,'floor');assert.deepEqual(second.userData.axisScale,axis);
   for(const node of original.children.filter(node=>node.userData.key!==chosen)){
    const other=edited.children.find(item=>item.userData.key===node.userData.key);near(bounds(node).getSize(new THREE.Vector3()).x,bounds(other).getSize(new THREE.Vector3()).x);
   }
  }finally{disposeTree(original);disposeTree(edited)}
 }
});

test('photo reconstruction dimensions combine the recorded size, uniform scale and independent axes',()=>{
 const r=room();r.decor.reconstruction={items:[{kind:'sofa',name:'示例照片沙发',color:'#446677',x:0,z:0,y:0,width:2,depth:.8,height:.9,rotation:0}]};
 r.decor.items=[{id:'observed_0',scale:1.2}];const original=furnishingObject(r);
 r.decor.items[0].axisScale=axis;const edited=furnishingObject(r);
 try{ratios(original.children[0],edited.children[0],axis);near(bounds(original.children[0]).min.y,bounds(edited.children[0]).min.y)}finally{disposeTree(original);disposeTree(edited)}
});

test('device physical body uses independent axes while its ground locator and compact fallback stay usable',()=>{
 for(const model of ['light','cover','climate','fan','camera','media_player','fridge','washer','vacuum','floor_lamp','ceiling_fan','strip_light']){
  const entity={entity_id:'light.synthetic_axis',state:'on',attributes:{current_position:40}},placement={entityId:entity.entity_id,x:0,z:0,y:1.5,rotation:0,appearance:{model}};
  const original=deviceObject(entity,placement),edited=deviceObject(entity,{...placement,appearance:{model,axisScale:axis}});
  try{
   ratios(original.userData.modelRoot,edited.userData.modelRoot,axis);
   const originalRing=original.children.find(node=>node.geometry?.type==='RingGeometry'),editedRing=edited.children.find(node=>node.geometry?.type==='RingGeometry');
   assert.ok(originalRing&&editedRing);near(bounds(originalRing).min.y,bounds(editedRing).min.y);near(bounds(originalRing).getSize(new THREE.Vector3()).x,bounds(editedRing).getSize(new THREE.Vector3()).x);
   if(model==='vacuum'){
    near(bounds(original.userData.modelRoot).min.y,bounds(edited.userData.modelRoot).min.y,'vacuum floor');
    const full=deviceModelDimensions({...placement,appearance:{model,axisScale:axis}}),actual=bounds(edited.userData.modelRoot);
    near(actual.min.y,full.bottom);near(actual.max.y,full.top);
   }
   const compact=deviceObject(entity,{...placement,appearance:{model,axisScale:axis}},true,{markerOnly:true,markerRadius:.05});
   try{assert.deepEqual(compact.scale.toArray(),[1,1,1]);assert.equal(compact.userData.markerOnly,true)}finally{disposeTree(compact)}
  }finally{disposeTree(original);disposeTree(edited)}
 }
});

test('vacuum state refresh preserves the floor anchor after independent body scaling',()=>{
 const entity={entity_id:'vacuum.synthetic_floor',state:'idle',attributes:{}},placement={entityId:entity.entity_id,x:0,z:0,y:1.5,rotation:0,appearance:{axisScale:axis}};
 const node=deviceObject(entity,placement);
 try{const before=bounds(node.userData.modelRoot);for(let i=0;i<3;i++)syncVacuumVisual(node,entity,placement,{now:1000+i});const after=bounds(node.userData.modelRoot),declared=deviceModelDimensions(placement,{entity});near(after.min.y,before.min.y,'reported state cannot lower the robot');near(after.min.y,declared.bottom);near(after.max.y,declared.top);}finally{disposeTree(node)}
});

test('full-device dimensions and presentation footprints follow axes even when only a compact marker is displayed',()=>{
 const placement={entityId:'climate.synthetic_axis',roomId:'synthetic-axis-room',x:0,z:0,y:1,rotation:0,appearance:{axisScale:axis}};
 const base=deviceModelDimensions(placement,{base:true}),scaled=deviceModelDimensions(placement);
 near(scaled.width/base.width,axis.x);near(scaled.depth/base.depth,axis.z);near(scaled.height/base.height,axis.y);
 const r=room();r.points=[{x:-.4,z:-1},{x:.4,z:-1},{x:.4,z:1},{x:-.4,z:1}];
 assert.equal(devicePresentations({rooms:[r],devices:[{...placement,appearance:undefined}]}).get(placement.entityId).markerOnly,false);
 assert.equal(devicePresentations({rooms:[r],devices:[placement]}).get(placement.entityId).reason,'room-boundary');
 assert.deepEqual(modelAxisScale({x:0,y:Infinity,z:NaN}),{x:1,y:1,z:1});
});

test('stretching a lamp body does not multiply its independent visual light intensity or range',()=>{
 const r=room(),entity={entity_id:'light.synthetic_axis',state:'on',attributes:{brightness:170}},placement={entityId:entity.entity_id,roomId:r.id,x:0,z:0,y:2,rotation:0};
 const first=roomLighting({rooms:[r],devices:[placement]},{devices:[entity]})[0];
 const next=roomLighting({rooms:[r],devices:[{...placement,appearance:{axisScale:axis}}]},{devices:[entity]})[0];
 near(next.brightness,first.brightness);near(next.lights[0].energy,first.lights[0].energy);assert.deepEqual(next.lights[0].settings,first.lights[0].settings);
});

function boxModel({width,height,depth}){
 const model=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(width,height,depth),new THREE.MeshStandardMaterial({color:'#778899'}));mesh.position.y=height/2;model.add(mesh);return model;
}

test('asynchronous bundled furniture replacement preserves current axis factors and applies them exactly once',async()=>{
 const r=room();r.decor.items=[{id:'synthetic_sofa',model:'sofa',x:0,z:0,rotation:0,scale:1.2,axisScale:axis}];
 const group=furnishingObject(r),object=group.children[0];let requested,release;
 const renderer=new OwlnestScene({details:{enabled:false},setSelection(){}},disposeTree,{loadModel:options=>{requested=options;return new Promise(resolve=>release=resolve)}});renderer.modelCount=0;
 try{
  const local=localFurnitureBounds(object).getSize(new THREE.Vector3());renderer.furniture(r,group);
  near(requested.width,local.x);near(requested.height,local.y);near(requested.depth,local.z);
  object.scale.z*=1.1;const before=bounds(object).getSize(new THREE.Vector3()),scale=object.scale.clone();
  release(boxModel(requested));await renderer.settled();const after=bounds(object).getSize(new THREE.Vector3());
  for(const key of ['x','y','z'])near(after[key],before[key],key);assert.deepEqual(object.scale.toArray(),scale.toArray());assert.equal(object.userData.openFurniture,'sofa');
 }finally{renderer.dispose();disposeTree(group)}
});

test('photo reference replacement remains under the same stretched parent without losing or doubling dimensions',async()=>{
 const r=room();r.decor.reconstruction={items:[{kind:'sofa',name:'示例参考沙发',color:'#446677',x:0,z:0,y:0,width:2,depth:.8,height:.9,rotation:0}]};r.decor.items=[{id:'observed_0',scale:1.2,axisScale:axis}];
 const group=furnishingObject(r),object=group.children[0];let release,requested;
 const renderer=new DetailScene({},disposeTree,{loadModel:options=>{requested=options;return new Promise(resolve=>release=resolve)}});renderer.enabled=true;renderer.roomId=r.id;renderer.count=0;
 try{
  const before=bounds(object).getSize(new THREE.Vector3()),scale=object.scale.clone();renderer.furniture(r,group);
  release(boxModel(requested));await renderer.settled();const after=bounds(object).getSize(new THREE.Vector3());
  for(const key of ['x','y','z'])near(after[key],before[key],key);assert.deepEqual(object.scale.toArray(),scale.toArray());assert.equal(object.userData.referenceModel,'licensed-sofa-reference');
 }finally{renderer.enabled=false;renderer.dispose();disposeTree(group)}
});
