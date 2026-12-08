import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const document={hidden:false,querySelector:()=>null};
const c=vm.createContext({Date,Math,console,document,requestAnimationFrame:()=>1,devicePixelRatio:3,HomeLayout:{},mobileRenderPolicy:()=>({antialias:true})});
vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Scene=HomeScene;this.budget=deviceRenderBudget;this.ratio=budgetPixelRatio;',c);
const tablet=()=>c.budget({width:1366,height:1024,touchPoints:5});
function fixture(budget=tablet()){
 const changes=[],sizes=[];
 const v=Object.assign(Object.create(c.Scene.prototype),{renderBudget:budget,viewportWidth:1366,viewportHeight:1024,appliedPixelRatio:c.ratio(budget,1366,1024,3),renderer:{setPixelRatio:r=>changes.push(r),setDrawingBufferSize:(w,h,r)=>sizes.push([w,h,r])},camera:{updateProjectionMatrix(){}},updateCameraAtmosphere(){}});
 return {v,changes,sizes};
}
test('every input class has finite canvas pixels, including large touch and 4K desktop',()=>{
 for(const [width,height,touchPoints,coarse]of [[390,844,5,true],[1024,1366,5,false],[2732,2048,5,true],[3840,2160,0,false],[7680,4320,0,false]]){
  const b=c.budget({width,height,touchPoints,coarse});
  assert.ok(Number.isFinite(b.maxPixels)&&Number.isFinite(b.interactionMaxPixels));
  assert.ok(b.interactionMaxPixels<=b.maxPixels);
  for(const dpr of [1,2,3])assert.ok(width*height*c.ratio(b,width,height,dpr)**2<=b.maxPixels+.01);
 }
 assert.equal(c.ratio(c.budget({}),1280,800,2),1.6);
 assert.equal(tablet().shadowSize,512);
});
test('reported low capacity tightens pixel budgets; absent or invalid hints never invent low capacity',()=>{
 const base={width:1366,height:1024,touchPoints:5};
 for(const hint of [{deviceMemory:4},{hardwareConcurrency:2}])assert.equal(c.budget({...base,...hint}).maxPixels,1800000);
 for(const hint of [{},{deviceMemory:0},{hardwareConcurrency:NaN},{deviceMemory:-1},{deviceMemory:8,hardwareConcurrency:8}])assert.equal(c.budget({...base,...hint}).maxPixels,2600000);
 const weakDesktop=c.budget({deviceMemory:4});assert.equal(weakDesktop.dynamicResolution,true);assert.equal(weakDesktop.maxPixels,1800000);
});
test('tablet input reduces pixels once and restores sharpness only after a stable pause',()=>{
 const {v,changes}=fixture(),still=v.appliedPixelRatio;
 v.interacting=true;assert.equal(v.updateRenderResolution(100),true);
 assert.ok(v.appliedPixelRatio<still);assert.ok(v.viewportWidth*v.viewportHeight*v.appliedPixelRatio**2<=1500000+.01);
 for(let t=116;t<=900;t+=16)assert.equal(v.updateRenderResolution(t),false);
 v.interacting=false;assert.equal(v.updateRenderResolution(1200),false);
 assert.equal(v.updateRenderResolution(1400),true);assert.equal(v.appliedPixelRatio,still);
 for(const t of [1416,1600,2000]){v.cameraMotionUntil=t+120;assert.equal(v.updateRenderResolution(t),false);}
 assert.equal(changes.length,2);
});
test('resize uses current interactive budget atomically, duplicates never reset the canvas',()=>{
 const {v,sizes}=fixture();v.drag={};v.updateRenderResolution(10);
 v.resizeViewport({width:2048,height:1366});assert.equal(sizes.length,1);
 assert.ok(2048*1366*v.appliedPixelRatio**2<=1500000+.01);
 for(let i=0;i<20;i++)v.resizeViewport({width:2048,height:1366});assert.equal(sizes.length,1);
 v.drag=null;v.updateRenderResolution(500);assert.ok(2048*1366*v.appliedPixelRatio**2<=2600000+.01);
 const count=sizes.length;v.resizeViewport({width:2048,height:1366});assert.equal(sizes.length,count);
});
test('unconstrained desktop retains its settled ratio without navigation reallocations',()=>{
 const {v,changes}=fixture(c.budget({width:1920,height:1080}));v.interacting=true;
 for(let t=0;t<1000;t+=16)assert.equal(v.updateRenderResolution(t),false);
 assert.equal(changes.length,0);assert.equal(v.renderBudget.maxPixels,4200000);
});

test('hidden, inactive and blocking modal frames never allocate a resolution change',()=>{
 for(const mode of ['hidden','inactive','modal']){
  const {v,changes}=fixture();v.active=mode!=='inactive';document.hidden=mode==='hidden';
  v.capturePerformanceFrame=()=>null;v.clearTelevisionPreview=()=>{};v.modalBlocksRendering=()=>mode==='modal';v.interacting=true;
  v.tick(100);assert.equal(changes.length,0);
 }
 document.hidden=false;
});
test('programmatic framing and interior navigation share the bounded interaction lease',()=>{
 for(const mode of ['tween','route']){
  const {v,changes}=fixture(),still=v.appliedPixelRatio;
  if(mode==='tween')v.tween={};else v.interiorView={route:{}};
  v.updateRenderResolution(100);assert.ok(v.appliedPixelRatio<still);
  v.tween=null;v.interiorView=null;v.updateRenderResolution(499);assert.equal(changes.length,1);
  v.updateRenderResolution(500);assert.equal(changes.length,2);assert.equal(v.appliedPixelRatio,still);
 }
});
