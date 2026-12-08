import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {MEDIA_WALL,createMediaWall,syncMediaWallLight} from '../home3d/media-wall.mjs';
const entity=(domain='light',state='on',extra={})=>({entity_id:domain+'.synthetic_tv_circuit',state,attributes:{brightness:128},stateObservation:{status:'fresh',confirmedAt:1000},...extra});
const dispose=root=>{const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const r of resources)r.dispose()};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);

test('both media-wall modes have exactly one unlit strip above the flutes, within unchanged furniture bounds',()=>{
 for(const fullStone of [false,true]){const root=createMediaWall(THREE,{fullStone});try{
  const strip=root.getObjectByName('flute_top_light_strip'),ribs=root.getObjectByName('lower_vertical_flutes'),sill=root.getObjectByName('stone_niche_sill');assert.ok(strip);assert.equal(root.children.filter(n=>n.name==='flute_top_light_strip').length,1);
  const b=new THREE.Box3().setFromObject(root),size=b.getSize(new THREE.Vector3());near(size.x,MEDIA_WALL.width);near(size.y,MEDIA_WALL.height);near(size.z,MEDIA_WALL.depth);
  const sb=new THREE.Box3().setFromObject(strip),rb=new THREE.Box3().setFromObject(ribs),stone=new THREE.Box3().setFromObject(sill);assert.ok(sb.min.y>rb.max.y);assert.ok(sb.max.y<stone.min.y);assert.ok(sb.min.x>=rb.min.x-.03&&sb.max.x<=rb.max.x+.03);
  root.traverse(n=>{assert.ok(!n.isLight);if(n.material)assert.equal(n.material.emissive.getHex()*n.material.emissiveIntensity,0)});assert.equal(root.getObjectByName('niche_bronze_back').material.userData.mediaWallLightRole,undefined);
 }finally{dispose(root)}}
});

test('real light and explicitly allowed native switch drive the same strip and wood reflection while brass niche stays unlit',()=>{
 const root=createMediaWall(THREE);try{
  const strip=root.getObjectByName('flute_top_light_strip').material,flutes=root.getObjectByName('lower_vertical_flutes').material,back=root.getObjectByName('lower_flute_backing').material,niche=root.getObjectByName('niche_bronze_back').material;
  for(const domain of ['light','switch']){const d=entity(domain),before=structuredClone(d);syncMediaWallLight(root,d,{now:1000,allowMappedSwitch:true});assert.ok(strip.emissiveIntensity>0);assert.ok(flutes.emissiveIntensity>back.emissiveIntensity);assert.ok(back.emissiveIntensity>0);assert.equal(niche.emissive.getHex(),0);assert.deepEqual(d,before);
   for(const patch of [{state:'off'},{state:'unknown'},{state:'unavailable'},{available:false},{stateObservation:{status:'stale',confirmedAt:1000}},{attributes:{friendly_name:'合成指示灯'}}]){syncMediaWallLight(root,{...d,...patch},{now:1000,allowMappedSwitch:true});assert.equal(strip.emissiveIntensity,0);assert.equal(flutes.emissiveIntensity,0)}
  }
  syncMediaWallLight(root,entity('switch'),{now:1000});assert.equal(strip.emissiveIntensity,0);syncMediaWallLight(root,entity(),{now:61001});near(strip.emissiveIntensity,.9*128/255);
  syncMediaWallLight(root,entity(),{now:1000});const first=strip.emissiveIntensity;syncMediaWallLight(root,entity(),{now:1000});near(strip.emissiveIntensity,first);
  syncMediaWallLight(root,null,{now:1000});assert.equal(strip.emissiveIntensity,0);
 }finally{dispose(root)}
});

test('cloned furniture materials keep light roles and every retained resource is released once',()=>{
 const root=createMediaWall(THREE,{fullStone:true}),copies=new Map();root.traverse(n=>{if(n.material){if(!copies.has(n.material))copies.set(n.material,n.material.clone());n.material=copies.get(n.material)}});for(const original of copies.keys())original.dispose();
 syncMediaWallLight(root,entity('switch'),{now:1000,allowMappedSwitch:true});assert.ok(root.getObjectByName('flute_top_light_strip').material.emissiveIntensity>0);
 const counts=new Map();root.traverse(n=>{for(const r of [n.geometry,n.material])if(r&&!counts.has(r)){counts.set(r,0);r.addEventListener('dispose',()=>counts.set(r,counts.get(r)+1))}});dispose(root);for(const count of counts.values())assert.equal(count,1);
});
