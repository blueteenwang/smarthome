import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'detail-scene-'));
for(const name of ['detail-scene','soft-furniture','surface-materials']){
 const source=fs.readFileSync(path.join(root,'home3d',name+'.mjs'),'utf8')
 .replaceAll("'/vendor/three/three.module.min.js'",JSON.stringify(pathToFileURL(path.join(root,'vendor/three/three.module.min.js')).href))
 .replace("'./reference-models.mjs'",JSON.stringify(pathToFileURL(path.join(root,'home3d/reference-models.mjs')).href));
 fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {DetailScene}=await import(pathToFileURL(path.join(dir,'detail-scene.mjs')));
const {softenFurniture}=await import(pathToFileURL(path.join(dir,'soft-furniture.mjs')));
const THREE=await import(pathToFileURL(path.join(root,'vendor/three/three.module.min.js')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const record={kind:'sofa',width:2.8,depth:1,height:.9};
function fixture(loadModel){
 const disposed=[],detail=new DetailScene({},o=>disposed.push(o),{loadModel});
 detail.enabled=true;detail.beginLayout();
 const room={decor:{reconstruction:{items:[record]}}},parent=new THREE.Group(),object=new THREE.Group(),fallback=new THREE.Group();
 object.userData={key:'observed_0',id:'synthetic-sofa'};object.add(fallback);parent.add(object);
 return {detail,room,parent,object,fallback,disposed};
}
test('detail load completing after a newer layout cannot replace the current object',async()=>{
 const next=deferred(),f=fixture(()=>next.promise);
 f.detail.furniture(f.room,f.parent);const pending=f.detail.settled();
 f.detail.beginLayout();const late=new THREE.Group();next.resolve(late);await pending;
 assert.deepEqual(f.object.children,[f.fallback]);assert.deepEqual(f.disposed,[late]);
});
test('failed detail load preserves fallback; success preserves selection and transform',async()=>{
 const fail=fixture(()=>Promise.reject(Error('unavailable')));
 fail.detail.furniture(fail.room,fail.parent);assert.deepEqual(await fail.detail.settled(),[false]);assert.equal(fail.object.children[0],fail.fallback);
 const replacement=new THREE.Group(),ok=fixture(()=>Promise.resolve(replacement));ok.object.position.set(2,.12,3);ok.object.rotation.y=.7;ok.object.scale.setScalar(1.2);
 ok.detail.furniture(ok.room,ok.parent);assert.deepEqual(await ok.detail.settled(),[true]);
 assert.equal(ok.object.children[0],replacement);assert.equal(ok.object.userData.id,'synthetic-sofa');assert.deepEqual(ok.object.position.toArray(),[2,.12,3]);assert.equal(ok.object.rotation.y,.7);assert.equal(ok.object.scale.x,1.2);assert.deepEqual(ok.disposed,[ok.fallback]);
});
test('disabled detail mode never requests the model; one room is the bounded prototype budget',async()=>{
 let count=0;const f=fixture(async()=>{count++;return new THREE.Group()});
 f.detail.enabled=false;f.detail.furniture(f.room,f.parent);assert.equal(count,0);
 f.detail.enabled=true;f.detail.furniture(f.room,f.parent);f.detail.furniture(f.room,f.parent);await f.detail.settled();assert.equal(count,1);
});
test('soft chair finish preserves metre dimensions, anchor and rotation',()=>{
 const object=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(.65,.4,.55),new THREE.MeshStandardMaterial());object.add(mesh);object.position.set(2,0,-1);object.rotation.y=.8;
 const before=new THREE.Box3().setFromObject(object),a=before.getSize(new THREE.Vector3());
 softenFurniture(object,{kind:'chair',width:.65,depth:.55,height:.4,color:'#ababab'});
 const after=new THREE.Box3().setFromObject(object),b=after.getSize(new THREE.Vector3());
 assert.ok(a.distanceTo(b)<.00001);assert.ok(before.getCenter(new THREE.Vector3()).distanceTo(after.getCenter(new THREE.Vector3()))<.00001);
 assert.equal(mesh.material.type,'MeshPhysicalMaterial');
});

test('enhancement targets one room and leaves explicit wood finish intact',()=>{
 globalThis.HomeLayout={roomKind:()=> 'kitchen'};
 const detail=new DetailScene({},()=>{});detail.enabled=true;
 const main={id:'synthetic-main',decor:{floor:'walnut'}},other={id:'synthetic-other',decor:{floor:'stone'}};
 detail.beginLayout({rooms:[main,other]});
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());const previous=mesh.material;
 detail.floor(other,mesh);assert.equal(mesh.material,previous);
 detail.floor(main,mesh);assert.equal(mesh.material.userData.surface.kind,'wood');assert.equal(mesh.material.color.getHexString(),'70513a');
});
test('environment setup failure leaves ordinary rendering enabled',()=>{
 const scene=new THREE.Scene(),detail=new DetailScene({renderer:{},scene},()=>{});
 assert.equal(detail.setEnabled(true),false);assert.equal(detail.enabled,false);assert.equal(scene.environment,null);
});
test('detail viewing retains an already-owned architectural floor including user tint and metre texture rather than replacing it',()=>{
 const detail=new DetailScene({},()=>{});detail.enabled=true;detail.roomId='synthetic-floor';const material=new THREE.MeshStandardMaterial({color:'#817b72'});material.userData.floorSurface={procedural:true,finish:'oak',tileMeters:[1.8,1.44]};let released=0;material.addEventListener('dispose',()=>released++);const mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);detail.floor({id:'synthetic-floor',decor:{floor:'oak',floorColor:'#817b72'}},mesh);assert.equal(mesh.material,material);assert.equal(released,0);assert.equal(material.color.getHexString(),'817b72');mesh.geometry.dispose();material.dispose();
});
