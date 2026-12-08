import test from 'node:test';
import assert from 'node:assert/strict';
import {hybridPlan,reviewCandidates,chooseHybridGeometry} from '../home3d/plan-recognition.mjs';
const box=(x,z,r,b)=>[{x,z},{x:r,z},{x:r,z:b},{x,z:b}];
const result=polygons=>({width:200,height:160,regions:polygons.map((points,i)=>({id:'synthetic_'+i,points,area:1,recommended:true,reason:null,conflictsWith:[]}))});
const plan={width:20,depth:16,x:7,z:-3,rotation:37};
function proposal(polygons,p=plan){const rooms=reviewCandidates(result(polygons),p,'semantic').map((entry,i)=>({...entry.room,name:'示例空间 '+i}));return {rooms,assessment:rooms.map(room=>({id:room.id,kind:'living',confidence:1})),warnings:[]};}
test('whole L space remains a single model draft when local segmentation only finds disjoint inner fragments',()=>{
 const l=[{x:10,z:10},{x:150,z:10},{x:150,z:55},{x:80,z:55},{x:80,z:140},{x:10,z:140}],semantic=proposal([l]);
 const local=result([box(20,20,55,45),box(20,85,55,125)]),before=structuredClone({semantic,local});
 const output=hybridPlan(local,plan,semantic);assert.equal(output.rooms.length,1);assert.deepEqual(output.rooms[0],semantic.rooms[0]);assert.equal(output.hybrid.fragmentCount,2);assert.equal(output.assessment[0].geometrySource,'model');assert.equal(output.assessment[0].requiresReview,true);assert.deepEqual({semantic,local},before);
});
test('small missing semantic rooms survive with independent geometry provenance',()=>{
 const semantic=proposal([box(10,10,90,140),box(120,20,145,50)]),output=hybridPlan(result([box(10,10,90,140)]),plan,semantic);
 assert.equal(output.rooms.length,2);assert.deepEqual(output.assessment.map(a=>a.geometrySource),['local-refined','model']);assert.equal(output.hybrid.modelOnlyCount,1);assert.ok(output.assessment.every(a=>a.requiresReview&&a.confidence===null));
});
test('local precision may adjust a unique nearly aligned full boundary under the same semantic identity',()=>{
 const semantic=proposal([box(10,10,90,140)]),local=result([box(11,11,89,139)]),output=hybridPlan(local,plan,semantic);
 assert.equal(output.rooms[0].id,semantic.rooms[0].id);assert.equal(output.rooms[0].name,semantic.rooms[0].name);assert.equal(output.assessment[0].geometrySource,'local-refined');assert.deepEqual(output.rooms[0].points,reviewCandidates(local,plan)[0].room.points);
});
test('boundary disagreement cannot replace a semantic concavity with a convenient bounding rectangle',()=>{
 const l=[{x:10,z:10},{x:150,z:10},{x:150,z:55},{x:80,z:55},{x:80,z:140},{x:10,z:140}],semantic=proposal([l]),output=hybridPlan(result([box(10,10,150,140)]),plan,semantic);
 assert.equal(output.rooms.length,1);assert.deepEqual(output.rooms[0],semantic.rooms[0]);assert.equal(output.assessment[0].geometrySource,'model');
});
test('door/window indexing is preserved rather than transferred to a different replacement polygon',()=>{
 const semantic=proposal([box(10,10,90,140)]);semantic.rooms[0].openings=[{type:'door',wall:0,offset:.5,width:.8}];
 const output=hybridPlan(result([box(11,11,89,139)]),plan,semantic);assert.deepEqual(output.rooms[0],semantic.rooms[0]);assert.equal(output.assessment[0].geometrySource,'model');
});
test('a disjoint complete local candidate supplements a missed room without overlapping model geometry',()=>{
 const semantic=proposal([box(10,10,90,140)]),output=hybridPlan(result([box(10,10,90,140),box(130,20,180,100)]),plan,semantic);
 assert.equal(output.rooms.length,2);assert.equal(output.assessment[1].geometrySource,'local');assert.equal(output.hybrid.additionalLocal,1);assert.equal(output.rooms[1].spaceId,null);
});
test('profiles are ranked by complete boundary agreement instead of first nonempty or fragment count',()=>{
 const semantic=proposal([box(10,10,90,140)]),fragmented=hybridPlan(result([box(10,10,90,70),box(10,80,90,140)]),plan,semantic),supported=hybridPlan(result([box(10,10,90,140)]),plan,semantic);
 assert.equal(chooseHybridGeometry([fragmented,supported]),supported);assert.equal(chooseHybridGeometry([supported,fragmented]),supported);
});
test('nonuniform image registration keeps both axes aligned under rotations and translations',()=>{
 for(const rotation of [0,37,90,180]){
  const p={...plan,width:18,depth:9,rotation},local=result([box(20,16,100,80)]),room=reviewCandidates(local,p)[0].room;
  const world=(point)=>{const a=room.rotation*Math.PI/180;return {x:room.x+point.x*Math.cos(a)-point.z*Math.sin(a),z:room.z+point.x*Math.sin(a)+point.z*Math.cos(a)};};
  const inverse=(point)=>{const a=-p.rotation*Math.PI/180,dx=point.x-p.x,dz=point.z-p.z;return {x:dx*Math.cos(a)-dz*Math.sin(a),z:dx*Math.sin(a)+dz*Math.cos(a)};};
  const minZ=Math.min(...room.points.map(point=>inverse(world(point)).z));assert.ok(Math.abs(minZ-(16/160-.5)*9)<1e-9);
  const output=hybridPlan(local,p,proposal([box(20,16,100,80)],p));assert.equal(output.hybrid.refinedCount,1);assert.deepEqual(output.rooms[0].points,room.points);
 }
});
test('invalid and competing semantic polygons cannot become trusted drafts or win by array order',()=>{
 const semantic=proposal([box(10,10,90,140)]);semantic.rooms.push({...semantic.rooms[0],id:'duplicate',name:'冲突空间'});semantic.rooms.push({...semantic.rooms[0],id:'invalid',points:[{x:0,z:0},{x:NaN,z:0},{x:1,z:1}]});
 for(const rooms of [semantic.rooms,[...semantic.rooms].reverse()]){const output=hybridPlan(result([]),plan,{...semantic,rooms});assert.equal(output.rooms.length,0);assert.equal(output.rejectedCandidates.length,3);assert.equal(output.hybrid.conflictCount,2);}
});
