import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {createTelevisionScreen,tickTelevisionScreen,televisionScreenState,setTelevisionPreviewTexture} from '../home3d/television-screen.mjs';
const now=1800000000000;
const entity=(state='playing',extra={})=>({entity_id:'media_player.synthetic_screen',state,observationAt:now,attributes:{device_class:'tv',media_title:'Synthetic film',media_duration:120,media_position:35},...extra});
const dispose=screen=>{screen.mesh.geometry.dispose();screen.mesh.material.dispose();};
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-tv-screen-'));
const objectSource=fs.readFileSync('home3d/objects.mjs','utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve(spec.slice(1))).href:spec.startsWith('.')?new URL('../home3d/'+spec,import.meta.url).href:spec)+b);
fs.writeFileSync(path.join(directory,'objects.mjs'),objectSource);
const {deviceObject,tickDeviceVisual,disposeTree}=await import(pathToFileURL(path.join(directory,'objects.mjs')));
test.after(()=>fs.rmSync(directory,{recursive:true,force:true}));

test('real Three television screen uses fixed model dimensions, clipping and explicit local illustration metadata',()=>{
 const screen=createTelevisionScreen(entity(),{now});
 try{
  const {mesh,display}=screen;assert.ok(mesh instanceof THREE.Mesh);assert.ok(mesh.material instanceof THREE.ShaderMaterial);assert.equal(mesh.geometry.parameters.width,1.1);assert.equal(mesh.geometry.parameters.height,.58);
  assert.equal(mesh.material.clipping,true);assert.match(mesh.material.fragmentShader,/#include <clipping_planes_fragment>/);assert.match(mesh.material.fragmentShader,/#include <colorspace_fragment>/);
  assert.equal(display.kind,'local-illustration');assert.equal(display.source,'local-generated');assert.equal(display.isMirror,false);assert.match(display.label,/非电视实况/);
  assert.equal(display.title,'Synthetic film');assert.equal(display.duration,120);assert.equal(display.position,35);assert.equal(display.positionSource,'ha-reported');
  assert.equal(mesh.material.map,undefined);assert.equal(display.uniforms.uPreview.value,null);assert.equal(display.uniforms.uUsePreview.value,0);
 }finally{dispose(screen);}
});

test('local animation remains independent of media configuration and a 50ms render loop advances in seconds',()=>{
 const screen=createTelevisionScreen(entity('on',{attributes:{device_class:'tv'}}),{now});
 try{
  for(let frame=0;frame<80;frame++)tickTelevisionScreen(screen.display,.05,{now:now+frame*50});
  assert.ok(Math.abs(screen.display.uniforms.uPhase.value-4)<1e-10);
  assert.equal(screen.display.source,'local-generated');assert.equal(screen.display.uniforms.uPreview.value,null);
  assert.equal(screen.display.position,null);assert.equal(screen.display.animating,true);
 }finally{dispose(screen);}
});

test('playing and on show deterministic silent local motion, while pause, reduced motion, hidden scenes and denied animation budgets freeze the clock',()=>{
 for(const state of ['playing','on','idle','buffering']){
  const screen=createTelevisionScreen(entity(state),{now});
  try{
   tickTelevisionScreen(screen.display,.1,{now:now+100});assert.equal(screen.display.animating,true);assert.ok(screen.display.phase>0);
   const phase=screen.display.phase;
   for(const options of [{reduced:true},{active:false},{animate:false}]){tickTelevisionScreen(screen.display,.1,{now:now+200,...options});assert.equal(screen.display.phase,phase);assert.equal(screen.display.animating,false);}
   screen.display.entity=entity('paused');tickTelevisionScreen(screen.display,.1,{now:now+300});assert.equal(screen.display.phase,phase);assert.equal(screen.display.state,'paused');assert.equal(screen.display.animating,false);
  }finally{dispose(screen);}
 }
 const a=createTelevisionScreen(entity(),{now}),b=createTelevisionScreen(entity(),{now});try{assert.equal(a.display.seed,b.display.seed);assert.equal(a.display.phase,b.display.phase);}finally{dispose(a);dispose(b);}
});

test('off and standby are dark; unavailable, unknown or expired observations never animate as playing',()=>{
 for(const state of ['off','standby']){
  const screen=createTelevisionScreen(entity(state),{now});try{tickTelevisionScreen(screen.display,.1,{now:now+100});assert.equal(screen.display.state,'off');assert.equal(screen.display.uniforms.uMode.value,0);assert.equal(screen.display.phase,0);}finally{dispose(screen);}
 }
 for(const e of [entity('unavailable'),entity('unknown'),entity('playing',{available:false}),entity('playing',{stateObservation:{status:'stale',confirmedAt:now}}),entity('playing',{observationAt:now-60001}),entity('playing',{observationAt:now+1})]){
  const screen=createTelevisionScreen(e,{now});try{tickTelevisionScreen(screen.display,.1,{now});assert.equal(screen.display.state,'unknown');assert.equal(screen.display.animating,false);assert.equal(screen.display.phase,0);}finally{dispose(screen);}
 }
 assert.equal(televisionScreenState(entity('playing',{last_updated:'2000-01-01T00:00:00Z'}),{now}),'playing','stable HA state timestamp is not an observation expiry');
 const fallback=createTelevisionScreen(entity('playing',{observationAt:undefined}),{now});try{tickTelevisionScreen(fallback.display,.1,{now:now+60001});assert.equal(fallback.display.state,'unknown');}finally{dispose(fallback);}
});

test('same television refresh preserves illustration phase and paused HA progress without carrying state into a different device',()=>{
 const first=createTelevisionScreen(entity(),{now});tickTelevisionScreen(first.display,.1,{now:now+100});const phase=first.display.phase;
 const paused=createTelevisionScreen(entity('paused',{attributes:{device_class:'tv',media_title:'Synthetic film',media_duration:120}}),{now:now+200,previousTelevisionDisplay:first.display});
 try{
  assert.equal(paused.display.phase,phase);assert.equal(paused.display.position,35);assert.equal(paused.display.positionSource,'ha-last-known');assert.equal(paused.display.positionObservedAt,now);
  tickTelevisionScreen(paused.display,.1,{now:now+300});assert.equal(paused.display.phase,phase);assert.equal(paused.display.position,35,'illustration ticks never invent a HA progress report');
  const other=createTelevisionScreen(entity('paused',{entity_id:'media_player.synthetic_other',attributes:{device_class:'tv'}}),{now,previousTelevisionDisplay:first.display});
  try{assert.equal(other.display.phase,0);assert.equal(other.display.position,null);}finally{dispose(other);}
  const newContent=createTelevisionScreen(entity('paused',{attributes:{device_class:'tv',media_title:'Synthetic different film'}}),{now,previousTelevisionDisplay:first.display});
  try{assert.equal(newContent.display.position,null,'new content cannot inherit the previous film progress');}finally{dispose(newContent);}
 }finally{dispose(first);dispose(paused);}
});

test('screen summary validates numeric HA fields and uses an opaque content signature',()=>{
 const e=entity('on',{attributes:{media_title:'Synthetic\u0000 title',media_duration:Infinity,media_position:'35',media_content_id:'https://invalid.example/private-video'}}),before=structuredClone(e),screen=createTelevisionScreen(e,{now});
 try{assert.equal(screen.display.title,'Synthetic title');assert.equal(screen.display.duration,null);assert.equal(screen.display.position,null);assert.equal(typeof screen.display.contentKey,'number');assert.equal(screen.display.media_content_id,undefined);assert.deepEqual(e,before);}finally{dispose(screen);}
});

test('caller-owned explicit content previews respect state and visibility, remain non-mirroring and are never disposed by the screen',()=>{
 const screen=createTelevisionScreen(entity(),{now}),texture=new THREE.Texture();let disposed=0;texture.addEventListener('dispose',()=>disposed++);
 try{
  assert.equal(setTelevisionPreviewTexture(screen.display,texture),true);assert.equal(screen.display.kind,'jellyfin-preview');assert.equal(screen.display.isMirror,false);assert.equal(screen.display.material,screen.mesh.material);assert.equal(screen.display.uniforms.uUsePreview.value,1);
  tickTelevisionScreen(screen.display,.1,{now:now+100});assert.equal(screen.display.phase,0,'local motion is disabled while the caller provides video');
  for(const state of ['off','standby','unknown','unavailable']){screen.display.entity=entity(state);tickTelevisionScreen(screen.display,.1,{now:now+200});assert.equal(screen.display.uniforms.uUsePreview.value,0);}
  screen.display.entity=entity('paused');tickTelevisionScreen(screen.display,.1,{now:now+300});assert.equal(screen.display.uniforms.uUsePreview.value,1);assert.equal(screen.display.animating,false);
  tickTelevisionScreen(screen.display,.1,{now:now+300,active:false});assert.equal(screen.display.uniforms.uUsePreview.value,0);
  assert.equal(setTelevisionPreviewTexture(screen.display,{}),false);assert.equal(screen.display.uniforms.uPreview.value,texture);
  assert.equal(setTelevisionPreviewTexture(screen.display,null),true);assert.equal(screen.display.kind,'local-illustration');assert.equal(screen.display.source,'local-generated');assert.equal(screen.display.uniforms.uPreview.value,null);assert.equal(disposed,0);
 }finally{dispose(screen);assert.equal(disposed,0);texture.dispose();assert.equal(disposed,1);}
});

test('explicit independent 3D content is separate from the real television power and availability',()=>{
 const screen=createTelevisionScreen(entity('off'),{now}),texture=new THREE.Texture();
 try{
  assert.equal(setTelevisionPreviewTexture(screen.display,texture,{independent:true}),true);
  assert.equal(screen.display.kind,'3d-content-playback');assert.equal(screen.display.source,'jellyfin-content');assert.match(screen.display.label,/3D 内容播放/);assert.equal(screen.display.isMirror,false);
  for(const state of ['off','paused','unknown','unavailable']){
   screen.display.entity=entity(state);tickTelevisionScreen(screen.display,.1,{now:now+100,reduced:true,animate:false});
   assert.equal(screen.display.state,state==='unavailable'?'unknown':state);assert.equal(screen.display.uniforms.uUsePreview.value,1);assert.equal(screen.display.animating,false,'local illustration never replaces explicitly selected content');
  }
  tickTelevisionScreen(screen.display,.1,{now:now+200,active:false});assert.equal(screen.display.uniforms.uUsePreview.value,0);
  assert.equal(setTelevisionPreviewTexture(screen.display,null),true);assert.equal(screen.display.previewIndependent,false);assert.equal(screen.display.kind,'local-illustration');
 }finally{dispose(screen);texture.dispose();}
});

test('actual deviceObject and its existing visual tick preserve the screen through refresh and dispose all screen resources once',()=>{
 const p={entityId:entity().entity_id,roomId:'synthetic-room',x:0,z:0,y:.8,rotation:37.5},before=structuredClone(p),first=deviceObject(entity(),p,false,{now});
 let next;
 try{
  assert.ok(first.userData.televisionDisplay);assert.equal(first.userData.physicalDisplay,'television');
  tickDeviceVisual(first,.1,{now:now+100});const phase=first.userData.televisionDisplay.phase;assert.ok(phase>0);
  next=deviceObject(entity('paused'),p,false,{now:now+200,previousTelevisionDisplay:first.userData.televisionDisplay});
  assert.equal(next.userData.televisionDisplay.phase,phase);tickDeviceVisual(next,.1,{now:now+300});assert.equal(next.userData.televisionDisplay.phase,phase);assert.deepEqual(p,before);
  const resources=new Map();next.traverse(node=>{for(const resource of [node.geometry,...(Array.isArray(node.material)?node.material:node.material?[node.material]:[])])if(resource&&!resources.has(resource)){resources.set(resource,0);resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));}});
  disposeTree(next);assert.ok([...resources.values()].every(count=>count===1));assert.equal(next.userData.televisionDisplay.disposed,true);next=null;
  const marker=deviceObject(entity(),p,false,{markerOnly:true,now});try{assert.equal(marker.userData.televisionDisplay,undefined);}finally{disposeTree(marker);}
 }finally{disposeTree(first);if(next)disposeTree(next);}
});

