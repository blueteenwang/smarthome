import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import HomeLayout from '../home-layout-model.js';
import {OwlnestScene} from '../home3d/owlnest-scene.mjs';

// Exercise actual editor/scene methods, remapping only browser module URLs for Node.
globalThis.HomeLayout=HomeLayout;
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'modeling-editor-'));
for(const name of fs.readdirSync(path.join(root,'home3d')).filter(name=>name.endsWith('.mjs'))){
  const text=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replace(/(['"])\.\.\/(home-appearance-model|home-device-identity|home-layout-model)\.js\1/g,(_m,_q,name)=>JSON.stringify(pathToFileURL(path.join(root,name+'.js')).href)).replace("'../device-feedback-policy.js'",JSON.stringify(pathToFileURL(path.join(root,'device-feedback-policy.js')).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(root,url.startsWith('/')?'.'+url:'home3d/'+url)).href));
  fs.writeFileSync(path.join(dir,name),text);
}
const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
const {Home3DApp}=await import(pathToFileURL(path.join(dir,'app.mjs')));
const {furnishingObject}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint,objectPartFootprints}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=()=>({id:'synthetic-room',name:'示例空间',x:0,z:0,rotation:0,height:3,color:'#445566',spaceId:null,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[]}});
function box(id,{x=0,z=0,y=.5,width=1,depth=1,height=1,rotation=0,hidden=false,roomId='synthetic-room'}={}){
  const group=new THREE.Group();group.add(new THREE.Mesh(new THREE.BoxGeometry(width,height,depth),new THREE.MeshStandardMaterial()));
  group.position.set(x,y,z);group.rotation.y=rotation;group.visible=!hidden;group.userData={type:'furniture',id,roomId,key:id.split('::')[1],baseScale:1,label:'示例家具'};
  return group;
}
function fixture(objects=[box('synthetic-room::a')],r=room()){
  const scene=Object.assign(Object.create(HomeScene.prototype),{layout:{rooms:[r],devices:[]},furnitureNodes:new Map(objects.map(object=>[object.userData.id,object]))});
  return {scene,room:r,objects};
}
test('dragging onto another furniture footprint is rejected without mutating either object',()=>{
  const a=box('synthetic-room::a'),b=box('synthetic-room::b',{x:1.5});
  const {scene}=fixture([a,b]),before=a.position.toArray();
  assert.equal(scene.furnitureFits(a.userData.id,{x:1.5}),false);
  assert.deepEqual(a.position.toArray(),before);assert.deepEqual(b.position.toArray(),[1.5,.5,0]);
});
test('a narrow concave notch cannot be skipped by sparse point sampling',()=>{
  const r=room();r.points=[{x:0,z:0},{x:6,z:0},{x:6,z:6},{x:2.3,z:6},{x:2.3,z:.2},{x:2.2,z:.2},{x:2.2,z:6},{x:0,z:6}];
  const a=box('synthetic-room::a',{x:2.5,z:2.5,width:3,depth:3});
  const {scene}=fixture([a],r);assert.equal(scene.furnitureFits(a.userData.id),false);
});
test('vertical separation, hidden furniture and other rooms do not block a valid placement',()=>{
  const a=box('synthetic-room::a'),high=box('synthetic-room::high',{y:2,height:.5}),hidden=box('synthetic-room::hidden',{hidden:true}),outside=box('other-room::a',{roomId:'other-room'});
  const {scene}=fixture([a,high,hidden,outside]);assert.equal(scene.furnitureFits(a.userData.id),true);
  high.position.y=.75;assert.equal(scene.furnitureFits(a.userData.id),false);
});
test('rotated footprints fit exactly and source room transforms remain unchanged',()=>{
  const r=room();r.x=12;r.z=-4;r.rotation=35;r.points=[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}];
  const a=box('synthetic-room::a',{width:3,depth:.3,rotation:Math.PI/4}),parent=new THREE.Group();parent.position.set(r.x,0,r.z);parent.rotation.y=-r.rotation*Math.PI/180;parent.add(a);
  const {scene}=fixture([a],r),before=JSON.stringify(r),pose=a.position.toArray();
  assert.equal(scene.furnitureFits(a.userData.id),true);assert.equal(scene.furnitureFits(a.userData.id,{x:1.7}),false);
  assert.equal(JSON.stringify(r),before);assert.deepEqual(a.position.toArray(),pose);assert.equal(a.rotation.y,Math.PI/4);
});
test('the selected object never collides with itself and ceiling overflow is rejected',()=>{
  const a=box('synthetic-room::a',{height:2.8,y:1.4});const {scene}=fixture([a]);
  assert.equal(scene.furnitureFits(a.userData.id),true);assert.equal(scene.furnitureFits(a.userData.id,{scale:2}),false);
});
test('cancelling a furniture drag clears preview guides and never commits or mutates the source',()=>{
  const layout=HomeLayout.validate({...HomeLayout.empty(),rooms:[room()]}),before=JSON.stringify(layout),calls=[];
  const app=Object.assign(Object.create(Home3DApp.prototype),{layout,snap:true,scene:{furnitureData:()=>({roomId:'synthetic-room',x:0,z:0}),preview:(...args)=>calls.push(['preview',...args]),setGuides:()=>calls.push(['guides'])},commit:()=>{throw Error('cancel must not commit');},renderScene:()=>calls.push(['restore'])});
  const hit={type:'furniture',id:'synthetic-room::a'},start={x:0,z:0};
  app.drag({phase:'start',hit,point:start});app.drag({phase:'move',hit,start,point:{x:1,z:1}});app.drag({phase:'cancel'});
  assert.equal(JSON.stringify(layout),before);assert.equal(app.dragBase,null);assert.ok(calls.some(c=>c[0]==='preview'));assert.ok(calls.some(c=>c[0]==='restore'));assert.ok(calls.some(c=>c[0]==='guides'));
});
test('manual canonical table uses the dining asset without changing its saved model type',async()=>{
  const selected=box('synthetic-room::table');selected.userData.model='table';const group=new THREE.Group();group.add(selected);
  let loaded;const engine=new OwlnestScene({details:{enabled:false},setSelection(){},selected:null},()=>{},{loadModel:async request=>{loaded=request;return new THREE.Group();}});engine.modelCount=0;
  engine.furniture(room(),group);await engine.settled();assert.equal(loaded?.kind,'dining');assert.equal(selected.userData.model,'table');
});

