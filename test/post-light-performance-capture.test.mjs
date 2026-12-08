import {markPerformancePhase,markPerformanceDraw} from '../home3d/performance-segments.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from '../home3d/mobile-render-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
function harness({Observer}={}){
 let time=0,reads=0;
 const context=vm.createContext({markPerformancePhase,markPerformanceDraw,mobileRenderPolicy,shouldRefreshShadow,Date,Math,console,document:{hidden:false,querySelector:()=>null},performance:{now(){reads++;return time;}},requestAnimationFrame:()=>1,globalThis:{HomeLayout:{},PerformanceObserver:Observer}});
 vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Home=HomeScene;',context);
 const view=Object.create(context.Home.prototype),add=n=>time+=n;
 Object.assign(view,{active:true,reduced:true,renderBudget:{lowPower:true,pixelRatio:1.6,maxPixels:Infinity,interactionMs:1000/30},lastRender:0,lastTime:0,renderDirty:true,visualMotion:false,deviceNodes:new Map(),furnitureNodes:new Map(),controls:{update(){add(2);}},roomLighting:{channels:new Map(),tick(){add(7);}},cameraActors:{rows:new Map(),tick(){add(3);}},renderer:{shadowMap:{needsUpdate:false},info:{render:{calls:42,triangles:4800}},render(){add(11);}},cb:{frame(){add(13);}}});
 Object.assign(view,{modalBlocksRendering:()=>false,updateDaylight(){},updateCutaway:()=>false,constrainBrowseCamera(){},updateCameraAtmosphere(){},hasVisualMotion:()=>false,updateShadowCache(){add(5);view.renderer.shadowMap.needsUpdate=true;}});
 return {view,setTime:n=>time=n,reads:()=>reads};
}
test('disabled diagnostics add no timing reads and do not change the render lifecycle',()=>{
 const h=harness();h.view.tick(200);assert.equal(h.reads(),0);const summary=h.view.getPerformanceSummary();assert.equal(summary.status,'idle');assert.equal(summary.samples,0);assert.equal(summary.budget.maxPixels,null);
});
test('capture separates real lighting, shadows, render and label CPU while retaining draw counters',()=>{
 const h=harness(),v=h.view;assert.equal(v.startPerformanceCapture(),true);assert.equal(v.startPerformanceCapture(),false);v.interacting=true;v.tick(200);
 const s=v.getPerformanceSummary();assert.equal(s.status,'recording');assert.equal(s.samples,1);assert.equal(s.renderedFrames,1);assert.equal(s.metrics.lightingMs.p95,7);assert.equal(s.metrics.shadowMs.p95,5);assert.equal(s.metrics.renderMs.p95,11);assert.equal(s.metrics.labelsMs.p95,13);assert.equal(s.metrics.updateMs.p95,17);assert.equal(s.metrics.drawCalls.max,42);assert.equal(s.metrics.triangles.max,4800);assert.equal(s.shadowUpdates,1);assert.equal(s.reasons.interacting,1);
});
test('RAF gap samples include throttled callbacks without inventing CPU work for skipped frames',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();v.tick(200);v.renderer.shadowMap.needsUpdate=false;v.tick(216);v.tick(232);const s=v.getPerformanceSummary();assert.equal(s.samples,3);assert.equal(s.renderedFrames,1);assert.equal(s.metrics.frameGapMs.p95,16);assert.equal(s.metrics.lightingMs.p95,7);
});
test('capture stops at 2048 samples or 15 seconds and summary never exposes scene or entity content',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();for(let n=0;n<2200;n++)v.capturePerformanceFrame(n*16);let s=v.getPerformanceSummary();assert.equal(s.status,'complete');assert.equal(s.samples,2048);assert.ok(JSON.stringify(s).length<4000);
 assert.equal(v.startPerformanceCapture({restart:true}),true);h.setTime(15000);v.capturePerformanceFrame(15000);s=v.getPerformanceSummary();assert.equal(s.status,'complete');assert.equal(s.samples,0);assert.equal(s.durationMs,15000);
 const serialized=JSON.stringify(s);for(const text of ['entity_id','secret-household-name','camera.','http'])assert.ok(!serialized.includes(text));
});
test('motion reasons are bounded generic flags rather than device identifiers',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();v.deviceNodes.set('light.secret_household_name',{visible:true,parent:{visible:true},userData:{televisionDisplay:{animating:true},centralAirDisplay:{motionActive:true}}});v.roomLighting.channels.set('private-key',{current:.2,source:{energy:1}});v.cameraActors.rows.set('private-track',{node:{visible:true},motionUntil:100});
 const reasons=v.performanceReasons(10,false,true);assert.equal(reasons.television,true);assert.equal(reasons.airflow,true);assert.equal(reasons.lightTransition,true);assert.equal(reasons.people,true);assert.ok(!JSON.stringify(reasons).includes('secret'));assert.ok(!JSON.stringify(reasons).includes('private'));
});

