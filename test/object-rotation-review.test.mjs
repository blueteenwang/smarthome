import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {footprintInRoom} from '../home3d/device-presentation.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-rotation-review-'));
for(const name of ['objects','model-placement']) {
 const filename=path.resolve('home3d',name+'.mjs');
 const source=fs.readFileSync(filename,'utf8').replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href)).replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>{
  const resolved=spec==='./objects.mjs'?path.join(dir,'objects.mjs'):spec.startsWith('/vendor/')?path.resolve(spec.slice(1)):spec.startsWith('.')?path.resolve(path.dirname(filename),spec):null;
  return before+(resolved?pathToFileURL(resolved).href:spec)+after;
 });
 fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));

test('renderer footprints match non-right-angle mesh yaw and remain inside a matching narrow polygon',()=>{
 const geometry=new THREE.BoxGeometry(2,.5,.3),material=new THREE.MeshStandardMaterial();
 try {
  for(const degrees of [0,17,37,73,-26,90]) {
   const object=new THREE.Group();object.rotation.y=degrees*Math.PI/180;object.position.set(.8,.2,-.7);
   object.add(new THREE.Mesh(geometry,material));object.updateWorldMatrix(true,true);
   // Room coordinates are measured from the rendered geometry's transform,
   // independently of the footprint projection used for editor collision checks.
   const room={points:[[-1.04,-.19],[1.04,-.19],[1.04,.19],[-1.04,.19]].map(([x,z])=>{
    const p=new THREE.Vector3(x,0,z).applyMatrix4(object.matrix);return{x:p.x,z:p.z};
   })};
   const footprint=objectFootprint(object);
   assert.ok(footprintInRoom(footprint,room),`yaw ${degrees}: a mesh wholly in the room must remain rotatable`);
   object.rotation.y+=Math.PI/4;object.updateWorldMatrix(true,true);
   assert.equal(footprintInRoom(objectFootprint(object),room),false,'a real boundary collision must still be rejected');
  }
 } finally {geometry.dispose();material.dispose();}
});

test('rotation direction needle uses the rendered furniture and device front rather than cancelling the furniture sign',async()=>{
 const {DeviceRotationControl}=await import('../home3d/device-rotation.mjs');
 for(const directionSign of [-1,1]) {
  const projected=[];
  const handle=Object.assign(Object.create(DeviceRotationControl.prototype),{
   getState:()=>({id:'synthetic-orientation',rotation:37,directionSign,center:{x:0,z:0},project:p=>{
    projected.push(p);return{x:p.x*100,y:p.z*100,visible:true};
   }}),host:{},root:{style:{}},button:{style:{},setAttribute(){}},output:{},needle:{style:{}}
  });
  handle.sync();
  assert.ok(Math.abs(projected[1].x-directionSign*Math.sin(37*Math.PI/180)*.5)<1e-10);
  assert.ok(Math.abs(projected[1].z-Math.cos(37*Math.PI/180)*.5)<1e-10);
 }
});
