import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {slidingGlassOpening} from '../home3d/owlnest-scene.mjs';
const bounds=node=>new THREE.Box3().setFromObject(node);

test('floor glazing keeps an immovable lower glass barrier below independently framed upper sashes',()=>{
 for(const width of [2.2,2.6,4.3]){
  const model=slidingGlassOpening(width,2.7,{fixed:true});
  assert.equal(model.userData.windowStructure.splitHeight,1.05);
  const lower=model.children.filter(n=>n.name.startsWith('fixed_lower_panel_'));
  const upper=model.children.filter(n=>n.name.startsWith('upper_window_sash_'));
  assert.equal(lower.length,upper.length);assert.ok(lower.length>=2);
  const beam=model.getObjectByName('fixed_transom');assert.equal(beam.position.y,1.05);
  for(const node of lower){assert.equal(node.userData.operable,false);assert.ok(bounds(node).max.y<=1.05);assert.ok(!node.children.some(n=>n.name.includes('handle')));}
  for(const node of upper){assert.equal(node.userData.operable,true);assert.equal(node.userData.openingState,'unreported');assert.ok(bounds(node).min.y>1.05);assert.ok(node.children.some(n=>n.name.startsWith('upper_window_handle_')));}
  const before=lower.map(n=>bounds(n).toArray?.()||[bounds(n).min.toArray(),bounds(n).max.toArray()]);
  upper[0].position.x+=.2;
  assert.deepEqual(lower.map(n=>[bounds(n).min.toArray(),bounds(n).max.toArray()]),before);
  assert.ok(!model.children.some(n=>n.name.startsWith('sliding_leaf_')));
 }
});

test('ordinary sliding doors retain full-height leaves and requested panel counts',()=>{
 for(const panels of [2,4]){
  const model=slidingGlassOpening(3,2.6,{panels});
  assert.equal(model.name,'sliding_glass');assert.equal(model.userData.slidingPanels,panels);
  assert.equal(model.children.filter(n=>n.name.startsWith('sliding_leaf_')).length,panels);
  assert.equal(model.getObjectByName('fixed_transom'),undefined);
  assert.ok(model.getObjectByName('smoked_glass_0').geometry.parameters.height>2.5);
  assert.equal(model.getObjectByName('pull_handle').position.y,2.6*.46);
 }
});

test('lower fixed band uses bounded reusable dimensions instead of household coordinates',()=>{
 for(const height of [.3,1.6,2.7,4])for(const fixedLowerHeight of [NaN,.1,1.2,20]){
  const model=slidingGlassOpening(2.4,height,{fixed:true,fixedLowerHeight});
  const split=model.userData.windowStructure.splitHeight;
  assert.ok(split>=height*.3&&split<=height*.65);
  model.traverse(n=>{if(n.isMesh)assert.ok(n.geometry.parameters.height>0);});
 }
});
