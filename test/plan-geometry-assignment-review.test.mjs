import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{evaluateHomePlan,normalizeLayoutRooms}=require('../lib/home-plan-evaluation');
const box=(id,x,z,w,h,name='Synthetic room')=>({id,name,polygon:[[x,z],[x+w,z],[x+w,z+h],[x,z+h]]});
test('a name-compatible false box is found by naming but cannot count as geometric recognition',()=>{
 const ref=box('reference',0,0,200,200),pred=box('wrong',700,700,200,200,'candidate');ref.aliases=['candidate'];const report=evaluateHomePlan({regions:[ref]},[pred],{size:128});assert.equal(report.matchedNames,1);assert.equal(report.nameRecall,1);assert.equal(report.geometryPassed,0);assert.equal(report.meanIoU,0);assert.deepEqual(report.unexpected,[]);assert.equal(report.duplicateCount,0);assert.equal(report.passed,false,'old naming fields cannot be substituted for geometric TP/FP/FN');
});
test('one prediction cannot satisfy two references and a missing reference contributes zero IoU',()=>{
 const refs=[box('left',0,0,300,300),box('right',600,0,300,300)];const report=evaluateHomePlan({regions:refs},[{...refs[0],id:'one-prediction'}],{size:128});assert.equal(report.geometryPassed,1);assert.equal(report.matchedNames,1);assert.equal(report.meanIoU,.5);assert.equal(new Set(report.details.filter(d=>d.predictionId).map(d=>d.predictionId)).size,1);assert.equal(report.missing.length,1);
});
test('duplicating exact contours cannot improve recall and prevents evaluation success',()=>{
 const ref=box('reference',100,100,400,400),report=evaluateHomePlan({regions:[ref]},[{...ref,id:'one'},{...ref,id:'duplicate'}],{size:128});assert.equal(report.geometryPassed,1);assert.equal(report.predictedCount,2);assert.equal(report.duplicateCount,1);assert.equal(report.passed,false);
});
test('uncertain reference metadata is currently counted rather than silently excluded',()=>{
 const known=box('known',100,100,200,200),uncertain=box('uncertain',600,600,200,200),report=evaluateHomePlan({regions:[known,uncertain],uncertain:['uncertain']},[known],{size:128});assert.equal(report.referenceCount,2);assert.equal(report.meanIoU,.5);assert.equal(report.geometryPassed,1);assert.equal(report.passed,false);
});
test('normalization uses the entire translated rotated plan frame and not a room bounding box',()=>{
 const plan={x:7,z:-3,rotation:37,width:12,depth:8},room={id:'synthetic-room',name:'Synthetic room',x:7,z:-3,rotation:37,points:[{x:-5,z:-3},{x:5,z:-3},{x:5,z:3},{x:-5,z:3}]};const normalized=normalizeLayoutRooms([room],plan)[0];const expected=[[1000/12,125],[11000/12,125],[11000/12,875],[1000/12,875]];normalized.polygon.forEach((p,i)=>p.forEach((n,j)=>assert.ok(Math.abs(n-expected[i][j])<1e-9)));assert.equal(evaluateHomePlan({regions:[box('reference',1000/12,125,10000/12,750)]},[normalized],{size:128}).meanIoU,1);
});
