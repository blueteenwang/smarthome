import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-stone-profile-'));
const file=path.resolve('home3d/objects.mjs');
fs.writeFileSync(path.join(dir,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+b));
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const compile=material=>{
 const shader={vertexShader:THREE.ShaderLib.physical.vertexShader,fragmentShader:THREE.ShaderLib.physical.fragmentShader};material.onBeforeCompile(shader);return shader;
};
function scene(){
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=Layout;
 try{return furnishingObject({id:'synthetic-stone-room',x:0,z:0,rotation:0,height:3,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[{id:'wall',model:'media_wall',x:0,z:0},{id:'table',model:'marble_table',x:2,z:2}]}})}finally{globalThis.HomeLayout=previous}
}

test('wall-only stone profile is selected on actual furnishing while ordinary tables retain the original fine-vein path',()=>{
 const group=scene();
 try{
  const wall=group.children.find(n=>n.userData.mediaWall).getObjectByName('stone_panel').material;
  let table;group.children.find(n=>n.userData.model==='marble_table').traverse(n=>{if(n.material?.userData.furnitureSurface==='marble')table=n.material});
  const wallShader=compile(wall),tableShader=compile(table);
  assert.equal(wallShader.uniforms.h3MediaWallStone.value,1);assert.equal(tableShader.uniforms.h3MediaWallStone.value,0);
  assert.equal(wallShader.fragmentShader,tableShader.fragmentShader);assert.equal(wall.customProgramCacheKey(),table.customProgramCacheKey());
  assert.match(wallShader.fragmentShader,/if\(h3MediaWallStone>\.5\)/);assert.match(wallShader.fragmentShader,/vec3 folded=mix\(gray,chalkWhite/);
  assert.match(tableShader.fragmentShader,/else\{\s*float turbulence=h3StoneNoise\(stone\*3\.0\)\*\.42\+h3StoneNoise\(stone\*9\.0\)\*\.12\+h3StoneNoise\(stone\*25\.0\)\*\.04/);
  assert.match(wallShader.vertexShader,/vH3Stone=position;/);assert.ok(!Object.keys(wallShader.uniforms).some(k=>/time|texture|image/i.test(k)));
  assert.equal(wall.color.getHexString(),'a1a3a4');assert.equal(wall.userData.furnitureFinish,false);
 }finally{disposeTree(group)}
});

test('cutaway and lighting material clones retain the selected wall profile through custom tint and scene transforms',()=>{
 const group=scene(),object=group.children.find(n=>n.userData.mediaWall),panel=object.getObjectByName('stone_panel');
 try{
  const original=compile(panel.material),first=panel.material.clone(),second=first.clone();
  try{
   for(const material of [first,second]){const shader=compile(material);assert.equal(shader.uniforms.h3MediaWallStone.value,1);assert.equal(shader.uniforms.h3StoneBase.value.getHexString(),'a1a3a4');assert.equal(shader.fragmentShader,original.fragmentShader);assert.equal(material.userData.furnitureFinish,false)}
   tintFurniture(object,'#41677f',true);object.position.set(12,0,-8);object.rotation.y=.76;object.scale.set(1.2,.8,1.1);const after=compile(panel.material);
   assert.equal(after.uniforms.h3MediaWallStone.value,1);assert.equal(after.uniforms.h3StoneBase.value.getHexString(),'a1a3a4');assert.equal(panel.material.color.getHexString(),'a1a3a4');assert.equal(after.vertexShader,original.vertexShader);assert.equal(after.fragmentShader,original.fragmentShader);
   for(const material of [panel.material,first,second])for(const value of Object.values(material))assert.ok(!value?.isTexture);
  }finally{first.dispose();second.dispose()}
 }finally{disposeTree(group)}
});
