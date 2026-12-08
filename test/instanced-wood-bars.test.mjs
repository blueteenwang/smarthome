import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {concealedDoorOpening,localFurnitureBounds} from '../home3d/owlnest-scene.mjs';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/objects.mjs',import.meta.url),'utf8');
const disposeTree=vm.runInNewContext(source.slice(source.indexOf('export function disposeTree'),source.indexOf('// Procedural architectural references')).replace('export function','function')+'\ndisposeTree');
test('concealed leaf batches all original ribs with exact transforms and ray hits',()=>{
 const w=.9,h=2.6,leaf=w-.008,count=Math.max(3,Math.round(leaf/.043)),pitch=leaf/count;
 const door=concealedDoorOpening(w,h),bars=door.getObjectByName('wood_flutes'),m=new THREE.Matrix4();
 assert.equal(door.children.length,3);assert.equal(bars.count,count*2);assert.equal(bars.userData.lightingInstances,true);
 assert.equal(bars.instanceColor.count,bars.count);assert.equal(bars.castShadow,true);assert.equal(bars.receiveShadow,true);
 for(let i=0;i<bars.count;i++){
  bars.getMatrixAt(i,m);assert.ok(Math.abs(m.elements[12]-(-leaf/2+pitch*(i%count+.5)))<1e-6);
  assert.ok(Math.abs(m.elements[13]-h/2)<1e-6);assert.ok(Math.abs(m.elements[14]-(i<count?-.054:.054))<1e-6);
  assert.equal(bars.instanceColor.getX(i),1);
 }
 door.updateMatrixWorld(true);bars.getMatrixAt(0,m);
 const ray=new THREE.Raycaster(new THREE.Vector3(m.elements[12],h/2,-1),new THREE.Vector3(0,0,1));
 assert.equal(ray.intersectObject(bars)[0].instanceId,0);
 door.position.set(3,0,2);door.rotation.y=.5;door.updateMatrixWorld(true);
 const target=new THREE.Vector3(m.elements[12],h/2,m.elements[14]).applyMatrix4(door.matrixWorld);
 const direction=new THREE.Vector3(0,0,1).transformDirection(door.matrixWorld);
 ray.set(target.clone().addScaledVector(direction,-1),direction);assert.equal(ray.intersectObject(bars)[0].instanceId,0);
});
test('local bounds include instance transforms under whole-object resizing and disposal releases instance buffers',()=>{
 const door=concealedDoorOpening(.9,2.6),bars=door.getObjectByName('wood_flutes');
 const only=new THREE.Group();only.add(bars);only.position.set(7,2,-4);only.scale.set(2,3,4);
 const size=localFurnitureBounds(only).getSize(new THREE.Vector3());
 assert.ok(Math.abs(size.x-(.892-.892/21*.28))<1e-6);assert.ok(Math.abs(size.y-2.592)<1e-6);assert.ok(Math.abs(size.z-.11)<1e-6);
 let disposed=0;bars.addEventListener('dispose',()=>disposed++);disposeTree(only);assert.equal(disposed,1);
});
