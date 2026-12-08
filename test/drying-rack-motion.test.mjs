import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {createDryingRackVisual,dryingRackState,syncDryingRack} from '../home3d/drying-rack.mjs';
const cover=(position,state='open',at=1000)=>({entity_id:'cover.synthetic_airer',state,attributes:position===undefined?{}:{current_position:position},stateObservation:{confirmedAt:at}});
const lamp=(state='on',at=1000)=>({entity_id:'light.synthetic_airer_lamp',state,attributes:{brightness:128,rgb_color:[255,180,100]},stateObservation:{confirmedAt:at}});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);
function dispose(root){const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const r of resources)r.dispose()}

test('unmapped cover percentages and motion never infer a physical lift direction',()=>{
 const {root,display}=createDryingRackVisual(THREE,{entity:cover(70,'opening'),liftMapping:null,now:1000});
 try{assert.equal(display.state.mappingVerified,false);assert.equal(display.state.position,70);assert.equal(display.state.known,false);assert.equal(syncDryingRack(display,cover(90,'opening'),{now:1100,delta:.1}),false);near(display.drop,.86);assert.equal(root.userData.dryingRack.liftMappingVerified,false)}finally{dispose(root)}
 assert.equal(dryingRackState(cover(50),{liftMapping:'guessed',now:1000}).known,false);
 for(const value of [null,'50',NaN,-1,101])assert.equal(dryingRackState(cover(value),{liftMapping:'open_up',now:1000}).known,false);
 assert.equal(dryingRackState(cover(undefined,'open'),{liftMapping:'open_up',now:1000}).known,false);
 assert.equal(dryingRackState({...cover(50),entity_id:'switch.synthetic'},{liftMapping:'open_up',now:1000}).known,false);
});

for(const concealed of [false,true])test(`${concealed?'concealed cable':'exposed scissor'} lift follows either explicit mapping and only interpolates observed targets`,()=>{
 const {root,display}=createDryingRackVisual(THREE,{entity:cover(0,'closed'),liftMapping:'open_up',concealed,now:1000});
 try{
  near(display.drop,.86);const rail=root.getObjectByName(concealed?'single_hanging_rail':'hanging_frame');near(rail.position.y,-.86);
  assert.equal(syncDryingRack(display,cover(100,'opening'),{now:1100,delta:.1}),true);assert.ok(display.drop>.14&&display.drop<.86);const first=display.drop;
  assert.equal(syncDryingRack(display,cover(100,'opening'),{now:1150,delta:.1}),true);assert.ok(display.drop<first);assert.equal(display.state.position,100);
  syncDryingRack(display,cover(60,'open'),{now:1200,delta:.1});near(display.drop,.428);assert.equal(display.motionActive,false);
  syncDryingRack(display,cover(100,'open'),{now:1200,liftMapping:'open_down'});near(display.drop,.86);
  syncDryingRack(display,cover(0,'closed'),{now:1200});near(display.drop,.14);near(rail.position.y,-.14);
  const bounds=new THREE.Box3().setFromObject(root);assert.ok(bounds.min.y>=-.94);assert.ok(bounds.max.y<=.031);root.traverse(n=>{assert.ok(!n.isLight);for(const v of Object.values(n.material||{}))assert.ok(!v?.isTexture)});
 }finally{dispose(root)}
});

test('stop, stale, unknown and future observations cannot continue lift interpolation or invent an endpoint',()=>{
 const {root,display}=createDryingRackVisual(THREE,{entity:cover(10),liftMapping:'open_down',now:1000,maxAgeMs:500});
 try{
  syncDryingRack(display,cover(90,'opening'),{now:1100,delta:.1});const last=display.drop;
  for(const e of [cover(90,'unknown'),cover(90,'unavailable'),{...cover(90,'opening'),available:false},{...cover(90,'opening'),stateObservation:{confirmedAt:1000,status:'stale'}},cover(90,'opening',2000)]){assert.equal(syncDryingRack(display,e,{now:1200,delta:.1}),false);near(display.drop,last)}
  syncDryingRack(display,cover(90,'opening'),{now:1600,delta:.1});near(display.drop,last);assert.equal(display.state.available,false);
  syncDryingRack(display,cover(43,'open',1700),{now:1700,delta:.1});near(display.drop,.14+.43*.72);assert.equal(display.motionActive,false);
  syncDryingRack(display,cover(undefined,'open',1800),{now:1800,delta:.1});near(display.drop,.14+.43*.72);
 }finally{dispose(root)}
});

