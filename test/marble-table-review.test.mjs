import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-marble-review-'));
const file=path.resolve('home3d/objects.mjs');
const source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>before+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+after);
fs.writeFileSync(path.join(dir,'objects.mjs'),source);
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const previous=globalThis.HomeLayout;globalThis.HomeLayout=Layout;
test.after(()=>{globalThis.HomeLayout=previous;fs.rmSync(dir,{recursive:true,force:true});});
function make(model,extra={}){const room={id:'synthetic-marble-room',name:'Synthetic room',x:0,z:0,height:3,rotation:0,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[{id:'synthetic-table',model,x:0,z:0,rotation:0,scale:1,...extra}]}};return furnishingObject(room);}
function stone(group){const result=[];group.traverse(node=>{if(node.isMesh&&node.material?.userData?.furnitureSurface==='marble')result.push(node)});assert.equal(result.length,1);return result[0];}
function shader(material){const result={vertexShader:THREE.ShaderLib.physical.vertexShader,fragmentShader:THREE.ShaderLib.physical.fragmentShader,uniforms:THREE.UniformsUtils.clone(THREE.ShaderLib.physical.uniforms)};material.onBeforeCompile(result);return result;}
function size(group){group.updateMatrixWorld(true);return new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3()).toArray();}
function near(actual,expected){for(let i=0;i<actual.length;i++)assert.ok(Math.abs(actual[i]-expected[i])<1e-5,`${actual} != ${expected}`);}

test('marble tables preserve established rectangular and round metre geometry and nonuniform resizing',()=>{
 for(const [model,base,expected] of [['marble_table','table',[1.6,.81,.8]],['marble_round_table','round_table',[1.1,.805,1.1]],['marble_coffee_table','coffee_table',[.96,.465,.96]]]){
  const marble=make(model),standard=make(base),scaled=make(model,{axisScale:{x:1.5,y:.8,z:.7}});
  try{near(size(marble),size(standard));near(size(marble),expected);near(size(scaled),size(marble).map((v,i)=>v*[1.5,.8,.7][i]));assert.equal(marble.children[0].userData.model,model);assert.equal(stone(marble).geometry.type,stone(scaled).geometry.type);}
  finally{for(const group of [marble,standard,scaled])disposeTree(group);}
 }
});
test('stone is a physical clearcoat surface with actual local-space multiscale veins, not plain white or downloaded imagery',()=>{
 for(const model of ['marble_table','marble_round_table','marble_coffee_table']){const group=make(model);
  try{const material=stone(group).material,s=shader(material);assert.equal(material.isMeshPhysicalMaterial,true);assert.equal(material.color.getHexString(),'e9e8e4');assert.ok(material.roughness>0&&material.roughness<.4);assert.ok(material.clearcoat>0);assert.equal(material.metalness,0);assert.match(s.vertexShader,/vH3Stone\s*=\s*position/);assert.match(s.fragmentShader,/float h3StoneNoise/);assert.match(s.fragmentShader,/turbulence/);assert.match(s.fragmentShader,/diffuseColor\.rgb=mix/);assert.notEqual(s.fragmentShader,THREE.ShaderLib.physical.fragmentShader);assert.ok(!/sampler|https?:|fetch\(/i.test(material.onBeforeCompile.toString()));group.traverse(n=>{assert.ok(!n.isLight);for(const value of Object.values(n.material||{}))assert.ok(!value?.isTexture);});assert.equal(group.children[0].userData.effectiveColor,'#e9e8e4');}
  finally{disposeTree(group);}
 }
});
test('initial overrides and repeated live tint retain the marble shader and isolate other tables',()=>{
 const baseline=make('marble_table'),colored=make('marble_table',{color:'#708090'}),round=make('marble_round_table');
 try{const stable=stone(baseline).material;assert.equal(stone(colored).material.color.getHexString(),'708090');assert.match(shader(stone(colored).material).fragmentShader,/h3StoneNoise/);const first=stone(colored).material;let disposed=0;first.addEventListener('dispose',()=>disposed++);tintFurniture(colored.children[0],'#d0c4b0');assert.equal(disposed,1);const current=stone(colored).material;assert.equal(current.color.getHexString(),'d0c4b0');assert.equal(current.customProgramCacheKey(),stable.customProgramCacheKey());assert.match(shader(current).vertexShader,/vH3Stone=position/);assert.match(shader(current).fragmentShader,/vein\*\.52\+branch\*\.18/);assert.equal(stable.color.getHexString(),'e9e8e4');assert.equal(stone(round).material.color.getHexString(),'e9e8e4');assert.equal(colored.children[0].userData.effectiveColor,'#d0c4b0');}
 finally{for(const group of [baseline,colored,round])disposeTree(group);}
});
test('each retained geometry and material is disposed exactly once, including tinted physical stone',()=>{
 for(const model of ['marble_table','marble_round_table','marble_coffee_table']){const group=make(model,{color:'#c7c5c0'}),resources=new Set(),counts=new Map();group.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of [n.material].flat())if(m)resources.add(m);});for(const resource of resources){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));}disposeTree(group);assert.ok(resources.size>2);for(const count of counts.values())assert.equal(count,1);}
});


