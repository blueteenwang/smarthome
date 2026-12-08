import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import Appearance from '../home-appearance-model.js';
import {createMediaWall} from '../home3d/media-wall.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-stone-media-wall-'));
const file=path.resolve('home3d/objects.mjs');
fs.writeFileSync(path.join(dir,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+b));
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));

test('pure stone wall is an editable TV cabinet style and supports the rendering alias',()=>{
 const appearance={type:'tvstand',style:'stone_wall',material:'default'};
 assert.deepEqual(Appearance.normalizeFurniture({model:'stone_media_wall'}),appearance);
 assert.equal(Appearance.furnitureModel({appearance}),'stone_media_wall');
 assert.equal(Appearance.furnitureModel({appearance:Appearance.updateFurniture(appearance,'style','media_wall')}),'media_wall');
 assert.ok(Appearance.catalog('furniture').find(r=>r.id==='tvstand').styles.some(s=>s.id==='stone_wall'&&s.label==='纯石材电视墙'));
 assert.ok(Layout.furnitureCatalog.some(r=>r.id==='stone_media_wall'));
});

test('full stone variant has exact outer bounds and centered full-width slab with a recessed 3.1m niche',()=>{
 const root=createMediaWall(THREE,{fullStone:true});
 try{
  const b=n=>new THREE.Box3().setFromObject(root.getObjectByName(n)),size=new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());near(size.x,3.8);near(size.y,2.5);near(size.z,.42);
  const slab=b('stone_panel');near(slab.getSize(new THREE.Vector3()).x,3.8);near(slab.getCenter(new THREE.Vector3()).x,0);
  for(const name of ['niche_bronze_back','niche_bronze_ceiling','niche_bronze_shelf','lower_flute_backing','lower_vertical_flutes']){const box=b(name);near(box.getCenter(new THREE.Vector3()).x,0);near(box.getSize(new THREE.Vector3()).x,name==='lower_vertical_flutes'?3.058:3.1)}
  for(const name of ['stone_frame_left','stone_frame_right'])near(b(name).getSize(new THREE.Vector3()).x,.35);
  assert.ok(!root.getObjectByName('wood_slats'));assert.ok(!root.getObjectByName('left_brass_divider'));assert.equal(root.userData.mediaWall.screenCenterX,0);assert.equal(root.userData.mediaWall.televisionIncluded,false);
  root.updateMatrixWorld(true);const ray=new THREE.Raycaster(new THREE.Vector3(0,.86,-1),new THREE.Vector3(0,0,1));assert.equal(ray.intersectObjects(root.children)[0].object.name,'niche_bronze_back');
  root.traverse(n=>{assert.ok(!n.isLight);assert.ok(!n.userData.televisionDisplay);if(n.material)for(const v of Object.values(n.material))assert.ok(!v?.isTexture)});
 }finally{disposeTree(root)}
});

test('pure-stone furnishing keeps independent scale, yaw, slab finish and one-time resource release',()=>{
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=Layout;
 const room={id:'synthetic-pure-stone',x:0,z:0,rotation:0,height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[{id:'stone-wall',appearance:{type:'tvstand',style:'stone_wall',material:'default'},x:1,z:1,rotation:90,axisScale:{x:3/3.8,y:1,z:1}}]}};
 let root;
 try{
  root=furnishingObject(room);const object=root.children[0];root.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(object),size=bounds.getSize(new THREE.Vector3());near(size.x,.42);near(size.z,3);near(size.y,2.5);near(bounds.min.y,.12);assert.equal(object.userData.mediaWall.fullStone,true);
  const panel=object.getObjectByName('stone_panel');tintFurniture(object,'#33596b',true);assert.equal(panel.material.color.getHexString(),'a1a3a4');assert.equal(panel.material.userData.mediaWallStone,true);assert.equal(panel.material.userData.furnitureFinish,false);
  const resources=new Set(),counts=new Map();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const r of resources){counts.set(r,0);r.addEventListener('dispose',()=>counts.set(r,counts.get(r)+1))}disposeTree(root);root=null;for(const count of counts.values())assert.equal(count,1);
 }finally{if(root)disposeTree(root);globalThis.HomeLayout=previous}
});
