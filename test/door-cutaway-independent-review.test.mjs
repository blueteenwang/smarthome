import {wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';import G from '../home-layout-model.js';
import {OwlnestScene,openingCutawayHeight,cutawayWallHeight,slidingGlassOpening,concealedDoorOpening} from '../home3d/owlnest-scene.mjs';
import {slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';import {concealedOpeningHeights} from '../home3d/opening-model.mjs';import {createRoomConcealedWallFinish} from '../home3d/concealed-wall-finish.mjs';import {isRenderedHit} from '../home3d/render-hit.mjs';
globalThis.HomeLayout=G;
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),Scene=vm.runInNewContext(source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nHomeScene',{THREE,wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps,globalThis:{HomeLayout:G},openingCutawayHeight,cutawayWallHeight,slidingGlassOpening,concealedDoorOpening,slidingOpeningHeight,createRoomConcealedWallFinish});
const dispose=root=>{const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of [n.material].flat())if(m)resources.add(m)});for(const r of resources)r.dispose()};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
test('actual rotated door triangles remain selectable in overview and rear roam, while front roam and edit clipping never leave a hidden tall hit',()=>{
 for(const engine of ['compatible','owlnest'])for(const concealed of [false,true])for(const height of [2.1,2.7,4.1]){
  const room={id:'synthetic-rotated',name:'Synthetic',spaceId:null,x:3,z:-2,rotation:30,height,color:'#445566',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[{wall:0,type:'sliding',width:1.8,offset:.5,panels:2,...(concealed?{finish:'concealed'}:{})}]},layout=G.validate({...G.empty(),rooms:[room]}),world=new THREE.Group(),node=new THREE.Group();node.position.set(room.x,0,room.z);node.rotation.y=-room.rotation*Math.PI/180;world.add(node);
  const view={world,renderer:{},camera:new THREE.PerspectiveCamera(),controls:{target:new THREE.Vector3()},presentation:true,cutaway:true,edit:false,reduced:true,compatibleClips:[],concealedOpeningHeights:concealedOpeningHeights(layout)};Object.setPrototypeOf(view,Scene.prototype);
  const setCamera=local=>{const p=G.localToWorld(room,local),center=G.localToWorld(room,{x:2,z:2});view.camera.position.set(p.x,5,p.z);view.controls.target.set(center.x,0,center.z)};setCamera({x:2,z:10});let adapter;
  if(engine==='owlnest'){adapter=new OwlnestScene(view,dispose);const prepared=adapter.prepare(layout);assert.ok(prepared);prepared.attach(new Map([[room.id,node]]));}else view.wall(node,layout.rooms[0],0,.55);
  const update=()=>{if(adapter)adapter.updateCutaway(1);else view.updateCutaway(1);world.updateMatrixWorld(true)},clips=adapter?adapter.clips:view.compatibleClips,doorClips=clips.filter(c=>c.openingHeight!==undefined),base=engine==='owlnest'?.11:.1;
  const rayAt=y=>{const x=concealed?2:1.114,a=G.localToWorld(room,{x,z:1}),b=G.localToWorld(room,{x,z:-1});return new THREE.Raycaster(new THREE.Vector3(a.x,y+base,a.z),new THREE.Vector3(b.x-a.x,0,b.z-a.z).normalize()).intersectObject(node,true).filter(h=>isRenderedHit(h)&&h.object.userData.wall===0)};
  try{
   update();assert.ok(doorClips.length);for(const c of doorClips)near(c.plane.constant,1.05+base);assert.ok(rayAt(.9).length);assert.equal(rayAt(1.2).length,0);
   const geometryIds=[];node.traverse(n=>{if(n.isMesh)geometryIds.push(n.geometry.uuid)});
   view.presentation=false;setCamera({x:2,z:10});update();const full=concealed?height-.1:slidingOpeningHeight(height);for(const c of doorClips)near(c.plane.constant,full+base);assert.ok(rayAt(full-.1).length,'rear roam recovers actual door height');
   setCamera({x:2,z:-10});update();for(const c of doorClips)near(c.plane.constant,1.05+base);assert.equal(rayAt(1.2).length,0,'clipped triangles cannot remain selectable');
   view.cutaway=false;update();assert.ok(rayAt(full-.1).length);view.edit=true;update();assert.equal(rayAt(.5).length,0);
   const after=[];node.traverse(n=>{if(n.isMesh)after.push(n.geometry.uuid)});assert.deepEqual(after,geometryIds,'view mode changes preserve mounted geometry');
  }finally{dispose(world)}
 }
});
