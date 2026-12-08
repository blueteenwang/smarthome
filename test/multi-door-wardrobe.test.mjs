import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as T from '../vendor/three/three.module.min.js';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {PHOTO_FURNITURE,createPhotoFurniture} from '../home3d/photo-furnishings.mjs';
import {createDrawerWardrobe} from '../home3d/quiet-bedroom-details.mjs';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-multi-door-'));
for(const file of ['objects']){const origin=new URL('../home3d/'+file+'.mjs',import.meta.url),code=fs.readFileSync(origin,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_,a,s,b)=>a+(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url):new URL(s,origin)).href+b);fs.writeFileSync(path.join(tmp,file+'.mjs'),code);}
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(tmp,'objects.mjs')));globalThis.HomeLayout=G;
test.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function room(){return G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[{id:'synthetic_cabinet',appearance:{type:'wardrobe',style:'multi_door',material:'default'},color:'#d8dfeb',x:.2,z:-.4,rotation:180,axisScale:{x:1.2,y:.9,z:1.1}}]}}]}).rooms[0];}
test('multi-door wardrobe is a reversible style of the same editable wardrobe type with metre dimensions',()=>{
 const styles=A.catalog('furniture').find(r=>r.id==='wardrobe').styles;assert.equal(styles.filter(s=>s.id==='multi_door').length,1);assert.ok(styles.find(s=>s.id==='multi_door').label);assert.deepEqual(A.normalizeFurniture({model:'multi_door_wardrobe'}),{type:'wardrobe',style:'multi_door',material:'default'});assert.equal(A.furnitureModel({appearance:{type:'wardrobe',style:'multi_door'}}),'multi_door_wardrobe');assert.deepEqual(PHOTO_FURNITURE.multi_door_wardrobe,[2.1,2.6,.6]);const layout=G.validate({...G.empty(),rooms:[room()]});assert.deepEqual(G.validate(A.toLegacyLayout(layout)),layout);assert.equal(A.furnitureModel({appearance:{type:'wardrobe'}}),'wardrobe');assert.equal(A.furnitureModel({appearance:{type:'wardrobe',style:'flat_drawers'}}),'flat_drawer_wardrobe');
});
test('five narrow handleless doors include exactly two lower drawers confined to the negative-X end bay',()=>{
 const root=createPhotoFurniture(T,'multi_door_wardrobe');try{root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3());[size.x,size.y,size.z].forEach((v,i)=>near(v,PHOTO_FURNITURE.multi_door_wardrobe[i]));near(b.min.y,0);near(b.min.x,-1.05);near(b.max.z,.3);const fronts=root.getObjectByName('five_doors_with_two_end_bay_drawers');assert.equal(fronts.count,7);assert.deepEqual(fronts.userData.doorInstances,[0,1,2,3,4]);assert.deepEqual(fronts.userData.drawerInstances,[5,6]);const parts=Array.from({length:fronts.count},(_,i)=>{const m=new T.Matrix4();fronts.getMatrixAt(i,m);return new T.Box3().setFromBufferAttribute(fronts.geometry.attributes.position).applyMatrix4(m);});for(const i of fronts.userData.drawerInstances){assert.ok(parts[i].max.x<-.6);near(parts[i].min.x,parts[0].min.x);near(parts[i].max.x,parts[0].max.x);assert.ok(parts[i].max.y<.65);}for(const i of[1,2,3,4]){near(parts[i].min.y,.03);near(parts[i].max.y,2.59);assert.ok(parts[i].min.x>parts[0].max.x);}const underlay=root.getObjectByName('recessed_multi_door_backing');assert.equal(underlay.material.userData.furnitureFinish,false);const hit=new T.Raycaster(new T.Vector3(-.63,1.8,1),new T.Vector3(0,0,-1)).intersectObject(root,true)[0];assert.equal(hit.object.name,'recessed_multi_door_backing');near(hit.point.z,.29);assert.equal(root.getObjectsByProperty('type','Group').find(n=>n.userData.multiDoorWardrobe)?.userData.multiDoorWardrobe.drawerEnd,'-x');
 }finally{disposeTree(root)}
});
test('the actual renderer applies position, rotation, dimensions and cabinet tint while preserving reveal colour',()=>{
 const r=room(),root=furnishingObject(r);try{root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3());near(size.x,2.1*1.2);near(size.y,2.6*.9);near(size.z,.6*1.1);near(b.getCenter(new T.Vector3()).x,.2);near(b.getCenter(new T.Vector3()).z,-.4);let tinted=0,fixed=0;root.traverse(n=>{for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[]){if(m.userData.furnitureFinish){assert.equal(m.color.getHexString(),'d8dfeb');tinted++;}if(m.name==='fixed_multi_door_reveals'){assert.equal(m.color.getHexString(),'b9b9b1');fixed++;}}});assert.ok(tinted>=2);assert.equal(fixed,1);
 }finally{disposeTree(root)}
});
test('new style stays static and texture-free within three draws while the previous two-door full-width drawer style remains intact',()=>{
 const root=createPhotoFurniture(T,'multi_door_wardrobe'),old=createDrawerWardrobe(T);try{let draws=0,triangles=0;root.traverse(n=>{assert.ok(!n.isLight);assert.equal(n.onBeforeRender,T.Object3D.prototype.onBeforeRender);if(n.isMesh){draws++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3*(n.count||1);}for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])for(const value of Object.values(m))assert.ok(!value?.isTexture);});assert.equal(draws,3);assert.equal(triangles,108);const faces=old.getObjectByName('two_doors_and_two_lower_drawers');assert.equal(faces.count,4);assert.deepEqual(faces.userData.doorInstances,[0,1]);assert.deepEqual(faces.userData.drawerInstances,[2,3]);assert.deepEqual(old.userData.drawerWardrobe,{width:1.2,height:2.6,depth:.6,front:'+z',procedural:true,handles:false,mirrors:false});
 }finally{disposeTree(root);disposeTree(old)}
});
