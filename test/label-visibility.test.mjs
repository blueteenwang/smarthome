import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {SceneLabelVisibility} from '../home3d/label-visibility.mjs';
function fixture(maxQueries=32){
 const world=new THREE.Group(),architecture=new THREE.Group(),devices=new THREE.Group();world.add(architecture,devices);
 const camera=new THREE.PerspectiveCamera(55,1,.1,100);camera.position.set(0,1,6);camera.lookAt(0,1,0);
 const node=new THREE.Group();devices.add(node);const nodes=new Map([['device.synthetic',node]]),point={x:0,y:1,z:0},visibility=new SceneLabelVisibility(THREE,{maxQueries});
 const wall=(z=2,extra={})=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(3,3,.1),new THREE.MeshStandardMaterial(extra));mesh.position.set(0,1,z);mesh.userData={type:'room',roomSurface:true,wall:0};architecture.add(mesh);return mesh};
 const begin=(extra={})=>{return visibility.begin({camera,world,deviceNodes:nodes,layout:world,...extra})};
 const dispose=()=>world.traverse(n=>{n.geometry?.dispose();n.material?.dispose()});return{world,architecture,camera,node,nodes,point,visibility,wall,begin,dispose};
}
test('device labels require visible object, camera frustum and current focus without hiding objects',()=>{
 const f=fixture();try{
  let gate=f.begin();assert.equal(gate.deviceVisible('device.synthetic','room-a',f.point),true);assert.equal(gate.deviceVisible('missing','room-a',f.point),false);
  assert.equal(gate.deviceVisible('device.synthetic','room-a',{x:20,y:1,z:0}),false);assert.equal(gate.deviceVisible('device.synthetic','room-a',{x:0,y:1,z:8}),false);
  gate=f.begin({focusedRoomId:'room-b',viewFraming:'room'});assert.equal(gate.deviceVisible('device.synthetic','room-a',f.point),false);assert.equal(gate.roomVisible('room-a',f.point),false);assert.equal(f.node.visible,true);
  gate=f.begin({focusedRoomId:'room-b',viewFraming:'overview'});assert.equal(gate.deviceVisible('device.synthetic','room-a',f.point),true);
  f.node.parent.visible=false;assert.equal(gate.deviceVisible('device.synthetic','room-a',f.point),false);
 }finally{f.dispose()}
});
test('opaque walls and real wood doors block labels; clipping, hidden walls and smoked glass do not',()=>{
 for(const kind of ['opaque','clipped','hidden','glass']){
  const f=fixture();try{
   const wall=f.wall(2,kind==='glass'?{transparent:true,opacity:.46}:{});
   if(kind==='clipped')wall.material.clippingPlanes=[new THREE.Plane(new THREE.Vector3(0,-1,0),.3)];
   if(kind==='hidden')wall.visible=false;
   assert.equal(f.begin().deviceVisible('device.synthetic','room-a',f.point),kind!=='opaque');
  }finally{f.dispose()}
 }
});
test('stable camera reuses static architecture, ray objects and results; camera and cutaway changes invalidate',()=>{
 const f=fixture();try{
  const wall=f.wall(),plane=new THREE.Plane(new THREE.Vector3(0,-1,0),.3);wall.material.clippingPlanes=[plane];
  const gate=f.begin(),ray=gate.ray,frustum=gate.frustum,list=gate.occluders;let calls=0;const intersect=ray.intersectObjects.bind(ray);ray.intersectObjects=(...args)=>{calls++;return intersect(...args)};
  assert.equal(gate.deviceVisible('device.synthetic','room-a',f.point),true);f.begin().deviceVisible('device.synthetic','room-a',f.point);assert.equal(calls,1);assert.equal(gate.ray,ray);assert.equal(gate.frustum,frustum);assert.equal(gate.occluders,list);
  plane.constant=2.7;assert.equal(f.begin().deviceVisible('device.synthetic','room-a',f.point),false);assert.equal(calls,2);
  f.camera.position.set(4,1,1);f.camera.lookAt(0,1,0);assert.equal(f.begin().deviceVisible('device.synthetic','room-a',f.point),true);assert.equal(calls,3);
 }finally{f.dispose()}
});
test('bounded first-frame work defers labels without caching false occlusion and recovers next batch',()=>{
 const f=fixture(1);try{
  const gate=f.begin();assert.equal(gate.deviceVisible('device.synthetic','room-a',f.point),true);
  assert.equal(gate.roomVisible('room-a',{x:.2,y:1,z:0}),false);assert.equal(gate.results.size,1);
  assert.equal(f.begin().roomVisible('room-a',{x:.2,y:1,z:0}),true);assert.equal(gate.results.size,2);
 }finally{f.dispose()}
});


