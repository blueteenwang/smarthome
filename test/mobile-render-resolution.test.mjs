import {markPerformancePhase,markPerformanceDraw} from '../home3d/performance-segments.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from '../home3d/mobile-render-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const raw=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const scope=vm.createContext({markPerformancePhase,markPerformanceDraw,mobileRenderPolicy,shouldRefreshShadow,Date,Math,console,devicePixelRatio:3,HomeLayout:{}});
vm.runInContext(raw.slice(raw.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Scene=HomeScene;this.budget=deviceRenderBudget;this.ratio=budgetPixelRatio;',scope);
const phone=(width=440,height=956)=>scope.budget({width,height,touchPoints:5,coarse:true});
function view(){const calls=[];return {calls,view:Object.assign(Object.create(scope.Scene.prototype),{renderBudget:phone(),viewportWidth:440,viewportHeight:700,appliedPixelRatio:2,renderer:{setPixelRatio(value){calls.push(value);}}})};}
test('touch phone budgets bound GPU pixels without reducing desktop or tablet resolution',()=>{
 for(const [width,height]of [[440,956],[956,440],[390,844]]){const b=phone(width,height);assert.equal(b.phone,true);assert.equal(b.antialias,true);assert.equal(b.pixelRatio,2);assert.equal(b.shadowSize,512);assert.ok(width*height*scope.ratio(b,width,height,3)**2<=1800000);}
 assert.equal(scope.budget({width:1440,height:900,touchPoints:0}).pixelRatio,1.6);
 assert.equal(scope.budget({width:1024,height:768,touchPoints:5}).phone,false);
 assert.equal(scope.budget({width:440,height:956,touchPoints:0,coarse:false}).phone,false);
 const previousStill=440*700*1.25**2,newStill=440*700*2**2,newGesture=440*700*.9**2;
 assert.equal(newStill/previousStill,2.56);assert.equal(newGesture,440*700*.9**2);
});
test('gesture resolution changes once, stays stable during input and restores after settling',()=>{
 const{view:v,calls}=view();v.interacting=true;assert.equal(v.updateRenderResolution(100),true);assert.equal(calls[0],.9);assert.equal(v.renderInterval(100),16);
 for(let t=116;t<900;t+=16)assert.equal(v.updateRenderResolution(t),false);
 assert.equal(calls.length,1);v.interacting=false;v.renderDirty=false;assert.equal(v.updateRenderResolution(920),false);
 assert.equal(v.updateRenderResolution(1400),true);assert.equal(calls.at(-1),2);assert.equal(v.renderDirty,true);
 v.renderDirty=false;assert.equal(v.updateRenderResolution(1600),false);assert.equal(calls.length,2);assert.equal(v.renderDirty,false);
});
test('viewport sizing and DPR cannot bypass pixel cap; tablets restore their own budget',()=>{
 const{view:v,calls}=view();v.viewportWidth=1200;v.viewportHeight=900;assert.equal(v.updateRenderResolution(1000),true);assert.ok(calls[0]**2*1200*900<=1800000+.01);
 v.renderBudget=scope.budget({width:1024,height:768,touchPoints:5});assert.equal(v.updateRenderResolution(1100),true);assert.equal(calls.length,2);assert.equal(calls.at(-1),Math.sqrt(2600000/(1200*900)));
});

test('Safari viewport resizes retain gesture resolution without buffer ratio oscillation',()=>{
 const{view:v,calls}=view();v.camera={updateProjectionMatrix(){}};v.renderer.setSize=()=>{};v.updateCameraAtmosphere=()=>{};
 v.interacting=true;v.updateRenderResolution(100);assert.equal(calls.length,1);assert.equal(calls[0],.9);
 for(let i=0;i<20;i++){v.resizeViewport({width:440,height:700+i});v.updateRenderResolution(116+i*16);}
 assert.equal(calls.length,1);assert.equal(v.appliedPixelRatio,.9);
 v.interacting=false;v.resizeViewport({width:440,height:730});assert.equal(calls.length,1);v.updateRenderResolution(1000);assert.equal(calls.length,2);assert.equal(calls[1],2);
 v.resizeViewport({width:440,height:740});assert.equal(calls.length,2);
});

test('late damping change cannot lower a settled phone buffer again',()=>{
 const{view:v,calls}=view();v.interacting=true;v.updateRenderResolution(100);assert.equal(calls.at(-1),.9);
 v.interacting=false;v.renderDirty=false;v.updateRenderResolution(600);assert.equal(calls.at(-1),2);
 for(const time of [616,632,648,900]){v.cameraMotionUntil=time+120;assert.equal(v.updateRenderResolution(time),false);}
 assert.deepEqual(calls,[.9,2]);
 v.interacting=true;assert.equal(v.updateRenderResolution(1000),true);assert.equal(calls.at(-1),.9);
});
