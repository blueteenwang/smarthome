import {markPerformancePhase,markPerformanceDraw} from '../home3d/performance-segments.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from '../home3d/mobile-render-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const context=vm.createContext({markPerformancePhase,markPerformanceDraw,mobileRenderPolicy,shouldRefreshShadow,Date,Math,console,document:{hidden:false,querySelector:()=>null},performance:{now:()=>0},requestAnimationFrame:()=>1,globalThis:{HomeLayout:{}}});
vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Scene=HomeScene;',context);
function view({damping=false,motion=true}={}){
  let updates=0,draws=0;const scene=Object.create(context.Scene.prototype);
  Object.assign(scene,{active:true,reduced:true,renderBudget:{lowPower:true,interactionMs:1000/30},lastRender:0,lastTime:0,renderDirty:false,visualMotion:motion,cameraMotionUntil:damping?Infinity:0,deviceNodes:new Map(),furnitureNodes:new Map(),controls:{update(){}},roomLighting:{channels:new Map(),tick(){updates++;}},renderer:{shadowMap:{needsUpdate:false},info:{render:{calls:10,triangles:100}},render(){draws++;}},cb:{frame(){}}});
  Object.assign(scene,{modalBlocksRendering:()=>false,updateDaylight(){},updateCutaway:()=>false,constrainBrowseCamera(){},updateCameraAtmosphere(){},hasVisualMotion:()=>motion,updateShadowCache(){}});
  return {scene,updates:()=>updates,draws:()=>draws};
}
test('60Hz and 120Hz RAF retain existing 30/20/5Hz budgets without fractional cadence loss',()=>{
  for(const hz of [60,120])for(const [damping,motion,target]of [[true,true,30],[false,true,20],[false,false,5]]){
    const f=view({damping,motion});for(let i=1;i<=hz;i++)f.scene.tick(i*1000/hz);
    assert.ok(Math.abs(f.updates()-target)<=1,`${hz}Hz RAF should yield ${target} updates, got ${f.updates()}`);
    if(!motion)assert.equal(f.draws(),0,'settled idle updates do not submit GPU frames');
  }
});
test('performance summary distinguishes submitted frame cadence from skipped RAF callbacks',()=>{
  const f=view({damping:true});f.scene.startPerformanceCapture();for(let i=1;i<=60;i++)f.scene.tick(i*1000/60);
  const summary=f.scene.getPerformanceSummary();assert.equal(summary.samples,60);assert.equal(summary.renderedFrames,30);
  assert.ok(summary.metrics.frameGapMs.p95<17);assert.ok(summary.metrics.renderGapMs.p95>33&&summary.metrics.renderGapMs.p95<34);
});
test('capture separates shadow-update frames and counts only label callback workspace measurements',()=>{
  const f=view({damping:true});let callbacks=0;f.scene.cb.frame=()=>++callbacks===1?1:0;
  f.scene.startPerformanceCapture();f.scene.renderer.shadowMap.needsUpdate=true;f.scene.tick(1000/30);
  f.scene.renderer.shadowMap.needsUpdate=false;f.scene.tick(2000/30);
  const summary=f.scene.getPerformanceSummary();assert.equal(summary.groups.shadowUpdate.renderedFrames,1);assert.equal(summary.groups.noShadowUpdate.renderedFrames,1);
  assert.equal(summary.counters.workspaceRectMeasures,1);assert.equal(summary.counters.resizeViewportCalls,0);
});
test('settled lighting avoids channel/slot updates and resumes for actual source and appearance changes',()=>{
  const room={id:'synthetic-room',spaceId:'synthetic-area',x:0,z:0,rotation:0,height:2.7,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
  const layout={rooms:[room],devices:[{entityId:'light.synthetic',roomId:room.id,x:0,z:0,y:2.4}]},group=new THREE.Group(),scene=new THREE.Scene();scene.add(group);
  const effect=new RoomLighting(THREE,scene,Model,{reduced:true,lowPower:true,realLights:true}),nodes=new Map([[room.id,group]]);
  const catalog=brightness=>({devices:[{entity_id:'light.synthetic',state:'on',space:{id:room.spaceId},attributes:{brightness,friendly_name:'Synthetic ceiling light'}}]});
  effect.sync(layout,catalog(160),nodes);assert.equal(effect.tick(.05),true);
  const channel=effect.channels.values().next().value,slot=effect.slots.find(s=>s.visible),geometry=slot.geometry,opacity=slot.material.opacity;
  let physicalUpdates=0;const sync=effect.syncPhysicalLights.bind(effect);effect.syncPhysicalLights=active=>{physicalUpdates++;sync(active);};
  for(let i=0;i<120;i++)assert.equal(effect.tick(1/60),false);
  assert.equal(physicalUpdates,0);assert.equal(effect.channels.values().next().value,channel);assert.equal(slot.geometry,geometry);assert.equal(slot.material.opacity,opacity);
  effect.sync(layout,catalog(220),nodes);assert.equal(effect.tick(.05),true);assert.ok(slot.material.opacity>opacity);
  effect.setAppearance({strength:1.2,tint:[1,1,1]});assert.equal(effect.tick(.05),true);
  effect.invalidateMaterials();assert.equal(effect.tick(.05),true);assert.equal(effect.tick(.05),false);
  effect.focusedRoomId=room.id;assert.equal(effect.tick(.05),true);assert.equal(effect.tick(.05),false);
  for(const invalidate of [device=>device.state='unknown',device=>device.available=false,device=>device.stateObservation={status:'stale'}]){
    const device=effect.catalog.devices[0];assert.ok(effect.spotSlots.some(light=>light.visible));invalidate(device);
    assert.equal(effect.tick(.01),true);assert.ok(effect.spotSlots.every(light=>!light.visible&&light.intensity===0));
    assert.equal(effect.channels.size,0);assert.ok(effect.slots.every(slot=>!slot.visible));
    device.state='on';device.available=true;device.stateObservation={status:'fresh'};effect.sync(layout,effect.catalog,nodes);
    assert.equal(effect.tick(.05),true);assert.ok(effect.spotSlots.some(light=>light.visible));assert.equal(effect.tick(.05),false);
  }
  effect.dispose();
});
