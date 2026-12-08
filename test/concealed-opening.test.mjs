import {wallSectionMeshes,sharedOpeningShift} from '../home3d/shared-wall-render.mjs';
import {createRoomConcealedWallFinish} from '../home3d/concealed-wall-finish.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {addLayoutOpening,removeLayoutOpening,duplicatedOpeningSources,concealedOpeningHeights} from '../home3d/opening-model.mjs';
import {toOwlnestPlan,slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';
import {openingCutawayHeight,concealedDoorOpening,slidingGlassOpening,OwlnestScene} from '../home3d/owlnest-scene.mjs';
globalThis.HomeLayout=Model;
const room=(id,z=0,height=2.7)=>({id,name:'Synthetic '+id,spaceId:null,x:0,z,rotation:0,height,color:'#445566',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[]});
const layout=(gap=.11)=>Model.validate({...Model.empty(),rooms:[room('synthetic-a'),room('synthetic-b',4+gap,2.6)]});
const create=(gap=.11)=>addLayoutOpening(layout(gap),'synthetic-a',{wall:2,type:'door',finish:'concealed',offset:.5,width:.9},{neighborRoomId:'synthetic-b'});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);

test('concealed door finish validates, survives JSON export, mirrors and removes atomically; legacy doors stay unchanged',()=>{
 const next=create();assert.deepEqual(next.rooms.map(r=>r.openings[0].finish),['concealed','concealed']);
 assert.deepEqual(Model.validate(JSON.parse(JSON.stringify(next))),next);
 assert.ok(removeLayoutOpening(next,'synthetic-a',0).rooms.every(r=>r.openings.length===0));
 const old=layout();old.rooms[0].openings=[{wall:0,type:'door',offset:.5,width:.9}];
 assert.equal(Object.hasOwn(Model.validate(old).rooms[0].openings[0],'finish'),false);
 assert.equal(toOwlnestPlan(old).plan.openings[0].height,2.15);
 for(const type of ['window','glazing','passage']){const bad=layout();bad.rooms[0].openings=[{wall:0,type,finish:'concealed',offset:.5,width:.9}];assert.throws(()=>Model.validate(bad),/饰面/);assert.throws(()=>toOwlnestPlan(bad),/finish/);}
 const bad=layout();bad.rooms[0].openings=[{wall:0,type:'door',finish:'unknown',offset:.5,width:.9}];assert.throws(()=>Model.validate(bad),/饰面/);
});

test('facing concealed copies align heights, retain finish and suppress duplicate leaves across wall thickness',()=>{
 for(const gap of [0,.11]){
  const next=create(gap),heights=concealedOpeningHeights(next),projected=toOwlnestPlan(next);
  near(heights.get('synthetic-a::0'),2.5);near(heights.get('synthetic-b::0'),2.5);
  assert.equal(projected.supported,true);assert.ok(projected.plan.openings.every(o=>o.finish==='concealed'&&o.kind==='door'&&Math.abs(o.height-2.5)<1e-6));
  assert.equal(projected.plan.openings.filter(o=>!o.renderHidden).length,1);
  assert.equal(duplicatedOpeningSources(next).size,gap?1:0);
 }
 const mismatched=create();delete mismatched.rooms[1].openings[0].finish;
 assert.equal(duplicatedOpeningSources(mismatched).size,0);
});

test('concealed mesh is opaque, flush on both faces, vertically fluted, and has only a narrow perimeter seam',()=>{
 const group=concealedDoorOpening(.9,2.6),bounds=new THREE.Box3().setFromObject(group),size=bounds.getSize(new THREE.Vector3());
 near(size.x,.9);near(size.y,2.6);near(size.z,.11);
 assert.ok(group.getObjectByName('perimeter_seam'));assert.ok(group.getObjectByName('flush_leaf'));
 const flutes=group.getObjectByName('wood_flutes');assert.ok(flutes.isInstancedMesh&&flutes.count>20);
 const matrix=new THREE.Matrix4();flutes.getMatrixAt(0,matrix);assert.ok(matrix.elements[14]<0);flutes.getMatrixAt(flutes.count-1,matrix);assert.ok(matrix.elements[14]>0);
 group.traverse(n=>{assert.doesNotMatch(n.name,/jamb|frame|knob|handle|hinge/);if(n.isMesh){assert.equal(n.material.transparent,false);assert.ok(n.geometry.parameters.depth<=.106);}});
});