test('initial overlay pass updates room transforms once and evaluates cutaway planes in world coordinates above floor BASE',()=>{
 const f=fixture();try{
  const wall=f.wall(),plane=new THREE.Plane(new THREE.Vector3(0,-1,0),.41);wall.material.clippingPlanes=[plane];
  f.architecture.position.set(7,.11,-4);f.architecture.rotation.y=Math.PI/2;
  // No renderer or explicit world matrix update has run before the first labels.
  const transform=new THREE.Matrix4().compose(f.architecture.position,f.architecture.quaternion,f.architecture.scale);
  const point=new THREE.Vector3(0,1,0).applyMatrix4(transform),cameraPoint=new THREE.Vector3(0,1,6).applyMatrix4(transform);f.camera.position.copy(cameraPoint);f.camera.lookAt(point);
  let updates=0;const update=f.world.updateMatrixWorld.bind(f.world);f.world.updateMatrixWorld=(...args)=>{updates++;return update(...args)};
  assert.equal(f.begin().deviceVisible('device.synthetic','room-a',point),true);assert.equal(updates,1);
  plane.constant=2.81;assert.equal(f.begin().deviceVisible('device.synthetic','room-a',point),false);assert.equal(updates,1);
  wall.visible=false;assert.equal(f.begin().deviceVisible('device.synthetic','room-a',point),true);
  wall.visible=true;assert.equal(f.begin().deviceVisible('device.synthetic','room-a',point),false);
  f.architecture.position.x+=5;assert.equal(f.begin().deviceVisible('device.synthetic','room-a',point),true);assert.equal(updates,2);
 }finally{f.dispose()}
});

test('interior labels stay in the current room without mutating physical objects and recover on exit',()=>{
 const f=fixture();try{
  const gate=f.begin({focusedRoomId:'room-a',viewFraming:'interior'});
  assert.equal(gate.deviceVisible('device.synthetic','room-a',f.point),true);
  assert.equal(gate.roomVisible('room-a',f.point),true);
  assert.equal(gate.deviceVisible('device.synthetic','room-b',f.point),false);
  assert.equal(gate.roomVisible('room-b',f.point),false);assert.equal(f.node.visible,true);
  const resumed=f.begin({focusedRoomId:'room-a',viewFraming:'overview'});assert.equal(resumed.roomVisible('room-b',f.point),true);
  // Existing explicit device focus still selects its own room after leaving interior.
  const selected=f.begin({focusedRoomId:'room-b',viewFraming:'device'});assert.equal(selected.deviceVisible('device.synthetic','room-b',f.point),true);
 }finally{f.dispose();}
});

test('current-room prefilter reduces moving-camera ray queries before the existing 32-query budget',()=>{
 const f=fixture();try{
  for(let i=0;i<100;i++){const node=new THREE.Object3D();f.world.add(node);f.nodes.set('synthetic-'+i,node);}
  let calls=0;const ray=f.visibility.ray,intersect=ray.intersectObjects.bind(ray);ray.intersectObjects=(...args)=>{calls++;return intersect(...args)};
  const evaluate=framing=>{calls=0;const gate=f.begin({focusedRoomId:'room-a',viewFraming:framing});let visible=0;for(let i=0;i<100;i++)if(gate.deviceVisible('synthetic-'+i,i<8?'room-a':'room-b',f.point))visible++;return{queries:calls,visible};};
  const overview=evaluate('overview');assert.equal(overview.queries,32);
  f.camera.position.x+=.001;f.camera.lookAt(f.point.x,f.point.y,f.point.z);
  const interior=evaluate('interior');assert.equal(interior.queries,8);assert.equal(interior.visible,8);assert.equal(f.nodes.size,101);
  assert.ok([...f.nodes.values()].every(n=>n.visible));
  assert.equal(evaluate('overview').queries,32);
 }finally{f.dispose();}
});