test('active checks stay lightweight and expired captures permit the next operation without RAF',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();const samples=v.performanceCapture.samples;
 samples.map=()=>{throw Error('active status must not aggregate samples');};
 for(let i=0;i<20;i++)assert.equal(v.isPerformanceCaptureActive(),true);
 h.setTime(16000);assert.equal(v.isPerformanceCaptureActive(),false);const reads=h.reads();assert.equal(v.isPerformanceCaptureActive(),false);assert.equal(h.reads(),reads);
 assert.equal(v.startPerformanceCapture(),true);assert.equal(v.getPerformanceSummary().status,'recording');
});
test('completed summaries are aggregated once and reused without clocks or repeated sorting',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();v.tick(200);h.setTime(16000);assert.equal(v.isPerformanceCaptureActive(),false);
 const samples=v.performanceCapture.samples;let maps=0;const map=samples.map;samples.map=function(...args){maps++;return map.apply(this,args);};
 const first=v.getPerformanceSummary();assert.equal(first.status,'complete');assert.ok(maps>0);const count=maps,reads=h.reads();
 for(let i=0;i<20;i++)assert.equal(v.getPerformanceSummary(),first);
 assert.equal(maps,count);assert.equal(h.reads(),reads);
});
test('modal or hidden frames report generic skipped reasons rather than fake rendering cost',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();v.modalBlocksRendering=()=>true;v.tick(200);const s=v.getPerformanceSummary();assert.equal(s.samples,1);assert.equal(s.renderedFrames,0);assert.equal(s.reasons.modal,1);assert.equal(s.metrics.renderMs,null);
});

test('actual Scene tick excludes three-second modal and idle waits but retains continuous input stalls',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();v.interacting=true;v.tick(200);v.tick(217);
 let blocked=true;v.modalBlocksRendering=()=>blocked;v.tick(230);blocked=false;v.tick(3230);v.tick(3247);
 v.interacting=false;v.tick(3300);v.interacting=true;v.tick(6300);v.tick(6317);
 const resumed=v.getPerformanceSummary();assert.equal(resumed.metrics.inputFrameGapMs.max,17);assert.equal(resumed.metrics.inputRenderGapMs.max,17);assert.ok(resumed.metrics.renderGapMs.max>=3000);assert.equal(resumed.phases.modal,1);assert.equal(resumed.phases.idle,1);
 v.tick(9317);const realStall=v.getPerformanceSummary();assert.equal(realStall.metrics.inputFrameGapMs.max,3000);assert.equal(realStall.metrics.inputRenderGapMs.max,3000);assert.equal(realStall.gpuTimingMeasured,false);assert.equal(realStall.longTasksSupported,false);
});

