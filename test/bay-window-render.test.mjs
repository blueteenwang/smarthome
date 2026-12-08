import {isInDecorativeLightFixture} from '../home3d/decorative-light-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as T from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {bayWindowMetrics,createBayWindowPlatform,BAY_WINDOW_BASE,bayWindowPointBlocked,bayWindowOverlapsBox,bayWindowOverlapsPolygon,bayWindowPassageClearWidth} from '../home3d/bay-window.mjs';
import {OwlnestScene,openingCutawayHeight,slidingGlassOpening} from '../home3d/owlnest-scene.mjs';
import {toOwlnestPlan,slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';
import {footprintsOverlap} from '../home3d/device-presentation.mjs';
import {wallSectionMeshes,sharedOpeningShift} from '../home3d/shared-wall-render.mjs';
const placement=fs.readFileSync(new URL('../home3d/model-placement.mjs',import.meta.url),'utf8');
const partsCode=placement.slice(placement.indexOf('function visibleGeometry'),placement.indexOf('export function objectFootprint(')).replace(/export /g,'');
const doorCode=placement.slice(placement.indexOf('export function doorClearances'),placement.indexOf('// Wall modules')).replace(/export /g,'');
const {objectPartFootprints,partFootprintsOverlap,doorClearances}=vm.runInNewContext(partsCode+'\n'+doorCode+'\n({objectPartFootprints,partFootprintsOverlap,doorClearances})',{THREE:T,isInDecorativeLightFixture,footprintsOverlap});
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const Scene=vm.runInNewContext(source+'\nHomeScene',{THREE:T,wallSectionMeshes,sharedOpeningShift,openingCutawayHeight,slidingGlassOpening,slidingOpeningHeight,bayWindowMetrics,createBayWindowPlatform,BAY_WINDOW_BASE,bayWindowPointBlocked,bayWindowOverlapsBox,bayWindowOverlapsPolygon,bayWindowPassageClearWidth,objectPartFootprints,partFootprintsOverlap,doorClearances,footprintsOverlap,globalThis:{HomeLayout:G}});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);
const room=()=>({id:'synthetic_bay',name:'Synthetic bay room',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#555555',points:[{x:0,z:0},{x:5,z:0},{x:5,z:4},{x:0,z:4}],openings:[{wall:0,type:'glazing',offset:.5,width:4,bay:{sill:.45,depth:.4}}],decor:{kind:'none'}});
const layout=r=>({version:1,rooms:[r],devices:[],hiddenDevices:[],plan:null});
function dispose(root){const seen=new Set();root.traverse(n=>{if(n.geometry&&!seen.has(n.geometry)){seen.add(n.geometry);n.geometry.dispose();}for(const m of [n.material].flat().filter(Boolean)){if(seen.has(m))continue;seen.add(m);m.dispose();}});}
function bounds(root){root.updateWorldMatrix(true,true);return new T.Box3().setFromObject(root,true);}

test('bay stone platform is inward, owned, clipped and bounded for both winding orders and diagonal walls',()=>{
 for(const reversed of [false,true])for(const diagonal of [false,true]){
  const r=room();if(diagonal)r.points=r.points.map(p=>({x:p.x-p.z*.4,z:p.z+p.x*.2}));if(reversed){r.points.reverse();r.openings[0].wall=2;}
  const o=r.openings[0],spec=bayWindowMetrics(r,o),plane=new T.Plane(new T.Vector3(0,-1,0),.3),platform=createBayWindowPlatform(T,r,o,{clippingPlane:plane});
  assert.equal(platform.children.length,3);near(bounds(platform).min.y,.11);near(bounds(platform).max.y,.56);
  for(const p of spec.footprint)assert.ok(G.inside(p,r.points));
  const center=spec.footprint.reduce((a,p)=>({x:a.x+p.x/4,z:a.z+p.z/4}),{x:0,z:0});assert.equal(bayWindowPointBlocked(center,spec.footprint),true);
  for(const mesh of platform.children){assert.equal(mesh.userData.type,'room');assert.equal(mesh.userData.id,r.id);assert.equal(mesh.userData.openingIndex,0);assert.equal(mesh.userData.bayWindowPlatform,true);if(mesh.userData.bayCutSection){assert.equal(mesh.material.clippingPlanes.length,0);near(mesh.position.y,.3-.11-.0001);}else assert.equal(mesh.material.clippingPlanes[0],plane);assert.equal(mesh.material.map,null);assert.equal(mesh.geometry.index.count/3,mesh.userData.bayCutSection?2:12);}
  dispose(platform);
 }
});

test('bay projection elevates glazing with the platform while ordinary openings retain their defaults',()=>{
 const r=room(),p=toOwlnestPlan(layout(r)).plan.openings[0];near(p.sill,.45);near(p.height,2.15);assert.equal(p.fixedGlazing,true);assert.deepEqual(p.bay,{sill:.45,depth:.4});
 delete r.openings[0].bay;const ordinary=toOwlnestPlan(layout(r)).plan.openings[0];assert.equal(ordinary.sill,0);near(ordinary.height,2.6);assert.equal(ordinary.bay,undefined);
 r.openings[0].type='window';const conventional=toOwlnestPlan(layout(r)).plan.openings[0];near(conventional.sill,.8);near(conventional.height,1.25);
});

test('fallback bay glass begins at the stone top, preserves its opening plane and provides exactly one platform',()=>{
 for(const type of ['window','glazing'])for(const renderOpenings of [false,true]){
  const r=room();r.openings[0].type=type;const group=new T.Group(),scene=Object.assign(Object.create(Scene.prototype),{compatibleClips:[],renderer:{}});scene.wall(group,r,0,.32,{renderOpenings});
  const platform=group.getObjectByName('bay_window_platform');assert.ok(platform);near(bounds(platform).max.y,.56);
  const glass=group.getObjectByName('fixed_glazing');assert.equal(!!glass,renderOpenings);if(glass){const b=bounds(glass);near(b.min.y,.56);near(b.max.y,type==='window'?2.16:2.71);near(glass.position.z,0);}
  dispose(group);
 }
});

test('Owlnest bay glass and platform share floor elevation and room ownership under rotated attachment',()=>{
 const before=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{
  for(const walls of [true,false]){const r=room();r.x=8;r.z=-2;r.rotation=37;const input=layout(r),snapshot=JSON.stringify(input),view={world:new T.Group(),renderer:{},cutaway:false,edit:false},adapter=new OwlnestScene(view,dispose),prepared=adapter.prepare(input,{walls});assert.ok(prepared);const parent=new T.Group();parent.position.set(r.x,0,r.z);parent.rotation.y=-r.rotation*Math.PI/180;view.world.add(parent);prepared.attach(new Map([[r.id,parent]]));
   const glass=parent.getObjectByName('plan_opening_opening_0');assert.ok(glass);near(bounds(glass).min.y,.56);near(bounds(glass).max.y,2.71);
   const platform=parent.getObjectByName('bay_window_platform');assert.equal(!!platform,walls);if(platform){near(bounds(platform).max.y,.56);platform.traverse(n=>{if(n.isMesh)assert.equal(n.userData.id,r.id);});view.edit=true;view.reduced=true;adapter.updateCutaway();assert.ok(adapter.clips.every(c=>c.plane.constant<.31));}
   assert.equal(JSON.stringify(input),snapshot);dispose(view.world);adapter.dispose();}
 }finally{globalThis.HomeLayout=before;}
});

test('interior navigation excludes the platform and safety margin without blocking the diagonal bounding box',()=>{
 const r=room(),scene=Object.assign(Object.create(Scene.prototype),{furnitureNodes:new Map(),roomNodes:new Map()}),obstacles=scene.interiorObstacles(r);
 assert.equal(obstacles.length,1);assert.equal(scene.interiorPointClear(r,{x:2.5,z:.3},obstacles),false);assert.equal(scene.interiorPointClear(r,{x:2.5,z:.55},obstacles),false);assert.equal(scene.interiorPointClear(r,{x:2.5,z:.65},obstacles),true);
 const diagonal=[{x:0,z:0},{x:4,z:4},{x:3.7,z:4.3},{x:-.3,z:.3}];assert.equal(bayWindowPointBlocked({x:.2,z:3.8},diagonal),false);assert.equal(bayWindowPointBlocked({x:2,z:2},diagonal),true);
});

test('bay edit collision check uses visible mesh parts and blocks furniture and doorway clearance',()=>{
 const r=room(),parent=new T.Group(),scene=Object.assign(Object.create(Scene.prototype),{layout:layout(r),furnitureNodes:new Map(),roomNodes:new Map([[r.id,parent]])});
 const furniture=new T.Group();furniture.userData={roomId:r.id,key:'synthetic_console',label:'Synthetic console'};const body=new T.Mesh(new T.BoxGeometry(.5,.5,.3),new T.MeshStandardMaterial());body.position.set(2.5,.36,.3);furniture.add(body);parent.add(furniture);scene.furnitureNodes.set('synthetic_console',furniture);
 assert.equal(scene.bayWindowConflicts(r.id,r.openings[0])[0].label,'Synthetic console');
 body.visible=false;assert.equal(scene.bayWindowConflicts(r.id,r.openings[0]).length,0);body.visible=true;body.position.y=1.5;assert.equal(scene.bayWindowConflicts(r.id,r.openings[0]).length,0);
 body.position.set(2.5,.36,.8);assert.equal(scene.bayWindowConflicts(r.id,r.openings[0]).length,0);
 r.openings.push({wall:3,type:'door',offset:.91,width:.6});const conflicts=scene.bayWindowConflicts(r.id,r.openings[0]);assert.equal(conflicts.some(c=>c.label==='门口通道'),true);dispose(parent);
});

test('corner bays preserve wide open passages while narrow passage strips and operating doors stay protected',()=>{
 for(const rotated of [false,true])for(const reversed of [false,true])for(const [type,width,offset,blocked] of [['passage',3,.4,false],['passage',.6,.1,true],['sliding',3,.4,true],['door',3,.4,true]]){
  const r=room();if(rotated){r.points=r.points.map(p=>({x:p.x*.8-p.z*.6,z:p.x*.6+p.z*.8}));r.rotation=53;r.x=8;r.z=-2;}
  if(reversed){r.points.reverse();r.openings[0].wall=2;}
  r.openings.push({wall:1,type,width,offset:reversed?1-offset:offset});const scene=Object.assign(Object.create(Scene.prototype),{layout:layout(r),furnitureNodes:new Map(),roomNodes:new Map()});
  assert.equal(scene.bayWindowConflicts(r.id,r.openings[0]).some(c=>c.key==='door-clearance'),blocked,`${type}/${width}/${rotated}`);
 }
});

test('opposite corner bays combine their passage spans instead of each claiming the same free width',()=>{
 const r=room();r.points=[{x:0,z:0},{x:5,z:0},{x:5,z:1.5},{x:0,z:1.5}];r.openings[0].bay.depth=.5;
 const other={wall:2,type:'glazing',offset:.5,width:4,bay:{sill:.45,depth:.5}},passage={wall:1,type:'passage',offset:.5,width:1.3};r.openings.push(other,passage);
 const clearance=doorClearances(r)[0],a=G.openingBayFootprint(r,r.openings[0]),b=G.openingBayFootprint(r,other);near(bayWindowPassageClearWidth(a,clearance,1.3),.9);near(bayWindowPassageClearWidth(b,clearance,1.3),.9);near(bayWindowPassageClearWidth([a,b],clearance,1.3),.5);
 const scene=Object.assign(Object.create(Scene.prototype),{layout:layout(r),furnitureNodes:new Map(),roomNodes:new Map()});assert.equal(scene.bayWindowConflicts(r.id,r.openings[0]).some(c=>c.key==='door-clearance'),true);
 const reduced={...r.openings[0],bay:{sill:.45,depth:.15}};assert.equal(scene.bayWindowConflicts(r.id,reduced,0).some(c=>c.key==='door-clearance'),false);
});
