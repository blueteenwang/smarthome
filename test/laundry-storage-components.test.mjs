import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as T from '../vendor/three/three.module.min.js';
import {createLaundryCabinet,createTallStorageCabinet} from '../home3d/laundry-furnishings.mjs';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {furnitureRows} from '../home3d/furniture-library.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
export function fingerprint(root){const entries=[];root.traverse(x=>{if(!x.isMesh)return;entries.push({name:x.name,position:x.position.toArray(),scale:x.scale.toArray(),rotation:x.rotation.toArray(),geometry:Object.fromEntries(Object.entries(x.geometry.attributes).map(([k,v])=>[k,Array.from(v.array)])),index:x.geometry.index?Array.from(x.geometry.index.array):null,material:{name:x.material.name,color:x.material.color.getHexString(),metalness:x.material.metalness,roughness:x.material.roughness,userData:x.material.userData}})});return crypto.createHash('sha256').update(JSON.stringify(entries)).digest('hex')}
test('legacy default laundry geometry and materials retain their full fingerprint',()=>{assert.equal(fingerprint(createLaundryCabinet(T)),'9afe09ca0015a26c2350bcba661951f35ea3831a7649b27df090c7d0c62b8c04');assert.equal(fingerprint(createLaundryCabinet(T,{sideCupboard:true})),fingerprint(createLaundryCabinet(T)));});
test('independent sink and storage keep exact floor-origin envelopes, fixed reveals and editable fronts',()=>{
 for(const [root,width,kind] of [[createLaundryCabinet(T,{sideCupboard:false}),1,'laundry_sink_cabinet'],[createTallStorageCabinet(T),.45,'tall_storage_cabinet']]){
 const b=new T.Box3().setFromObject(root),s=b.getSize(new T.Vector3());near(s.x,width);near(s.y,2.6);near(s.z,.6);near(b.min.y,0);assert.equal(root.userData.laundryFurniture.kind,kind);assert.equal(root.userData.laundryFurniture.front,'+z');let lights=0;root.traverse(x=>{if(x.isLight)lights++;if(x.isMesh){assert.equal(x.material.map,null);if(x.name.includes('handleless'))assert.equal(x.material.userData.furnitureFinish,true)}});assert.equal(lights,0);
 if(kind==='laundry_sink_cabinet'){assert.equal(root.userData.laundryFurniture.sideCupboard,false);assert.equal(root.getObjectByName('right_full_height_door'),undefined);assert.equal(root.children.filter(x=>x.name==='lower_handleless_door').length,2);near(root.getObjectByName('upper_cupboard_case').scale.x,1)}else {assert.equal(root.children.filter(x=>x.name==='tall_storage_handleless_door').length,1);assert.equal(root.getObjectByName('tall_storage_recessed_face').material.userData.furnitureFinish,false);assert.ok(root.children.length<=4);}
 }
});
test('new components roundtrip through canonical appearance and library without new furniture types',()=>{
 for(const [style,model] of [['laundry_sink','laundry_sink_cabinet'],['tall_storage','tall_storage_cabinet']]){const appearance={type:'sideboard',style,material:'default'};assert.deepEqual(A.normalizeFurniture({model}),appearance);assert.equal(A.furnitureModel({appearance}),model);assert.ok(A.catalog('furniture').find(x=>x.id==='sideboard').styles.some(x=>x.id===style));}assert.ok(furnitureRows(A.catalog('furniture'),{query:'通顶 高柜'}).some(x=>x.id==='sideboard'));
});
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-laundry-storage-')),file=path.resolve('home3d/objects.mjs');fs.writeFileSync(path.join(dir,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+b));
const {furnishingObject,disposeTree,tintFurniture}=await import(pathToFileURL(path.join(dir,'objects.mjs')));test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test('scaled split components preserve the combined old outer envelope and editable independent identities',()=>{
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=G;
 const room={id:'synthetic-room',name:'Synthetic balcony',height:3,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],decor:{kind:'none',items:[]}};
 try{const yscale=2.55/2.6,base={rotation:-90,scale:1},old=furnishingObject({...room,decor:{kind:'none',items:[{...base,id:'old',appearance:{type:'sideboard',style:'laundry',material:'default'},x:0,z:0,axisScale:{x:1,y:yscale,z:1}}]}}),split=furnishingObject({...room,decor:{kind:'none',items:[{...base,id:'sink',appearance:{type:'sideboard',style:'laundry_sink',material:'default'},x:0,z:.16,axisScale:{x:.68,y:yscale,z:1}},{...base,id:'storage',appearance:{type:'sideboard',style:'tall_storage',material:'default'},x:0,z:-.34,axisScale:{x:.32/.45,y:yscale,z:1}}]}});
 try{const a=new T.Box3().setFromObject(old),b=new T.Box3().setFromObject(split);for(const axis of ['x','y','z']){near(a.min[axis],b.min[axis]);near(a.max[axis],b.max[axis])}assert.equal(split.children.length,2);const storage=split.children.find(x=>x.userData.key==='storage'),fixed=storage.getObjectByName('tall_storage_recessed_face').material.color.getHexString();tintFurniture(storage,'#ff0000');assert.equal(storage.getObjectByName('tall_storage_handleless_door').material.color.getHexString(),'ff0000');assert.equal(storage.getObjectByName('tall_storage_recessed_face').material.color.getHexString(),fixed);}finally{disposeTree(old);disposeTree(split)}
 }finally{globalThis.HomeLayout=previous}
});
