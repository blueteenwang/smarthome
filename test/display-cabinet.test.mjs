import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Appearance from '../home-appearance-model.js';
import {appearanceEditor,furnitureRows} from '../home3d/furniture-library.mjs';
import {DISPLAY_CABINET,createDisplayCabinet} from '../home3d/display-cabinet.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-display-cabinet-'));
const file=path.resolve('home3d/objects.mjs');
fs.writeFileSync(path.join(dir,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+b));
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);

test('glass display cabinet is a bookcase style with a reversible legacy alias and one simple style selector',()=>{
 const appearance={type:'bookcase',style:'glass',material:'default'};
 assert.deepEqual(Appearance.normalizeFurniture({model:'smoked_display_cabinet'}),appearance);
 assert.equal(Appearance.furnitureModel({appearance}),'smoked_display_cabinet');
 assert.equal(Appearance.furnitureModel({model:'bookcase'}),'bookcase');
 assert.equal(Appearance.furnitureModel({appearance:Appearance.updateFurniture(appearance,'style','standard')}),'bookcase');
 const rows=Appearance.catalog('furniture'),row=rows.find(r=>r.id==='bookcase');assert.deepEqual(row.styles.map(r=>r.id),['standard','glass','fitted','study_wall','side_open']);
 assert.equal(rows.filter(r=>r.id==='smoked_display_cabinet').length,0);
 assert.ok(furnitureRows(rows,{query:'烟灰 玻璃'}).some(r=>r.id==='bookcase'));
 const html=appearanceEditor('furniture',appearance);assert.ok(html.includes('value="glass" selected'));assert.equal((html.match(/aria-label="款式"/g)||[]).length,1);assert.ok(!html.includes('aria-label="材质"'));
});

test('two translucent +Z doors enclose shelves and subtle decor within an exact lightweight metre box',()=>{
 const root=createDisplayCabinet(THREE);
 try{
  const bounds=new THREE.Box3().setFromObject(root),size=bounds.getSize(new THREE.Vector3());near(size.x,.85);near(size.y,2.5);near(size.z,.38);near(bounds.min.y,0);assert.equal(DISPLAY_CABINET.front,'+z');
  const doors=root.children.filter(n=>n.name==='smoked_glass_door');assert.equal(doors.length,2);assert.equal(root.children.filter(n=>n.name==='interior_shelf').length,5);
  for(const door of doors){assert.ok(door.position.z>0);assert.equal(door.material.transparent,true);assert.equal(door.material.depthWrite,false);assert.ok(door.material.opacity>.2&&door.material.opacity<.6);assert.ok(door.material.roughness<.25)}
  let triangles=0;root.traverse(n=>{assert.ok(!n.isLight);if(n.isMesh)triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;for(const value of Object.values(n.material||{}))assert.ok(!value?.isTexture)});assert.ok(triangles<1000);assert.ok(root.children.length<35);
 }finally{disposeTree(root)}
});

