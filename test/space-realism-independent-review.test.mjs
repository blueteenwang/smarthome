import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {createSurfaceMaterial,surfacePixels} from '../home3d/surface-materials.mjs';

function withDocument(document,run){const old=globalThis.document;globalThis.document=document;try{return run();}finally{if(old===undefined)delete globalThis.document;else globalThis.document=old;}}
const canvas=()=>({width:0,height:0,getContext:()=>({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}})});
test('independent: surface ownership remains isolated across rooms and repeated rebuilds',()=>withDocument({createElement:canvas},()=>{
 const source={surface:'wood',color:'#72849a',widthMeters:3.4,depthMeters:2.2},before=JSON.stringify(source);
 for(let pass=0;pass<3;pass++){
  const a=createSurfaceMaterial(THREE,source),b=createSurfaceMaterial(THREE,source);
  assert.equal(a.color.getHexString(),'72849a');assert.equal(b.color.getHexString(),'72849a');assert.equal(JSON.stringify(source),before);
  let aReleased=0,bReleased=0;
  for(const field of ['map','roughnessMap','bumpMap']){
   assert.ok(a[field]?.isTexture);assert.notEqual(a[field],b[field]);assert.notEqual(a[field].image,b[field].image);
   assert.deepEqual(a[field].repeat.toArray(),b[field].repeat.toArray());
   assert.equal(a[field].colorSpace,field==='map'?THREE.SRGBColorSpace:THREE.NoColorSpace);
   a[field].addEventListener('dispose',()=>aReleased++);b[field].addEventListener('dispose',()=>bReleased++);
  }
  a.dispose();a.dispose();assert.equal(aReleased,3);assert.equal(bReleased,0);b.dispose();assert.equal(bReleased,3);
 }
}));
test('independent: unavailable canvas preserves tint and safe non-metallic surface without partial resources',()=>withDocument({createElement:()=>({getContext:()=>null})},()=>{
 for(const surface of ['fabric','wood','stone']){
  const material=createSurfaceMaterial(THREE,{surface,color:'#456789'});
  assert.equal(material.color.getHexString(),'456789');assert.equal(material.metalness,0);
  for(const field of ['map','roughnessMap','bumpMap'])assert.equal(material[field],null);
  assert.ok(Number.isFinite(material.roughness)&&material.roughness>0&&material.roughness<=1);material.dispose();
 }
}));
test('independent: procedural pixel buffers are fresh and do not accumulate caller edits',()=>{
 for(const surface of ['fabric','wood','stone']){
  const a=surfacePixels(surface),original=a.color[0];a.color[0]=(original+1)%256;
  const b=surfacePixels(surface);assert.equal(b.color[0],original);assert.notEqual(a.color,b.color);
  for(const field of ['color','roughness','bump']){
   for(let i=3;i<b[field].length;i+=4)assert.equal(b[field][i],255);
  }
 }
});
