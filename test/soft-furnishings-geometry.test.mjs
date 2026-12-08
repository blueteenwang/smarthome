import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {createSoftFurniture,SOFT_FURNITURE} from '../home3d/soft-furnishings.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-soft-furnishings-'));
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

test('every new furnishing matches its declared metre box and has bounded meshes without lights, screens or downloaded textures',()=>{
 for(const [kind,d] of Object.entries(SOFT_FURNITURE)){
  const object=createSoftFurniture(THREE,kind);
  try{
   const bounds=new THREE.Box3().setFromObject(object),size=bounds.getSize(new THREE.Vector3());near(size.x,d.width);near(size.z,d.depth);near(size.y,d.height);near(bounds.min.y,0);near(bounds.min.x,-d.width/2);near(bounds.min.z,-d.depth/2);
   assert.ok(object.children.length<=(kind.includes('chair')?3:7));let triangles=0;
   object.traverse(n=>{assert.ok(!n.isLight);assert.ok(!n.userData.televisionScreen);if(n.geometry)triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;for(const value of Object.values(n.material||{}))if(value?.isTexture){assert.equal(kind,'waterfall_marble_island');assert.equal(value.name,'local_fine_gray_marble');assert.equal(value.image.width,128);assert.equal(value.image.height,128);assert.equal(value.generateMipmaps,true)}});
   assert.ok(triangles<5000);assert.equal(object.userData.softFurniture.front,kind.startsWith('waterfall_')?'+z':'-z');
  }finally{disposeTree(object)}
 }
});

test('chairs have continuous curved bucket upholstery, rounded seats, open fronts and smooth closed seams',()=>{
 for(const kind of ['lounge_armchair','upholstered_chair']){
  const object=createSoftFurniture(THREE,kind),shell=object.children.find(n=>n.name==='curved_upholstered_shell'),seat=object.children.find(n=>n.name==='padded_seat');
  try{
   assert.ok(shell.geometry.isBufferGeometry);assert.ok(!shell.geometry.isBoxGeometry);assert.equal(shell.material.isMeshPhysicalMaterial,true);assert.ok(shell.material.sheen>0);assert.equal(shell.material,seat.material);
   const normals=shell.geometry.attributes.normal;let curved=0;for(let i=0;i<normals.count;i++){const x=normals.getX(i),y=normals.getY(i),z=normals.getZ(i);near(Math.hypot(x,y,z),1);if(Math.abs(x)>.15&&Math.abs(z)>.15)curved++}assert.ok(curved>100);
   for(let ring=0;ring<33;ring++)for(const axis of ['X','Y','Z'])near(normals['get'+axis](ring*17),normals['get'+axis](ring*17+16));
   object.updateMatrixWorld(true);const ray=new THREE.Raycaster(new THREE.Vector3(0,.64,-1),new THREE.Vector3(0,0,1)),hits=ray.intersectObject(object,true);assert.ok(hits.length);assert.ok(hits[0].distance>1.1,'open seat entrance leads to a curved back, not a closed box');
  }finally{disposeTree(object)}
 }
});

test('nonuniform size edits preserve local dimensions and floor under arbitrary room transforms and furniture yaw',()=>{
 for(const [kind,d] of Object.entries(SOFT_FURNITURE)){
  const object=createSoftFurniture(THREE,kind),parent=new THREE.Group();parent.position.set(9,0,-7);parent.rotation.y=.6;parent.add(object);object.position.set(2,.12,-3);object.rotation.y=-37*Math.PI/180;object.scale.set(1.7,.8,1.2);
  try{const shape=objectFootprint(object);near(shape.width,d.width*1.7);near(shape.depth,d.depth*1.2);near(shape.top-shape.bottom,d.height*.8);near(shape.rotation,-37);near(shape.bottom,.12)}finally{disposeTree(object)}
 }
});

test('live color changes tint only upholstery or island cabinetry, keep fixed tops and feet, and release retained resources once',()=>{
 for(const kind of Object.keys(SOFT_FURNITURE)){
  const object=createSoftFurniture(THREE,kind),baseline=createSoftFurniture(THREE,kind),colors=new Map();object.traverse(n=>{if(n.material)colors.set(n.name,n.material.color.getHexString())});
  try{
   tintFurniture(object,'#607d91',true);tintFurniture(object,'#284653');
   object.traverse(n=>{if(!n.isMesh)return;const fixed=n.material.name.startsWith('metal_')||n.material.userData.furnitureFinish===false;assert.equal(n.material.color.getHexString(),fixed?colors.get(n.name):'284653');if(n.material.sheen>0)assert.equal(n.material.sheenColor.getHexString(),'284653')});
   baseline.traverse(n=>{if(n.material)assert.equal(n.material.color.getHexString(),colors.get(n.name))});
   const resources=new Set(),counts=new Map();object.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const resource of resources){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1))}disposeTree(object);for(const count of counts.values())assert.equal(count,1);
  }finally{disposeTree(baseline)}
 }
});
