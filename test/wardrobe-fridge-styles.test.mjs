import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {createPhotoFurniture,PHOTO_FURNITURE} from '../home3d/photo-furnishings.mjs';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
const nodes=(root,name)=>{const result=[];root.traverse(n=>{if(n.name===name)result.push(n)});return result;};
function dispose(root){const gs=new Set(),ms=new Set();root.traverse(n=>{if(n.geometry)gs.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])ms.add(m)});for(const g of gs)g.dispose();for(const m of ms)m.dispose();}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
test('hanging wardrobe and four-door refrigerator are styles of existing furniture types and retain layout facts',()=>{
 for(const[type,style,model]of[['wardrobe','smoked_hanging','smoked_hanging_wardrobe'],['fridge','four_door','four_door_fridge']]){
  assert.equal(A.furnitureModel({appearance:{type,style}}),model);assert.equal(A.furnitureModel({model}),model);assert.ok(A.catalog('furniture').find(r=>r.id===type).styles.some(s=>s.id===style));
  const layout=G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'演示空间',spaceId:null,x:0,z:0,height:3,rotation:0,color:'#334455',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'module',model,x:.4,z:-.5,y:.1,rotation:37.5,axisScale:{x:1.2,y:.9,z:.8},color:'#b2b7b8'}]}}]});const item=layout.rooms[0].decor.items[0];assert.equal(item.rotation,37.5);assert.equal(item.y,.1);assert.equal(item.color,'#b2b7b8');assert.deepEqual(item.axisScale,{x:1.2,y:.9,z:.8});assert.deepEqual(G.validate(JSON.parse(JSON.stringify(layout))),layout);
 }
 // This remains a furniture-only appearance change; no device capabilities or type aliases are invented.
 assert.deepEqual(A.catalog('device').find(r=>r.id==='fridge').styles.map(s=>s.id),['standard']);assert.equal(A.catalog('device').find(r=>r.id==='light').styles.find(s=>s.id==='panel').label,'平板灯');
});
test('smoked wardrobe exposes two genuine rods, hanging clothing and top shelves behind translucent framed doors',()=>{
 const wardrobe=createPhotoFurniture(T,'smoked_hanging_wardrobe');try{assert.equal(nodes(wardrobe,'visible_hanging_rod').length,2);assert.equal(nodes(wardrobe,'simplified_hanging_clothing').length,4);assert.equal(nodes(wardrobe,'wardrobe_top_storage_shelf').length,2);const doors=nodes(wardrobe,'smoked_glass_door');assert.equal(doors.length,2);assert.equal(nodes(wardrobe,'fine_black_door_stile').length,4);for(const n of doors){assert.ok(n.material.transparent);assert.ok(n.material.opacity>.1&&n.material.opacity<.5);assert.equal(n.material.depthWrite,false);assert.equal(n.material.userData.furnitureFinish,false);}for(const n of nodes(wardrobe,'simplified_hanging_clothing'))assert.equal(n.material.userData.furnitureFinish,false);}finally{dispose(wardrobe)}
});
test('four-door refrigerator has two top doors, two full-width drawers and a tintable silver body',()=>{
 const fridge=createPhotoFurniture(T,'four_door_fridge');try{const doors=nodes(fridge,'upper_refrigerator_door'),drawers=nodes(fridge,'lower_freezer_drawer');assert.equal(doors.length,2);assert.equal(drawers.length,2);assert.ok(doors[0].position.x<0&&doors[1].position.x>0);assert.ok(drawers.every(n=>n.position.x===0));assert.equal(nodes(fridge,'recessed_drawer_pull').length,2);for(const n of doors){assert.equal(n.material.color.getHexString(),'aeb5b8');assert.equal(n.material.userData.furnitureFinish,true);assert.equal(n.material.metalness,.72);assert.equal(n.material.roughness,.28);}for(const n of nodes(fridge,'recessed_drawer_pull'))assert.equal(n.material.userData.furnitureFinish,false);}finally{dispose(fridge)}
});
test('both new variants retain exact floor-based metre boxes with bounded meshes and no external resources',()=>{
 for(const model of['smoked_hanging_wardrobe','four_door_fridge']){const root=createPhotoFurniture(T,model);try{const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3()),[w,h,d]=PHOTO_FURNITURE[model];near(b.min.y,0);near(size.x,w);near(size.y,h);near(size.z,d);let meshes=0;root.traverse(n=>{if(n.isMesh)meshes++;assert.ok(!n.isLight);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])for(const value of Object.values(m))assert.ok(!value?.isTexture);});assert.ok(meshes<30);}finally{dispose(root)}}
});
