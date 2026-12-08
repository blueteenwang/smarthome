import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {RoomLighting,containedLightBeam} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
function fixture({lowPower=false}={}){
 const room={id:'review-room',name:'Synthetic room',spaceId:'review-area',x:7,z:-3,height:2.7,rotation:37,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],openings:[],decor:{kind:'none'}};
 const device={entity_id:'light.synthetic_physical_review',state:'on',available:true,stateObservation:{status:'fresh'},attributes:{friendly_name:'Synthetic ceiling',brightness:255}};
 const layout={...G.empty(),rooms:[room],devices:[{entityId:device.entity_id,roomId:room.id,x:0,z:0,y:2.6,rotation:0,lighting:{type:'ceiling',range:3,intensity:1}}]},catalog={devices:[device]};
 const scene=new THREE.Scene(),group=new THREE.Group();group.position.set(room.x,0,room.z);group.rotation.y=-room.rotation*Math.PI/180;scene.add(group);
 const lighting=new RoomLighting(THREE,scene,G,{realLights:true,lowPower,reduced:false}),nodes=new Map([[room.id,group]]);
 const sync=()=>lighting.sync(layout,catalog,nodes);sync();lighting.tick(.1);
 return {room,device,layout,catalog,scene,group,nodes,lighting,sync};
}
for(const lowPower of [false,true])test(`real spots preserve fixed ${lowPower?1:2} budget and targets through steady ticks`,()=>{
 const f=fixture({lowPower});try{
  assert.equal(f.lighting.spotSlots.length,lowPower?1:2);assert.equal(f.lighting.slots.length,lowPower?3:6);
  const slots=[...f.lighting.spotSlots],targets=slots.map(light=>light.target),lit=slots.find(light=>light.visible);
  assert.ok(lit?.isSpotLight);assert.equal(lit.castShadow,false);assert.ok(lit.intensity>0&&lit.intensity<=1800);assert.equal(lit.layers.mask,1);
  f.scene.updateMatrixWorld(true);const source=lit.getWorldPosition(new THREE.Vector3()),target=lit.target.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.hypot(source.x-target.x,source.z-target.z)<1e-8);assert.ok(source.y>target.y);assert.equal(lit.parent,f.group);assert.equal(lit.target.parent,f.group);
  for(let i=0;i<100;i++)f.lighting.tick(.1);
  assert.deepEqual(f.lighting.spotSlots,slots);assert.deepEqual(slots.map(light=>light.target),targets);assert.ok(slots.every(light=>light.castShadow===false));
 }finally{f.lighting.dispose();}
});
test('real spot cannot retain old illumination after direct catalog unknown or immediate OFF sync',()=>{
 const f=fixture();try{
  assert.ok(f.lighting.spotSlots.some(light=>light.intensity>0));
  f.device.state='unknown';f.lighting.tick(.01);assert.ok(f.lighting.spotSlots.every(light=>light.intensity===0&&!light.visible));
  f.device.state='on';f.sync();f.lighting.tick(.1);assert.ok(f.lighting.spotSlots.some(light=>light.intensity>0));
  f.device.state='off';f.sync();assert.ok(f.lighting.spotSlots.every(light=>light.intensity===0&&!light.visible));
  f.lighting.tick(.01);assert.ok(f.lighting.spotSlots.every(light=>light.intensity===0&&!light.visible));
  f.device.state='on';f.device.stateObservation.status='stale';f.sync();f.lighting.tick(.1);assert.ok(f.lighting.spotSlots.every(light=>light.intensity===0&&!light.visible));
 }finally{f.lighting.dispose();}
});
test('concave room cone stays inside its floor boundary and unsafe tilted or edge candidates fall back',()=>{
 const room={points:[{x:0,z:0},{x:5,z:0},{x:5,z:2},{x:2,z:2},{x:2,z:5},{x:0,z:5}]},field={origin:{x:1,z:1},target:{x:1,z:1},height:2.6,rx:4,rz:4};
 const beam=containedLightBeam(room,field);assert.ok(beam);const radius=Math.tan(beam.angle)*beam.height;
 for(let i=0;i<64;i++){const angle=i/64*Math.PI*2;assert.ok(G.inside({x:1+Math.cos(angle)*radius,z:1+Math.sin(angle)*radius},room.points));}
 assert.equal(containedLightBeam(room,{...field,target:{x:1.1,z:1}}),null);
 assert.equal(containedLightBeam(room,{...field,origin:{x:4,z:4},target:{x:4,z:4}}),null);
 assert.equal(containedLightBeam(room,{...field,origin:{x:.1,z:1},target:{x:.1,z:1}}),null);
 assert.equal(containedLightBeam(room,{...field,height:.1}),null);
});
test('prepare rebuild detaches real light ownership before old room disposal and dispose removes both targets and lights',()=>{
 const f=fixture(),lights=[...f.lighting.spotSlots],targets=lights.map(light=>light.target);
 f.lighting.prepareRebuild();assert.ok(lights.every(light=>light.parent===f.scene&&light.intensity===0&&!light.visible));assert.ok(targets.every(target=>target.parent===f.scene));
 f.group.removeFromParent();f.lighting.dispose();assert.ok(lights.every(light=>light.parent===null));assert.ok(targets.every(target=>target.parent===null));assert.equal(f.lighting.spotSlots.length,0);
});
test('single real-light budget follows focused room over a brighter remote lamp and safely falls back when focused source is unavailable',()=>{
 const f=fixture({lowPower:true});
 const room={...f.room,id:'review-focused-room',spaceId:'review-focused-area',x:-7,z:8,rotation:13,points:f.room.points.map(point=>({...point}))};
 const device={...f.device,entity_id:'light.synthetic_focused_review',attributes:{friendly_name:'Synthetic dim ceiling',brightness:32},stateObservation:{status:'fresh'}};
 const group=new THREE.Group();group.position.set(room.x,0,room.z);group.rotation.y=-room.rotation*Math.PI/180;f.scene.add(group);
 f.layout.rooms.push(room);f.layout.devices.push({...f.layout.devices[0],entityId:device.entity_id,roomId:room.id});f.catalog.devices.push(device);f.nodes.set(room.id,group);
 const slot=f.lighting.spotSlots[0],target=slot.target;
 try {
  f.sync();f.lighting.tick(.1);assert.equal(slot.userData.sourceId,f.device.entity_id);
  f.lighting.focusedRoomId=room.id;f.lighting.tick(.1);assert.equal(slot.userData.sourceId,device.entity_id);assert.equal(slot.parent,group);assert.ok(slot.visible&&slot.intensity>0);
  device.state='unavailable';f.lighting.tick(.1);assert.equal(slot.userData.sourceId,f.device.entity_id);assert.equal(slot.parent,f.group);
  f.lighting.focusedRoomId=null;f.lighting.tick(.1);assert.equal(slot.userData.sourceId,f.device.entity_id);
  assert.equal(f.lighting.spotSlots.length,1);assert.equal(f.lighting.spotSlots[0],slot);assert.equal(slot.target,target);
 }finally{f.lighting.dispose();}
});
