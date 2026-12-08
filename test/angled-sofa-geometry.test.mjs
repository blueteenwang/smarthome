import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {ANGLED_SOFA,createAngledSofa} from '../home3d/angled-sofa.mjs';

function dispose(group){const resources=new Set();group.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const resource of resources)resource.dispose();}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function vertices(group){group.updateMatrixWorld(true);const result=[];group.traverse(n=>{if(n.isMesh){const p=n.geometry.attributes.position;for(let i=0;i<p.count;i++){const v=new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(n.matrixWorld);result.push(v)}}});return result;}
function pointSet(points,mirror=false){return new Set(points.map(v=>[mirror?-v.x:v.x,v.y,v.z].map(x=>Math.round(x*100000)).join('/')))}

test('both angled finishes preserve diagram width, main module depth, estimated overall depth and mirrored footprint',()=>{
  for(const accentMaterial of ['marble','wood']){
    const left=createAngledSofa(THREE,{accentMaterial}),right=createAngledSofa(THREE,{side:'right',accentMaterial});
    try{
      for(const g of [left,right]){const b=new THREE.Box3().setFromObject(g),s=b.getSize(new THREE.Vector3());near(s.x,4.25);near(s.y,.82);near(s.z,1.95);near(b.min.y,0);near(b.min.x,-2.125);near(b.max.x,2.125);assert.equal(g.userData.angledSofa.firstModuleWidth,1.65);}
      const a=pointSet(vertices(left),true),b=pointSet(vertices(right));assert.deepEqual(a,b);
      const arm=left.children.find(n=>n.name==='main_arm');near(arm.geometry.boundingBox.max.z-arm.geometry.boundingBox.min.z,ANGLED_SOFA.mainDepth);
    }finally{dispose(left);dispose(right)}
  }
});

test('diagonal seating, matching diagonal back and terminal table form a connected bent sectional with open floor in front',()=>{
  const g=createAngledSofa(THREE);
  try{
    const angled=g.children.find(n=>n.name==='angled_seat'),back=g.children.find(n=>n.name==='angled_back'),tail=g.children.find(n=>n.name==='marble_tail');
    assert.ok(angled&&back&&tail);near(back.rotation.y,Math.PI/4);
    assert.equal(angled.geometry.type,'SphereGeometry');assert.equal(angled.material.vertexColors,true);
    assert.equal(tail.material.userData.furnitureFinish,false);assert.equal(tail.material.userData.angledAccent,'marble');
    const ray=new THREE.Raycaster(new THREE.Vector3(-1,2,-.6),new THREE.Vector3(0,-1,0));g.updateMatrixWorld(true);
    assert.equal(ray.intersectObject(g,true).length,0,'no ordinary long chaise in front of straight run');
    ray.ray.origin.set(1.01,2,.02);assert.ok(ray.intersectObject(g,true).some(hit=>hit.object===angled));
    const position=angled.geometry.attributes.position;let diagonalEdges=0;
    for(let i=0;i<position.count;i+=3){const a=new THREE.Vector3().fromBufferAttribute(position,i),b=new THREE.Vector3().fromBufferAttribute(position,i+1);if(Math.abs(a.x-b.x)>.1&&Math.abs(a.z-b.z)>.1)diagonalEdges++}
    assert.ok(diagonalEdges>0,'actual polygon has diagonal boundaries');
  }finally{dispose(g)}
});

test('wood finish adds integrated under-seat platform, owns no textures, retains grain through cloning and keeps construction bounded',()=>{
  const g=createAngledSofa(THREE,{accentMaterial:'wood'});
  try{
    const table=g.children.find(n=>n.name==='wood_tail'),platform=g.children.find(n=>n.name==='wood_platform');assert.ok(table&&platform);assert.equal(table.material,platform.material);assert.equal(table.material.userData.furnitureFinish,false);
    let triangles=0;g.traverse(n=>{if(n.isMesh){triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;for(const value of Object.values(n.material))assert.ok(!value?.isTexture);}});assert.ok(triangles<20000);assert.ok(g.children.length<=26);
    const clone=table.material.clone();try{const shader={vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader};clone.onBeforeCompile(shader);assert.match(shader.fragmentShader,/float grain=/);assert.equal(clone.customProgramCacheKey(),'h3-angled-wood-v1');assert.equal(clone.userData.furnitureFinish,false)}finally{clone.dispose()}
  }finally{dispose(g)}
});

test('independent back cushions and pillows have filled curved faces, subtle sewn margins and two darker accents within the original envelope',()=>{
 const group=createAngledSofa(THREE,{accentMaterial:'wood'});
 try{
  const cushions=group.children.filter(n=>/cushion|pillow/.test(n.name));assert.equal(cushions.length,7);
  for(const cushion of cushions){
   assert.equal(cushion.geometry.type,'SphereGeometry');assert.equal(cushion.material.vertexColors,true);const p=cushion.geometry.attributes.position,n=cushion.geometry.attributes.normal,c=cushion.geometry.attributes.color;
   let lightest=0,darkest=1;for(let i=0;i<p.count;i++){near(Math.hypot(n.getX(i),n.getY(i),n.getZ(i)),1);lightest=Math.max(lightest,c.getX(i));darkest=Math.min(darkest,c.getX(i));near(c.getX(i),c.getY(i));near(c.getY(i),c.getZ(i))}
   assert.ok(darkest<.98&&darkest>.87);near(lightest,1);
   const clone=cushion.material.clone();try{assert.equal(clone.vertexColors,true);assert.equal(clone.customProgramCacheKey(),cushion.material.customProgramCacheKey());assert.equal(clone.color.getHexString(),cushion.material.color.getHexString())}finally{clone.dispose()}
  }
  for(const accent of cushions.filter(n=>n.name==='pillow'))assert.equal(accent.material.userData.furnitureFinish,false);assert.equal(cushions.filter(n=>/back_cushion/.test(n.name)).every(n=>n.material.userData.furnitureFinish!==false),true);
  const dark=cushions.filter(n=>n.material.color.getHexString()==='4d5146');assert.equal(dark.length,1);assert.equal(cushions.filter(n=>n.material.color.getHexString()==='844337').length,1);assert.ok(dark.every(n=>/pillow/.test(n.name)));
  const main=group.children.find(n=>n.name==='back_cushion'),bounds=main.geometry.boundingBox,size=bounds.getSize(new THREE.Vector3());near(size.x,.59);near(size.y,.45);near(size.z,.205);near(main.position.y,.595);assert.equal(cushions.filter(n=>/back_cushion/.test(n.name)).length,5);
  assert.equal(main.material.color.getHexString(),ANGLED_SOFA.color.slice(1));
  const resources=new Set(),counts=new Map();group.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const resource of resources){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1))}dispose(group);for(const count of counts.values())assert.equal(count,1);
 }catch(error){dispose(group);throw error}
});