test('compatible renderer uses concealed leaf at matching wall-cut height and preserves clipping and picking',()=>{
 const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
 const wall=vm.runInNewContext('({'+source.slice(source.indexOf('  wall('),source.indexOf('  loadPlan(plan) {'))+'}).wall',{THREE,G:Model,wallSectionMeshes,sharedOpeningShift,openingCutawayHeight,concealedDoorOpening,slidingGlassOpening,slidingOpeningHeight,createRoomConcealedWallFinish});
 const next=create(),heights=concealedOpeningHeights(next),hidden=duplicatedOpeningSources(next),groups=[];
 for(const r of next.rooms){const group=new THREE.Group();wall.call({compatibleClips:[],renderer:{},concealedOpeningHeights:heights,hiddenOpeningSources:hidden},group,r,r.openings[0].wall,r.height);groups.push(group);}
 const leaf=groups[0].getObjectByName('concealed_wall_finish');assert.ok(leaf);assert.ok(groups[1].getObjectByName('concealed_wall_finish'));assert.equal(groups[0].getObjectByName('concealed_door'),undefined);
 const bounds=new THREE.Box3().setFromObject(leaf);near(bounds.max.y,next.rooms[0].height+.1);
 for(const group of groups){const r=next.rooms[groups.indexOf(group)],header=group.children.find(n=>n.isMesh&&Math.abs(new THREE.Box3().setFromObject(n).getSize(new THREE.Vector3()).x-.9)<1e-6);assert.ok(header);near(new THREE.Box3().setFromObject(header).min.y,2.6);}
 leaf.traverse(n=>{if(n.isMesh){assert.equal(n.userData.id,'synthetic-a');assert.equal(n.material.clippingPlanes.length,1);}});
});

test('Owlnest keeps continuous inward veneers and clips each door with its own room wall',()=>{
 const next=create(),view={world:new THREE.Group(),renderer:{},edit:false,cutaway:true,reduced:true,camera:new THREE.PerspectiveCamera(),controls:{target:new THREE.Vector3()}};
 const renderer=new OwlnestScene(view,()=>{});renderer.wallHeight=room=>room.id==='synthetic-a'?1.5:.32;
 const prepared=renderer.prepare(next);assert.ok(prepared);
 const nodes=new Map(next.rooms.map(r=>{const group=new THREE.Group();group.position.set(r.x,0,r.z);view.world.add(group);return[r.id,group];}));prepared.attach(nodes);
 for(const room of next.rooms){
  const finish=nodes.get(room.id).getObjectByName('concealed_wall_finish');assert.ok(finish);
  near(new THREE.Box3().setFromObject(finish).max.y,room.height+.11);
  const expected=(room.id==='synthetic-a'?1.5:.32)+.11;
  finish.traverse(n=>{if(n.isMesh){assert.equal(n.userData.roomSurface,true);assert.equal(n.userData.id,room.id);near(n.material.clippingPlanes[0].constant,n.name.startsWith('concealed_door_')?openingCutawayHeight(view,room,room.openings[0].wall,2.5,renderer.wallHeight(room))+ .11:expected);}});
 }
 assert.equal(renderer.clips.filter(c=>c.faceOwned).length,4);
 renderer.wallHeight=room=>room.id==='synthetic-a'?.55:1.7;renderer.updateCutaway(1);
 for(const clip of renderer.clips.filter(c=>c.faceOwned))near(clip.plane.constant,(clip.openingHeight!==undefined?openingCutawayHeight(view,clip.room,clip.wall,clip.openingHeight,renderer.wallHeight(clip.room)):(clip.room.id==='synthetic-a'?.55:1.7))+.11);
 const original=[];view.world.traverse(n=>{if(n.userData.doorFinish==='concealed')original.push(n);});assert.ok(original.length);assert.ok(original.every(n=>!n.visible));
});
