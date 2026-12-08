import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'model-placement-'));
for(const name of ['objects','model-placement','device-presentation']){
 let source=fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8').replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href));
 source=source.replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(['./objects.mjs','./model-placement.mjs'].includes(spec)?spec:spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('.')?new URL(spec,new URL('../home3d/'+name+'.mjs',import.meta.url)).href:spec)+b);
 source=source.replaceAll("'./bed-surface-support.mjs'",JSON.stringify(new URL('../home3d/bed-surface-support.mjs',import.meta.url).href)).replaceAll("'./window-opening-metrics.mjs'",JSON.stringify(new URL('../home3d/window-opening-metrics.mjs',import.meta.url).href)).replaceAll('"/vendor/three/three.module.min.js"',JSON.stringify(pathToFileURL(path.resolve('vendor/three/three.module.min.js')).href))
 .replaceAll("'../vendor/three/three.module.min.js'",JSON.stringify(pathToFileURL(path.resolve('vendor/three/three.module.min.js')).href))
 .replaceAll("'./device-presentation.mjs'",JSON.stringify(pathToFileURL(path.resolve('home3d/device-presentation.mjs')).href));
 fs.writeFileSync(path.join(dir,name+'.mjs'),source.replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href)));
}
const {placementForModel,placementForModelAt,objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {footprintInRoom,footprintsOverlap}=await import('../home3d/device-presentation.mjs');
const THREE=await import('../vendor/three/three.module.min.js');
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=(width=4,depth=4)=>({id:'synthetic-room',name:'示例空间',spaceId:null,x:9,z:-7,rotation:35,height:2.7,color:'#445566',points:[{x:0,z:0},{x:width,z:0},{x:width,z:depth},{x:0,z:depth}],openings:[],decor:{kind:'none',items:[]}});
const layout=r=>({...Layout.empty(),rooms:[r],devices:[],hiddenDevices:[]});
function measured(r){const group=furnishingObject(r);try{return group.children.filter(o=>o.visible).map(objectFootprint);}finally{disposeTree(group);}}
function added(source,model,at,id='synthetic-object'){const next=structuredClone(source);next.rooms[0].decor.items.push({id,model,...at,scale:1});return next;}
test('initial placement uses real metre renderer geometry and keeps the source unchanged',()=>{
 const source=layout(room()),before=JSON.stringify(source),at=placementForModel(source,'synthetic-room','sofa');assert.ok(at);
 const box=measured(added(source,'sofa',at).rooms[0])[0];assert.ok(footprintInRoom(box,source.rooms[0]));
 assert.ok(Math.abs(box.width-1.8)<.00001);assert.ok(Math.abs(box.depth-.81)<.00001);assert.equal(JSON.stringify(source),before);
});
test('repeated additions find separate positions rather than stacking at the center',()=>{
 let source=layout(room(3,3));
 for(let i=0;i<10;i++){
  const at=placementForModel(source,'synthetic-room','chair');assert.ok(at,'chair '+i);
  source=added(source,'chair',at,'synthetic-chair-'+i);
 }
 const boxes=measured(source.rooms[0]);assert.equal(boxes.length,10);
 for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++)assert.equal(footprintsOverlap(boxes[i],boxes[j]),false);
});
test('narrow and concave rooms only accept a complete rotated footprint inside the boundary',()=>{
 const narrow=layout(room(1.4,4)),at=placementForModel(narrow,'synthetic-room','sofa');assert.ok(at);assert.equal(at.rotation,90);
 const concave=room(4,4);concave.points=[{x:0,z:0},{x:4,z:0},{x:4,z:1.4},{x:1.4,z:1.4},{x:1.4,z:4},{x:0,z:4}];
 const source=layout(concave),placed=placementForModel(source,'synthetic-room','sofa');assert.ok(placed);
 assert.ok(footprintInRoom(measured(added(source,'sofa',placed).rooms[0])[0],concave));
});
test('occupied floor space rejects a new model, while hidden and elevated objects do not block floor placement',()=>{
 const r=room(2,2);r.decor.reconstruction={items:[{kind:'bed',name:'示例占位',width:2,depth:2,height:.8,x:1,z:1,y:0,rotation:0,color:'#aabbcc'}]};
 const source=layout(r);assert.equal(placementForModel(source,r.id,'chair'),null);
 r.decor.items=[{id:'observed_0',hidden:true}];assert.ok(placementForModel(layout(r),r.id,'chair'));
 r.decor.items=[];r.decor.reconstruction.items[0].y=1.5;r.decor.reconstruction.items[0].height=.4;
 assert.ok(placementForModel(layout(r),r.id,'chair'));
});
test('height limits, tiny rooms and invalid inputs fail without inventing a placement',()=>{
 const r=room();r.height=.8;assert.equal(placementForModel(layout(r),r.id,'fridge'),null);
 assert.equal(placementForModel(layout(room(1.4,1.4)),'synthetic-room','bed'),null);
 assert.throws(()=>placementForModel(layout(room()),'missing','chair'));
 assert.throws(()=>placementForModel(layout(room()),'synthetic-room','unknown'));
});
test('footprints respect the parent coordinate frame and independent geometry rotation/scale',()=>{
 const parent=new THREE.Group();parent.position.set(9,0,-7);parent.rotation.y=.7;
 const object=new THREE.Group();object.position.set(1,.2,2);object.rotation.y=-Math.PI/2;object.scale.setScalar(2);parent.add(object);
 object.add(new THREE.Mesh(new THREE.BoxGeometry(1,.5,.4),new THREE.MeshStandardMaterial()));
 const box=objectFootprint(object);assert.ok(Math.abs(box.x-1)<1e-8);assert.ok(Math.abs(box.z-2)<1e-8);
 assert.ok(Math.abs(box.width-2)<1e-8);assert.ok(Math.abs(box.depth-.8)<1e-7);assert.ok(Math.abs(box.rotation+90)<1e-8);
});

