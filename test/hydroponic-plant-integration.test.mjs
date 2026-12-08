import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {createPhotoFurniture,PHOTO_FURNITURE} from '../home3d/photo-furnishings.mjs';
import {appearanceCatalog,appearanceEditor,furnitureRows,furnitureMesh,furnitureIconPath} from '../home3d/furniture-library.mjs';
import {HYDROPONIC_PLANT} from '../home3d/hydroponic-plant.mjs';
import {axisScaleForDimension} from '../home3d/furniture-size.mjs';
const appearance={type:'plant',style:'hydroponic_vase',material:'default'},near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
test('hydroponic plant extends the existing type with a reversible style and searchable add/edit entry',()=>{
 assert.deepEqual(A.normalizeFurniture({model:'hydroponic_vase_plant'}),appearance);assert.deepEqual(A.normalizeFurniture({appearance}),appearance);assert.equal(A.furnitureModel({appearance}),'hydroponic_vase_plant');assert.equal(furnitureMesh({appearance}),'hydroponic_vase_plant');
 const catalog=appearanceCatalog('furniture');assert.equal(catalog.length,38);const row=catalog.find(r=>r.id==='plant');assert.equal(row.label,'绿植');assert.deepEqual(row.styles.map(s=>s.id),['standard','hydroponic_vase']);assert.deepEqual(row.materials.map(s=>s.id),['default']);
 for(const query of ['水培','富贵竹','玻璃瓶'])assert.ok(furnitureRows(catalog,{query}).some(r=>r.id==='plant'));
 assert.equal(A.furnitureModel({appearance:{type:'plant'}}),'plant');
 assert.match(appearanceEditor('furniture',appearance),/value="plant" selected/);assert.throws(()=>A.normalizeFurniture({appearance:{...appearance,style:'unregistered'}}));
});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-hydroponic-plant-')),file=path.resolve('home3d/objects.mjs');fs.writeFileSync(path.join(temp,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,s,b)=>a+(s.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+s)).href:s.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),s)).href:s)+b));
const {furnishingObject,disposeTree,tintFurniture}=await import(pathToFileURL(path.join(temp,'objects.mjs')));test.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
test('registered photo factory keeps exact metre bounds, independent furniture origin and no native control',()=>{
 const root=createPhotoFurniture(T,'hydroponic_vase_plant');try{const bounds=new T.Box3().setFromObject(root),size=bounds.getSize(new T.Vector3());const dims=[HYDROPONIC_PLANT.width,HYDROPONIC_PLANT.height,HYDROPONIC_PLANT.depth];assert.deepEqual(PHOTO_FURNITURE.hydroponic_vase_plant,dims);dims.forEach((v,i)=>near(size.toArray()[i],v));near(bounds.min.y,0);near(bounds.getCenter(new T.Vector3()).x,0);near(bounds.getCenter(new T.Vector3()).z,0);root.traverse(n=>assert.ok(!n.isLight));assert.equal(root.userData.entityId,undefined);}finally{disposeTree(root)}
});
test('unified furniture edits preserve identity, independent axes, wall height, rotation, tint and legacy roundtrip',()=>{
 globalThis.HomeLayout=G;const room={id:'synthetic_room',name:'Synthetic kitchen',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'socket',name:'Synthetic rail',appearance,x:.3,y:1.1,z:.5,rotation:90,scale:1,axisScale:{x:1,y:1,z:1}}]}};
 const layout=G.validate({...G.empty(),rooms:[room],devices:[]}),next=G.setFurniture(layout,'synthetic_room::socket',{axisScale:{x:1.4,y:.9,z:1.1},y:1.2,rotation:90,color:'#eeeeee'}),before=JSON.stringify(next),root=furnishingObject(next.rooms[0]);try{const body=root.children[0],bounds=new T.Box3().setFromObject(body),size=bounds.getSize(new T.Vector3());near(size.x,HYDROPONIC_PLANT.depth*1.1);near(size.y,HYDROPONIC_PLANT.height*.9);near(size.z,HYDROPONIC_PLANT.width*1.4);near(bounds.min.y,1.32);const fixed=new Map();body.traverse(n=>{if(n.isMesh&&n.material.userData.furnitureFinish===false)fixed.set(n,n.material.color.getHexString())});const adjustable=[];body.traverse(n=>{if(n.isMesh&&n.material.userData.furnitureFinish)adjustable.push(n)});assert.ok(adjustable.length);tintFurniture(body,'#ff0000');assert.ok(adjustable.every(n=>n.material.color.getHexString()==='ff0000'));for(const [node,color]of fixed)assert.equal(node.material.color.getHexString(),color);assert.equal(JSON.stringify(next),before);assert.deepEqual(G.validate(A.toLegacyLayout(next)),next);assert.deepEqual(next.devices,[]);assert.equal(next.rooms[0].decor.items[0].id,'socket');assert.equal(layout.rooms[0].decor.items[0].y,1.1);
 const factors=axisScaleForDimension({shape:{width:HYDROPONIC_PLANT.width*1.4,height:HYDROPONIC_PLANT.height*.9,depth:HYDROPONIC_PLANT.depth*1.1},axisScale:{x:1.4,y:.9,z:1.1},dimension:'width',target:HYDROPONIC_PLANT.width*2});near(factors.x,2);near(factors.y,.9);near(factors.z,1.1);
 }finally{disposeTree(root)}
});
