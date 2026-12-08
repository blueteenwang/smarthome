import {wallSectionMeshes,sharedOpeningShift} from '../home3d/shared-wall-render.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {addLayoutOpening,removeLayoutOpening,concealedOpeningHeights} from '../home3d/opening-model.mjs';
import {toOwlnestPlan,slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';
import {concealedWallFinishPlan,createRoomConcealedWallFinish} from '../home3d/concealed-wall-finish.mjs';
import {openingCutawayHeight,OwlnestScene,slidingGlassOpening,concealedDoorOpening} from '../home3d/owlnest-scene.mjs';
globalThis.HomeLayout=G;
const room=(id,z)=>({id,name:'演示空间',spaceId:null,x:0,z,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[]});
const fixture=panels=>addLayoutOpening(G.validate({...G.empty(),rooms:[room('synthetic-a',0),room('synthetic-b',4.11)]}),'synthetic-a',{wall:2,type:'sliding',finish:'concealed',panels,offset:.5,width:2.4},{neighborRoomId:'synthetic-b'});

test('wood sliding finish roundtrips, mirrors and removes without changing ordinary glass sliders',()=>{
 for(const panels of [2,4]){
  const layout=fixture(panels),copy=G.validate(JSON.parse(JSON.stringify(layout))),projection=toOwlnestPlan(copy);assert.ok(projection.supported);
  assert.ok(copy.rooms.every(r=>r.openings[0].type==='sliding'&&r.openings[0].finish==='concealed'&&r.openings[0].panels===panels));
  assert.ok(projection.plan.openings.every(o=>o.kind==='slider'&&o.finish==='concealed'&&o.height===2.6));
  assert.ok(removeLayoutOpening(copy,'synthetic-b',0,{neighborRoomId:'synthetic-a'}).rooms.every(r=>r.openings.length===0));
  const ordinary=structuredClone(copy);ordinary.rooms.forEach(r=>delete r.openings[0].finish);assert.ok(toOwlnestPlan(ordinary).plan.openings.every(o=>o.finish===undefined));
 }
});

test('wood sliding opening plans exactly two or four static opaque leaves in the real hole',()=>{
 for(const panels of [2,4]){
  const patches=concealedWallFinishPlan({length:4,height:2.7,openings:[{type:'sliding',finish:'concealed',panels,offset:.5,width:2.4,height:2.6}]}),leaves=patches.filter(p=>p.kind==='door');
  assert.equal(leaves.length,panels);assert.ok(Math.abs(leaves[0].start-.8)<1e-6);assert.ok(Math.abs(leaves.at(-1).end-3.2)<1e-6);
  for(let i=0;i<panels;i++){assert.equal(leaves[i].sliding,true);assert.equal(leaves[i].leafIndex,i);if(i)assert.equal(leaves[i-1].end,leaves[i].start);}
 }
});

test('both engines render continuous wood leaves without glass or operating handles',()=>{
 const layout=fixture(2),room=layout.rooms[0],source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
 const wall=vm.runInNewContext('({'+source.slice(source.indexOf('  wall('),source.indexOf('  loadPlan(plan) {'))+'}).wall',{THREE,G,wallSectionMeshes,sharedOpeningShift,openingCutawayHeight,createRoomConcealedWallFinish,slidingGlassOpening,concealedDoorOpening,slidingOpeningHeight});
 const group=new THREE.Group();wall.call({compatibleClips:[],renderer:{},concealedOpeningHeights:concealedOpeningHeights(layout)},group,room,2,1.5);
 const finish=group.getObjectByName('concealed_wall_finish');assert.equal(finish.userData.concealedWallFinish.slidingLeafCount,2);assert.equal(group.getObjectByName('sliding_glass'),undefined);
 const view={world:new THREE.Group(),renderer:{},edit:false,cutaway:false},renderer=new OwlnestScene(view,()=>{}),prepared=renderer.prepare(layout);assert.ok(prepared);
 const nodes=new Map(layout.rooms.map(r=>{const node=new THREE.Group();node.position.set(r.x,0,r.z);view.world.add(node);return[r.id,node]}));prepared.attach(nodes);
 for(const node of nodes.values())assert.equal(node.getObjectByName('concealed_wall_finish').userData.concealedWallFinish.slidingLeafCount,2);
 for(const root of [group,view.world])root.traverse(node=>{
  let visible=true;for(let p=node;p;p=p.parent)if(!p.visible)visible=false;
  if(visible&&node.isMesh){assert.doesNotMatch(node.name,/smoked_glass|pull_handle/);if(node.userData.concealedWallFinish)assert.equal(node.material.transparent,false);}
 });
});