test('direct material clone chains retain stone shader, base color and physical finish parameters',()=>{
 const group=make('marble_table',{color:'#708090'}),original=stone(group).material,first=original.clone(),second=first.clone();
 try{for(const material of [first,second]){assert.notEqual(material,original);assert.equal(material.isMeshPhysicalMaterial,true);assert.equal(material.color.getHexString(),original.color.getHexString());for(const key of ['roughness','metalness','clearcoat','clearcoatRoughness'])assert.equal(material[key],original[key]);assert.equal(material.customProgramCacheKey(),original.customProgramCacheKey());assert.match(shader(material).vertexShader,/vH3Stone=position/);assert.match(shader(material).fragmentShader,/h3StoneNoise\(stone\*25\.0\)/);assert.match(shader(material).fragmentShader,/diffuseColor\.rgb=mix/);let count=0;material.addEventListener('dispose',()=>count++);material.dispose();assert.equal(count,1);}}
 finally{disposeTree(group);}
});
test('actual RoomLighting view cloning retains stone shader through illumination, restoration and rebuild',()=>{
 const group=make('marble_round_table'),top=stone(group),original=top.material,scene=new THREE.Scene(),room={id:'synthetic-marble-room',name:'Synthetic room',spaceId:'synthetic-area',x:0,z:0,height:3,rotation:0,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none'}};
 scene.add(group);const nodes=new Map([[room.id,group]]),layout={rooms:[room],devices:[{entityId:'light.synthetic',roomId:room.id,x:0,z:0,y:2.6,rotation:0,lighting:{type:'ceiling',range:3,intensity:1}}]},catalog={devices:[{entity_id:'light.synthetic',state:'on',available:true,stateObservation:{status:'fresh'},space:{id:'synthetic-area'},attributes:{brightness:255,supported_color_modes:['brightness']}}]},lighting=new RoomLighting(THREE,scene,Layout,{reduced:true,lowPower:true});
 let firstDisposed=0,secondDisposed=0;
 try{lighting.sync(layout,catalog,nodes);lighting.tick(.1);const first=top.material;assert.notEqual(first,original);assert.match(shader(first).fragmentShader,/h3StoneNoise/);first.addEventListener('dispose',()=>firstDisposed++);lighting.prepareRebuild();assert.equal(firstDisposed,1);assert.equal(top.material,original);lighting.sync(layout,catalog,nodes);lighting.tick(.1);const second=top.material;assert.notEqual(second,first);assert.match(shader(second).fragmentShader,/h3StoneNoise\(stone\*25\.0\)/);assert.equal(second.clearcoat,original.clearcoat);second.addEventListener('dispose',()=>secondDisposed++);lighting.dispose();assert.equal(secondDisposed,1);assert.equal(top.material,original);}
 finally{if(lighting.materials.size)lighting.dispose();disposeTree(group);}
});
test('grey and black stone classify minerals from their original linear base-color uniforms',()=>{
 for(const hex of ['#c8c9c8','#171b1f']){
  const group=make('marble_coffee_table',{color:hex});try{
   const material=stone(group).material,s=shader(material),base=new THREE.Color(hex);assert.equal(material.userData.marbleBaseColor,base.getHex());assert.ok(s.uniforms.h3StoneBase.value.equals(base));assert.equal(s.uniforms.h3StoneBase.value.isColor,true);
   const luminance=base.r*.2126+base.g*.7152+base.b*.0722;assert.ok(hex==='#c8c9c8'?luminance>.3:luminance<.08);assert.match(s.fragmentShader,/dot\(h3StoneBase,vec3\(\.2126,\.7152,\.0722\)\)/);
  }finally{disposeTree(group);}
 }
});
test('tint clone and real dark-room material response retain the intended stone base independently of lighting',()=>{
 const group=make('marble_coffee_table',{color:'#c8c9c8'}),initial=stone(group).material,grey=initial.clone();let lighting;
 try{
  tintFurniture(group.children[0],'#171b1f');const top=stone(group),black=top.material,clone=black.clone();try{assert.equal(shader(grey).uniforms.h3StoneBase.value.getHexString(),'c8c9c8');assert.equal(shader(black).uniforms.h3StoneBase.value.getHexString(),'171b1f');assert.equal(shader(clone).uniforms.h3StoneBase.value.getHexString(),'171b1f');}finally{clone.dispose();}
  const room={id:'synthetic-marble-room',spaceId:'synthetic-area',x:0,z:0,height:3,rotation:0,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}]},scene=new THREE.Scene();scene.add(group);
  lighting=new RoomLighting(THREE,scene,Layout,{reduced:true,lowPower:true});lighting.sync({rooms:[room],devices:[]},{devices:[{entity_id:'light.synthetic_stone',state:'off',available:true,stateObservation:{status:'fresh'},space:{id:'synthetic-area'},attributes:{}}]},new Map([[room.id,group]]));lighting.tick(.1);
  assert.notEqual(top.material,black);assert.notEqual(top.material.color.getHexString(),'171b1f');assert.equal(top.material.userData.marbleBaseColor,0x171b1f);assert.equal(shader(top.material).uniforms.h3StoneBase.value.getHexString(),'171b1f');assert.match(shader(top.material).fragmentShader,/vec3\(\.58,\.56,\.51\)\*shade/);
  lighting.dispose();lighting=null;assert.equal(top.material,black);assert.equal(shader(black).uniforms.h3StoneBase.value.getHexString(),'171b1f');
 }finally{lighting?.dispose();grey.dispose();disposeTree(group);}
});
test('table stone retains narrow fractured paths without extra rendering resources',()=>{
 const group=make('marble_table');try{
  const material=stone(group).material,before=[material,...Object.values(material).filter(value=>value?.isTexture)],s=shader(material),injected=s.fragmentShader.slice(s.fragmentShader.indexOf('vec3 plane=abs'),s.fragmentShader.indexOf('#include <alphamap_fragment>'));
  const table=injected.slice(injected.lastIndexOf('}else{')+7);assert.equal(s.uniforms.h3MediaWallStone.value,0);assert.equal(material.customProgramCacheKey(),'h3-marble-v4');assert.match(table,/abs\(fract\(path\)-\.5\)/);assert.match(table,/smoothstep\(\.005,\.023/);assert.doesNotMatch(table,/sin\(/);assert.match(s.fragmentShader,/uniform vec3 h3StoneBase;/);assert.doesNotMatch(material.onBeforeCompile.toString(),/fetch\(|https?:|sampler|new THREE\.(?:Texture|.*Geometry|.*Material|.*Light)\(/);
  for(let i=0;i<30;i++)shader(material);assert.deepEqual([material,...Object.values(material).filter(value=>value?.isTexture)],before);assert.equal(before.length,1);
 }finally{disposeTree(group);}
});
