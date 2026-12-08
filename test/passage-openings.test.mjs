import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {addLayoutOpening,removeLayoutOpening,openingNeighborRooms,openingWallLimits,passageBridges,duplicatedOpeningSources} from '../home3d/opening-model.mjs';
import {toOwlnestPlan} from '../home3d/owlnest-adapter.mjs';
import {OwlnestScene} from '../home3d/owlnest-scene.mjs';
globalThis.HomeLayout=Model;
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-passage-review-'));
for(const name of ['objects','model-placement']){
 const file=path.resolve('home3d',name+'.mjs'),source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>a+(spec==='./objects.mjs'?pathToFileURL(path.join(temporary,'objects.mjs')).href:spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+b);
 fs.writeFileSync(path.join(temporary,name+'.mjs'),source);
}
const {disposeTree}=await import(pathToFileURL(path.join(temporary,'objects.mjs'))),{doorClearances,placementForModelAt}=await import(pathToFileURL(path.join(temporary,'model-placement.mjs')));
test.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
const room=(id,x=0,z=0,width=6,depth=4)=>({id,name:'Synthetic '+id,spaceId:null,x,z,rotation:0,height:2.7,color:'#445566',points:[{x:0,z:0},{x:width,z:0},{x:width,z:depth},{x:0,z:depth}],openings:[],decor:{kind:'none',items:[]}});
const layout=rooms=>Model.validate({...Model.empty(),rooms});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} versus ${b}`);
test('legacy door and window validation remains unchanged while passages can span a whole six-metre edge',()=>{
 const original=layout([room('a')]);for(const type of ['door','window']){
  const next=addLayoutOpening(original,'a',{type,wall:0,offset:.5,width:4});assert.deepEqual(next.rooms[0].openings,[{type,wall:0,offset:.5,width:4}]);assert.throws(()=>addLayoutOpening(original,'a',{type,wall:0,offset:.5,width:6}));assert.throws(()=>addLayoutOpening(original,'a',{type,wall:0,offset:.05,width:.6}));
 }
 const passage=addLayoutOpening(original,'a',{type:'passage',wall:0},{fullWall:true});assert.equal(passage.rooms[0].openings[0].width,6);assert.equal(openingWallLimits(passage.rooms[0],0,'passage').maxWidth,6);assert.equal(openingWallLimits(passage.rooms[0],0,'door').maxWidth,4);assert.throws(()=>addLayoutOpening(original,'a',{type:'passage',wall:0,offset:.5,width:6.1}));assert.deepEqual(original.rooms[0].openings,[]);
});
test('whole shared passages mirror reversed edges, replace old openings atomically and remove from both rooms',()=>{
 const source=layout([room('a'),room('b',0,4,6,2)]);source.rooms[0].openings=[{type:'door',wall:2,offset:.5,width:1}];source.rooms[1].openings=[{type:'window',wall:0,offset:.5,width:1}];const before=JSON.stringify(source);
 const next=addLayoutOpening(source,'a',{type:'passage',wall:2},{fullWall:true});for(const r of next.rooms){assert.equal(r.openings.length,1);assert.equal(r.openings[0].type,'passage');near(r.openings[0].width,6);near(r.openings[0].offset,.5);}assert.equal(JSON.stringify(source),before);
 const removed=removeLayoutOpening(next,'b',0);assert.ok(removed.rooms.every(r=>r.openings.length===0));assert.ok(next.rooms.every(r=>r.openings.length===1));assert.deepEqual(next.devices,source.devices);
});
test('an explicitly selected nearby balcony opens only its shared span and creates one finite floor bridge',()=>{
 const source=layout([room('living'),room('balcony',.7,4.201,4.676,1.5)]),before=JSON.stringify(source);
 const options=openingNeighborRooms(source,'balcony',0);assert.equal(options.length,1);assert.equal(options[0].roomId,'living');near(options[0].gap,.201);near(options[0].overlap,4.676);
 const strict=addLayoutOpening(source,'balcony',{type:'passage',wall:0},{fullWall:true});assert.equal(strict.rooms[0].openings.length,0);assert.equal(passageBridges(strict).length,0);
 const next=addLayoutOpening(source,'balcony',{type:'passage',wall:0},{fullWall:true,neighborRoomId:'living',tolerance:.25});assert.equal(next.rooms[0].openings[0].wall,2);near(next.rooms[0].openings[0].width,4.676);near(next.rooms[1].openings[0].width,4.676);assert.ok(next.rooms[0].openings[0].width<6);
 const bridges=passageBridges(next);assert.equal(bridges.length,1);assert.equal(bridges[0].points.length,4);near(Math.max(...bridges[0].points.map(p=>p.z))-Math.min(...bridges[0].points.map(p=>p.z)),.201);near(Math.max(...bridges[0].points.map(p=>p.x))-Math.min(...bridges[0].points.map(p=>p.x)),4.676);
 assert.deepEqual(next.rooms.map(r=>r.points),source.rooms.map(r=>r.points));assert.equal(JSON.stringify(source),before);assert.ok(removeLayoutOpening(next,'balcony',0).rooms.every(r=>!r.openings.length));
 assert.throws(()=>addLayoutOpening(source,'balcony',{type:'passage',wall:0},{fullWall:true,tolerance:.25}));
});
test('passages split at shared-wall junctions without dropping unrelated wall segments',()=>{
 const source=layout([room('a'),room('b',0,4,3,2),room('c',3,4,3,2)]),next=addLayoutOpening(source,'a',{type:'passage',wall:2},{fullWall:true}),projection=toOwlnestPlan(next);
 assert.equal(projection.supported,true);assert.ok(next.rooms.every(r=>r.openings.length===1));assert.equal(projection.plan.openings.length,2);assert.ok(projection.plan.openings.every(o=>o.kind==='passage'&&o.width===3&&o.height===2.7&&o.sill===0));assert.ok(projection.plan.walls.some(w=>!projection.plan.openings.some(o=>o.wall===w.id)));
 const removed=removeLayoutOpening(next,'b',0);assert.equal(removed.rooms[1].openings.length,0);assert.equal(removed.rooms[2].openings.length,1);near(removed.rooms[0].openings[0].width,3);assert.equal(toOwlnestPlan(removed).supported,true);
});
test('slightly angled near passages pair and delete from either side within bounded endpoint projection error',()=>{
 const peer={...room('b',.7,4.18,4.6,1.5),rotation:.249},source=layout([room('a'),peer]),before=JSON.stringify(source);
 for(const [id,wall,neighborRoomId] of [['a',2,'b'],['b',0,'a']]){
  const next=addLayoutOpening(source,id,{type:'passage',wall},{fullWall:true,neighborRoomId,tolerance:.25});
  assert.ok(next.rooms.every(r=>r.openings.length===1));
  const bridges=passageBridges(next);assert.equal(bridges.length,1);assert.ok(bridges[0].points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.z)));
  const a=next.rooms[0],b=next.rooms[1],opening=a.openings[0],other=b.openings[0];
  const start=Model.localToWorld(a,{x:6-(opening.offset*6-opening.width/2),z:4});
  const end=Model.localToWorld(a,{x:6-(opening.offset*6+opening.width/2),z:4});
  const projected=[start,end].map(p=>Model.worldToLocal(b,p).x).sort((x,y)=>x-y),stored=[other.offset*4.6-other.width/2,other.offset*4.6+other.width/2];
  const error=Math.max(...projected.map((value,i)=>Math.abs(value-stored[i])));
  assert.ok(error>1e-5&&error<.01,'fixture must exercise millimetre return-projection error');
  for(const removedFrom of ['a','b']){const removed=removeLayoutOpening(next,removedFrom,0);assert.ok(removed.rooms.every(r=>r.openings.length===0));assert.equal(passageBridges(removed).length,0);}
  assert.deepEqual(next.rooms.map(r=>r.points),source.rooms.map(r=>r.points));assert.equal(JSON.stringify(source),before);
 }
});
test('near passage matching rejects endpoint mismatch beyond one centimetre and ambiguous deletion',()=>{
 const source=layout([room('a'),{...room('b',.7,4.18,4.6,1.5),rotation:.249}]);
 const next=addLayoutOpening(source,'b',{type:'passage',wall:0},{fullWall:true,neighborRoomId:'a',tolerance:.25});
 const mismatch=structuredClone(next);mismatch.rooms[1].openings[0].width-=.04;assert.equal(passageBridges(mismatch).length,0);
 const single=structuredClone(next);single.rooms[1].openings=[];assert.equal(passageBridges(single).length,0);
 const ambiguous=structuredClone(next);ambiguous.rooms.push({...structuredClone(next.rooms[1]),id:'c',name:'Synthetic c'});const before=JSON.stringify(ambiguous);
 assert.throws(()=>removeLayoutOpening(ambiguous,'a',0),/多个相邻空间/);assert.equal(JSON.stringify(ambiguous),before);
});
test('new shared doors windows and sliding doors mirror and delete consistently without changing legacy limits',()=>{
 for(const type of ['door','window','sliding']){const source=layout([room('a'),room('b',0,4,6,2)]),next=addLayoutOpening(source,'a',{type,wall:2,offset:.5,width:1.5});assert.ok(next.rooms.every(r=>r.openings.length===1));assert.ok(removeLayoutOpening(next,'b',0).rooms.every(r=>r.openings.length===0));}
});
test('passage frames stay attached but invisible in real architecture while sliding doors use two glazed leaves',()=>{
 for(const type of ['passage','sliding']){
  const source=addLayoutOpening(layout([room('a')]),'a',{type,wall:0,offset:.5,width:type==='passage'?6:1.5},{fullWall:type==='passage'}),projection=toOwlnestPlan(source);assert.equal(projection.supported,true);assert.equal(projection.plan.openings[0].kind,type==='sliding'?'slider':'passage');
  const view={world:new THREE.Group(),renderer:{},cutaway:false,presentation:true},adapter=new OwlnestScene(view,disposeTree),prepared=adapter.prepare(source);assert.ok(prepared);const group=new THREE.Group();view.world.add(group);prepared.attach(new Map([['a',group]]));const opening=group.children.find(n=>n.name.startsWith('plan_opening_'));assert.ok(opening);
  try{if(type==='passage'){assert.equal(opening.visible,false);assert.equal(projection.plan.openings[0].height,source.rooms[0].height);}else{assert.equal(opening.visible,true);assert.equal(opening.children.filter(n=>n.name.includes('leaf')).length,2);}}finally{adapter.dispose();disposeTree(view.world);}
 }
});
test('new passage and sliding openings reserve an unobstructed furniture approach but do not change HA ownership',()=>{
 for(const type of ['passage','sliding']){const source=addLayoutOpening(layout([room('a')]),'a',{type,wall:0,offset:.5,width:1.5});assert.equal(doorClearances(source.rooms[0]).length,1);assert.equal(placementForModelAt(source,'a','chair',{x:3,z:.35}),null);assert.deepEqual(source.devices,[]);}
});
test('paired near doors cut both parallel walls but display one door set and one connecting floor bridge',()=>{
 for(const type of ['door','sliding']){
  const next=addLayoutOpening(layout([room('a'),room('b',0,4.2,6,2)]),'a',{type,wall:2,offset:.5,width:1.5},{neighborRoomId:'b',tolerance:.25}),before=JSON.stringify(next),projection=toOwlnestPlan(next);
  assert.equal(projection.plan.openings.length,2);assert.equal(new Set(projection.plan.openings.map(o=>o.wall)).size,2);assert.equal(projection.plan.openings.filter(o=>o.renderHidden).length,1);assert.deepEqual([...duplicatedOpeningSources(next)],['b::0']);
  const bridges=passageBridges(next);assert.equal(bridges.length,1);near(Math.max(...bridges[0].points.map(p=>p.z))-Math.min(...bridges[0].points.map(p=>p.z)),.2);
  const view={world:new THREE.Group(),renderer:{},cutaway:false,presentation:true},adapter=new OwlnestScene(view,disposeTree),prepared=adapter.prepare(next),parents=new Map();assert.ok(prepared);
  for(const r of next.rooms){const group=new THREE.Group();group.position.set(r.x,0,r.z);view.world.add(group);parents.set(r.id,group);}prepared.attach(parents);
  const shown=node=>{for(let parent=node;parent;parent=parent.parent)if(parent.visible===false)return false;return true;};let frames=0,leaves=0,hiddenFrames=0;
  try{view.world.traverse(node=>{if(node.name.startsWith('plan_opening_')){if(shown(node))frames++;else hiddenFrames++;}if(node.isGroup&&node.name.includes('leaf')&&shown(node))leaves++;});assert.equal(frames,1);assert.equal(hiddenFrames,1);assert.equal(leaves,type==='door'?1:2);assert.equal(JSON.stringify(next),before);}
  finally{adapter.dispose();disposeTree(view.world);}
 }
});
test('single-sided doors, mismatched near openings and windows never invent a pair or floor bridge',()=>{
 const single=layout([room('a'),room('b',0,4.2,6,2)]);single.rooms[0].openings=[{type:'door',wall:2,offset:.5,width:1.5}];assert.equal(duplicatedOpeningSources(single).size,0);assert.equal(passageBridges(single).length,0);assert.ok(toOwlnestPlan(single).plan.openings.every(o=>!o.renderHidden));
 const mismatch=structuredClone(single);mismatch.rooms[1].openings=[{type:'door',wall:0,offset:.5,width:1.2}];assert.equal(duplicatedOpeningSources(mismatch).size,0);assert.equal(passageBridges(mismatch).length,0);
 const windows=addLayoutOpening(layout([room('a'),room('b',0,4.2,6,2)]),'a',{type:'window',wall:2,offset:.5,width:1.5},{neighborRoomId:'b',tolerance:.25});assert.equal(duplicatedOpeningSources(windows).size,0);assert.equal(passageBridges(windows).length,0);assert.ok(toOwlnestPlan(windows).plan.openings.every(o=>!o.renderHidden));
});