test('hidden, paused and reduced-motion views suppress continuous movement and preserve fixed ceiling pieces',()=>{
 const {root,display}=createDryingRackVisual(THREE,{entity:cover(0),liftMapping:'open_up',concealed:true,now:1000});
 try{
  const channel=root.getObjectByName('continuous_dark_inset'),anchor=channel.position.clone(),last=display.drop;
  syncDryingRack(display,cover(100,'opening'),{now:1100,delta:.1,active:false});near(display.drop,last);
  const parent=new THREE.Group();parent.add(root);parent.visible=false;syncDryingRack(display,cover(100,'opening'),{now:1100,delta:.1});near(display.drop,last);
  parent.visible=true;syncDryingRack(display,cover(100,'opening'),{now:1100,delta:.1,reduced:true});near(display.drop,.14);assert.equal(display.motionActive,false);assert.deepEqual(channel.position,anchor);
  syncDryingRack(display,cover(0,'closing'),{now:1100,delta:Infinity});near(display.drop,.14);
 }finally{dispose(root)}
});

test('default open-up convention retains rebuilt numeric fraction and gives only a bounded cue when percentage is missing',()=>{
 const {root,display}=createDryingRackVisual(THREE,{entity:cover(undefined,'opening'),previousFraction:.4,now:1000});
 try{
  near(display.fraction,.4);near(display.drop,.572);near(root.getObjectByName('hanging_frame').position.y,-.572);
  assert.equal(display.state.mappingConfigured,true);assert.equal(root.userData.dryingRack.liftMappingVerified,false);assert.equal(display.state.known,false);
  for(let i=0;i<8;i++){assert.equal(syncDryingRack(display,cover(undefined,'opening'),{now:1100+i*10,delta:.1}),true);near(display.drop,.572);assert.ok(Math.abs(display.cue.position.y+.16)<=.016001)}
  syncDryingRack(display,cover(undefined,'closed'),{now:1200,delta:.1});near(display.drop,.572);assert.equal(display.cue.visible,false);
  syncDryingRack(display,cover(undefined,'opening'),{now:62000,delta:.1});near(display.drop,.572);assert.equal(display.cue.visible,false);
 }finally{dispose(root)}
});

test('only a fresh independent light entity illuminates the static diffuser, regardless of cover position or availability',()=>{
 const {root,display}=createDryingRackVisual(THREE,{entity:cover(100),lightEntity:lamp(),liftMapping:'open_up',now:1000,maxAgeMs:500});
 try{
  near(display.diffuser.emissiveIntensity,.9*128/255);const lightMesh=root.getObjectByName('airer_light_diffuser'),position=lightMesh.position.clone();
  syncDryingRack(display,cover(0,'unavailable'),{now:1100,lightEntity:lamp()});assert.ok(display.diffuser.emissiveIntensity>0);assert.deepEqual(lightMesh.position,position);
  syncDryingRack(display,cover(100,'open'),{now:1100,lightEntity:lamp('off')});near(display.diffuser.emissiveIntensity,0);
  for(const e of [undefined,cover(100),lamp('unknown'),{...lamp(),stateObservation:{confirmedAt:1000,status:'stale'}},lamp('on',2000)]){syncDryingRack(display,cover(100),{now:1100,lightEntity:e});near(display.diffuser.emissiveIntensity,0)}
  syncDryingRack(display,cover(100),{now:1600,lightEntity:lamp()});near(display.diffuser.emissiveIntensity,0);
 }finally{dispose(root)}
});
