const test=require('node:test'),assert=require('node:assert/strict');
const {evaluateHomePlan}=require('../lib/home-plan-evaluation');
const box=(id,x,z,w,h,name='Synthetic room')=>({id,name,polygon:[[x,z],[x+w,z],[x+w,z+h],[x,z+h]]});
const metrics=(refs,preds,options={})=>evaluateHomePlan({regions:refs},preds,{size:100,...options}).geometryMetrics;
test('geometry ignores naming while keeping the existing naming and pass fields unchanged',()=>{
 const ref=box('ref',100,100,300,300,'Reference'),pred={...ref,id:'pred',name:'Different'};const result=evaluateHomePlan({regions:[ref]},[pred],{size:100});assert.equal(result.matchedNames,0);assert.equal(result.geometryPassed,0);assert.equal(result.passed,false);assert.equal(result.geometryMetrics.tp,1);assert.equal(result.geometryMetrics.precision,1);assert.equal(result.geometryMetrics.pairs[0].iou,1);
});
test('zero-overlap compatible names produce one false positive and one false negative',()=>{
 const r=metrics([box('ref',0,0,200,200)],[box('pred',700,700,200,200)]);assert.deepEqual([r.tp,r.fp,r.fn,r.precision,r.recall,r.f1],[0,1,1,0,0,0]);assert.deepEqual(r.unmatchedReferenceIds,['ref']);assert.deepEqual(r.unmatchedPredictionIds,['pred']);
});
test('thresholded matching maximizes true positive count before total IoU and is one to one',()=>{
 const refs=[box('left',0,100,500,800),box('right',500,100,500,800)],preds=[box('spanning',100,100,700,800),box('left-only',0,100,240,800)];const r=metrics(refs,preds,{minIoU:.3});assert.equal(r.tp,2);assert.equal(r.fp,0);assert.equal(r.fn,0);assert.equal(r.pairs.find(p=>p.referenceId==='left').predictionId,'left-only');assert.equal(r.pairs.find(p=>p.referenceId==='right').predictionId,'spanning');assert.equal(new Set(r.pairs.map(p=>p.predictionId)).size,2);
});
test('matching retains maximum total IoU among maximum-cardinality assignments',()=>{
 const refs=[box('a',100,100,300,400),box('b',200,100,300,400)],preds=[{...refs[1],id:'p-b'},{...refs[0],id:'p-a'}];const r=metrics(refs,preds,{minIoU:.4});assert.equal(r.tp,2);assert.ok(r.pairs.every(p=>p.iou===1));
});
test('duplicates cannot increase recall and zero denominators stay explicitly unknown',()=>{
 const ref=box('ref',100,100,400,400);const duplicate=metrics([ref],[{...ref,id:'one'},{...ref,id:'two'}]);assert.deepEqual([duplicate.tp,duplicate.fp,duplicate.fn,duplicate.precision,duplicate.recall],[1,1,0,.5,1]);assert.equal(duplicate.f1,2/3);const empty=metrics([],[]);assert.deepEqual([empty.precision,empty.recall,empty.f1],[null,null,null]);const missing=metrics([ref],[]);assert.deepEqual([missing.precision,missing.recall,missing.f1],[null,0,0]);const excess=metrics([],[ref]);assert.deepEqual([excess.precision,excess.recall,excess.f1],[0,null,0]);
});
test('uncertain references remain in the main denominator and carry an audit marker',()=>{
 const refs=[box('certain',0,0,200,200),box('uncertain',600,600,200,200)];const r=evaluateHomePlan({regions:refs,uncertain:['uncertain']},[{...refs[1],id:'prediction'}],{size:100}).geometryMetrics;assert.equal(r.tp,1);assert.equal(r.fn,1);assert.equal(r.recall,.5);assert.deepEqual(r.uncertainReferenceIds,['uncertain']);assert.equal(r.pairs[0].uncertain,true);
});
test('equal-IoU tie selection is deterministic across input order and name changes',()=>{
 const refs=[box('a',100,100,300,300),box('b',100,100,300,300)],preds=[box('p-a',100,100,300,300),box('p-b',100,100,300,300)];const pairs=(r,p)=>metrics(r,p).pairs.map(x=>[x.referenceId,x.predictionId]).sort();assert.deepEqual(pairs(refs,preds),pairs([...refs].reverse().map(r=>({...r,name:'Changed '+r.id})),[...preds].reverse().map(p=>({...p,name:'Changed '+p.id}))));
});
test('invalid geometry or average thresholds fail before reading or rasterizing polygons',()=>{
 let reads=0;const reference={get regions(){reads++;throw Error('raster must not start')}};
 for(const minIoU of [0,-1,1.01,NaN,Infinity,'0.6',null,false])assert.throws(()=>evaluateHomePlan(reference,[],{minIoU}),/评测阈值无效/);
 for(const meanIoU of [-1,1.01,NaN,Infinity,'0.8',null,false])assert.throws(()=>evaluateHomePlan(reference,[],{meanIoU}),/评测阈值无效/);assert.equal(reads,0);
 const ref=box('ref',100,100,400,400);for(const meanIoU of [0,1])assert.equal(metrics([ref],[{...ref,id:'pred'}],{minIoU:1,meanIoU}).tp,1);
});
test('duplicate explicit IDs remain compatible while audit indices identify every original input entry',()=>{
 const refs=[box('duplicate',0,0,200,200),box('duplicate',600,0,200,200),box('duplicate',600,600,200,200)],preds=[box('same-prediction-id',600,0,200,200),box('same-prediction-id',0,0,200,200),box('same-prediction-id',0,600,200,200)];const result=metrics(refs,preds);assert.deepEqual([result.tp,result.fp,result.fn],[2,1,1]);assert.deepEqual(result.pairs.map(p=>[p.referenceIndex,p.predictionIndex]),[[0,1],[1,0]]);assert.deepEqual(result.unmatchedReferenceIds,['duplicate']);assert.deepEqual(result.unmatchedReferenceIndices,[2]);assert.deepEqual(result.unmatchedPredictionIds,['same-prediction-id']);assert.deepEqual(result.unmatchedPredictionIndices,[2]);
});
