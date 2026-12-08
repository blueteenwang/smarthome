import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {roomPresence,presencePulse,PresenceOverlay} from '../home3d/spatial-presence.mjs';
const now=100000;
const room={id:'synthetic-room',spaceId:'synthetic-space',x:3,z:4,rotation:30,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]};
const observed=(extra={})=>({id:room.id,spaceId:room.spaceId,occupancy:{value:'occupied',phase:'presence',freshness:'fresh',observedAt:now-1000,expiresAt:now+10000,confidence:1,...extra}});
test('presence phases distinguish sustained presence, motion, held and pending without a person position',()=>{
 for(const [phase,kind,label]of [['presence','presence','有人'],['motion-active','motion','检测到移动'],['motion-held','held','可能仍有人'],['absence-pending','pending','等待离开确认']]){
  const state=roomPresence(room,observed({phase}),{now});assert.equal(state.kind,kind);assert.equal(state.label,label);assert.equal(state.show,true);assert.equal(state.position,undefined);assert.equal(state.identity,undefined);
 }
});
test('fresh absence does not illuminate a room and no evidence introduces no label',()=>{
 assert.equal(roomPresence(room,observed({value:'vacant',phase:'vacant'}),{now}).show,false);
 assert.equal(roomPresence(room,{id:room.id,spaceId:room.spaceId,occupancy:{value:'unknown',freshness:'unknown'}},{now}).show,false);
});
test('expiry uses the earlier source expiry and sixty-second maximum, not HA last changed',()=>{
 const a=roomPresence(room,observed({expiresAt:now}),{now});assert.equal(a.kind,'unknown');assert.equal(a.label,'待确认');
 const b=roomPresence(room,observed({observedAt:now-60000,expiresAt:now+200000}),{now});assert.equal(b.kind,'unknown');
 assert.equal(roomPresence(room,observed({observedAt:now+1}),{now}).kind,'unknown');
 assert.equal(roomPresence(room,observed({confidence:0}),{now}).kind,'unknown');
});
test('source mismatch, stale request, expired evidence and current conflicts cannot become occupied',()=>{
 assert.equal(roomPresence(room,{...observed(),spaceId:'synthetic-other'},{now}).show,false);
 assert.equal(roomPresence(room,{...observed(),id:'synthetic-other'},{now}).show,false);
 assert.equal(roomPresence(room,observed(),{now,stale:true}).kind,'unknown');
 assert.equal(roomPresence(room,observed({reason:'conflict',phase:'conflict'}),{now}).kind,'conflict');
 assert.equal(roomPresence(room,observed({reason:'conflict',phase:'conflict',expiresAt:now-1}),{now}).kind,'unknown');
});
test('motion has a short evidence-age pulse and reduced motion stays static',()=>{
 const state=roomPresence(room,observed({phase:'motion-active',observedAt:now}),{now});
 assert.notEqual(presencePulse(state,now+150),1);assert.equal(presencePulse(state,now+5000),1);assert.equal(presencePulse(state,now+150,{reduced:true}),1);
});
test('THREE overlay reuses geometry across observations and adds no lights or hit targets',()=>{
 const scene=new THREE.Scene(),overlay=new PresenceOverlay(THREE,scene);overlay.rebuild({rooms:[room]});overlay.setActive(true);
 const geometry=overlay.rows[0].fill.geometry;overlay.setContext({rooms:[observed()]},{now});overlay.tick(.2,now,{reduced:true});
 assert.equal(overlay.rows[0].fill.geometry,geometry);assert.equal(overlay.rows[0].fill.material.opacity,.085);
 let lights=0;scene.traverse(n=>{if(n.isLight)lights++;});assert.equal(lights,0);
 const hits=[];overlay.rows[0].fill.raycast(null,hits);overlay.rows[0].line.raycast(null,hits);assert.deepEqual(hits,[]);
 assert.equal(overlay.rows[0].group.position.x,3);assert.equal(overlay.rows[0].group.rotation.y,-Math.PI/6);
 overlay.dispose();assert.equal(scene.children.length,0);
});
test('editing, inactive state and expired observations remove the occupied floor effect',()=>{
 const scene=new THREE.Scene(),overlay=new PresenceOverlay(THREE,scene);overlay.rebuild({rooms:[room]});overlay.setContext({rooms:[observed()]},{now});overlay.setActive(true);overlay.tick(.2,now,{reduced:true});
 overlay.setEdit(true);assert.equal(overlay.group.visible,false);overlay.setEdit(false);assert.equal(overlay.group.visible,true);
 overlay.setActive(false);assert.equal(overlay.group.visible,false);overlay.setActive(true);overlay.tick(.2,now+10001,{reduced:true});assert.equal(overlay.rows[0].state.kind,'unknown');assert.equal(overlay.rows[0].fill.material.opacity,0);
 overlay.dispose();
});
test('layout rebuild disposes retired GPU resources rather than accumulate observation meshes',()=>{
 const overlay=new PresenceOverlay(THREE,new THREE.Scene());overlay.rebuild({rooms:[room]});let disposed=0;overlay.rows[0].fill.geometry.addEventListener('dispose',()=>disposed++);overlay.rebuild({rooms:[]});assert.equal(disposed,1);assert.equal(overlay.group.children.length,0);overlay.dispose();
});

test('absence pending retains its explicit semantics even when unknown value projects confidence zero',()=>{
 const state=roomPresence(room,observed({value:'unknown',phase:'absence-pending',confidence:0}),{now});assert.equal(state.kind,'pending');assert.equal(state.label,'等待离开确认');assert.equal(state.show,true);
});