test('floor rugs do not block moving a real manual chair placed above them',()=>{
  const r=room();r.decor={kind:'living',floor:'oak'};
  const preset=furnishingObject(r),rug=preset.children.find(object=>/_rug$/.test(object.userData.key));assert.ok(rug);
  const group=furnishingObject({...r,decor:{kind:'none',items:[{id:'synthetic-chair',model:'chair',x:0,z:0,rotation:0,scale:1}]}}),chair=group.children[0],floor=objectFootprint(rug);
  chair.position.x=floor.x;chair.position.z=floor.z;
  const {scene}=fixture([rug,chair],r);
  assert.equal(scene.furnitureFits(chair.userData.id),true);assert.equal(scene.furnitureFits(chair.userData.id,{rotation:90}),true);
});


test('a real preset L cabinet leaves its empty corner available for fridge rotation',()=>{
  const r=room();r.x=12;r.z=-7;r.rotation=33;r.decor={kind:'kitchen',items:[]};
  const group=furnishingObject(r),parent=new THREE.Group();parent.position.set(r.x,0,r.z);parent.rotation.y=-r.rotation*Math.PI/180;parent.add(group);parent.updateMatrixWorld(true);
  const fridge=group.children.find(o=>o.userData.key==='kitchen_fridge'),counter=group.children.find(o=>o.userData.key==='kitchen_counter');
  const {scene}=fixture(group.children,r),before=fridge.rotation.y;
  assert.equal(scene.furnitureFits(fridge.userData.id,{rotation:90}),true);
  assert.equal(scene.furnitureFits(fridge.userData.id,{rotation:-90}),true);
  const part=objectPartFootprints(counter)[0];
  assert.equal(scene.furnitureFits(fridge.userData.id,{x:part.x,z:part.z}),false,'a real cabinet component still blocks the fridge');
  assert.equal(scene.furnitureFits(fridge.userData.id,{x:20}),false,'room boundary remains authoritative');
  assert.equal(fridge.rotation.y,before,'checking does not rotate the live object');
});