test('thousands of active and inactive ticks allocate no additional Three meshes, geometries, materials or textures, and disposed screens stop',()=>{
 const counts={Mesh:0,PlaneGeometry:0,ShaderMaterial:0,Texture:0};
 const constructors=new Map();for(const key of Object.keys(counts))constructors.set(key,new Proxy(THREE[key],{construct(target,args){counts[key]++;return Reflect.construct(target,args);}}));
 const source=fs.readFileSync('home3d/television-screen.mjs','utf8').replace(/^import[^\n]*\n/,'').replaceAll('export function ','function ');
 const realm=vm.createContext({THREE:new Proxy(THREE,{get(target,key){return constructors.get(key)||target[key];}})});
 vm.runInContext(source+'\nglobalThis.Screen={createTelevisionScreen,tickTelevisionScreen};',realm);
 const screen=realm.Screen.createTelevisionScreen(entity(),{now}),initial={...counts},uniforms=screen.display.uniforms;
 for(let i=0;i<2000;i++)realm.Screen.tickTelevisionScreen(screen.display,.016,{now:now+i,animate:i%3===0,active:i%5!==0,reduced:i%7===0});
 assert.deepEqual(counts,initial);assert.deepEqual(initial,{Mesh:1,PlaneGeometry:1,ShaderMaterial:1,Texture:0});assert.equal(screen.display.uniforms,uniforms);
 let geometries=0,materials=0;screen.mesh.geometry.addEventListener('dispose',()=>geometries++);screen.mesh.material.addEventListener('dispose',()=>materials++);
 dispose(screen);assert.equal(geometries,1);assert.equal(materials,1);assert.equal(screen.display.disposed,true);assert.equal(realm.Screen.tickTelevisionScreen(screen.display,.1,{now}),false);
});
