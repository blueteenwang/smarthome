import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {CENTRAL_AIR,createCentralAir,syncCentralAir} from '../home3d/central-air.mjs';
import {deviceModelDimensions} from '../home3d/device-presentation.mjs';
const now=100000,entity=(state='cool',attributes={hvac_action:'cooling'},patch={})=>({entity_id:'climate.synthetic_duct',state,attributes,stateObservation:{status:'fresh',confirmedAt:now},...patch});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function resources({root,effect}){const result=new Set();for(const tree of [root,effect])tree.traverse(n=>{if(n.geometry)result.add(n.geometry);if(n.material)result.add(n.material)});return result;}
function dispose(model){for(const resource of resources(model))resource.dispose();}

test('central air is a slim physical frame, recessed cavity and fine merged grille with exact installation bounds',()=>{
 const model=createCentralAir(THREE,{entity:entity('off'),now});
 try{
  const bounds=new THREE.Box3().setFromObject(model.root),size=bounds.getSize(new THREE.Vector3()),d=deviceModelDimensions({entityId:'climate.synthetic_duct',appearance:{type:'climate',style:'duct',material:'default'}});
  near(size.x,CENTRAL_AIR.width);near(size.z,CENTRAL_AIR.depth);near(bounds.min.y,CENTRAL_AIR.bottom);near(bounds.max.y,CENTRAL_AIR.top);near(d.width,size.x);near(d.depth,size.z);near(d.bottom,bounds.min.y);near(d.top,bounds.max.y);
  assert.equal(model.root.children.length,3);assert.equal(model.root.userData.centralAir.front,'+z');assert.ok(model.root.children.find(n=>n.name==='fine_merged_grille').geometry.attributes.position.count>1000);
  assert.equal(model.effect.userData.nonPhysicalEffect,true);assert.equal(model.effect.visible,false);assert.equal(model.effect.userData.motionIllustration,true);
  for(const tree of [model.root,model.effect])tree.traverse(n=>{assert.ok(!n.isLight);for(const value of Object.values(n.material||{}))assert.ok(!value?.isTexture)});
 }finally{dispose(model)}
});

test('climate work evidence enables visible directional airflow while off unknown unavailable stale future and mode-only do not invent it',()=>{
 const source=entity(),before=structuredClone(source),model=createCentralAir(THREE,{entity:source,now});
 try{
  assert.equal(model.display.motionActive,true);syncCentralAir(model.display,source,{now,delta:.1});assert.ok(model.display.flowMaterial.opacity>=.48&&model.display.flowMaterial.opacity<=.58);assert.deepEqual(source,before);
  for(const value of [entity('off'),entity('unknown'),entity('unavailable'),entity('cool',{}),entity('cool',{}, {available:false}),entity('cool',{}, {stateObservation:{status:'stale',confirmedAt:now}}),entity('cool',{}, {stateObservation:{status:'fresh',confirmedAt:now+1}}),{...entity(),entity_id:'sensor.synthetic_duct'}]){
   assert.equal(syncCentralAir(model.display,value,{now,delta:.1}),false);assert.equal(model.effect.visible,false);assert.equal(model.display.flowMaterial.opacity,0);
  }
  for(const [state,action,mode] of [['heat','heating','heat'],['dry','drying','dry'],['fan_only','fan','fan']]){assert.equal(syncCentralAir(model.display,entity(state,{hvac_action:action}),{now}),true);assert.equal(model.display.state.mode,mode)}
  assert.equal(syncCentralAir(model.display,source,{now:now+60001}),false);
  assert.equal(syncCentralAir(model.display,source,{now,reduced:true}),false);assert.equal(model.display.state.working,true);assert.equal(syncCentralAir(model.display,source,{now,active:false}),false);assert.equal(syncCentralAir(model.display,source,{now,animate:false}),false);
  const parent=new THREE.Group();parent.visible=false;parent.add(model.root);assert.equal(syncCentralAir(model.display,source,{now}),false);
 }finally{dispose(model)}
});

test('independent axes and room rotation keep the grille centered on its installation anchor',()=>{
 const model=createCentralAir(THREE,{now}),parent=new THREE.Group(),angle=.5+37*Math.PI/180;parent.rotation.y=.5;parent.position.set(9,0,-7);parent.add(model.root);model.root.position.y=2.4;model.root.rotation.y=37*Math.PI/180;model.root.scale.set(1.7,.8,1.3);
 try{
  parent.updateMatrixWorld(true);
  const b=new THREE.Box3().setFromObject(model.root),size=b.getSize(new THREE.Vector3());near(size.x,1.5*1.7*Math.abs(Math.cos(angle))+.18*1.3*Math.abs(Math.sin(angle)));near(size.z,1.5*1.7*Math.abs(Math.sin(angle))+.18*1.3*Math.abs(Math.cos(angle)));near(b.min.y,2.4-.08*.8);near(b.max.y,2.4+.08*.8);
 }finally{dispose(model)}
});

test('one thousand state ticks reuse every rendering resource and release physical and illustrative resources exactly once',()=>{
 const model=createCentralAir(THREE,{entity:entity(),now,color:'#b8c2c6'}),before=resources(model),nodes=[...model.root.children],counts=new Map();
 let triangles=0;model.root.traverse(n=>{if(n.geometry)triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3});assert.ok(triangles<1000);
 for(let i=0;i<1000;i++)syncCentralAir(model.display,entity(i%2?'cool':'off'),{now,delta:.016});assert.deepEqual(resources(model),before);assert.deepEqual(model.root.children,nodes);assert.equal(model.root.children[0].material.color.getHexString(),'b8c2c6');
 for(const resource of before){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1))}dispose(model);for(const count of counts.values())assert.equal(count,1);
});

 test('directional ribbons travel outward and downward without changing installation bounds or rendering allocations',()=>{
 const model=createCentralAir(THREE,{entity:entity(),now});
 try{
  const attribute=model.display.lines.geometry.attributes.position,buffer=attribute.array;
  const before=buffer.slice();syncCentralAir(model.display,entity(),{now,delta:.1});
  assert.equal(attribute.array,buffer);assert.notDeepEqual(buffer,before);
  const bounds=new THREE.Box3().setFromBufferAttribute(attribute);
  assert.ok(bounds.max.z>.5&&bounds.max.z<1.8);assert.ok(bounds.min.y<-.15);
  assert.ok(bounds.max.x-bounds.min.x>1);assert.equal(model.display.lines.material.depthWrite,false);
  assert.equal(model.display.lines.material.side,THREE.DoubleSide);
  syncCentralAir(model.display,entity('off'),{now,delta:.1});assert.equal(model.effect.visible,false);
 }finally{dispose(model)}
});