test('part bounds conservatively include rotated children under nonuniform scales and transformed parents',()=>{
  const parent=new THREE.Group();parent.position.set(12,0,-9);parent.rotation.y=.63;
  const object=box('synthetic-room::scaled',{x:.3,z:-.2,width:1,depth:.5});object.scale.set(2,.7,.4);object.rotation.y=.5;
  object.children[0].rotation.set(.2,.8,.1);parent.add(object);parent.updateMatrixWorld(true);
  const [part]=objectPartFootprints(object),mesh=object.children[0],inverse=parent.matrixWorld.clone().invert();
  mesh.geometry.computeBoundingBox();const bounds=mesh.geometry.boundingBox;
  for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){
    const p=new THREE.Vector3(x,y,z).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
    assert.ok(p.x>=part.x-part.width/2-1e-8&&p.x<=part.x+part.width/2+1e-8);
    assert.ok(p.z>=part.z-part.depth/2-1e-8&&p.z<=part.z+part.depth/2+1e-8);
    assert.ok(p.y>=part.bottom-1e-8&&p.y<=part.top+1e-8);
  }
});

test('preset rug collision exemption is symmetric, boundary-limited and cannot be gained with a manual ID',()=>{
  const r=room();r.decor={kind:'living',items:[]};const preset=furnishingObject(r),rug=preset.children.find(o=>/_rug$/.test(o.userData.key));
  const bounds=objectFootprint(rug),solid=box('synthetic-room::solid',{x:bounds.x,z:bounds.z,y:.2,height:.4});
  const {scene}=fixture([rug,solid],r);
  assert.equal(scene.furnitureFits(rug.userData.id,{rotation:90}),true);
  assert.equal(scene.furnitureFits(solid.userData.id),true);
  assert.equal(scene.furnitureFits(rug.userData.id,{x:30}),false);
  rug.userData.model='table';assert.equal(scene.furnitureFits(rug.userData.id),false,'manual models are not preset rugs');
});

test('GLB replacement recomputes visible mesh parts instead of keeping schematic or hidden bounds',async()=>{
  const {GLTFLoader}=await import('../vendor/three/GLTFLoader.js');
  const bytes=fs.readFileSync(path.join(root,'vendor/owlnest/models/kitchenFridge.glb'));
  const parsed=await new Promise((resolve,reject)=>new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'',resolve,reject));
  const loaded=parsed.scene,bounds=new THREE.Box3().setFromObject(loaded),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
  const scale=.4/Math.max(size.x,size.z);loaded.scale.setScalar(scale);loaded.position.set(-center.x*scale,-bounds.min.y*scale,-center.z*scale);
  const selected=box('synthetic-room::loaded',{x:1,y:0,width:3,depth:1,height:1}),other=box('synthetic-room::other');
  const {scene}=fixture([selected,other]);assert.equal(scene.furnitureFits(selected.userData.id),false);
  const old=selected.children[0];old.visible=false;selected.add(loaded);
  const invisible=new THREE.Mesh(new THREE.BoxGeometry(20,20,20),new THREE.MeshBasicMaterial({visible:false}));selected.add(invisible);
  assert.ok(objectPartFootprints(selected).length>0);
  assert.equal(scene.furnitureFits(selected.userData.id,{rotation:90}),true,'loaded mesh uses its own live bounds');
  assert.equal(scene.furnitureFits(selected.userData.id,{x:0}),false,'visible loaded GLB still collides');
});
