import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {CHAISE_SOFA,createChaiseSofa} from '../home3d/chaise-sofa.mjs';

function dispose(group){const resources=new Set();group.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const resource of resources)resource.dispose();}
function shader(material){const result={vertexShader:THREE.ShaderLib.physical.vertexShader,fragmentShader:THREE.ShaderLib.physical.fragmentShader};material.onBeforeCompile(result);return result;}

test('chaise has rounded low arms, individual seats, pillows, thin feet and a real open floor notch',()=>{
  const group=createChaiseSofa(THREE);
  try{
    const seat=group.children.find(n=>n.name==='chaise_seat'),arm=group.children.find(n=>n.name==='low_arm');
    assert.ok(seat.geometry.boundingBox.max.z-seat.geometry.boundingBox.min.z>1.4);
    assert.equal(group.children.filter(n=>n.name==='seat').length,2);
    assert.equal(group.children.filter(n=>n.name==='back_cushion').length,3);
    assert.equal(group.children.filter(n=>n.name==='pillow').length,2);
    assert.ok(arm.position.y+arm.geometry.boundingBox.max.y<.6);
    const ray=new THREE.Raycaster(new THREE.Vector3(-1,2,-.6),new THREE.Vector3(0,-1,0));group.updateMatrixWorld(true);
    assert.equal(ray.intersectObject(group,true).length,0,'floor beside chaise remains open');
    ray.ray.origin.x=1;assert.ok(ray.intersectObject(group,true).length>0);
    const normals=seat.geometry.attributes.normal;for(let i=0;i<normals.count;i++)assert.ok(Math.abs(Math.hypot(normals.getX(i),normals.getY(i),normals.getZ(i))-1)<1e-6);
    const positions=seat.geometry.attributes.position;
    assert.ok(Array.from({length:positions.count},(_,i)=>Math.abs(normals.getX(i))>0.1&&Math.abs(normals.getY(i))>0.1&&Math.abs(normals.getZ(i))>0.1).some(Boolean),'corners curve on all three axes');
  }finally{dispose(group)}
});

test('fabric finish survives direct clone chains used by room illumination without texture or network dependencies',()=>{
  const group=createChaiseSofa(THREE),original=group.children.find(n=>n.name==='seat').material,first=original.clone(),second=first.clone();
  try{for(const material of [original,first,second]){
    assert.equal(material.isMeshPhysicalMaterial,true);assert.equal(material.color.getHexString(),CHAISE_SOFA.color.slice(1));
    assert.equal(material.roughness,.91);assert.ok(material.sheen>0);assert.equal(material.customProgramCacheKey(),'h3-chaise-fabric-v2');
    assert.match(shader(material).vertexShader,/vChaiseCloth=position/);assert.match(shader(material).fragmentShader,/fwidth\(clothPhase\)/);
    assert.ok(!/fetch\(|https?:|sampler/.test(material.onBeforeCompile.toString()));
    assert.match(shader(material).fragmentShader,/diffuseColor.rgb\*=0.982\+yarnTone\*0.018/);
    for(const value of Object.values(material))assert.ok(!value?.isTexture);
  }}finally{first.dispose();second.dispose();dispose(group)}
});

test('construction stays bounded and shares immutable geometry within each sofa while isolating different sofas',()=>{
  const left=createChaiseSofa(THREE),right=createChaiseSofa(THREE,{side:'right'});
  try{
    let triangles=0;const geometries=new Set(),materials=new Set();
    left.traverse(n=>{if(n.isMesh){triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;geometries.add(n.geometry);materials.add(n.material);assert.ok(!n.onBeforeRender.toString().includes('new '));}});
    assert.ok(left.children.length<=24);assert.ok(triangles<18000);assert.equal(materials.size,3);assert.ok(geometries.size<left.children.length);
    assert.equal(left.children.filter(n=>n.name==='seat')[0].geometry,left.children.filter(n=>n.name==='seat')[1].geometry);
    right.traverse(n=>{if(n.geometry)assert.ok(!geometries.has(n.geometry));if(n.material)assert.ok(!materials.has(n.material));});
  }finally{dispose(left);dispose(right)}
});
