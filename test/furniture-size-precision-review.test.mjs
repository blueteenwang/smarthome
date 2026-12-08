import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';

// Load real renderer measurement code. Only browser vendor import URLs change.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-size-precision-review-'));
for(const name of ['objects','model-placement']){
 const file=path.resolve('home3d',name+'.mjs');
 const source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>{
  const resolved=spec==='./objects.mjs'?path.join(dir,'objects.mjs'):spec.startsWith('/vendor/')?path.resolve(spec.slice(1)):spec.startsWith('.')?path.resolve(path.dirname(file),spec):null;
  return before+(resolved?pathToFileURL(resolved).href:spec)+after;
 });
 fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {objectFootprint,objectPartFootprints,partFootprintsOverlap}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const methods=source.slice(source.indexOf('  furnitureData(id)'),source.indexOf('  previewObjectRotation('));
const context=vm.createContext({THREE,objectFootprint,objectPartFootprints,partFootprintsOverlap,footprintInRoom,footprintsOverlap});
vm.runInContext('globalThis.MeasuredScene=class {'+methods+'}',context);
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));

test('a precise shrink from 1.234 to 1.232 uses live scale and is not misread as growth',()=>{
 for(const baseScale of [1,.7]){
  const currentScale=1.234,size=baseScale*currentScale,id='synthetic-room::precise-box';
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(1,.5,1),new THREE.MeshBasicMaterial());
  const object=new THREE.Group();object.add(mesh);object.scale.setScalar(size);
  object.userData={id,roomId:'synthetic-room',key:'precise_box',baseScale};
  const parent=new THREE.Group();parent.position.set(10,0,-4);parent.rotation.y=.37;parent.add(object);
  const room={id:'synthetic-room',height:3,points:[{x:-size/2,z:-size/2},{x:size/2,z:-size/2},{x:size/2,z:size/2},{x:-size/2,z:size/2}]};
  const scene=Object.assign(new context.MeasuredScene(),{layout:{rooms:[room]},furnitureNodes:new Map([[id,object]])});
  const before=object.scale.clone();
  try{
   assert.ok(Math.abs(scene.furnitureData(id).scale-currentScale)<1e-12,'measurement must keep precision beyond two decimals');
   assert.equal(scene.furnitureFits(id,{scale:1.232}),true,'a real shrink wholly inside the original boundary must be accepted');
   assert.equal(scene.furnitureFits(id,{scale:1.236}),false,'real growth beyond the room still fails');
   assert.ok(object.scale.equals(before),'checking size must not mutate the live object');
  }finally{mesh.geometry.dispose();mesh.material.dispose();}
 }
});

test('a rendered legal minimum ratio is not rejected because of floating-point division',async()=>{
 const {furnitureDimensions}=await import('../home3d/furniture-size.mjs');
 const object=new THREE.Group();object.userData={id:'synthetic-minimum::box',roomId:'synthetic-minimum',key:'box',baseScale:.4168};object.scale.setScalar(.4168*.3);
 const scene=Object.assign(new context.MeasuredScene(),{furnitureNodes:new Map([[object.userData.id,object]])});
 const ratio=scene.furnitureData(object.userData.id).scale;
 assert.ok(ratio<.3,'the independent renderer calculation reproduces the representational error');
 const size=furnitureDimensions({shape:{width:1,depth:1,height:1},scale:ratio});
 assert.ok(Math.abs(size.scale-.3)<1e-10);
 assert.throws(()=>furnitureDimensions({shape:{width:1,depth:1,height:1},scale:.2999}),/比例/,'real below-minimum values remain invalid');
});
