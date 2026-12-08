import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {MEDIA_WALL,createMediaWall} from '../home3d/media-wall.mjs';

globalThis.HomeLayout=Layout;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-media-wall-'));
for(const name of ['objects','model-placement']){
 const file=path.resolve('home3d',name+'.mjs');
 const source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>{
   const target=spec==='./objects.mjs'?path.join(dir,'objects.mjs'):spec.startsWith('/vendor/')?path.resolve('.'+spec):spec.startsWith('.')?path.resolve(path.dirname(file),spec):null;
   return a+(target?pathToFileURL(target).href:spec)+b;
 });fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint,placementOnFurniture}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function room(extra={}){return {id:'synthetic-media-room',name:'示例空间',x:0,z:0,height:2.7,rotation:0,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[{id:'media-wall',appearance:{type:'tvstand',style:'media_wall',material:'default'},x:0,z:0,rotation:0,scale:1,...extra}]}};}
function stone(group){let found;group.traverse(n=>{if(n.name==='stone_panel')found=n});assert.ok(found);return found;}

test('media wall has exact bounds, grounded low console, merged ribs and no invented television or lights',()=>{
 const group=createMediaWall(THREE);
 try{
   const bounds=new THREE.Box3().setFromObject(group),size=bounds.getSize(new THREE.Vector3());near(size.x,MEDIA_WALL.width);near(size.y,MEDIA_WALL.height);near(size.z,MEDIA_WALL.depth);near(bounds.min.y,0);
   const toe=new THREE.Box3().setFromObject(group.getObjectByName('console_toe_kick'));near(toe.min.y,0);near(toe.max.y,.05);
   const cabinet=new THREE.Box3().setFromObject(group.getObjectByName('floor_console'));assert.ok(cabinet.min.y<.051);assert.ok(cabinet.max.y<.34);
   assert.equal(group.getObjectByName('floating_console'),undefined);
   assert.equal(group.children.filter(n=>n.name==='wood_slats').length,1);assert.ok(group.children.length<=26);assert.equal(group.userData.mediaWall.televisionIncluded,false);
   group.traverse(n=>{assert.ok(!n.isLight);assert.ok(!n.userData.televisionDisplay);if(n.material){assert.ok(!n.material.map);assert.equal(n.material.emissive?.getHex()||0,0)}});
   near(MEDIA_WALL.panelFrontZ-MEDIA_WALL.screenBackZ,.02);near(MEDIA_WALL.consoleTop,.34);
 }finally{disposeTree(group)}
});

test('actual furnishing preserves arbitrary yaw and independent dimensions without treating wall top as television support',()=>{
 const group=furnishingObject(room({rotation:37,scale:1.1,axisScale:{x:1.2,y:.8,z:1.4}})),object=group.children[0];
 try{
   const shape=objectFootprint(object);near(shape.width,3.8*1.1*1.2);near(shape.depth,.42*1.1*1.4);near(shape.top-shape.bottom,2.5*1.1*.8);near(shape.rotation,-37);near(shape.bottom,.12);assert.equal(object.userData.model,'media_wall');
   const result=placementOnFurniture({placement:{entityId:'media_player.synthetic_wall',roomId:'synthetic-media-room',appearance:{model:'media_player'},x:0,z:0,y:1.5},entity:{entity_id:'media_player.synthetic_wall'},room:room(),support:{...shape,id:object.userData.id,model:'media_wall',roomId:'synthetic-media-room'},obstacles:[]});assert.equal(result,null);
 }finally{disposeTree(group)}
});

