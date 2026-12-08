import test from 'node:test';import assert from 'node:assert/strict';import * as THREE from '../vendor/three/three.module.min.js';import {createDryingRack} from '../home3d/drying-rack.mjs';import {deviceVisualKind,deviceModelDimensions} from '../home3d/device-presentation.mjs';import A from '../home-appearance-model.js';import DeviceModel from '../device-model.js';
test('ceiling airer fits its installation bounds without inventing lift semantics or changing HA controls',()=>{const rack=createDryingRack(THREE),b=new THREE.Box3().setFromObject(rack),size=b.getSize(new THREE.Vector3()),d=deviceModelDimensions({entityId:'cover.synthetic_airer',appearance:{type:'cover',style:'airer',material:'default'}});assert.ok(size.x<=d.width+1e-6&&size.z<=d.depth+1e-6&&b.min.y>=d.bottom&&b.max.y<=d.top);assert.equal(A.deviceModel({type:'cover',style:'airer',material:'default'}),'drying_rack');assert.equal(rack.userData.dryingRack.liftMappingVerified,false);const e={entity_id:'cover.synthetic_airer',state:'open',attributes:{supported_features:15}};assert.deepEqual(DeviceModel.panelControls({...e,appearance:{type:'cover',style:'airer',material:'default'}}),DeviceModel.panelControls(e));const seen=new Set();rack.traverse(n=>{if(n.geometry)seen.add(n.geometry);if(n.material)seen.add(n.material)});for(const r of seen)r.dispose();});

test('concealed airer uses one recessed narrow channel, two cables and a single slim rail',()=>{
 const rack=createDryingRack(THREE,{concealed:true,color:0xeee7dc});
 try {
  const bounds=new THREE.Box3().setFromObject(rack),size=bounds.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.x-1.8)<1e-6);assert.ok(Math.abs(size.z-.12)<1e-6);assert.ok(Math.abs(bounds.max.y-.03)<1e-6);assert.ok(Math.abs(bounds.min.y+.87)<1e-6);
  assert.equal(rack.children.filter(n=>n.name==='suspension_cable').length,2);assert.equal(rack.children.filter(n=>n.name==='single_hanging_rail').length,1);assert.equal(rack.children.length,8);
  const rail=rack.getObjectByName('single_hanging_rail');assert.equal(rail.position.y,-.86);assert.equal(rail.geometry.parameters.height,.02);
  const inset=rack.getObjectByName('continuous_dark_inset');assert.equal(inset.geometry.parameters.width,1.76);assert.equal(inset.material.color.getHex(),0x34383a);
  for(const n of rack.children.filter(n=>n.name.startsWith('recessed_channel')))assert.equal(n.material.color.getHex(),0xeee7dc);
  assert.equal(rack.userData.dryingRack.concealed,true);assert.equal(rack.userData.dryingRack.liftMappingVerified,false);assert.equal(rack.userData.dryingRack.illustrative,true);
  assert.ok(!rack.userData.coverDisplay);assert.ok(!rack.children.some(n=>n.isLineSegments));let triangles=0;rack.traverse(n=>{if(n.isMesh)triangles+=n.geometry.index.count/3;assert.ok(!n.isLight);for(const v of Object.values(n.material||{}))assert.ok(!v?.isTexture)});assert.ok(triangles<200);
 }finally{const seen=new Set();rack.traverse(n=>{if(n.geometry)seen.add(n.geometry);if(n.material)seen.add(n.material)});for(const value of seen)value.dispose()}
});

test('airer display remains its own type for native and migrated appearances',()=>{for(const appearance of [{type:'airer',style:'standard',material:'default'},{type:'airer',style:'concealed',material:'default'},{type:'cover',style:'airer',material:'default'}])assert.deepEqual(deviceVisualKind({entity_id:'cover.synthetic_airer',attributes:{}},{appearance}),{kind:'airer',label:'晾衣架'});});
