import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {cameraTrackRows,CameraActors} from '../home3d/camera-spatial.mjs';
const layout={rooms:[{id:'room',x:0,z:0,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}]}]};
const evidence=(method='body_estimate',extra={})=>({method,label:method==='recent'?'最近位置':'位置估计',radiusMeters:1,observedAt:10000,...extra});
const track=(extra={})=>({id:'person-a',cameraId:'camera-a',roomId:'room',kind:'person',position:{x:0,z:0},confidence:.8,frameAt:10000,expiresAt:15000,accuracy:'estimated',...extra});
const snapshot=rows=>({enabled:true,tracks:rows});
test('position evidence is bounded independently of identity and legacy ground tracks remain valid',()=>{
 assert.equal(cameraTrackRows(snapshot([track()]),{layout,now:10000}).length,1);
 for(const patch of[{method:'guessed'},{radiusMeters:3.01},{radiusMeters:.79},{radiusMeters:NaN},{observedAt:10002},{observedAt:4999}])assert.equal(cameraTrackRows(snapshot([track({positionEvidence:evidence('body_estimate',patch)})]),{layout,now:10000}).length,0);
 for(const bad of[null,{},'estimate'])assert.equal(cameraTrackRows(snapshot([track({positionEvidence:bad})]),{layout,now:10000}).length,0);
 assert.equal(cameraTrackRows(snapshot([track({kind:'dog',positionEvidence:evidence()})]),{layout,now:10000}).length,0);
 const recent=track({frameAt:19000,expiresAt:24000,positionEvidence:evidence('recent')});
 assert.equal(cameraTrackRows(snapshot([recent]),{layout,now:19999}).length,1);
 assert.equal(cameraTrackRows(snapshot([recent]),{layout,now:20000}).length,0,'fresh detector frames cannot extend the original reliable-position deadline');
});
test('uncertain positions retain amber metre-scale ranges and labels around a neutral opaque person',()=>{
 const oldDoc=globalThis.document,writes=[];globalThis.document={createElement(){return{getContext(){return{clearRect(){},fillRect(){},fillText(text){writes.push(text)}}}}}};
 const actors=new CameraActors(THREE,new THREE.Scene());try{
  actors.setLayout(layout);actors.active=true;actors.setSnapshot(snapshot([track({positionEvidence:evidence()})]),{now:10000});
  const row=actors.rows.get('camera-a:person-a');assert.ok(row.range.visible);assert.equal(row.range.name,'estimated-position-range');
  assert.equal(row.material.color.getHex(),0x9ba8ae);assert.equal(row.material.opacity,1);assert.equal(row.material.transparent,false);assert.equal(row.material.depthWrite,true);assert.equal(row.range.material.color.getHex(),0xe8bd69);assert.equal(row.range.material.depthTest,true);assert.equal(row.range.material.depthWrite,false);
  assert.equal(row.range.geometry.getAttribute('position').count,48);assert.equal(row.range.scale.x,1);
  assert.equal(row.label.name,'位置估计 · 姿态未知');assert.equal(row.node.userData.identity,null);assert.ok(writes.includes('位置估计 · 姿态未知'));
  const range=row.range;actors.setSnapshot(snapshot([track({frameAt:10500,expiresAt:15500,positionEvidence:evidence('recent'),identity:{status:'confirmed',memberId:'member-a',displayName:'非常长的家庭成员姓名',expiresAt:12000}})]),{now:10500});
  assert.equal(row.range,range);assert.ok(row.label.name.endsWith('最近位置 · 姿态未知'));assert.ok(writes.at(-1).endsWith('最近位置 · 姿态未知'),'position uncertainty survives truncating a long identity');
  actors.setSnapshot(snapshot([track({frameAt:11000,expiresAt:16000})]),{now:11000});assert.equal(range.visible,false);assert.equal(row.label.name,'身份待确认 · 姿态未知');assert.equal(row.material.color.getHex(),0x9ba8ae);
  let disposed=0;range.material.addEventListener('dispose',()=>disposed++);actors.setSnapshot(snapshot([]),{now:11000});assert.equal(disposed,1);
 }finally{actors.dispose();globalThis.document=oldDoc;}
});
test('estimate jitter and estimate-to-ground transitions never produce a walking gait',()=>{
 const actors=new CameraActors(THREE,new THREE.Scene());actors.setLayout(layout);actors.active=true;
 actors.setSnapshot(snapshot([track()]),{now:10000});const row=actors.rows.get('camera-a:person-a');
 actors.setSnapshot(snapshot([track({frameAt:10500,expiresAt:15500,position:{x:.8,z:0}})]),{now:10500});actors.tick(.05,10510);assert.equal(row.node.userData.movement,'transitioning');
 actors.setSnapshot(snapshot([track({frameAt:11000,expiresAt:16000,position:{x:1.2,z:0},positionEvidence:evidence()})]),{now:11000});actors.tick(.05,11010);
 assert.equal(row.motionSpeed,0);assert.equal(row.node.userData.movement,'transitioning');assert.ok(row.rig.legs.every(l=>l.node.rotation.x===0));
 actors.setSnapshot(snapshot([track({frameAt:11500,expiresAt:16500,position:{x:1.6,z:.2},positionEvidence:evidence('body_estimate',{observedAt:11500})})]),{now:11500});actors.tick(.05,11510);assert.equal(row.node.userData.movement,'transitioning');
 actors.setSnapshot(snapshot([track({frameAt:12000,expiresAt:17000,position:{x:2,z:.2}})]),{now:12000});actors.tick(.05,12010);assert.equal(row.motionSpeed,0);assert.equal(row.node.userData.movement,'transitioning','first reliable frame is not measured walking from an uncertain anchor');
 actors.setSnapshot(snapshot([track({frameAt:12500,expiresAt:17500,position:{x:2.8,z:.2}})]),{now:12500});actors.tick(.05,12510);assert.equal(row.node.userData.movement,'transitioning','subsequent ground measurements move only the display position without inventing a gait');for(let i=0;i<40;i++)actors.tick(.05,12520+i*50);assert.equal(row.node.userData.movement,'still');assert.equal(row.node.rotation.y,0);assert.equal(row.node.position.y,.12);actors.dispose();
});
