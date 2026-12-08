import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {createRoomEnvironment,ROOM_ENVIRONMENT} from '../home3d/room-environment.mjs';

globalThis.HomeLayout=Layout;
const root=fileURLToPath(new URL('..',import.meta.url)),temporary=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-realism-review-')),objectsPath=path.join(root,'home3d/objects.mjs');
const objectsSource=fs.readFileSync(objectsPath,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.join(root,spec.slice(1))).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(objectsPath),spec)).href:spec)+b);
fs.writeFileSync(path.join(temporary,'objects.mjs'),objectsSource);const {floorMaterial}=await import(pathToFileURL(path.join(temporary,'objects.mjs')));test.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));

function fixture(failure=false){
 const counts={bakes:0,generators:0,targets:0,geometry:0,materials:0};
 const previous=new THREE.Texture(),scene=new THREE.Scene();scene.environment=previous;scene.environmentIntensity=.43;
 const renderTarget={},renderer={xr:{enabled:true},getRenderTarget:()=>renderTarget,getActiveCubeFace:()=>2,getActiveMipmapLevel:()=>3,setRenderTarget(...args){this.restored=args;}};
 const texture=new THREE.Texture(),target={texture,dispose(){counts.targets++;}};
 class PMREMGenerator{
  constructor(received){assert.equal(received,renderer);}
  fromScene(studio,sigma,near,far,options){counts.bakes++;assert.equal(options.size,128);assert.equal(studio.children.length,4);assert.equal(studio.children.filter(n=>n.isLight).length,0);
   const geometries=new Set();studio.traverse(mesh=>{if(mesh.geometry)geometries.add(mesh.geometry);if(mesh.material)mesh.material.addEventListener('dispose',()=>counts.materials++);});for(const geometry of geometries)geometry.addEventListener('dispose',()=>counts.geometry++);
   renderer.xr.enabled=false;if(failure)throw Error('synthetic unsupported graphics');return target;
  }
  dispose(){counts.generators++;}
 }
 return {api:{...THREE,PMREMGenerator},renderer,scene,counts,texture,previous,renderTarget};
}
test('room reflections bake once per renderer at bounded resolution and release temporary GPU inputs',()=>{
 const f=fixture(),environment=createRoomEnvironment(f.api,f.renderer,f.scene);
 assert.ok(environment);assert.equal(createRoomEnvironment(f.api,f.renderer,f.scene),environment);assert.equal(f.counts.bakes,1);assert.equal(f.counts.generators,1);assert.equal(f.counts.geometry,1);assert.equal(f.counts.materials,4);assert.equal(f.counts.targets,0);
 assert.equal(f.scene.environment,f.texture);assert.ok(ROOM_ENVIRONMENT.intensity>0&&ROOM_ENVIRONMENT.intensity<=.25);assert.equal(f.scene.environmentIntensity,ROOM_ENVIRONMENT.intensity);assert.deepEqual(f.renderer.restored,[f.renderTarget,2,3]);assert.equal(f.renderer.xr.enabled,true);
 environment.dispose();environment.dispose();assert.equal(f.counts.targets,1);assert.equal(f.scene.environment,f.previous);assert.equal(f.scene.environmentIntensity,.43);
});
test('failed reflection setup restores renderer and scene state without disabling ordinary lights',()=>{
 const f=fixture(true),light=new THREE.PointLight('#aabbcc',2.3);f.scene.add(light);assert.equal(createRoomEnvironment(f.api,f.renderer,f.scene),null);
 assert.equal(f.scene.environment,f.previous);assert.equal(f.scene.environmentIntensity,.43);assert.equal(light.intensity,2.3);assert.equal(f.counts.generators,1);assert.equal(f.counts.geometry,1);assert.equal(f.counts.materials,4);assert.deepEqual(f.renderer.restored,[f.renderTarget,2,3]);assert.equal(f.renderer.xr.enabled,true);
});
test('environment disposal respects another active environment and permits a new renderer lifecycle',()=>{
 const f=fixture(),environment=createRoomEnvironment(f.api,f.renderer,f.scene),other=new THREE.Texture();f.scene.environment=other;f.scene.environmentIntensity=.55;environment.dispose();assert.equal(f.scene.environment,other);assert.equal(f.scene.environmentIntensity,.55);assert.equal(f.counts.targets,1);
 const replacement=createRoomEnvironment(f.api,f.renderer,f.scene);assert.equal(f.counts.bakes,2);replacement.dispose();assert.equal(f.scene.environment,other);assert.equal(f.scene.environmentIntensity,.55);assert.equal(f.counts.targets,2);
});
test('reflection setup stays outside layout and frame updates and releases after detail-mode restoration',()=>{
 const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');assert.equal([...source.matchAll(/createRoomEnvironment\(/g)].length,1);
 const dispose=source.slice(source.lastIndexOf('  dispose() {'));assert.ok(dispose.indexOf('this.details.dispose()')<dispose.indexOf('this.roomEnvironment?.dispose()'));assert.ok(dispose.indexOf('this.roomEnvironment?.dispose()')<dispose.indexOf('this.renderer.dispose()'));
 const lost=source.slice(source.indexOf('c.addEventListener("webglcontextlost"'),source.indexOf('this.resize ='));assert.match(lost,/setActive\(false\)/);assert.match(lost,/布局已保留/);
});
test('floor surfaces use metre repeats, preserve the selected floor color and release all bounded color and relief textures exactly once',()=>{
 const previous=globalThis.document;let fills=[];
 globalThis.document={createElement:()=>({getContext:()=>({fillRect(){fills.push(this.fillStyle);},beginPath(){},moveTo(){},lineTo(){},bezierCurveTo(){},stroke(){}})})};
 try{for(const [finish,meters] of [['stone',[1.2,.6]],['tile',[.6,.6]],['oak',[1.8,1.44]],['walnut',[1.8,1.44]],['plain',[1.8,1.44]]]){
  fills=[];const room={id:'synthetic-realism',name:'示例空间',height:3,points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}],decor:{kind:'none',floor:finish,floorColor:'#153bd2'}},source=JSON.stringify(room),material=floorMaterial(room);const released=new Map();
  try{assert.equal(fills[0],'#153bd2');assert.equal(material.color.getHexString(),'ffffff');assert.equal(material.metalness,0);assert.equal(material.emissive.getHexString(),'000000');assert.equal(material.map.colorSpace,THREE.SRGBColorSpace);const expectedSize=['stone','tile'].includes(finish)?512:256;assert.equal(material.map.image.width,expectedSize);assert.equal(material.map.image.height,expectedSize);assert.equal(material.map.repeat.x,1/meters[0]);assert.equal(material.map.repeat.y,1/meters[1]);if(finish==='plain'){assert.equal(material.roughnessMap,null);assert.equal(material.bumpMap,null);}else{for(const texture of [material.roughnessMap,material.bumpMap]){assert.ok(texture?.isDataTexture);assert.equal(texture.image.width,128);assert.equal(texture.image.height,128);assert.equal(texture.repeat.x,material.map.repeat.x);assert.equal(texture.repeat.y,material.map.repeat.y);assert.equal(texture.colorSpace,THREE.NoColorSpace);}}assert.equal(JSON.stringify(room),source);for(const texture of new Set([material.map,material.roughnessMap,material.bumpMap].filter(Boolean))){released.set(texture,0);texture.addEventListener('dispose',()=>released.set(texture,released.get(texture)+1));}}finally{material.dispose();material.dispose();}assert.equal(released.size,finish==='plain'?1:3);for(const count of released.values())assert.equal(count,1);
 }}finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