test('upholstery-style color edits affect cabinetry and wood while retaining stone minerals and metallic trim',()=>{
 const group=furnishingObject(room({color:'#617482'})),object=group.children[0],panel=stone(group),base=panel.material.color.getHexString();
 const metalColors=new Map();group.traverse(n=>{if(n.material?.name.startsWith('metal_'))metalColors.set(n.material.name,n.material.color.getHexString())});
 try{
   assert.equal(base,'a1a3a4');assert.equal(panel.material.userData.furnitureFinish,false);assert.equal(panel.material.userData.mediaWallStone,true);
   for(const color of ['#617482','#28485f']){
     tintFurniture(object,color);group.traverse(n=>{if(!n.isMesh)return;if(n.material.name.startsWith('wood_'))assert.equal(n.material.color.getHexString(),color.slice(1));if(n.material.name.startsWith('metal_'))assert.equal(n.material.color.getHexString(),metalColors.get(n.material.name))});
     assert.equal(panel.material.color.getHexString(),base);const shader={vertexShader:THREE.ShaderLib.physical.vertexShader,fragmentShader:THREE.ShaderLib.physical.fragmentShader};panel.material.onBeforeCompile(shader);assert.match(shader.fragmentShader,/h3StoneNoise/);assert.match(shader.fragmentShader,/vH3Stone\.xz/);
   }
   near(panel.rotation.x,Math.PI/2);
 }finally{disposeTree(group)}
});

test('every retained geometry and material, including tinted clones and shared doors, is released exactly once',()=>{
 const group=furnishingObject(room({color:'#617482'})),resources=new Set(),counts=new Map();
 group.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});
 for(const resource of resources){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1))}
 disposeTree(group);for(const count of counts.values())assert.equal(count,1);
});


test('stone surrounds a recessed bronze niche above lower flutes, with ribs on the left only',()=>{
 const group=createMediaWall(THREE);
 try{
   const bounds=name=>new THREE.Box3().setFromObject(group.getObjectByName(name));
   const panel=bounds('stone_panel'),left=bounds('stone_frame_left'),right=bounds('stone_frame_right');
   const shelf=bounds('niche_bronze_shelf'),ceiling=bounds('niche_bronze_ceiling'),back=bounds('niche_bronze_back');
   near(panel.min.z,MEDIA_WALL.panelFrontZ);near(panel.min.y,.99);
   // A 2.25 m independent TV must fit after the wall is resized to 3.35 m.
   const scale=3.35/MEDIA_WALL.width,tvCenter=MEDIA_WALL.screenCenterX*scale;
   assert.ok(panel.min.x*scale<tvCenter-1.125);assert.ok(panel.max.x*scale>tvCenter+1.125);
   near(panel.getCenter(new THREE.Vector3()).x,MEDIA_WALL.screenCenterX);
   near(shelf.getCenter(new THREE.Vector3()).x,MEDIA_WALL.screenCenterX);near(shelf.getSize(new THREE.Vector3()).x,2.6);
   near(left.getSize(new THREE.Vector3()).x,.35);near(right.getSize(new THREE.Vector3()).x,.35);
   assert.ok(back.min.z-panel.min.z>.09);
   assert.ok(shelf.max.y<ceiling.min.y);assert.ok(left.min.x>shelf.max.x-.001);assert.ok(right.max.x<shelf.min.x+.001);
   group.updateMatrixWorld(true);
   const ray=new THREE.Raycaster(new THREE.Vector3(MEDIA_WALL.screenCenterX,.86,-1),new THREE.Vector3(0,0,1));
   assert.equal(ray.intersectObjects(group.children)[0].object.name,'niche_bronze_back');
   const flutes=bounds('lower_vertical_flutes');near(flutes.getCenter(new THREE.Vector3()).x,MEDIA_WALL.screenCenterX);near(flutes.getSize(new THREE.Vector3()).x,2.578);near(flutes.min.y,.347);assert.ok(flutes.max.y<shelf.min.y);
   const ribs=bounds('wood_slats');assert.ok(ribs.min.x>left.max.x);
   near(bounds('console_top').max.y,MEDIA_WALL.consoleTop);
   assert.equal(group.children.filter(n=>n.name==='niche_brass_divider').length,2);
   assert.equal(group.children.filter(n=>n.name==='console_door').length,4);
 }finally{disposeTree(group)}
});
