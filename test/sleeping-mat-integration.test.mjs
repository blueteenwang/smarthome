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
import {SLEEPING_MAT} from '../home3d/sleeping-mat.mjs';
import {axisScaleForDimension} from '../home3d/furniture-size.mjs';
const appearance={type:'sleeping_mat',style:'bamboo',material:'default'},near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
test('sleeping mat is an independent editable type with a reversible alias and searchable add/edit entry',()=>{
 assert.deepEqual(A.normalizeFurniture({model:'bamboo_sleeping_mat'}),appearance);assert.deepEqual(A.normalizeFurniture({appearance}),appearance);assert.equal(A.furnitureModel({appearance}),'bamboo_sleeping_mat');assert.equal(furnitureMesh({appearance}),'bamboo_sleeping_mat');
 const catalog=appearanceCatalog('furniture');assert.equal(catalog.length,38);const row=catalog.find(r=>r.id==='sleeping_mat');assert.equal(row.label,'凉席');assert.deepEqual(row.styles.map(s=>s.id),['bamboo']);assert.deepEqual(row.materials.map(s=>s.id),['default']);
 for(const query of ['凉席','竹席','夏季'])assert.ok(furnitureRows(catalog,{query}).some(r=>r.id==='sleeping_mat'));
 assert.equal(A.furnitureModel({appearance:{type:'sleeping_mat'}}),'bamboo_sleeping_mat');
 assert.match(appearanceEditor('furniture',appearance),/value="sleeping_mat" selected/);assert.throws(()=>A.normalizeFurniture({appearance:{...appearance,style:'unregistered'}}));
});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-sleeping-mat-')),file=path.resolve('home3d/objects.mjs');fs.writeFileSync(path.join(temp,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,s,b)=>a+(s.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+s)).href:s.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),s)).href:s)+b));
const {furnishingObject,disposeTree,tintFurniture}=await import(pathToFileURL(path.join(temp,'objects.mjs')));test.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
test('registered photo factory keeps exact metre bounds, independent furniture origin and no native control',()=>{
 const root=createPhotoFurniture(T,'bamboo_sleeping_mat');try{const bounds=new T.Box3().setFromObject(root),size=bounds.getSize(new T.Vector3());const dims=[SLEEPING_MAT.width,SLEEPING_MAT.height,SLEEPING_MAT.depth];assert.deepEqual(PHOTO_FURNITURE.bamboo_sleeping_mat,dims);dims.forEach((v,i)=>near(size.toArray()[i],v));near(bounds.min.y,0);near(bounds.getCenter(new T.Vector3()).x,0);near(bounds.getCenter(new T.Vector3()).z,0);root.traverse(n=>assert.ok(!n.isLight));assert.equal(root.userData.entityId,undefined);}finally{disposeTree(root)}
});
test('unified furniture edits preserve identity, independent axes, wall height, rotation, tint and legacy roundtrip',()=>{
 globalThis.HomeLayout=G;const room={id:'synthetic_room',name:'Synthetic kitchen',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'socket',name:'Synthetic rail',appearance,x:.3,y:1.1,z:.5,rotation:90,scale:1,axisScale:{x:1,y:1,z:1}}]}};
 const layout=G.validate({...G.empty(),rooms:[room],devices:[]}),next=G.setFurniture(layout,'synthetic_room::socket',{axisScale:{x:1.4,y:.9,z:1.1},y:1.2,rotation:90,color:'#eeeeee'}),before=JSON.stringify(next),root=furnishingObject(next.rooms[0]);try{const body=root.children[0],bounds=new T.Box3().setFromObject(body),size=bounds.getSize(new T.Vector3());near(size.x,SLEEPING_MAT.depth*1.1);near(size.y,SLEEPING_MAT.height*.9);near(size.z,SLEEPING_MAT.width*1.4);near(bounds.min.y,1.32);const fixed=new Map();body.traverse(n=>{if(n.isMesh&&n.material.userData.furnitureFinish===false)fixed.set(n,n.material.color.getHexString())});const adjustable=[];body.traverse(n=>{if(n.isMesh&&n.material.userData.furnitureFinish)adjustable.push(n)});assert.ok(adjustable.length);tintFurniture(body,'#ff0000');assert.ok(adjustable.every(n=>n.material.color.getHexString()==='ff0000'));for(const [node,color]of fixed)assert.equal(node.material.color.getHexString(),color);assert.equal(JSON.stringify(next),before);assert.deepEqual(G.validate(A.toLegacyLayout(next)),next);assert.deepEqual(next.devices,[]);assert.equal(next.rooms[0].decor.items[0].id,'socket');assert.equal(layout.rooms[0].decor.items[0].y,1.1);
 const factors=axisScaleForDimension({shape:{width:SLEEPING_MAT.width*1.4,height:SLEEPING_MAT.height*.9,depth:SLEEPING_MAT.depth*1.1},axisScale:{x:1.4,y:.9,z:1.1},dimension:'width',target:SLEEPING_MAT.width*2});near(factors.x,2);near(factors.y,.9);near(factors.z,1.1);
 }finally{disposeTree(root)}
});
