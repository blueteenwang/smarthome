import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {createPhotoFurniture,PHOTO_FURNITURE} from '../home3d/photo-furnishings.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const variants=[['bookcase','study_wall','study_wall_bookcase'],['desk','window_console','window_console_desk'],['chair','study_frame','study_frame_chair']];
function dispose(root){const gs=new Set(),ms=new Set(),ts=new Set();root.traverse(n=>{if(n.geometry)gs.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[]){ms.add(m);for(const t of Object.values(m))if(t?.isTexture)ts.add(t);}});ts.forEach(x=>x.dispose());ms.forEach(x=>x.dispose());gs.forEach(x=>x.dispose());}
const hit=(root,p,d)=>new T.Raycaster(new T.Vector3(...p),new T.Vector3(...d)).intersectObject(root,true)[0];
test('study modules are styles of the same editable types and retain defaults plus canonical/legacy roundtrips',()=>{
 for(const[type,style,model]of variants){const appearance={type,style,material:'default'};assert.equal(A.furnitureModel({appearance}),model);assert.deepEqual(A.normalizeFurniture({model}),appearance);assert.ok(A.catalog('furniture').find(r=>r.id===type).styles.some(s=>s.id===style));assert.equal(A.furnitureModel({appearance:{type}}),type);
 const layout=G.validate({...G.empty(),rooms:[{id:'synthetic_study',name:'Synthetic study',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],decor:{kind:'none',items:[{id:'synthetic_module',appearance,x:0,z:0,rotation:-90,color:'#ecebe4',axisScale:{x:.9,y:1,z:1.1}}]}}]});assert.deepEqual(G.validate(A.toLegacyLayout(layout)),layout);}
});
test('study wall has real smoke-glass upper doors, white lower doors and a recessed open stone-backed shelf with fixed books',()=>{
 const root=createPhotoFurniture(T,'study_wall_bookcase');try{root.updateMatrixWorld(true);assert.equal(root.userData.studyWall.front,'+Z');assert.equal(root.userData.studyWall.glassSide,'-X');
 const glass=root.getObjectByName('study_smoked_upper_doors'),stone=root.getObjectByName('study_recessed_stone_back'),doors=root.getObjectByName('study_white_lower_doors');assert.equal(glass.count,2);assert.equal(glass.material.transparent,true);assert.equal(glass.material.depthWrite,false);assert.ok(glass.material.opacity<.6);assert.equal(glass.material.userData.furnitureFinish,false);assert.equal(doors.material.userData.furnitureFinish,true);assert.equal(stone.material.userData.furnitureFinish,false);
 assert.equal(hit(root,[-.93,1.90,1],[0,0,-1]).object.name,'study_smoked_upper_doors');
 const open=hit(root,[.72,1.93,1],[0,0,-1]);assert.equal(open.object.name,'study_recessed_stone_back');assert.ok(open.point.z<-.13);
 const book=hit(root,[-.30,.88,1],[0,0,-1]);assert.match(book.object.name,/study_unlabelled_book_spines_/);assert.equal(book.object.material.userData.furnitureFinish,false);assert.ok(book.point.z>.12&&book.point.z<.15);
 const globe=root.getObjectByName('study_static_globe');assert.ok(globe);assert.equal(globe.material.userData.furnitureFinish,false);assert.ok(globe.position.x>0);
 }finally{dispose(root)}
});
test('window console desk retains continuous upper drawers and an unobstructed two-seat knee envelope',()=>{
 const root=createPhotoFurniture(T,'window_console_desk');try{root.updateMatrixWorld(true);const top=root.getObjectByName('window_study_worktop');assert.equal(top.material.userData.furnitureFinish,false);assert.equal(root.getObjectsByProperty('name','window_study_white_drawer_front').length,3);near(root.userData.studyDesk.surfaceHeight,.78);
 for(const x of[-.55,0,.55]){assert.equal(hit(root,[x,.45,1],[0,0,-1]),undefined,'no pedestal or crossbar fills the knee opening');assert.equal(hit(root,[x,.68,1],[0,0,-1]).object.name,'window_study_white_drawer_front');}
 near(hit(root,[0,1,0],[0,-1,0]).point.y,.78);assert.equal(hit(root,[.93,.4,1],[0,0,-1]).object.name,'window_study_end_support');
 }finally{dispose(root)}
});
test('white study chair has a real open lower back, fixed dimensions and no attached personal clothing',()=>{
 const root=createPhotoFurniture(T,'study_frame_chair');try{root.updateMatrixWorld(true);assert.equal(root.userData.studyChair.front,'+Z');assert.equal(hit(root,[0,.60,1],[0,0,-1]),undefined);assert.equal(hit(root,[0,.80,1],[0,0,-1]).object.name,'study_white_upper_back');near(hit(root,[0,1,0],[0,-1,0]).point.y,.475);assert.ok(root.getObjectByName('study_white_open_chair_frame').isInstancedMesh);
 }finally{dispose(root)}
});
test('new study envelopes and local resources remain bounded, static and independently disposable',()=>{
 for(const[,,model]of variants){const root=createPhotoFurniture(T,model);try{root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3());[size.x,size.y,size.z].forEach((v,i)=>near(v,PHOTO_FURNITURE[model][i]));near(b.min.y,0);near(b.getCenter(new T.Vector3()).x,0);near(b.getCenter(new T.Vector3()).z,0);let meshes=0,triangles=0;const textures=new Set();root.traverse(n=>{assert.ok(!n.isLight);assert.equal(n.onBeforeRender,T.Object3D.prototype.onBeforeRender);if(n.isMesh){meshes++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3*(n.count||1);}for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])for(const v of Object.values(m))if(v?.isTexture)textures.add(v);});assert.ok(meshes<=24);assert.ok(triangles<6500);assert.equal(textures.size,model==='study_wall_bookcase'?1:0);for(const t of textures){assert.equal(t.isDataTexture,true);assert.equal(t.image.width,128);assert.equal(t.image.height,128);assert.equal(t.generateMipmaps,true);assert.equal(t.minFilter,T.LinearMipmapLinearFilter);assert.equal(t.anisotropy,2);}
 }finally{dispose(root)}}
});
