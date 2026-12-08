import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {createSoftFurniture,SOFT_FURNITURE} from '../home3d/soft-furnishings.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);
function dispose(root){const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[]){resources.add(m);for(const t of Object.values(m))if(t?.isTexture)resources.add(t);}});for(const r of resources)r.dispose();}
test('waterfall is an editable island style with reversible marble and wood projections while standard islands stay unchanged',()=>{
 const row=A.catalog('furniture').find(r=>r.id==='island');assert.deepEqual(row.styles.map(s=>s.id),['standard','waterfall']);
 for(const material of ['marble','wood']){const appearance={type:'island',style:'waterfall',material},model=`waterfall_${material}_island`;assert.equal(A.furnitureModel({appearance}),model);assert.deepEqual(A.normalizeFurniture({model}),appearance);assert.equal(A.furnitureModel({appearance:A.updateFurniture(appearance,'material',material==='marble'?'wood':'marble')}),material==='marble'?'waterfall_wood_island':'waterfall_marble_island');
 const layout=G.validate({...G.empty(),rooms:[{id:'synthetic_dining',name:'Synthetic dining room',spaceId:null,x:0,z:0,rotation:0,height:2.7,points:[{x:-4,z:-3},{x:4,z:-3},{x:4,z:3},{x:-4,z:3}],decor:{kind:'none',items:[{id:'synthetic_island',appearance,x:0,z:0,rotation:0,color:'#eeeae0',axisScale:{x:1,y:1,z:1.2}}]}}]});assert.deepEqual(G.validate(A.toLegacyLayout(layout)),layout);}
 assert.equal(A.furnitureModel({appearance:{type:'island',style:'standard',material:'marble'}}),'marble_island');assert.equal(A.furnitureModel({appearance:{type:'island',style:'standard',material:'wood'}}),'island');
});
test('thin stone top, full-height waterfall end and three drawers preserve the dining connection without an embedded socket',()=>{
 const root=createSoftFurniture(T,'waterfall_marble_island');try{root.updateMatrixWorld(true);const top=root.getObjectByName('waterfall_countertop'),end=root.getObjectByName('waterfall_table_connection_end'),front=root.getObjectByName('three_handleless_white_drawers');
 const bounds=new T.Box3().setFromObject(root),s=bounds.getSize(new T.Vector3());near(s.x,1.5);near(s.y,.9);near(s.z,.75);near(bounds.min.y,0);near(bounds.getCenter(new T.Vector3()).x,0);near(bounds.getCenter(new T.Vector3()).z,0);near(top.geometry.parameters.height,.035);near(new T.Box3().setFromObject(end).min.y,0);near(new T.Box3().setFromObject(end).max.y,.865);assert.equal(top.material,end.material);assert.equal(front.count,3);assert.ok(new T.Box3().setFromObject(front).min.z>0);
 assert.equal(root.getObjectByName('static_table_side_socket_panel'),undefined);assert.equal(root.getObjectByName('static_socket_recess_hints'),undefined);assert.equal(root.userData.softFurniture.front,'+z');assert.equal(root.getObjectsByProperty('isLight',true).length,0);
 }finally{dispose(root)}
});
test('fine grey marble shares one small mipmapped local map across the stone, has bounded contrast and no per-frame work',()=>{
 const root=createSoftFurniture(T,'waterfall_marble_island');try{const maps=new Set();let calls=0,triangles=0;root.traverse(n=>{assert.equal(n.onBeforeRender,T.Object3D.prototype.onBeforeRender);if(n.isMesh){calls++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3*(n.isInstancedMesh?n.count:1);}for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])for(const t of Object.values(m))if(t?.isTexture)maps.add(t)});assert.equal(maps.size,1);const [map]=maps;assert.equal(map.image.width,128);assert.equal(map.image.height,128);assert.equal(map.colorSpace,T.SRGBColorSpace);assert.equal(map.minFilter,T.LinearMipmapLinearFilter);assert.equal(map.generateMipmaps,true);assert.equal(map.anisotropy,2);let min=255,max=0;for(let i=0;i<map.image.data.length;i+=4){min=Math.min(min,map.image.data[i]);max=Math.max(max,map.image.data[i]);assert.equal(map.image.data[i+3],255)}assert.ok(min>=80&&max<190);assert.ok(max-min>30);assert.ok(calls<=7);assert.ok(triangles<=300);
 }finally{dispose(root)}
 const wood=createSoftFurniture(T,'waterfall_wood_island');try{const top=wood.getObjectByName('waterfall_countertop');assert.equal(top.material.map,null);assert.equal(top.material.color.getHexString(),'92704e');assert.deepEqual(SOFT_FURNITURE.waterfall_marble_island,SOFT_FURNITURE.waterfall_wood_island)}finally{dispose(wood)}
});
