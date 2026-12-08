import test from 'node:test';
import assert from 'node:assert/strict';
import G from '../home-layout-model.js';
import {snapVertex,snapDrawPoint} from '../home3d/modeling-snap.mjs';
const room=(id,x=0,z=0,rotation=0)=>({id,x,z,rotation,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]});
const close=(a,b)=>assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<1e-7,JSON.stringify({a,b}));
test('nearby other-room corner wins over the grid and local axes',()=>{
  const a=room('synthetic-a'),b=room('synthetic-b',4.03,4.03),layout={rooms:[a,b]};
  const result=snapVertex(layout,a.id,2,{x:4.02,z:4.02});
  assert.equal(result.kind,'corner');close(result.point,{x:4.03,z:4.03});assert.equal(result.guides[0].axis,'corner');
  assert.doesNotThrow(()=>G.polygon(a.points.map((p,i)=>i===2?G.worldToLocal(a,result.point):p)));
});
test('orthogonal axes use adjacent local corners on a rotated translated room',()=>{
  const a=room('synthetic-rotated',8,-3,35),raw=G.localToWorld(a,{x:3.93,z:4.08});
  const result=snapVertex({rooms:[a]},a.id,2,raw);
  assert.equal(result.kind,'axis');close(result.point,G.localToWorld(a,{x:4,z:4}));assert.equal(result.guides.length,2);
});
test('outside tolerance falls back to grid in local metres and never searches distant corner axes',()=>{
  const a=room('synthetic-a'),b=room('synthetic-far',30,30);
  const result=snapVertex({rooms:[a,b]},a.id,2,{x:3.71,z:4.29});
  assert.equal(result.kind,'grid');close(result.point,{x:3.7,z:4.3});assert.equal(result.guides.length,0);
});
test('current vertex is excluded; disabling assistance preserves exact coordinates and inputs',()=>{
  const a=room('synthetic-a'),layout={rooms:[a]},before=JSON.stringify(layout),raw={x:4.00123,z:4.00987};
  const disabled=snapVertex(layout,a.id,2,raw,{enabled:false});assert.deepEqual(disabled.point,raw);assert.equal(disabled.kind,'none');
  assert.notEqual(snapVertex(layout,a.id,2,{x:3.78,z:3.78}).kind,'corner');assert.equal(JSON.stringify(layout),before);
});
test('invalid collapsed or self crossing edits keep the original valid vertex',()=>{
  const a=room('synthetic-a');
  for(const raw of [{x:0,z:0},{x:-1,z:-1},{x:4,z:0}]) {
    const result=snapVertex({rooms:[a]},a.id,2,raw);
    assert.doesNotThrow(()=>G.polygon(a.points.map((p,i)=>i===2?G.worldToLocal(a,result.point):p)));
  }
});
test('draw snapping follows last point, can propose closure, and does not change drawing',()=>{
  const points=[{x:0,z:0},{x:4,z:0},{x:4,z:4}],before=JSON.stringify(points);
  const aligned=snapDrawPoint(points,{x:.24,z:4.08});assert.equal(aligned.kind,'axis');close(aligned.point,{x:.24,z:4});
  const closed=snapDrawPoint(points,{x:.05,z:.03});assert.equal(closed.kind,'corner');close(closed.point,points[0]);
  assert.equal(JSON.stringify(points),before);close(snapDrawPoint([],{x:.26,z:.34}).point,{x:.3,z:.3});
});
test('nonfinite coordinates, out of range settings and malformed rooms fail closed',()=>{
  const a=room('synthetic-a'),layout={rooms:[a]};
  for(const raw of [{x:NaN,z:1},{x:Infinity,z:1},{x:1e9,z:1}])assert.throws(()=>snapVertex(layout,a.id,2,raw));
  for(const settings of [{tolerance:Infinity},{tolerance:2},{grid:-1},{grid:1e-300},{enabled:'yes'}])assert.throws(()=>snapVertex(layout,a.id,2,{x:4,z:4},settings));
  assert.throws(()=>snapVertex(layout,'missing',0,{x:1,z:1}));assert.throws(()=>snapVertex(layout,a.id,33,{x:1,z:1}));
});

test('drawing cannot add a new crossing segment or a collapsed adjacent edge',()=>{
 const points=[{x:0,z:0},{x:4,z:0},{x:4,z:4}];
 close(snapDrawPoint(points,{x:2,z:-2}).point,points.at(-1));
 close(snapDrawPoint(points,{x:4.01,z:4.01}).point,points.at(-1));
});
