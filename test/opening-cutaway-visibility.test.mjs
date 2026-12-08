import {wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
import {projectSharedWallOpenings,buildSharedWallPlan} from '../home3d/shared-wall-model.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {OwlnestScene,openingCutawayHeight,cutawayWallHeight,slidingGlassOpening,concealedDoorOpening} from '../home3d/owlnest-scene.mjs';
import {slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';
import {addLayoutOpening,concealedOpeningHeights,duplicatedOpeningSources} from '../home3d/opening-model.mjs';
import {createRoomConcealedWallFinish} from '../home3d/concealed-wall-finish.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';
globalThis.HomeLayout=G;
const room=(id,z=0)=>({id,name:'演示空间',spaceId:null,x:0,z,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[]});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const dispose=root=>{const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)for(const m of [n.material].flat())resources.add(m)});for(const r of resources)r.dispose()};
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),Scene=vm.runInNewContext(source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nHomeScene',{THREE,globalThis:{HomeLayout:G},wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps,projectSharedWallOpenings,buildSharedWallPlan,openingCutawayHeight,cutawayWallHeight,slidingGlassOpening,concealedDoorOpening,slidingOpeningHeight,createRoomConcealedWallFinish});

test('door cutaway is bounded in overview, directional in roam, full when cutaway is off and low in editing',()=>{
 const r=room('synthetic-a'),view={cutaway:true,presentation:true};near(openingCutawayHeight(view,r,0,2.58,.55),1.05);
 view.presentation=false;near(openingCutawayHeight(view,r,0,2.58,.32),1.05);near(openingCutawayHeight(view,r,0,2.58,1.75),2.58);assert.ok(openingCutawayHeight(view,r,0,2.58,1)>1.05);
 view.cutaway=false;near(openingCutawayHeight(view,r,0,2.58),2.58);view.edit=true;near(openingCutawayHeight(view,r,0,2.58),.18);
});

test('both engines keep readable glass jambs or actual wood leaves above low walls without raising the surrounding wall',()=>{
 for(const finish of [undefined,'concealed'])for(const engine of ['compatible','owlnest']){
  const r=room('synthetic-a');r.openings=[{wall:0,type:'sliding',panels:2,width:2.4,offset:.5,...(finish?{finish}:{})}];const layout=G.validate({...G.empty(),rooms:[r]}),world=new THREE.Group(),node=new THREE.Group();world.add(node);
  const view={world,renderer:{},camera:new THREE.PerspectiveCamera(),controls:{target:new THREE.Vector3()},presentation:true,cutaway:true,reduced:true,compatibleClips:[],concealedOpeningHeights:concealedOpeningHeights(layout)};
  let clips,renderer;
  if(engine==='owlnest'){renderer=new OwlnestScene(view,dispose);const prepared=renderer.prepare(layout);assert.ok(prepared);prepared.attach(new Map([[r.id,node]]));clips=renderer.clips;}
  else{Object.setPrototypeOf(view,Scene.prototype);view.wall(node,layout.rooms[0],0,.55);clips=view.compatibleClips;}
  try{
   const base=engine==='owlnest'?.11:.1,doors=clips.filter(c=>c.openingHeight!==undefined);assert.ok(doors.length);for(const clip of doors)near(clip.plane.constant,1.05+base);
   for(const clip of clips.filter(c=>c.openingHeight===undefined&&!c.fixedGlazing))near(clip.plane.constant,.55+base);
   world.updateMatrixWorld(true);
   const y=.85+base,x=finish?2: .8; // wood leaf, or the glass door's outer jamb
   const ray=new THREE.Raycaster(new THREE.Vector3(x,y,2),new THREE.Vector3(0,0,-1)),hits=ray.intersectObject(node,true).filter(isRenderedHit);assert.ok(hits.length,'actual rendered door triangles remain above the .55 m wall cut');
   if(finish)assert.ok(hits.some(h=>h.object.name.startsWith('concealed_door_')));
   else assert.ok(hits.some(h=>/jamb|stile/.test(h.object.name)));
   view.cutaway=false;if(renderer)renderer.updateCutaway(1);else view.updateCutaway(1);for(const clip of doors)assert.ok(clip.plane.constant>2.5);
   view.edit=true;if(renderer)renderer.updateCutaway(1);else view.updateCutaway(1);for(const clip of doors)near(clip.plane.constant,.18+base);
  }finally{dispose(world)}
 }
});

test('paired doors remain deduplicated, passages retain no leaf, and separate room veneers never show a taller back face',()=>{
 const base=G.validate({...G.empty(),rooms:[room('synthetic-a'),room('synthetic-b',4.11)]}),layout=addLayoutOpening(base,'synthetic-a',{wall:2,type:'sliding',width:2,offset:.5,panels:2},{neighborRoomId:'synthetic-b'});
 assert.equal(duplicatedOpeningSources(layout).size,1);
 const view={world:new THREE.Group(),renderer:{},cutaway:true,presentation:true},adapter=new OwlnestScene(view,dispose),prepared=adapter.prepare(layout);assert.ok(prepared);const nodes=new Map(layout.rooms.map(r=>{const n=new THREE.Group();n.position.z=r.z;view.world.add(n);return[r.id,n]}));prepared.attach(nodes);
 const shown=[];view.world.traverse(n=>{if(n.name.startsWith('plan_opening_')&&n.visible)shown.push(n)});assert.equal(shown.length,1);dispose(view.world);
 const r=room('synthetic-wood');r.openings=[{wall:0,type:'sliding',finish:'concealed',width:2,offset:.5,panels:2}];const wallPlane=new THREE.Plane(new THREE.Vector3(0,-1,0),.65),doorPlane=new THREE.Plane(new THREE.Vector3(0,-1,0),2.7),wood=createRoomConcealedWallFinish(THREE,r,0,{clippingPlane:wallPlane,doorClippingPlane:doorPlane});
 try{wood.updateMatrixWorld(true);const front=new THREE.Raycaster(new THREE.Vector3(2,1,2),new THREE.Vector3(0,0,-1)).intersectObject(wood,true).filter(isRenderedHit),back=new THREE.Raycaster(new THREE.Vector3(2,1,-2),new THREE.Vector3(0,0,1)).intersectObject(wood,true).filter(isRenderedHit);assert.ok(front.length);assert.equal(back.length,0);}finally{dispose(wood)}
 const passage=addLayoutOpening(base,'synthetic-a',{wall:2,type:'passage',width:2,offset:.5},{neighborRoomId:'synthetic-b'}),pAdapter=new OwlnestScene(view,dispose),p=pAdapter.prepare(passage);assert.ok(p);const parentNodes=new Map(passage.rooms.map(r=>[r.id,new THREE.Group()]));p.attach(parentNodes);for(const parent of parentNodes.values()){assert.equal(parent.getObjectByName('concealed_wall_finish'),undefined);parent.traverse(n=>{if(n.name.startsWith('plan_opening_'))assert.equal(n.visible,false)});dispose(parent);}
});


test('full-height clipping clears wall caps after construction and camera-independent updates',()=>{
 const r=room('synthetic-full'),layout=G.validate({...G.empty(),rooms:[r]});
 const view={world:new THREE.Group(),renderer:{},cutaway:false,presentation:true,reduced:true};
 const adapter=new OwlnestScene(view,dispose),prepared=adapter.prepare(layout);assert.ok(prepared);
 try {
  assert.ok(adapter.clips.length>0);
  for(const clip of adapter.clips)assert.ok(clip.plane.constant>r.height+.11+.01);
  view.cutaway=true;adapter.updateCutaway(1);
  for(const clip of adapter.clips)near(clip.plane.constant,.55+.11);
  view.cutaway=false;adapter.updateCutaway(1);
  assert.ok(adapter.clips.length>0);
  for(const clip of adapter.clips)assert.ok(clip.plane.constant>r.height+.11+.01);
 }finally{dispose(view.world)}
});
