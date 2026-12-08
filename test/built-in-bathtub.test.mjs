import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {createPhotoFurniture,PHOTO_FURNITURE} from '../home3d/photo-furnishings.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function dispose(root){const g=new Set(),m=new Set(),t=new Set();root.traverse(n=>{if(n.geometry)g.add(n.geometry);for(const x of Array.isArray(n.material)?n.material:n.material?[n.material]:[]){m.add(x);for(const v of Object.values(x))if(v?.isTexture)t.add(v)}});g.forEach(x=>x.dispose());m.forEach(x=>x.dispose());t.forEach(x=>x.dispose());}
test('embedded bathtub uses the shared editable catalogue and survives canonical/legacy layout roundtrips',()=>{
 const appearance={type:'bathtub',style:'built_in',material:'default'};
 assert.equal(A.furnitureModel({appearance}),'built_in_bathtub');assert.deepEqual(A.normalizeFurniture({model:'built_in_bathtub'}),appearance);
 assert.ok(A.catalog('furniture').find(r=>r.id==='bathtub').styles.some(s=>s.id==='built_in'));
 const original=G.validate({...G.empty(),rooms:[{id:'synthetic_bath',name:'Synthetic bathroom',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],decor:{kind:'none',items:[{id:'synthetic_tub',appearance,x:0,z:0,rotation:90,color:'#877969',axisScale:{x:1.1,y:1,z:.9}}]}}]});
 assert.deepEqual(G.validate(A.toLegacyLayout(original)),original);
});
test('embedded bathtub has a real recessed well, metre bounds, inward-facing rounded surfaces and front-right bridge faucet',()=>{
 const root=createPhotoFurniture(T,'built_in_bathtub');try{root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(root),s=b.getSize(new T.Vector3());[s.x,s.y,s.z].forEach((x,i)=>near(x,PHOTO_FURNITURE.built_in_bathtub[i]));near(b.min.y,0);near(b.getCenter(new T.Vector3()).x,0);near(b.getCenter(new T.Vector3()).z,0);
 const ray=new T.Raycaster(new T.Vector3(0,2,0),new T.Vector3(0,-1,0));const hit=ray.intersectObject(root,true)[0];assert.equal(hit.object.name,'recessed_white_tub_floor');assert.ok(hit.point.y<.25);
 const deck=root.getObjectsByProperty('name','stone_tub_long_deck')[0];const deckTop=new T.Box3().setFromObject(deck).max.y;assert.ok(deckTop-hit.point.y>.25);
 const tap=root.getObjectByName('chrome_tub_spout');assert.ok(tap.getWorldPosition(new T.Vector3()).z>0);
 const insideRay=new T.Raycaster(new T.Vector3(0,.33,0),new T.Vector3(0,0,1));assert.equal(insideRay.intersectObject(root,true)[0].object.name,'white_tub_rounded_inner_shell');
 }finally{dispose(root)}
});
test('embedded bathtub is a bounded static model with one mipmapped local stone texture and no lights or per-frame work',()=>{
 const root=createPhotoFurniture(T,'built_in_bathtub');try{let meshes=0,triangles=0;const textures=new Set();root.traverse(n=>{assert.ok(!n.isLight);assert.equal(n.onBeforeRender,T.Object3D.prototype.onBeforeRender);if(n.isMesh){meshes++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;}for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])for(const v of Object.values(m))if(v?.isTexture)textures.add(v);});assert.ok(meshes<=18);assert.ok(triangles<1500);assert.equal(textures.size,1);const [map]=textures;assert.equal(map.isDataTexture,true);assert.equal(map.image.width,128);assert.equal(map.image.height,128);assert.equal(map.generateMipmaps,true);assert.equal(map.minFilter,T.LinearMipmapLinearFilter);assert.equal(map.magFilter,T.LinearFilter);assert.equal(map.anisotropy,2);assert.equal(map.colorSpace,T.SRGBColorSpace);assert.ok(new Set(map.image.data).size>16);
 }finally{dispose(root)}
});
test('fitted bathtub keeps a wider front deck, curved black left headrest and fixed chrome bridge details above its real opening',()=>{
 const root=createPhotoFurniture(T,'built_in_bathtub');try{root.updateMatrixWorld(true);const bounds=n=>new T.Box3().setFromObject(root.getObjectByName(n));const head=bounds('black_tub_headrest'),tap=bounds('chrome_tub_spout'),shell=bounds('white_tub_rounded_inner_shell');assert.ok(head.max.x<-.4);assert.ok(tap.min.x>.4&&tap.min.z>.1);assert.equal(root.getObjectByName('black_tub_headrest').material.userData.furnitureFinish,false);assert.equal(root.getObjectByName('chrome_tub_spout').material.userData.furnitureFinish,false);assert.equal(root.getObjectByName('white_tub_rounded_inner_shell').material.userData.furnitureFinish,false);assert.ok(.375-shell.max.z>.15);assert.ok(shell.min.z+.375<.08);const joints=root.getObjectsByProperty('name','front_apron_access_joint');assert.equal(joints.length,2);for(const joint of joints){assert.equal(joint.material.polygonOffset,true);assert.equal(joint.material.polygonOffsetFactor,-1);assert.equal(joint.material.polygonOffsetUnits,-1);assert.ok(new T.Box3().setFromObject(joint).max.z<=.375+1e-6);}assert.equal(root.getObjectsByProperty('name','chrome_tub_bridge_stem').length,2);
 const down=(x,z)=>new T.Raycaster(new T.Vector3(x,2,z),new T.Vector3(0,-1,0)).intersectObject(root,true)[0];assert.equal(down(0,0).object.name,'recessed_white_tub_floor');assert.equal(down(0,.18).object.name,'white_tub_rounded_inner_shell');assert.equal(down(.65,.20).object.name,'stone_tub_long_deck');
 for(const direction of[new T.Vector3(1,0,0),new T.Vector3(-1,0,0),new T.Vector3(0,0,1),new T.Vector3(0,0,-1)]){const hit=new T.Raycaster(new T.Vector3(0,.3,-.055),direction).intersectObject(root,true)[0];assert.equal(hit.object.name,'white_tub_rounded_inner_shell');assert.ok(hit.face.normal.dot(direction)<0);}
 }finally{dispose(root)}
});