test('small valid spaces and one-metre concave arms keep manual furniture visible at real size',()=>{
 const narrow=layout(room(.7,2)),at=placementForModel(narrow,'synthetic-room','chair');assert.ok(at);
 const boxes=measured(added(narrow,'chair',at).rooms[0]);assert.equal(boxes.length,1);assert.ok(Math.abs(boxes[0].width-.42)<1e-6);assert.ok(footprintInRoom(boxes[0],narrow.rooms[0]));
 const r=room();r.points=[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];const source=layout(r),position=placementForModel(source,r.id,'sofa');assert.ok(position);
 assert.ok(footprintInRoom(measured(added(source,'sofa',position).rooms[0])[0],r));
});

test('a custom model whose identifier ends in rug remains an obstacle',()=>{
 const r=room(3,3);r.decor.items=[{id:'synthetic_rug',model:'table',x:1.5,z:1.5,rotation:0,scale:1}];const source=layout(r);
 const at=placementForModel(source,r.id,'chair');assert.ok(at);const boxes=measured(added(source,'chair',at).rooms[0]);assert.equal(boxes.length,2);assert.equal(footprintsOverlap(boxes[0],boxes[1]),false);
});

test('component drop keeps exact local coordinates and arbitrary rotation without changing input',()=>{
 const input=layout(room(8,8)),before=JSON.stringify(input);const at=placementForModelAt(input,'synthetic-room','sofa',{x:3.25,z:4.1},37);
 assert.deepEqual(at,{x:3.25,z:4.1,rotation:37});assert.equal(JSON.stringify(input),before);
});
test('component drop rejects outside, overlapping and doorway locations rather than relocating',()=>{
 const r=room(8,8);r.openings=[{type:'door',wall:0,offset:.5,width:1}];const input=layout(r);
 assert.equal(placementForModelAt(input,r.id,'sofa',{x:4,z:.4}),null);
 assert.equal(placementForModelAt(input,r.id,'sofa',{x:-2,z:4}),null);
 const at=placementForModelAt(input,r.id,'sofa',{x:4,z:4});assert.ok(at);
 const occupied=added(input,'sofa',at);assert.equal(placementForModelAt(occupied,r.id,'sofa',{x:4,z:4}),null);
});
test('component drop validates nonfinite points, low rooms and unknown models',()=>{
 const input=layout(room());assert.equal(placementForModelAt(input,'synthetic-room','sofa',{x:NaN,z:2}),null);
 input.rooms[0].height=.2;assert.equal(placementForModelAt(input,'synthetic-room','sofa',{x:2,z:2}),null);
 assert.throws(()=>placementForModelAt(input,'synthetic-room','synthetic-invalid',{x:2,z:2}));
});
