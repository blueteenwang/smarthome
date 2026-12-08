import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {STACKED_WASHER,LAUNDRY_CABINET,createStackedWasher,createLaundryCabinet} from '../home3d/laundry-furnishings.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-laundry-'));
const file=path.resolve('home3d/objects.mjs');
fs.writeFileSync(path.join(dir,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+b));
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const cases=[['stacked_washer',createStackedWasher,STACKED_WASHER],['laundry_cabinet',createLaundryCabinet,LAUNDRY_CABINET]];

for(const [name,create,size] of cases) {
 test(`${name} has exact editable metre dimensions, front +Z, lightweight local geometry and fixed details`,()=>{
  const model=create(THREE);
  try {
   const bounds=new THREE.Box3().setFromObject(model),actual=bounds.getSize(new THREE.Vector3());near(actual.x,size.width);near(actual.y,size.height);near(actual.z,size.depth);near(bounds.min.y,0);assert.equal(model.userData.laundryFurniture.front,'+z');
   let triangles=0;model.traverse(n=>{assert.ok(!n.isLight);if(n.isMesh)triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;for(const value of Object.values(n.material||{}))assert.ok(!value?.isTexture)});assert.ok(triangles<12000);assert.ok(model.children.length<40);
   const fixed=new Map();model.traverse(n=>{if(n.material?.userData.furnitureFinish===false)fixed.set(n.name,n.material.color.getHexString())});
   tintFurniture(model,'#718899',true);model.traverse(n=>{if(!n.material)return;assert.equal(n.material.color.getHexString(),fixed.get(n.name)||'718899')});
  } finally {disposeTree(model)}
 });
}

test('washer and dryer have separate front-load doors and the sink cabinet has open niche, basin and upper cupboards',()=>{
 const stack=createStackedWasher(THREE),cabinet=createLaundryCabinet(THREE);
 try{
  assert.ok(stack.getObjectByName('dryer_body').position.y>stack.getObjectByName('washer_body').position.y);for(const kind of ['washer','dryer']){assert.ok(stack.getObjectByName(`${kind}_door_rim`).position.z>0);assert.ok(stack.getObjectByName(`${kind}_control_display`))}
  assert.ok(cabinet.getObjectByName('curved_faucet'));assert.ok(cabinet.getObjectByName('basin_bottom').position.y<cabinet.getObjectByName('counter_front').position.y);
  assert.equal(cabinet.children.filter(n=>n.name==='upper_handleless_door').length,2);assert.ok(cabinet.getObjectByName('upper_cupboard_case').position.y>2);
  assert.equal(cabinet.children.filter(n=>n.name==='full_height_side_panel').length,2);
  const cupboard=cabinet.getObjectByName('right_full_height_cupboard'),cupboardBounds=new THREE.Box3().setFromObject(cupboard);assert.equal(cupboard.geometry.parameters.height,2.6);assert.equal(cabinet.userData.laundryFurniture.sideCupboard,true);
  for(const name of ['basin_bottom','curved_faucet'])assert.ok(new THREE.Box3().setFromObject(cabinet.getObjectByName(name)).max.x<cupboardBounds.min.x);
 }finally{disposeTree(stack);disposeTree(cabinet)}
});

test('manual laundry furniture keeps metadata, floor anchor, independent dimensions and rotation in translated rooms',()=>{
 const previous=globalThis.HomeLayout;
 globalThis.HomeLayout={roomKind:()=> 'none',furnishingZone:()=>({x:7,z:-4,width:5,depth:5}),furnitureCatalog:[]};
 try {
  for(const [model,,size] of cases){
   const furnishing=furnishingObject({id:'synthetic-balcony',height:3,points:[{x:4,z:-7},{x:10,z:-7},{x:10,z:-1},{x:4,z:-1}],decor:{kind:'none',items:[{id:'laundry',model,x:7,z:-4,rotation:90,axisScale:{x:1.2,y:.9,z:1.1}}]}});
   try{const child=furnishing.children[0],bounds=new THREE.Box3().setFromObject(child),actual=bounds.getSize(new THREE.Vector3());assert.equal(child.userData.laundryFurniture.kind,model);near(actual.x,size.depth*1.1);near(actual.z,size.width*1.2);near(actual.y,size.height*.9);near(bounds.min.y,.12);near(child.position.x,7);near(child.position.z,-4);near(child.rotation.y,-Math.PI/2)}finally{disposeTree(furnishing)}
  }
 }finally{globalThis.HomeLayout=previous}
});
