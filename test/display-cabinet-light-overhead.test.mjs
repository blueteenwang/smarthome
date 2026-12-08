import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import Appearance from '../home-appearance-model.js';
import Layout from '../home-layout-model.js';
import {createDisplayCabinet,syncDisplayCabinetLight} from '../home3d/display-cabinet.mjs';
import {createStackedWasher,STACKED_WASHER_OVERHEAD} from '../home3d/laundry-furnishings.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const light=(state='on',at=1000)=>({entity_id:'light.synthetic_showcase',state,attributes:{brightness:128,color_temp_kelvin:3000},stateObservation:{confirmedAt:at}});
function dispose(root){const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])resources.add(m)});for(const r of resources)r.dispose()}

test('cabinet has two vertical and four shelf strips driven only by a fresh independent light entity',()=>{
 const root=createDisplayCabinet(THREE,{now:1000});
 try{
  assert.equal(root.children.filter(n=>n.name==='vertical_interior_light_strip').length,2);assert.equal(root.children.filter(n=>n.name==='shelf_underside_light_strip').length,4);
  const topStrip=root.children.filter(n=>n.name==='shelf_underside_light_strip').sort((a,b)=>b.position.y-a.position.y)[0];near(topStrip.position.y,2.388);
  const strip=root.getObjectByName('vertical_interior_light_strip').material,shelf=root.getObjectByName('interior_shelf').material;near(strip.emissiveIntensity,0);near(shelf.emissiveIntensity,0);
  syncDisplayCabinetLight(root,light(),{now:1100});near(strip.emissiveIntensity,.9*128/255);near(shelf.emissiveIntensity,.9*128/255*.16);assert.ok(strip.emissive.r>strip.emissive.b);
  assert.equal(syncDisplayCabinetLight(root,light(),{now:1100}),false);
  for(const entity of [undefined,light('off'),light('unknown'),{...light(),entity_id:'cover.synthetic'},{...light(),available:false},{...light(),stateObservation:{confirmedAt:1000,status:'stale'}},{...light(),attributes:{friendly_name:'合成指示灯'}}]){syncDisplayCabinetLight(root,entity,{now:1100});near(strip.emissiveIntensity,0);near(shelf.emissiveIntensity,0)}
  syncDisplayCabinetLight(root,light(),{now:62000});near(strip.emissiveIntensity,.9*128/255);
  for(const entity of [light('on',2000),{...light(),stateObservation:undefined}]){syncDisplayCabinetLight(root,entity,{now:1100});near(strip.emissiveIntensity,.9*128/255);}
  const b=new THREE.Box3().setFromObject(root),s=b.getSize(new THREE.Vector3());near(s.x,.85);near(s.y,2.5);near(s.z,.38);root.traverse(n=>assert.ok(!n.isLight));
 }finally{dispose(root)}
});

test('light synchronization reaches current cloned materials and leaves frame color and fixed glass transparency unchanged',()=>{
 const root=createDisplayCabinet(THREE,{now:1000}),copies=new Map(),originals=new Set();
 try{
  root.traverse(n=>{if(!n.material)return;originals.add(n.material);if(!copies.has(n.material))copies.set(n.material,n.material.clone());n.material=copies.get(n.material)});
  const glass=root.getObjectByName('smoked_glass_door').material,frame=root.getObjectByName('cabinet_side').material;frame.color.set('#778899');syncDisplayCabinetLight(root,light(),{now:1100});
  assert.equal(frame.color.getHexString(),'778899');assert.equal(frame.emissive.getHex(),0);assert.equal(glass.emissive.getHex(),0);assert.equal(glass.depthWrite,false);near(glass.opacity,.48);assert.ok(root.getObjectByName('vertical_interior_light_strip').material.emissiveIntensity>0);
  syncDisplayCabinetLight(root,undefined,{now:1100});near(root.getObjectByName('vertical_interior_light_strip').material.emissiveIntensity,0);
 }finally{for(const m of originals)m.dispose();dispose(root)}
});

test('only explicitly mapped fresh switches can drive cabinet light without changing their native identity or data',()=>{
 const source={entity_id:'switch.synthetic_cabinet_lamp',state:'on',attributes:{brightness:12},stateObservation:{confirmedAt:1000}},before=JSON.stringify(source);
 const root=createDisplayCabinet(THREE,{now:1000}),strip=root.getObjectByName('vertical_interior_light_strip').material;
 try{
  syncDisplayCabinetLight(root,source,{now:1100});near(strip.emissiveIntensity,0);
  syncDisplayCabinetLight(root,source,{now:1100,allowMappedSwitch:false});near(strip.emissiveIntensity,0);
  syncDisplayCabinetLight(root,source,{now:1100,allowMappedSwitch:true});near(strip.emissiveIntensity,.9);assert.ok(strip.emissive.r>strip.emissive.b);assert.equal(JSON.stringify(source),before);
  for(const entity of [{...source,state:'off'},{...source,state:'unknown'},{...source,state:'unavailable'},{...source,available:false},{...source,stateObservation:{confirmedAt:1000,status:'stale'}},{...source,attributes:{friendly_name:'合成指示灯'}},{...source,entity_id:'sensor.synthetic'}]){syncDisplayCabinetLight(root,entity,{now:1100,allowMappedSwitch:true});near(strip.emissiveIntensity,0)}
  syncDisplayCabinetLight(root,source,{now:62000,allowMappedSwitch:true});near(strip.emissiveIntensity,.9);
  syncDisplayCabinetLight(root,source,{now:1100,allowMappedSwitch:'true'});near(strip.emissiveIntensity,0);assert.equal(JSON.stringify(source),before);
 }finally{dispose(root)}
});

test('stacked-overhead variant adds white handleless double doors at 1.92–2.55m while legacy stack remains unchanged',()=>{
 const root=createStackedWasher(THREE,{overhead:true}),old=createStackedWasher(THREE);
 try{
  const bounds=new THREE.Box3().setFromObject(root),size=bounds.getSize(new THREE.Vector3());near(size.x,.65);near(size.z,.68);near(size.y,2.55);near(bounds.min.y,0);assert.equal(STACKED_WASHER_OVERHEAD.height,2.55);
  const cabinet=new THREE.Box3().setFromObject(root.getObjectByName('washer_upper_cabinet_case'));near(cabinet.min.y,1.92);near(cabinet.max.y,2.55);assert.equal(root.children.filter(n=>n.name==='washer_upper_handleless_door').length,2);
  const dryer=new THREE.Box3().setFromObject(root.getObjectByName('dryer_body'));assert.ok(cabinet.min.y-dryer.max.y>=.09999);assert.equal(root.userData.laundryFurniture.kind,'stacked_washer_overhead');
  near(new THREE.Box3().setFromObject(old).max.y,1.82);assert.ok(!old.getObjectByName('washer_upper_cabinet_case'));assert.equal(old.userData.laundryFurniture.kind,'stacked_washer');
  const a={type:'washer',style:'stacked_overhead',material:'default'};assert.deepEqual(Appearance.normalizeFurniture({model:'stacked_washer_overhead'}),a);assert.equal(Appearance.furnitureModel({appearance:a}),'stacked_washer_overhead');assert.ok(Layout.furnitureCatalog.some(r=>r.id==='stacked_washer_overhead'));
 }finally{dispose(root);dispose(old)}
});
