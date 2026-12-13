import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {markPerformancePhase,markPerformanceDraw} from '../home3d/performance-segments.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from '../home3d/mobile-render-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const document={hidden:false,querySelector:()=>null};
const c=vm.createContext({ApplianceModelScene,markPerformancePhase,markPerformanceDraw,mobileRenderPolicy,shouldRefreshShadow,Date,Math,console,document,requestAnimationFrame:()=>1,globalThis:{HomeLayout:{},devicePixelRatio:2}});
vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Home=HomeScene;this.budget=deviceRenderBudget;this.ratio=budgetPixelRatio;',c);
const tablet=()=>c.budget({width:1024,height:768,touchPoints:5,coarse:false});
test('touch tablets retain sharp rendering while bounding shadows and interaction cadence',()=>{
 for(const [width,height,coarse] of [[1024,768,false],[768,1024,true],[1366,1024,false],[1194,834,true]]){
  const b=c.budget({width,height,touchPoints:5,coarse});assert.equal(b.lowPower,true);assert.equal(b.antialias,true);assert.equal(b.shadowSize,512);assert.equal(b.pixelRatio,1.6);
 }
 const desktop=c.budget({width:1440,height:900,touchPoints:0,coarse:false});assert.equal(desktop.lowPower,false);assert.equal(desktop.antialias,true);assert.equal(desktop.shadowSize,1024);assert.equal(desktop.pixelRatio,1.6);
});
test('resize preserves display resolution, CSS dimensions and camera aspect',()=>{
 const v=Object.create(c.Home.prototype),ratios=[],sizes=[];v.renderBudget=tablet();v.camera=new THREE.PerspectiveCamera();v.renderer={setPixelRatio:r=>ratios.push(r),setSize:(...a)=>sizes.push(a)};v.updateCameraAtmosphere=()=>{};
 for(const [width,height]of [[900,684],[1194,834],[2200,1400]]){
  assert.equal(v.resizeViewport({width,height}),true);const ratio=ratios.at(-1);assert.equal(ratio,Math.min(1.6,Math.sqrt(2600000/(width*height))));assert.ok(width*height*ratio*ratio<=2600000+.01);assert.deepEqual(sizes.at(-1),[width,height,false]);assert.equal(v.camera.aspect,width/height);
 }
 assert.equal(v.resizeViewport({width:0,height:3}),false);
 assert.equal(c.ratio(c.budget({touchPoints:0,coarse:false}),900,684,2),1.6);
});
function view(){
 const v=Object.create(c.Home.prototype),counts={render:0,labels:0,clock:0,lighting:0,actor:0};
 Object.assign(v,{active:true,reduced:true,renderBudget:tablet(),lastRender:0,lastTime:0,renderDirty:true,visualMotion:false,deviceNodes:new Map(),furnitureNodes:new Map(),layout:{devices:[]},controls:{update(){}},renderer:{shadowMap:{needsUpdate:false},render(){counts.render++;}},cb:{frame(){counts.labels++;}},roomLighting:{tick(){counts.lighting++;}},cameraActors:{tick(){counts.actor++;}}});
 v.modalBlocksRendering=()=>false;v.updateDaylight=()=>{counts.clock++;};v.updateCutaway=()=>false;v.constrainBrowseCamera=()=>{};v.updateCameraAtmosphere=()=>{};v.hasVisualMotion=()=>false;v.updateShadowCache=()=>{};
 return{v,counts};
}
test('settled tablet scenes keep lifecycle clocks but do not repeat GPU draws or label projection',()=>{
 const{v,counts}=view();v.tick(200);assert.equal(counts.render,1);assert.equal(counts.labels,1);
 for(let t=400;t<=2200;t+=200)v.tick(t);
 assert.equal(counts.render,1);assert.equal(counts.labels,1);assert.equal(counts.lighting,11);assert.equal(counts.actor,11);assert.equal(counts.clock,11);
 v.refreshObservations({devices:[]});v.tick(2201);assert.equal(counts.render,2);
 v.visualMotion=true;v.tick(2401);assert.equal(counts.render,3);assert.equal(v.visualMotion,false);v.tick(2601);assert.equal(counts.render,3);
});
test('tablet direct input follows display cadence while damping retains thirty FPS and state wakeups stay immediate',()=>{
 const{v}=view();v.renderDirty=true;v.interacting=true;assert.equal(v.renderInterval(1000),16);v.interacting=false;v.cameraMotionUntil=1100;assert.equal(v.renderInterval(1000),1000/30);v.cameraMotionUntil=0;assert.equal(v.renderInterval(1000),0);
 v.renderDirty=false;v.visualMotion=true;assert.equal(v.renderInterval(1000),50);v.visualMotion=false;assert.equal(v.renderInterval(1000),200);
 delete v.renderBudget;v.interacting=true;assert.equal(v.renderInterval(1000),16);
});
test('camera snapshots no longer rebuild shadows when empty or unchanged; target motion still does',()=>{
 const v=Object.create(c.Home.prototype);v.deviceNodes=new Map();v.furnitureNodes=new Map();v.cameraActors={rows:new Map(),group:{visible:true},setSnapshot(){}};v.renderer={shadowMap:{}};
 v.updateShadowCache();v.updateShadowCache();assert.equal(v.renderer.shadowMap.needsUpdate,false);
 v.setCameraSpatial({tracks:[]});assert.equal(v.renderDirty,true);v.updateShadowCache();assert.equal(v.renderer.shadowMap.needsUpdate,false);
 const node=new THREE.Group();v.cameraActors.rows.set('synthetic_actor',{node,motionUntil:0});v.updateShadowCache();assert.equal(v.renderer.shadowMap.needsUpdate,true);v.updateShadowCache();assert.equal(v.renderer.shadowMap.needsUpdate,false);node.position.x=.2;v.updateShadowCache();assert.equal(v.renderer.shadowMap.needsUpdate,true);
});
