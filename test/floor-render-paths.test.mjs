import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {OwlnestScene} from '../home3d/owlnest-scene.mjs';
import {toOwlnestPlan} from '../home3d/owlnest-adapter.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const room=(id,x=0,finish='oak',tint)=>({id,name:'虚构房间',spaceId:null,x,z:0,rotation:17,height:2.7,color:'#445566',points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}],openings:[],decor:{kind:'none',floor:finish,...(tint?{floorColor:tint}:{})}});
const layout=rooms=>G.validate({...G.empty(),rooms});
function disposeTree(object){const seen=new Set();object.traverse(node=>{node.geometry?.dispose();for(const m of[node.material].flat().filter(Boolean)){if(seen.has(m))continue;seen.add(m);for(const v of Object.values(m))if(v?.isTexture&&!seen.has(v)){seen.add(v);v.dispose();}m.dispose();}});}
function fixture(){const view={world:new THREE.Group(),camera:new THREE.PerspectiveCamera(),controls:{target:new THREE.Vector3()},renderer:{},edit:false,cutaway:true,presentation:true,details:{enabled:false}};view.camera.position.set(8,8,8);return {view,adapter:new OwlnestScene(view,disposeTree)};}
function attach(f,source){const prepared=f.adapter.prepare(source);assert.ok(prepared,'production architecture path must remain enabled');assert.equal(f.adapter.status.engine,'owlnest');const nodes=new Map(source.rooms.map(r=>{const node=new THREE.Group();node.position.set(r.x,0,r.z);node.rotation.y=-r.rotation*Math.PI/180;f.view.world.add(node);return[r.id,node];}));prepared.attach(nodes);f.view.world.updateMatrixWorld(true);return [...nodes.values()].map(node=>node.children.find(n=>n.name.startsWith('room_')));}
function canvasDocument(){const noop=()=>{};return{createElement:()=>({width:0,height:0,getContext:()=>new Proxy({createLinearGradient:()=>({addColorStop:noop}),createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})},{get:(o,k)=>o[k]??noop,set:(o,k,v)=>{o[k]=v;return true;}})})};}

test('default architecture projection consumes explicit floor tint and plain material instead of silently dropping both',()=>{
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{for(const floor of ['auto','oak','walnut','stone','tile','plain']){const source=layout([room('synthetic_floor_projection',0,floor,'#789aab')]),before=JSON.stringify(source),result=toOwlnestPlan(source);assert.equal(result.supported,true);assert.equal(result.plan.rooms[0].floor,'#789aab');assert.equal(result.plan.rooms[0].floorMaterial,floor==='plain'?'plain':['stone','tile'].includes(floor)?'tiles':'wood');assert.equal(JSON.stringify(source),before);assert.ok(!result.warnings.some(w=>w.code==='unsupported-floor'));}}
 finally{globalThis.HomeLayout=previous;}
});
test('actual Owlnest prepare/buildPlan/attach renders each floor tint with isolated owned maps and unchanged world geometry',()=>{
 const previousDocument=globalThis.document,previousLayout=globalThis.HomeLayout;globalThis.HomeLayout=G;globalThis.document=canvasDocument();
 try{
  const source=layout([room('synthetic_blue_floor',0,'tile','#789aab'),room('synthetic_original_floor',8,'tile')]),before=JSON.stringify(source),f=fixture(),floors=attach(f,source);
  assert.equal(floors[0].material.color.getHexString(),'789aab');assert.equal(floors[1].material.color.getHexString(),'cfcbc3');assert.notEqual(floors[0].material,floors[1].material);assert.notEqual(floors[0].material.map,floors[1].material.map);assert.equal(floors[0].material.map.colorSpace,THREE.SRGBColorSpace);
  const box=new THREE.Box3().setFromObject(floors[0]),next=layout([room('synthetic_blue_floor',0,'tile','#aabbaa'),source.rooms[1]]),other=fixture(),updated=attach(other,next);assert.equal(updated[0].material.color.getHexString(),'aabbaa');assert.equal(updated[1].material.color.getHexString(),'cfcbc3');const nextBox=new THREE.Box3().setFromObject(updated[0]);assert.ok(box.min.distanceTo(nextBox.min)<1e-9&&box.max.distanceTo(nextBox.max)<1e-9);assert.equal(JSON.stringify(source),before);
  let mapReleases=0,materialReleases=0;floors[0].material.map.addEventListener('dispose',()=>mapReleases++);floors[0].material.addEventListener('dispose',()=>materialReleases++);disposeTree(f.view.world);disposeTree(other.view.world);assert.equal(mapReleases,1);assert.equal(materialReleases,1);
 }finally{globalThis.document=previousDocument;globalThis.HomeLayout=previousLayout;}
});
test('plain floor remains a texture-free architectural material; adjacent wood keeps its legacy texture and finish',()=>{
 const previousDocument=globalThis.document,previousLayout=globalThis.HomeLayout;globalThis.HomeLayout=G;globalThis.document=canvasDocument();
 try{const f=fixture(),floors=attach(f,layout([room('synthetic_plain_floor',0,'plain','#dea17c'),room('synthetic_wood_floor',8,'walnut')]));assert.equal(floors[0].material.color.getHexString(),'dea17c');assert.equal(floors[0].material.map,null);assert.equal(floors[1].material.color.getHexString(),'79604a');assert.ok(floors[1].material.map?.isTexture);disposeTree(f.view.world);}
 finally{globalThis.document=previousDocument;globalThis.HomeLayout=previousLayout;}
});

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-floor-detail-'));
for(const name of ['detail-scene','soft-furniture','surface-materials']){
 const source=fs.readFileSync(path.join(root,'home3d',name+'.mjs'),'utf8')
   .replaceAll("'/vendor/three/three.module.min.js'",JSON.stringify(pathToFileURL(path.join(root,'vendor/three/three.module.min.js')).href))
   .replace("'./reference-models.mjs'",JSON.stringify(pathToFileURL(path.join(root,'home3d/reference-models.mjs')).href));
 fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const{DetailScene}=await import(pathToFileURL(path.join(dir,'detail-scene.mjs')));test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test('detail override keeps custom colors and plain material, releases replaced resources, and never alters other room',()=>{
 const previousLayout=globalThis.HomeLayout,previousDocument=globalThis.document;globalThis.HomeLayout=G;globalThis.document=canvasDocument();
 try{for(const floor of ['oak','walnut','stone','tile','plain']){
  const current=room('synthetic_detail_floor',0,floor,'#789aab'),other=room('synthetic_other_floor',8,'walnut'),detail=new DetailScene({},disposeTree);detail.enabled=true;detail.beginLayout({rooms:[current,other]});
  const original=new THREE.MeshStandardMaterial({map:new THREE.Texture()}),mesh=new THREE.Mesh(new THREE.BoxGeometry(2,.1,3),original),bounds=new THREE.Box3().setFromObject(mesh);let materials=0,maps=0;original.addEventListener('dispose',()=>materials++);original.map.addEventListener('dispose',()=>maps++);
  detail.floor(other,mesh);assert.equal(mesh.material,original);detail.floor(current,mesh);assert.equal(mesh.material.color.getHexString(),'789aab');assert.equal(materials,1);assert.equal(maps,1);const nextBounds=new THREE.Box3().setFromObject(mesh);assert.ok(bounds.min.distanceTo(nextBounds.min)<1e-9&&bounds.max.distanceTo(nextBounds.max)<1e-9);assert.equal(mesh.material.map===null,floor==='plain');disposeTree(mesh);
 }}finally{globalThis.HomeLayout=previousLayout;globalThis.document=previousDocument;}
});
