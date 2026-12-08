import test from 'node:test';import assert from 'node:assert/strict';
import {protectedPlanExpansions} from '../home3d/plan-protected-expansion.mjs';
import {overlapsContours} from '../home3d/plan-recognition.mjs';
const box=(id,x,z,right,bottom)=>({id,polygon:[[x,z],[right,z],[right,bottom],[x,bottom]]});
const points=r=>r.polygon.map(([x,z])=>({x,z}));
const inside=([x,z],polygon)=>{let yes=false;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){const a=polygon[i],b=polygon[j];if((a[1]>z)!==(b[1]>z)&&x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])yes=!yes;}return yes;};
function fixture(){return {width:200,height:200,baseline:[box('living',400,400,800,900),box('kitchen',400,150,800,350),box('entry',250,400,350,550)],auxiliary:[box('merged',380,150,810,900)]};}
test('a dominant room can inherit supported open space while known neighbouring rooms remain excluded',()=>{
 const input=fixture(),before=structuredClone(input),out=protectedPlanExpansions(input);assert.equal(out.candidates.length,1);const candidate=out.candidates[0];assert.equal(out.diagnostics.sources[0].targetId,'living');assert.ok(candidate.polygon.length<=32);assert.ok(inside([600,375],candidate.polygon));assert.ok(inside([600,600],candidate.polygon));assert.equal(inside([600,250],candidate.polygon),false);
 for(const known of input.baseline.slice(1))assert.equal(overlapsContours(points(candidate),points(known)),false);
 for(let z=0;z<input.height;z++)for(let x=0;x<input.width;x++){const p=[(x+.5)/input.width*1000,(z+.5)/input.height*1000];if(inside(p,candidate.polygon))assert.ok(inside(p,input.auxiliary[0].polygon)||inside(p,input.baseline[0].polygon),'no new unknown-source cells');}
 assert.ok(out.diagnostics.sources[0].baselineRetention>=.995);assert.deepEqual(input,before);
});
test('a subtraction that creates a hole is rejected rather than filling known room interiors',()=>{
 const out=protectedPlanExpansions({width:200,height:200,baseline:[box('target',200,500,800,900),box('island',400,300,600,400)],auxiliary:[box('aux',200,200,800,900)]});assert.equal(out.candidates.length,0);assert.ok(out.diagnostics.rejectedTopology);
});
test('a protected barrier disconnecting new evidence from its target cannot produce a multipolygon',()=>{
 const out=protectedPlanExpansions({width:200,height:200,baseline:[box('target',200,500,800,900),box('barrier',150,400,850,500)],auxiliary:[box('aux',200,200,800,900)]});assert.equal(out.candidates.length,0);assert.ok(out.diagnostics.rejectedTopology);
});
test('equal target ownership or insufficient coverage remains unassigned',()=>{
 const out=protectedPlanExpansions({width:200,height:200,baseline:[box('one',100,100,400,900),box('two',600,100,900,900)],auxiliary:[box('aux',100,100,900,900)]});assert.equal(out.candidates.length,0);assert.ok(out.diagnostics.rejectedTarget);
});
test('mask budget rejects excessive full-frame work before allocating household candidate masks',()=>{
 const baseline=Array.from({length:40},(_,i)=>box(String(i),100,100,900,900)),out=protectedPlanExpansions({width:1536,height:1536,baseline,auxiliary:[box('aux',50,50,950,950)]});assert.equal(out.candidates.length,0);assert.equal(out.diagnostics.rejectedBudget,1);assert.ok(out.diagnostics.estimatedMaskBytes>64*1024*1024);
});
test('invalid raster or polygon data rejects without coercion',()=>{
 const input=fixture();for(const patch of [{width:Infinity},{height:15},{width:'200'},{baseline:[{polygon:[[0,0],[NaN,0],[1,1]]}]}])assert.throws(()=>protectedPlanExpansions({...input,...patch}));
});
test('post-canonical validation bounds numerical source drift and still forbids known-room overlap',async()=>{
 const {validateProtectedExpansion}=await import('../home3d/plan-protected-expansion.mjs'),input={width:200,height:200,baseline:[box('target',200,400,800,900),box('peer',850,400,950,900)],auxiliary:[box('source',200,200,800,900)],targetId:'target',sourceId:'source'};
 const exact=validateProtectedExpansion({...input,candidate:box('exact',200,200,800,900)});assert.equal(exact.safe,true);assert.equal(exact.sourceDriftPixels,0);
 const jitter=validateProtectedExpansion({...input,candidate:box('jitter',195,200,805,900)});assert.equal(jitter.safe,true);assert.ok(jitter.maxSourceDriftPixels<=3);
 assert.equal(validateProtectedExpansion({...input,candidate:box('unknown',100,200,800,900)}).safe,false);
 assert.equal(validateProtectedExpansion({...input,candidate:box('peer-overlap',200,200,900,900)}).reason,'protected-room-overlap');
 assert.equal(validateProtectedExpansion({...input,candidate:box('lost',200,400,700,900)}).reason,'baseline-loss');
 assert.equal(validateProtectedExpansion({...input,candidate:box('exact',200,200,800,900),sourceId:'missing'}).reason,'missing-source');
});
