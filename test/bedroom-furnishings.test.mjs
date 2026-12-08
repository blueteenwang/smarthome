import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {BEDROOM_BED,createBedroomBed} from '../home3d/bedroom-furnishings.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-bedroom-furnishings-'));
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

test('upholstered double bed preserves the established manual bed box and head direction with distinct bedding details',()=>{
 const bed=createBedroomBed(THREE);
 try{
  const b=new THREE.Box3().setFromObject(bed),size=b.getSize(new THREE.Vector3());near(size.x,1.7);near(size.z,2.01);near(size.y,.9);near(b.min.y,0);near(b.min.z,-1.005);near(b.max.z,1.005);assert.equal(BEDROOM_BED.head,'-z');
  assert.equal(bed.children.filter(n=>n.name==='independent_head_cushion').length,2);assert.equal(bed.children.filter(n=>n.name==='separate_white_pillow').length,2);assert.equal(bed.children.filter(n=>n.name==='fine_quilt_stitching').length,1);
  const cover=bed.children.find(n=>n.name==='thin_white_cover');near(cover.geometry.parameters.height,.045);assert.ok(bed.children.find(n=>n.name==='padded_headboard').position.z<-.9);
  let triangles=0;const materials=new Set();bed.traverse(n=>{assert.ok(!n.isLight);if(n.isMesh)triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;if(n.material)materials.add(n.material);for(const value of Object.values(n.material||{}))assert.ok(!value?.isTexture)});assert.ok(triangles<8000);assert.ok(bed.children.length<=14);assert.equal(materials.size,5);
 }finally{disposeTree(bed)}
});

test('independent axes, furniture yaw and translated room keep exact dimensions and the established floor anchor',()=>{
 const bed=createBedroomBed(THREE),parent=new THREE.Group();parent.position.set(9,0,-7);parent.rotation.y=.47;parent.add(bed);bed.position.set(1,.12,-1);bed.rotation.y=-37*Math.PI/180;bed.scale.set(1.2,.8,1.1);
 try{const s=objectFootprint(bed);near(s.width,1.7*1.2);near(s.depth,2.01*1.1);near(s.top-s.bottom,.9*.8);near(s.bottom,.12);near(s.rotation,-37)}finally{disposeTree(bed)}
});

test('custom colors affect the upholstered frame and headboard while white mattress pillows cover and seams stay unchanged',()=>{
 const bed=createBedroomBed(THREE),untouched=createBedroomBed(THREE),before=new Map();bed.traverse(n=>{if(n.material)before.set(n.name,n.material.color.getHexString())});
 try{
  for(const color of ['#8e8177','#526575']){
   tintFurniture(bed,color,color==='#8e8177');bed.traverse(n=>{if(!n.material)return;const fixed=n.material.userData.furnitureFinish===false||n.material.name.startsWith('metal_');assert.equal(n.material.color.getHexString(),fixed?before.get(n.name):color.slice(1));if(!fixed&&n.material.sheen>0)assert.equal(n.material.sheenColor.getHexString(),color.slice(1))});
  }
  untouched.traverse(n=>{if(n.material)assert.equal(n.material.color.getHexString(),before.get(n.name))});
 }finally{disposeTree(bed);disposeTree(untouched)}
});

test('shared cushion feet and tinted materials including stitching release once each',()=>{
 const bed=createBedroomBed(THREE);tintFurniture(bed,'#7e7166',true);const resources=new Set(),counts=new Map();bed.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});
 const pillows=bed.children.filter(n=>n.name==='separate_white_pillow');assert.equal(pillows[0].geometry,pillows[1].geometry);
 for(const resource of resources){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1))}disposeTree(bed);for(const count of counts.values())assert.equal(count,1);
});
