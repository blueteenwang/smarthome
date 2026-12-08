import {deviceModelDimensions} from '../home3d/device-presentation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Appearance from '../home-appearance-model.js';
import {createApplianceVisual,tickApplianceVisual} from '../home3d/device-visual-motion.mjs';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-slim-fan-'));
const file=path.resolve('home3d/objects.mjs'),source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>before+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+after);
fs.writeFileSync(path.join(directory,'objects.mjs'),source);
const {deviceObject,disposeTree}=await import(pathToFileURL(path.join(directory,'objects.mjs')));
test.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
const entity=()=>({entity_id:'fan.synthetic_slim_pedestal',state:'on',attributes:{percentage:45,oscillating:true},stateObservation:{status:'fresh',confirmedAt:1000}});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);

test('slim pedestal is selectable through canonical appearance and renders at its original entity and anchor',()=>{
 const appearance=Appearance.normalizeDevice({type:'fan',style:'slim_pedestal',material:'default'});
 assert.equal(Appearance.deviceModel(appearance),'fan');
 const input=entity(),placement={entityId:input.entity_id,x:0,z:0,y:.435,rotation:0,appearance};
 const node=deviceObject(input,placement,false,{now:1000});
 try{
  assert.equal(node.userData.id,input.entity_id);
  // Scene owns world placement; deviceObject returns the local anchored body.
  node.position.y=placement.y;node.updateMatrixWorld(true);
  const display=node.userData.applianceDisplay,bounds=new THREE.Box3().setFromObject(display.root);
  assert.ok(display.root.getObjectByName('slim_fan_circular_post'));
  close(bounds.min.y,.11);close(bounds.max.y,1.23);close(bounds.max.y-bounds.min.y,1.12);
  assert.equal(placement.appearance.style,'slim_pedestal');assert.equal(input.state,'on');
 }finally{disposeTree(node);}
});

test('white slim body has seven shared swept blades, cylindrical post and one merged front/rear wire guard',()=>{
 const visual=createApplianceVisual(entity(),'fan',{style:'slim_pedestal',now:1000}),display=visual.display;
 try{
  close(display.head.position.y,.615);
  const base=display.root.getObjectByName('slim_fan_flat_round_base');
  close(base.geometry.parameters.radiusBottom,.165);close(base.position.y-base.geometry.parameters.height/2,-.325);
  const post=display.root.getObjectByName('slim_fan_circular_post');assert.equal(post.geometry.type,'CylinderGeometry');
  assert.equal(display.rotor.children.length,7);assert.ok(display.rotor.children.every(node=>node.geometry===display.rotor.children[0].geometry));
  let guardCount=0,draws=0;display.root.traverse(node=>{if(node.name==='domed_wire_guard')guardCount++;if(node.isMesh||node.isLineSegments)draws++;});
  assert.equal(guardCount,1);assert.ok(draws<=16);
  const bounds=new THREE.Box3().setFromObject(display.root);close(bounds.getSize(new THREE.Vector3()).x,.36);close(bounds.getSize(new THREE.Vector3()).y,1.12);
 }finally{disposeTree(visual.root);disposeTree(visual.effect);}
});

test('slim fan uses reported speed and oscillation and stops for off stale invalid zero speed reduced and hidden states',()=>{
 for(const reason of ['off','stale','unavailable','zero','invalid','expired','reduced','hidden']){
  const input=entity(),visual=createApplianceVisual(input,'fan',{style:'slim_pedestal',now:1000}),display=visual.display;
  try{
   tickApplianceVisual(display,.1,{now:1100});assert.ok(display.motionActive);assert.equal(display.state.speed,.45);
   const rotor=display.rotor.rotation.z,head=display.head.rotation.y;
   if(reason==='off')input.state='off';if(reason==='stale')input.stateObservation.status='stale';if(reason==='unavailable')input.available=false;if(reason==='zero')input.attributes.percentage=0;if(reason==='invalid')input.attributes.percentage='45';if(reason==='hidden')visual.root.visible=false;
   tickApplianceVisual(display,.1,{now:reason==='expired'?62000:1200,reduced:reason==='reduced'});
   assert.equal(display.motionActive,false,reason);assert.equal(display.flow.visible,false,reason);assert.equal(display.rotor.rotation.z,rotor,reason);assert.equal(display.head.rotation.y,head,reason);
  }finally{disposeTree(visual.root);disposeTree(visual.effect);}
 }
 const visual=createApplianceVisual({...entity(),attributes:{percentage:20,oscillating:false}},'fan',{style:'slim_pedestal',now:1000});
 try{tickApplianceVisual(visual.display,.1,{now:1100});assert.equal(visual.display.head.rotation.y,0);}finally{disposeTree(visual.root);disposeTree(visual.effect);}
});

test('slim pedestal editor and placement envelope matches its physical body and per-axis resizing',()=>{
 const placement={entityId:'fan.synthetic_slim_pedestal',appearance:{type:'fan',style:'slim_pedestal'}};let dimensions=deviceModelDimensions(placement,{entity:entity()});close(dimensions.width,.36);close(dimensions.depth,.33);close(dimensions.bottom,-.325);close(dimensions.top,.795);
 placement.appearance.axisScale={x:2,y:.5,z:3};dimensions=deviceModelDimensions(placement,{entity:entity()});close(dimensions.width,.72);close(dimensions.depth,.99);close(dimensions.top-dimensions.bottom,.56);
});
