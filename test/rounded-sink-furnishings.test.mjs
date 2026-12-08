import {assertCanonicalFurnitureCatalog} from './helpers/furniture-catalog-contract.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import A from '../home-appearance-model.js';
import {createPhotoFurniture,PHOTO_FURNITURE} from '../home3d/photo-furnishings.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const find=(root,name)=>{let result;root.traverse(n=>{if(n.name===name)result=n});return result;};
function dispose(root){const gs=new Set(),ms=new Set();root.traverse(n=>{if(n.geometry)gs.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])ms.add(m)});for(const g of gs)g.dispose();for(const m of ms)m.dispose();}
test('rounded end and sink remain reusable styles of existing cabinet types',()=>{
 for(const[type,style,id]of[['wardrobe','rounded_end','rounded_end_wardrobe'],['sideboard','sink_base','sink_base_cabinet']]){assert.ok(A.catalog('furniture').find(r=>r.id===type).styles.some(s=>s.id===style));assert.equal(A.furnitureModel({appearance:{type,style}}),id);assert.equal(A.furnitureModel({model:id}),id);}
 assertCanonicalFurnitureCatalog(assert,A.catalog('furniture'));assert.equal(A.catalog('device').find(r=>r.id==='light').styles.find(s=>s.id==='panel').label,'平板灯');
});
test('rounded end cabinet has a true curved D profile, floor anchor and independent cream finish',()=>{
 const root=createPhotoFurniture(T,'rounded_end_wardrobe');try{const body=find(root,'true_curved_cream_cabinet');assert.ok(body);const p=body.geometry.attributes.position,zs=new Set();for(let i=0;i<p.count;i++){const x=p.getX(i),z=p.getZ(i);if(z>.025){assert.ok(Math.abs((x/.31)**2+(z/.275)**2-1)<1e-5);zs.add(z.toFixed(4));}}assert.ok(zs.size>12);assert.equal(body.material.userData.furnitureFinish,true);assert.equal(find(root,'curved_recessed_plinth').material.userData.furnitureFinish,false);const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3());near(b.min.y,0);near(size.x,.62);near(size.z,.55);near(size.y,2.4);}finally{dispose(root)}
});
test('sink has a real open recess below a 0.9 metre countertop and a bounded curved metal tap',()=>{
 const root=createPhotoFurniture(T,'sink_base_cabinet');try{root.updateMatrixWorld(true);const ray=new T.Raycaster(new T.Vector3(.1,2,-.035),new T.Vector3(0,-1,0));const hit=ray.intersectObject(root,true)[0];assert.ok(hit);assert.equal(hit.object.name,'recessed_black_sink_floor');assert.ok(hit.point.y<.75);const side=find(root,'sink_countertop_side'),top=new T.Box3().setFromObject(side);near(top.max.y,.9);const tap=find(root,'curved_gooseneck_faucet');assert.ok(tap.geometry.parameters.path instanceof T.CubicBezierCurve3);assert.ok(tap.material.metalness>.5);const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3());near(b.min.y,0);near(size.x,1.4);near(size.z,.6);near(size.y,1.25);assert.deepEqual(PHOTO_FURNITURE.sink_base_cabinet,[1.4,1.25,.6]);let meshes=0;root.traverse(n=>{if(n.isMesh)meshes++;assert.ok(!n.isLight)});assert.ok(meshes<30);}finally{dispose(root)}
});
