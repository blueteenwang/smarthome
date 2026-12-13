import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {markPerformancePhase,markPerformanceDraw} from '../home3d/performance-segments.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from '../home3d/mobile-render-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
// This metadata-only fixture has no GPU diffuser material to update.
const scope=vm.createContext({ApplianceModelScene,markPerformancePhase,markPerformanceDraw,mobileRenderPolicy,shouldRefreshShadow,THREE,Date,Math,console,tickDeviceVisual:()=>false,globalThis:{HomeLayout:{},devicePixelRatio:3}});
vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Scene=HomeScene;this.budget=deviceRenderBudget;this.ratio=budgetPixelRatio;',scope);
const make=()=>Object.assign(Object.create(scope.Scene.prototype),{layout:{devices:[{entityId:'light.synthetic_perf',roomId:'synthetic-room'}]},deviceNodes:new Map(),furnitureNodes:new Map(),renderDirty:false});
const lamp=(status='confirmed')=>({entity_id:'light.synthetic_perf',state:'on',available:status==='confirmed',attributes:{brightness:160},stateObservation:{status}});
test('phone GPU canvas is explicitly bounded across DPR and orientation without reducing CSS viewport',()=>{
 for(const [width,height] of [[430,932],[932,430],[440,956],[956,440]]){
  const b=scope.budget({width,height,touchPoints:5,coarse:true});assert.equal(b.lowPower,true);assert.ok(Number.isFinite(b.maxPixels)&&b.maxPixels>0);
  const ratio=scope.ratio(b,width,height,3);assert.ok(ratio>0&&ratio<=3);assert.ok(width*height*ratio*ratio<=b.maxPixels+1);assert.ok(b.shadowSize>=256);assert.equal(b.antialias,true);
 }
 const b=scope.budget({width:1440,height:900,touchPoints:0,coarse:false});assert.equal(b.lowPower,false);assert.equal(scope.ratio(b,1440,900,2),1.6);
});
test('stationary metadata refresh updates live entity references without forcing unchanged GPU frames',()=>{
 const v=make(),display={};v.deviceNodes.set('light.synthetic_perf',{userData:{lampDisplay:display}});
 const first=lamp();v.refreshObservations({devices:[first]});v.renderDirty=false;
 for(let i=0;i<20;i++){
  const next={...lamp(),last_updated:new Date(2030,0,1,0,0,i).toISOString()};v.refreshObservations({devices:[next]},{invalidate:false});assert.equal(display.entity,next);assert.equal(v.catalogEntities.get(next.entity_id),next);assert.equal(v.renderDirty,false);
 }
 v.refreshObservations({devices:[lamp('stale')]});assert.equal(v.renderDirty,true);
});
test('state changes and actual input stay immediate while passive work retains a bounded cadence',()=>{
 const v=make();v.renderBudget=scope.budget({width:430,height:932,touchPoints:5,coarse:true});v.renderDirty=false;assert.ok(v.renderInterval(1000)>=100);
 v.interacting=true;assert.ok(v.renderInterval(1000)<=16.7);v.interacting=false;v.drag={};assert.ok(v.renderInterval(1000)<=16.7);v.drag=null;v.renderDirty=true;assert.equal(v.renderInterval(1000),0);
});

// Exercise the public contact implementation rather than a copied shader formula.
const {ContactShadows}=await import('../home3d/room-environment.mjs');
test('mobile contact texture preserves asymmetric floor orientation and bounded occlusion with stable reuse',()=>{
 const room={id:'synthetic-room',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}]},parent=new THREE.Group(),node=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial());node.position.set(1.5,.62,-.9);node.userData={roomId:room.id,key:'synthetic_sofa'};parent.add(node);
 const shadows=new ContactShadows(THREE,{baked:true});shadows.rebuild({rooms:[room]},new Map([[room.id,parent]]),new Map([['synthetic',node]]));
 const data=shadows.rooms[0],map=data.contactMap,{width,height}=map.image;assert.equal(map.image.data.byteLength,96*96*4);
 const sample=(x,z)=>{const b=data.bounds,px=Math.max(0,Math.min(width-1,Math.floor((x-b.x)/b.z*width))),py=Math.max(0,Math.min(height-1,Math.floor((1-(z-b.y)/b.w)*height)));return map.image.data[(py*width+px)*4];};
 assert.ok(sample(1.5,-.9)>=40,'contact belongs below the actual sofa');assert.equal(sample(1.5,.9),0,'no mirrored positive-Z contact');assert.equal(sample(-1.5,-.9),0);
 let max=0;for(let i=0;i<map.image.data.length;i+=4)max=Math.max(max,map.image.data[i]);assert.ok(max<=Math.ceil(.28*255));
 const version=map.version,geometry=data.mesh.geometry;for(let i=0;i<60;i++)assert.equal(shadows.update(),false);assert.equal(map.version,version);assert.equal(data.mesh.geometry,geometry);assert.equal(data.mesh.userData.roomSurface,undefined);assert.deepEqual(data.mesh.raycast(),undefined);
 assert.equal((data.material.fragmentShader.match(/texture2D\(/g)||[]).length,1);assert.doesNotMatch(data.material.fragmentShader,/for\s*\(/);
 let disposed=0;map.addEventListener('dispose',()=>disposed++);shadows.dispose();shadows.dispose();assert.equal(disposed,1);assert.equal(data.mesh.parent,null);
});
test('phone viewport changes during active input do not alternate full and interaction drawing-buffer ratios',()=>{
 const calls=[],v=make();Object.assign(v,{renderBudget:scope.budget({width:440,height:956,touchPoints:5,coarse:true}),viewportWidth:440,viewportHeight:700,appliedPixelRatio:1.25,interacting:true,camera:new THREE.PerspectiveCamera(),layout:null,renderer:{setPixelRatio:r=>calls.push(r),setSize(){}},updateCameraAtmosphere(){}});
 v.updateRenderResolution(100);assert.equal(calls.at(-1),.9);
 for(let i=0;i<10;i++){v.resizeViewport({width:440,height:700+i});v.updateRenderResolution(116+i*16);}
 assert.equal(calls.length,1,'resize must not briefly restore full resolution on each gesture frame');
 v.interacting=false;v.updateRenderResolution(900);assert.equal(calls.length,2);assert.equal(calls.at(-1),2);v.resizeViewport({width:440,height:720});assert.equal(calls.length,2);
});