test('fifteen-second capture retains all 120Hz callbacks rather than ending at 512',()=>{
 const h=harness(),v=h.view;v.startPerformanceCapture();for(let i=0;i<1800;i++){h.setTime(i*1000/120);v.capturePerformanceFrame(i*1000/120);}
 assert.equal(v.isPerformanceCaptureActive(),true);assert.equal(v.getPerformanceSummary().samples,1800);
 h.setTime(15000);assert.equal(v.isPerformanceCaptureActive(),false);assert.equal(v.getPerformanceSummary().durationMs,15000);
});

test('opt-in supported long tasks are bounded duration-only records and disconnect when capture ends',()=>{
 let observer,disconnected=0;
 class Observer { static supportedEntryTypes=['longtask']; constructor(callback){this.callback=callback;observer=this;} observe(options){assert.equal(options.type,'longtask');assert.equal(options.buffered,false);} disconnect(){disconnected++;} }
 const h=harness({Observer}),v=h.view;v.startPerformanceCapture();assert.equal(v.getPerformanceSummary().longTasksSupported,true);
 observer.callback({getEntries:()=>Array.from({length:150},(_,i)=>({startTime:i+1,duration:60+i,attribution:[{name:'private synthetic detail'}]}))});
 assert.equal(v.performanceCapture.longTasks.length,128);for(const item of v.performanceCapture.longTasks)assert.deepEqual(Object.keys(item),['duration']);
 assert.equal(v.getPerformanceSummary().longTaskCount,128);assert.equal(v.getPerformanceSummary().gpuTimingMeasured,false);
 h.setTime(15000);v.isPerformanceCaptureActive();assert.ok(disconnected>0);observer.callback({getEntries:()=>[{startTime:16000,duration:100}]});assert.equal(v.performanceCapture.longTasks.length,128);
});

test('long-task observer cannot extend its fifteen-second capture window when RAF is suspended',()=>{
 let observer,disconnected=0;class Observer { static supportedEntryTypes=['longtask'];constructor(callback){this.callback=callback;observer=this;}observe(){}disconnect(){disconnected++;} }
 const h=harness({Observer}),v=h.view;v.startPerformanceCapture();h.setTime(16000);
 observer.callback({getEntries:()=>[{startTime:16000,duration:70,attribution:[{name:'never retained'}]}]});
 assert.equal(v.performanceCapture.longTasks.length,0);assert.equal(v.performanceCapture.active,false);assert.ok(disconnected>0);
});

test('off-RAF work samples accept only four finite numeric fields, stay bounded and cost no clocks outside capture',()=>{
 const h=harness(),v=h.view;const initialReads=h.reads();assert.equal(v.recordPerformanceWork('catalogProjectionMs',3),false);assert.equal(h.reads(),initialReads);
 v.startPerformanceCapture();const reads=h.reads();for(const [key,value]of [['entity_id',1],['catalogProjectionMs',-1],['catalogFilterMs',NaN],['deviceProjectionMs',Infinity],['catalogDomMs','3']])assert.equal(v.recordPerformanceWork(key,value),false);assert.equal(h.reads(),reads);
 for(let i=0;i<600;i++)assert.equal(v.recordPerformanceWork('catalogProjectionMs',i),true);
 assert.equal(v.performanceCapture.workSamples.length,512);assert.equal(v.performanceCapture.workSamples[0].catalogProjectionMs,88);
 for(const sample of v.performanceCapture.workSamples){assert.deepEqual(Object.keys(sample),['catalogProjectionMs']);assert.equal(typeof sample.catalogProjectionMs,'number');}
 const report=v.getPerformanceSummary();assert.equal(report.metrics.catalogProjectionMs.max,599);assert.equal(report.metrics.catalogDomMs,null);assert.doesNotMatch(JSON.stringify(report),/entity_id/);
 h.setTime(15000);assert.equal(v.recordPerformanceWork('catalogProjectionMs',1),false);const stopped=h.reads();assert.equal(v.recordPerformanceWork('catalogProjectionMs',1),false);assert.equal(h.reads(),stopped);
});