test('custom colors affect framing while glass, shelves, back and decor retain their original materials',()=>{
 const root=createDisplayCabinet(THREE),fixed=new Map();root.traverse(n=>{if(n.material?.userData.furnitureFinish===false)fixed.set(n.name,n.material.color.getHexString())});
 try{
  for(const color of ['#8b795f','#506874']){tintFurniture(root,color,true);root.traverse(n=>{if(n.material)assert.equal(n.material.color.getHexString(),fixed.get(n.name)||color.slice(1))});assert.equal(root.getObjectByName('smoked_glass_door').material.depthWrite,false)}
  const resources=new Set(),counts=new Map();root.traverse(n=>{if(n.isInstancedMesh)resources.add(n);if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const r of resources){counts.set(r,0);r.addEventListener('dispose',()=>counts.set(r,counts.get(r)+1))}disposeTree(root);for(const count of counts.values())assert.equal(count,1);
 }catch(error){disposeTree(root);throw error}
});

test('manual display cabinet preserves metadata, floor anchor, independent dimensions and rotated placement',()=>{
 const previous=globalThis.HomeLayout;globalThis.HomeLayout={roomKind:()=> 'none',furnishingZone:()=>({x:7,z:-4,width:5,depth:5}),furnitureCatalog:[]};
 try{
  const furnishing=furnishingObject({id:'synthetic-room',height:3,points:[{x:4,z:-7},{x:10,z:-7},{x:10,z:-1},{x:4,z:-1}],decor:{kind:'none',items:[{id:'display',model:'smoked_display_cabinet',x:7,z:-4,rotation:90,axisScale:{x:1.2,y:.9,z:1.1}}]}});
  try{const child=furnishing.children[0],bounds=new THREE.Box3().setFromObject(child),size=bounds.getSize(new THREE.Vector3());assert.equal(child.userData.displayCabinet.doors,2);near(size.x,.38*1.1);near(size.z,.85*1.2);near(size.y,2.5*.9);near(bounds.min.y,.12);near(child.position.x,7);near(child.position.z,-4);near(child.rotation.y,-Math.PI/2)}finally{disposeTree(furnishing)}
 }finally{globalThis.HomeLayout=previous}
});

test('opaque frame batching preserves every original box, world envelope, shadows and ray hits with eight fewer draws',()=>{
 const root=createDisplayCabinet(THREE),reference=new THREE.Group(),material=root.getObjectByName('cabinet_side').material;
 const specs=[
  ['cabinet_side',[.018,2.5,.38],[[-.416,1.25,0],[.416,1.25,0]]],
  ['cabinet_cap',[.814,.032,.38],[[0,.016,0],[0,2.484,0]]],
  ['narrow_door_stile',[.012,2.406,.018],[[-.404,1.25,.181],[-.007,1.25,.181],[.007,1.25,.181],[.404,1.25,.181]]],
  ['narrow_door_rail',[.385,.012,.018],[[-.2055,.053,.181],[-.2055,2.447,.181],[.2055,.053,.181],[.2055,2.447,.181]]],
 ];
 try{
  let meshes=0,triangles=0;root.traverse(n=>{if(n.isMesh){meshes++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3*(n.isInstancedMesh?n.count:1)}});
  assert.equal(meshes,25);assert.equal(triangles,432);
  root.position.set(3,.12,-4);root.rotation.y=.7;root.scale.set(1.2,.9,1.1);
  reference.position.copy(root.position);reference.rotation.copy(root.rotation);reference.scale.copy(root.scale);
  root.updateMatrixWorld(true);reference.updateMatrixWorld(true);
  const actualFrame=new THREE.Box3(),expectedFrame=new THREE.Box3();
  for(const [name,size,positions] of specs){
   const batch=root.getObjectByName(name);assert.ok(batch.isInstancedMesh);assert.equal(batch.count,positions.length);
   assert.equal(batch.userData.lightingInstances,true);assert.equal(batch.material,material);assert.equal(batch.material.transparent,false);
   assert.equal(batch.castShadow,true);assert.equal(batch.receiveShadow,true);
   assert.deepEqual([batch.geometry.parameters.width,batch.geometry.parameters.height,batch.geometry.parameters.depth],size);
   const matrix=new THREE.Matrix4();
   positions.forEach(([x,y,z],i)=>{
    batch.getMatrixAt(i,matrix);const center=new THREE.Vector3().setFromMatrixPosition(matrix);near(center.x,x);near(center.y,y);near(center.z,z);
    const box=new THREE.Mesh(batch.geometry,material);box.position.set(x,y,z);reference.add(box);box.updateWorldMatrix(true,false);expectedFrame.union(new THREE.Box3().setFromObject(box));
    const target=new THREE.Vector3(x,y,z).applyMatrix4(root.matrixWorld),direction=new THREE.Vector3(0,0,-1).transformDirection(root.matrixWorld);
    const hits=new THREE.Raycaster(target.clone().addScaledVector(direction,-1),direction).intersectObject(batch);
    assert.ok(hits.some(hit=>hit.instanceId===i),`${name} instance ${i} stays pickable`);
   });
   actualFrame.union(new THREE.Box3().setFromObject(batch));
  }
  for(const key of ['min','max'])for(const axis of ['x','y','z'])near(actualFrame[key][axis],expectedFrame[key][axis]);
  assert.equal(root.children.filter(n=>n.name==='smoked_glass_door').length,2);
  assert.equal(root.children.filter(n=>n.name==='vertical_interior_light_strip').length,2);
  assert.equal(root.children.filter(n=>n.name==='shelf_underside_light_strip').length,4);
  assert.equal(root.children.filter(n=>n.name==='interior_shelf').length,5);
 }finally{disposeTree(root)}
});

test('each frame instance retains its own spatial room-light response and restores its base tint',async()=>{
 const {RoomLighting}=await import('../home3d/lighting.mjs'),{default:Model}=await import('../home-layout-model.js');
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=Model;
 const root=createDisplayCabinet(THREE),scene=new THREE.Scene(),group=new THREE.Group();scene.add(group);group.add(root);
 const room={id:'synthetic',spaceId:'synthetic-area',x:0,z:0,rotation:0,height:3,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
 const effect=new RoomLighting(THREE,scene,Model,{reduced:true});
 try{
  effect.sync({rooms:[room],devices:[{entityId:'light.synthetic',roomId:room.id,x:-.416,z:0,y:2.6,lighting:{type:'ceiling',range:1}}]},
   {devices:[{entity_id:'light.synthetic',state:'on',attributes:{brightness:255}}]},new Map([[room.id,group]]));effect.tick(.1);
  const sides=root.getObjectByName('cabinet_side'),target=effect.rooms.get(room.id).materialTargets.find(t=>t.node===sides);
  assert.equal(target.instances.length,2);near(target.instances[0].x,-.416);near(target.instances[1].x,.416);
  assert.ok(sides.instanceColor.array[0]>sides.instanceColor.array[3]);
  const values=Array.from(sides.instanceColor.array);effect.tick(.1);assert.deepEqual(Array.from(sides.instanceColor.array),values);
  effect.dispose();assert.deepEqual(Array.from(sides.instanceColor.array),[1,1,1,1,1,1]);
 }finally{effect.dispose();disposeTree(root);globalThis.HomeLayout=previous}
});
