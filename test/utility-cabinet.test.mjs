import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {UTILITY_CABINET,createUtilityCabinet} from '../home3d/utility-cabinet.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-utility-cabinet-'));
for(const name of ['objects','model-placement']){
 const file=path.resolve('home3d',name+'.mjs'),source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>{
   const target=spec==='./objects.mjs'?path.join(dir,'objects.mjs'):spec.startsWith('/vendor/')?path.resolve('.'+spec):spec.startsWith('.')?path.resolve(path.dirname(file),spec):null;
   return a+(target?pathToFileURL(target).href:spec)+b;
 });fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);

test('handleless cabinet has an exact generic metre box, recessed plinth, stone overhang and no invented appliance',()=>{
 const root=createUtilityCabinet(THREE);
 try{
  const b=new THREE.Box3().setFromObject(root),s=b.getSize(new THREE.Vector3());near(s.x,1.4);near(s.z,.45);near(s.y,.85);near(b.min.y,0);near(b.max.y,.85);assert.equal(UTILITY_CABINET.front,'+z');
  assert.equal(root.children.filter(n=>n.name==='handleless_drawer').length,3);assert.equal(root.children.filter(n=>n.name==='handleless_door').length,1);assert.equal(root.userData.utilityCabinet.appliancesIncluded,false);
  const foot=root.children.find(n=>n.name==='recessed_toe_kick'),face=root.children.find(n=>n.name==='handleless_drawer');assert.ok(foot.position.z+foot.geometry.parameters.depth/2<face.position.z-.05);
  assert.ok(root.children.length<=12);const materials=new Set();root.traverse(n=>{assert.ok(!n.isLight);assert.ok(!n.userData.applianceDisplay);if(n.material)materials.add(n.material);for(const value of Object.values(n.material||{}))assert.ok(!value?.isTexture)});assert.equal(materials.size,3);
 }finally{disposeTree(root)}
});

test('local cabinet dimensions and floor remain exact after independent resizing, yaw and room transforms',()=>{
 const root=createUtilityCabinet(THREE),parent=new THREE.Group();parent.position.set(9,0,-7);parent.rotation.y=.47;parent.add(root);root.position.set(1,.12,-1);root.rotation.y=-37*Math.PI/180;root.scale.set(1.2,.8,1.1);
 try{const s=objectFootprint(root);near(s.width,1.4*1.2);near(s.depth,.45*1.1);near(s.top-s.bottom,.85*.8);near(s.bottom,.12);near(s.rotation,-37)}finally{disposeTree(root)}
});

test('live body colors leave injected stone and recessed plinth untouched and release shared drawers once',()=>{
 const stone=new THREE.MeshPhysicalMaterial({color:'#ddd9d1',roughness:.35}),root=createUtilityCabinet(THREE,{stoneMaterial:stone}),original=new Map();root.traverse(n=>{if(n.material)original.set(n.name,n.material.color.getHexString())});
 try{
  const top=root.children.find(n=>n.name==='light_stone_countertop');assert.equal(top.material,stone);assert.equal(stone.userData.furnitureFinish,false);
  for(const color of ['#a9a69d','#708290']){tintFurniture(root,color,color==='#a9a69d');root.traverse(n=>{if(n.material)assert.equal(n.material.color.getHexString(),n.material.userData.furnitureFinish===false?original.get(n.name):color.slice(1))})}
  const drawers=root.children.filter(n=>n.name==='handleless_drawer');assert.equal(drawers[0].geometry,drawers[1].geometry);
  const resources=new Set(),counts=new Map();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const resource of resources){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1))}disposeTree(root);for(const count of counts.values())assert.equal(count,1);
 }catch(error){disposeTree(root);throw error}
});
