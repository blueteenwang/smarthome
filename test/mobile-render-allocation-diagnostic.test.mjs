import {markPerformancePhase,markPerformanceDraw} from '../home3d/performance-segments.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from '../home3d/mobile-render-policy.mjs';
// Exercise the actual bundled Three setters without a WebGL context. Buffer
// reset counts are not claims about GPU memory allocations on a real phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const vendor=fs.readFileSync(new URL('../vendor/three/three.module.min.js',import.meta.url),'utf8');
function fixture(){
  const writes={width:0,height:0,projection:0};
  const canvas={set width(value){writes.width++;this._width=value;},get width(){return this._width;},set height(value){writes.height++;this._height=value;},get height(){return this._height;}};
  let time=0;const renderer={domElement:canvas,setViewport(){}};
  const c=vm.createContext({markPerformancePhase,markPerformanceDraw,mobileRenderPolicy,shouldRefreshShadow,Date,Math,console,performance:{now:()=>time},globalThis:{HomeLayout:{},devicePixelRatio:3},renderer,t:canvas,Oe:{isPresenting:false},W:440,X:700,Y:.9});
  // Exercise the actual bundled Three setters without requiring a WebGL context.
  for(const [from,to]of [['this.setSize=function',',this.getDrawingBufferSize'],['this.setPixelRatio=function',',this.getSize'],['this.setDrawingBufferSize=function',',this.getCurrentViewport']]){
    const start=vendor.indexOf(from),end=vendor.indexOf(to,start);assert.ok(start>=0&&end>start);
    vm.runInContext('(function(){'+vendor.slice(start,end)+';}).call(renderer)',c);
  }
  vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Subject=HomeScene;',c);
  const scene=Object.assign(Object.create(c.Subject.prototype),{renderBudget:{phone:true,pixelRatio:1.25,interactionPixelRatio:.9,maxPixels:900000},viewportWidth:440,viewportHeight:700,appliedPixelRatio:.9,interacting:true,camera:{updateProjectionMatrix(){writes.projection++;}},renderer,updateCameraAtmosphere(){}});
  return {scene,writes,setTime:value=>time=value};
}
test('equal viewport notifications retain one initialized buffer without repeated canvas writes',()=>{
  const f=fixture();for(let i=0;i<20;i++)f.scene.resizeViewport({width:440,height:700});
  assert.equal(f.writes.width,1);assert.equal(f.writes.height,1);assert.equal(f.writes.projection,1);
});
test('diagnostic: sub-pixel host jitter rewrites the buffer even when physical dimensions remain equal',()=>{
  const f=fixture();const widths=new Set(),heights=new Set();
  for(let i=0;i<20;i++){f.scene.resizeViewport({width:440,height:700+(i%2)*.01});widths.add(Math.floor(f.scene.viewportWidth*.9));heights.add(Math.floor(f.scene.viewportHeight*.9));}
  assert.equal(widths.size,1);assert.equal(heights.size,1);assert.equal(f.writes.width,20);assert.equal(f.writes.height,20);
});
test('viewport and DPR change atomically through one real Three drawing-buffer setter',()=>{
  const f=fixture();f.scene.interacting=false;f.scene.resizeViewport({width:440,height:710});
  assert.equal(f.scene.appliedPixelRatio,1.25);assert.equal(f.writes.width,1);assert.equal(f.writes.height,1);
});
test('diagnostic: one uninterrupted gesture keeps DPR stable; completed gestures cross two ratio boundaries',()=>{
  const f=fixture();f.scene.appliedPixelRatio=1.25;
  for(let i=0;i<60;i++)f.scene.updateRenderResolution(i*1000/60);
  assert.equal(f.writes.width,1);assert.equal(f.scene.appliedPixelRatio,.9);
  f.scene.interacting=false;f.scene.updateRenderResolution(1200);assert.equal(f.writes.width,2);assert.equal(f.scene.appliedPixelRatio,1.25);
  f.scene.interacting=true;f.scene.updateRenderResolution(1300);assert.equal(f.writes.width,3);assert.equal(f.scene.appliedPixelRatio,.9);
});
test('same-size explicit smooth reframing still runs without reinitializing the drawing buffer',()=>{
  const f=fixture(),frames=[];f.scene.resizeViewport({width:440,height:700});f.scene.layout={rooms:[]};f.scene.fit=options=>frames.push(options);
  f.scene.resizeViewport({width:440,height:700},{reframe:true,smooth:true});assert.equal(frames.length,1);assert.equal(frames[0].smooth,true);assert.equal(f.writes.width,1);
  f.scene.resizeViewport({width:700,height:440});assert.equal(f.scene.camera.aspect,700/440);assert.equal(f.scene.viewportWidth,700);assert.equal(f.scene.viewportHeight,440);
});
test('capture counts resize, buffer reset, ratio and picking without retaining renderer hooks after expiry',()=>{
  const f=fixture(),size=f.scene.renderer.setSize,atomic=f.scene.renderer.setDrawingBufferSize;
  f.scene.startPerformanceCapture();assert.notEqual(f.scene.renderer.setSize,size);
  for(let i=0;i<20;i++)f.scene.resizeViewport({width:440,height:700});
  f.scene.interacting=false;f.scene.resizeViewport({width:440,height:710});
  f.scene.point=()=>{};f.scene.ray={intersectObjects:()=>[]};f.scene.outline={children:[]};f.scene.world={children:[]};
  f.scene.pick({});f.scene.pick({});
  const summary=f.scene.getPerformanceSummary();assert.equal(summary.counters.resizeViewportCalls,21);assert.equal(summary.counters.drawingBufferResetCalls,2);
  assert.equal(summary.counters.drawingBufferSizeChanges,2);assert.equal(summary.counters.pixelRatioChanges,1);assert.equal(summary.counters.pickCalls,2);
  f.scene.startPerformanceCapture({restart:true});f.setTime(16000);assert.equal(f.scene.isPerformanceCaptureActive(),false);
  assert.equal(f.scene.renderer.setSize,size);assert.equal(f.scene.renderer.setDrawingBufferSize,atomic);
});
