import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {deviceModelDimensions} from '../home3d/device-presentation.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-lamp-styles-'));
const file=path.resolve('home3d/objects.mjs'),source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>before+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+after);
fs.writeFileSync(path.join(dir,'objects.mjs'),source);
const {deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));

const models=['wall_light','desk_lamp','linear_pendant','panel_light','chandelier','spotlight'];
for(const model of models)test(model+' exposes bounded physical geometry, selectable body and HA-driven emission',()=>{
 const entity={entity_id:'light.synthetic_lamp',state:'on',attributes:{}},placement={entityId:entity.entity_id,x:0,z:0,y:1.5,rotation:0,appearance:{model,color:'#4477cc'}};
 const before=JSON.stringify({entity,placement}),on=deviceObject(entity,placement),off=deviceObject({...entity,state:'off'},placement);
 try{
  assert.equal(on.userData.id,entity.entity_id);assert.equal(on.userData.visualKind,'light');assert.equal(on.userData.physicalDisplay,model);assert.ok(on.userData.hit?.isMesh);
  on.updateMatrixWorld(true,true);const bounds=new THREE.Box3().setFromObject(on.userData.modelRoot),limits=deviceModelDimensions(placement,{entity}),size=bounds.getSize(new THREE.Vector3());
  assert.ok([size.x,size.y,size.z].every(n=>Number.isFinite(n)&&n>0));
  assert.ok(bounds.min.x>=-limits.width/2-.002&&bounds.max.x<=limits.width/2+.002,'centered width bounds');
  assert.ok(bounds.min.z>=-limits.depth/2-.002&&bounds.max.z<=limits.depth/2+.002,'centered depth bounds');
  assert.ok(bounds.min.y>=placement.y+limits.bottom-.002,'bottom');assert.ok(bounds.max.y<=placement.y+limits.top+.002,'top');
  const glow=node=>{const materials=new Set();node.userData.modelRoot.traverse(n=>{if(n.material?.emissive?.getHex()>0)materials.add(n.material)});return [...materials]};
  assert.ok(glow(on).some(m=>m.emissiveIntensity===.9&&m.color.getHexString()==='4477cc'));
  assert.ok(glow(off).every(m=>m.emissiveIntensity===0));
  let meshes=0,lights=0;on.userData.modelRoot.traverse(n=>{if(n.isMesh)meshes++;if(n.isLight)lights++});assert.ok(meshes<=14);assert.equal(lights,0);
  assert.equal(JSON.stringify({entity,placement}),before);
 }finally{disposeTree(on);disposeTree(off)}
});
