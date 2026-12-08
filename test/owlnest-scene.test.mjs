import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import HomeLayout from '../home-layout-model.js';
import {OwlnestScene,localFurnitureBounds} from '../home3d/owlnest-scene.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';

globalThis.HomeLayout=HomeLayout;
const rectangle=(id,x=0,z=0,width=4,depth=4)=>({id,name:'示例空间 '+id,spaceId:null,x,z,rotation:0,height:2.7,color:'#445566',points:[{x:0,z:0},{x:width,z:0},{x:width,z:depth},{x:0,z:depth}],openings:[],decor:{kind:'living',floor:'oak',wallColor:'#e5e1d6'}});
const layout=rooms=>({version:1,rooms,devices:[],hiddenDevices:[],plan:null});
const materials=mesh=>Array.isArray(mesh.material)?mesh.material:[mesh.material];
function disposeTree(object){
  const seen=new Set();
  object.traverse(node=>{
    if(node.geometry&&!seen.has(node.geometry)){seen.add(node.geometry);node.geometry.dispose();}
    for(const material of node.material?materials(node):[]){
      if(seen.has(material))continue;seen.add(material);
      for(const value of Object.values(material))if(value?.isTexture&&!seen.has(value)){seen.add(value);value.dispose();}
      material.dispose();
    }
  });
}
function fixture(options={}){
  const disposed=[],view={world:new THREE.Group(),camera:new THREE.PerspectiveCamera(),controls:{target:new THREE.Vector3()},renderer:{},edit:false,cutaway:true,presentation:true,details:{enabled:false},selected:{type:'room',id:'synthetic-a'},setSelection(value){this.selection=value;}};
  view.camera.position.set(8,8,8);
  const renderer=new OwlnestScene(view,object=>{disposed.push(object);disposeTree(object);},options);
  return {view,renderer,disposed};
}
function attach(f,source){
  const prepared=f.renderer.prepare(source);assert.ok(prepared);
  const nodes=new Map(source.rooms.map(room=>{
    const group=new THREE.Group();group.position.set(room.x,0,room.z);group.rotation.y=-room.rotation*Math.PI/180;f.view.world.add(group);return [room.id,group];
  }));
  prepared.attach(nodes);f.view.world.updateMatrixWorld(true);return nodes;
}
test('same-colour adjacent rooms retain isolated paint and floor textures and canonical picking ownership',()=>{
  const previous=globalThis.document;
  // Exercise actual upstream CanvasTexture production without a browser/GPU.
  const noop=()=>{};
  globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({createLinearGradient:()=>({addColorStop:noop})},{get:(object,key)=>object[key]??noop,set:(object,key,value)=>{object[key]=value;return true;}})})};
  try{
    const f=fixture(),source=layout([rectangle('synthetic-a'),rectangle('synthetic-b',4)]),before=JSON.stringify(source),nodes=attach(f,source);
    const floors=[...nodes.values()].map(group=>group.children.find(node=>node.name.startsWith('room_')));
    assert.ok(floors.every(Boolean));assert.notEqual(floors[0].material,floors[1].material);
    assert.ok(floors[0].material.map?.isTexture);assert.notEqual(floors[0].material.map,floors[1].material.map);
    const originalColor=floors[1].material.color.getHex();floors[0].material.color.set('#ff0000');assert.equal(floors[1].material.color.getHex(),originalColor);
    let shared=[];
    for(const [roomId,group]of nodes)group.traverse(node=>{
      if(!node.isMesh)return;
      assert.equal(node.userData.id,roomId);assert.equal(node.userData.type,'room');assert.equal(node.userData.roomSurface,true);
      if(node.userData.owlnestWall===1&&[1,2].includes(node.userData.owlnestSide))shared.push(node);
    });
    assert.ok(shared.length>=2);assert.deepEqual(new Set(shared.map(node=>node.userData.id)),new Set(['synthetic-a','synthetic-b']));
    assert.notEqual(shared.find(node=>node.userData.id==='synthetic-a').material,shared.find(node=>node.userData.id==='synthetic-b').material);assert.equal(JSON.stringify(source),before);assert.equal(f.renderer.status.engine,'owlnest');
    disposeTree(f.view.world);
  }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
