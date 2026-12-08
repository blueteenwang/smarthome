import test from 'node:test';import assert from 'node:assert/strict';
import {detectPlan} from '../home3d/plan-recognition.mjs';
import {structureAmbiguityFixture} from './helpers/plan-experiments/plan-structure-ambiguity.mjs';
test('a color or functional transition without a wall remains one connected floor, while a real separator supports two',()=>{
 const open=structureAmbiguityFixture(),separated=structureAmbiguityFixture({partition:true}),before=Buffer.from(open.data);
 const result=detectPlan(open),divided=detectPlan(separated);assert.equal(result.regions.length,1);assert.equal(divided.regions.length,2);assert.equal(Buffer.compare(Buffer.from(open.data),before),0);
});
test('identical neutral closed strokes have the same geometric evidence whether a user calls one a room or an annotation',()=>{
 const input=structureAmbiguityFixture({duplicate:true}),result=detectPlan(input);assert.equal(result.regions.length,2);
 const [a,b]=result.regions.map(r=>({area:r.area,width:Math.max(...r.points.map(p=>p.x))-Math.min(...r.points.map(p=>p.x)),height:Math.max(...r.points.map(p=>p.z))-Math.min(...r.points.map(p=>p.z))}));assert.equal(a.area,b.area);assert.equal(a.width,b.width);assert.equal(a.height,b.height);
});