test('world-space floors keep metre placement and .11 m top elevation under rotated room attachment',()=>{
  const room=rectangle('synthetic-rotated',8,-3,4,2);room.rotation=90;
  const f=fixture(),nodes=attach(f,layout([room])),group=nodes.get(room.id),floor=group.children.find(node=>node.name.startsWith('room_'));
  const box=new THREE.Box3().setFromObject(floor);
  assert.ok(Math.abs(box.min.x-6)<.0001);assert.ok(Math.abs(box.max.x-8)<.0001);
  assert.ok(Math.abs(box.min.z+3)<.0001);assert.ok(Math.abs(box.max.z-1)<.0001);
  assert.ok(Math.abs(box.max.y-.11)<.0001);assert.ok(Math.abs(box.min.y-.09)<.0001);
  assert.equal(group.position.x,8);assert.ok(Math.abs(group.rotation.y+Math.PI/2)<1e-10);assert.equal(floor.userData.id,room.id);
});
test('cutaway clips walls and windows while keeping a bounded recognizable door assembly',()=>{
  const room=rectangle('synthetic-a');room.openings=[{type:'window',wall:0,offset:.5,width:1.2},{type:'door',wall:1,offset:.5,width:.9}];
  const f=fixture(),nodes=attach(f,layout([room])),group=nodes.get(room.id),openingGroups=group.children.filter(node=>node.name.startsWith('plan_opening_'));
  assert.equal(openingGroups.length,2);let leaves=0,meshes=0;
  group.traverse(node=>{
    if(node.userData.owlnestLeaf)leaves++;
    if(!node.isMesh||node.name.startsWith('room_'))return;
    for(const material of materials(node)){
      assert.equal(material.clippingPlanes.length,1);assert.equal(material.clipShadows,true);
      assert.deepEqual(material.clippingPlanes[0].normal.toArray(),[0,-1,0]);const owner=node.parent?.name?.startsWith('plan_opening_')?node.parent:null;
      const expected=f.renderer.clips.some(c=>c.openingHeight!==undefined&&c.plane===material.clippingPlanes[0])?1.16:.66;
      assert.ok(Math.abs(material.clippingPlanes[0].constant-expected)<1e-10);
    }
    assert.equal(node.userData.id,room.id);meshes++;
  });
  assert.ok(meshes>8);assert.ok(leaves>0);assert.equal(f.view.renderer.localClippingEnabled,true);
});
test('unrepresentable overlapping rooms request compatibility without changing layout',()=>{
  const f=fixture(),source=layout([rectangle('synthetic-a'),rectangle('synthetic-b',2,2)]),before=JSON.stringify(source);
  assert.equal(f.renderer.prepare(source),null);assert.deepEqual(f.renderer.status,{engine:'compatible',reason:'layout-needs-review'});assert.equal(JSON.stringify(source),before);assert.equal(f.view.world.children.length,0);
  f.renderer.enabled=false;assert.equal(f.renderer.prepare(layout([rectangle('synthetic-a')])),null);assert.equal(f.renderer.status.engine,'compatible');
});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {resolve,reject,promise};};
function furnitureFixture(loadModel){
  const f=fixture({loadModel}),room=rectangle('synthetic-a'),group=new THREE.Group(),object=new THREE.Group();
  const original=new THREE.Mesh(new THREE.BoxGeometry(2,.8,1),new THREE.MeshStandardMaterial());original.position.set(.2,.4,-.1);object.add(original);
  object.userData={type:'furniture',id:'synthetic-a::observed_0',key:'observed_0'};
  object.position.set(1,.12,-1);object.rotation.y=.5;object.scale.setScalar(1.2);group.add(object);
  room.decor.reconstruction={items:[{kind:'sofa'}]};f.renderer.prepare(layout([room]));return {...f,room,group,object,original};
}
test('late furniture results cannot replace a newer scene or a disposed view',async()=>{
  for(const close of [false,true]){
    const pending=deferred(),f=furnitureFixture(()=>pending.promise);f.renderer.furniture(f.room,f.group);const result=f.renderer.settled();
    if(close)f.renderer.dispose();else f.renderer.prepare(layout([rectangle('synthetic-new')]));
    const late=new THREE.Group();pending.resolve(late);assert.deepEqual(await result,[false]);assert.deepEqual(f.object.children,[f.original]);assert.ok(f.disposed.includes(late));
  }
});
test('furniture replacement preserves local footprint, parent transform, selection and fallback',async()=>{
  let requested;const replacement=new THREE.Group();replacement.add(new THREE.Mesh(new THREE.BoxGeometry(2,.8,1),new THREE.MeshStandardMaterial()));replacement.children[0].position.y=.4;
  const f=furnitureFixture(options=>{requested=options;return Promise.resolve(replacement);}),before=localFurnitureBounds(f.object),worldBefore=new THREE.Box3().setFromObject(f.object);
  f.renderer.furniture(f.room,f.group);assert.deepEqual(await f.renderer.settled(),[true]);
  assert.equal(requested.kind,'sofa');assert.ok(Math.abs(requested.width-2)<1e-9);assert.ok(Math.abs(requested.height-.8)<1e-7);assert.ok(Math.abs(requested.depth-1)<1e-9);
  const after=localFurnitureBounds(f.object),worldAfter=new THREE.Box3().setFromObject(f.object);
  assert.ok(before.min.distanceTo(after.min)<1e-8);assert.ok(before.max.distanceTo(after.max)<1e-8);assert.ok(worldBefore.min.distanceTo(worldAfter.min)<1e-8);assert.ok(worldBefore.max.distanceTo(worldAfter.max)<1e-8);
  assert.equal(f.object.userData.id,'synthetic-a::observed_0');assert.equal(f.object.rotation.y,.5);assert.equal(f.object.scale.x,1.2);assert.equal(f.view.selection,f.view.selected);
  assert.ok(f.renderer.retired.includes(f.original));assert.equal(f.disposed.includes(f.original),false);f.renderer.clearRetired();assert.ok(f.disposed.includes(f.original));
  const fail=furnitureFixture(()=>Promise.reject(Error('offline')));fail.renderer.furniture(fail.room,fail.group);assert.deepEqual(await fail.renderer.settled(),[false]);assert.deepEqual(fail.object.children,[fail.original]);
});

test('different room heights clip a taller shared wall to each owner even with cutaway disabled',()=>{
  const first=rectangle('synthetic-a'),second=rectangle('synthetic-b',4);second.height=3.4;
  const f=fixture();f.view.cutaway=false;const nodes=attach(f,layout([first,second]));
  let lower=0,higher=0;
  for(const [roomId,group]of nodes)group.traverse(node=>{
    if(!node.isMesh||node.userData.owlnestWall!==1)return;
    for(const material of materials(node)){
      assert.equal(material.clippingPlanes.length,1);
      assert.ok(Math.abs(material.clippingPlanes[0].constant-(roomId===first.id?2.83:3.53))<1e-10);
    }
    if(roomId===first.id)lower++;else higher++;
  });
  assert.ok(lower>0);assert.ok(higher>0);
});
test('real raycasting skips clipped architectural triangles and selects the furniture visibly behind them',()=>{
  const f=fixture();attach(f,layout([rectangle('synthetic-a')]));
  const furniture=new THREE.Mesh(new THREE.BoxGeometry(.8,.8,.8),new THREE.MeshStandardMaterial());
  furniture.position.set(2,1.5,2);furniture.userData={type:'furniture',id:'synthetic-a::manual-sofa'};f.view.world.add(furniture);f.view.world.updateMatrixWorld(true);
  const ray=new THREE.Raycaster(new THREE.Vector3(2,1.5,-4),new THREE.Vector3(0,0,1)),hits=ray.intersectObject(f.view.world,true);
  assert.ok(hits.length>2);assert.equal(hits[0].object.userData.type,'room');assert.equal(isRenderedHit(hits[0]),false);
  const visible=hits.filter(isRenderedHit);assert.ok(visible.length);assert.equal(visible[0].object,furniture);
});
