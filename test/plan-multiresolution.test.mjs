import test from 'node:test';import assert from 'node:assert/strict';
import {mergePlanCandidates} from '../home3d/plan-multiresolution.mjs';
const box=(id,x,z,right,bottom)=>({id,polygon:[[x,z],[right,z],[right,bottom],[x,bottom]]});
test('precise duplicates retain baseline geometry and missing higher-resolution rooms supplement it',()=>{
 const base=[box('base',10,10,210,210)],high=[box('duplicate',11,11,209,209),box('missing',300,20,450,180)],before=structuredClone({base,high}),out=mergePlanCandidates(base,high);
 assert.deepEqual(out.candidates[0].polygon,base[0].polygon);assert.deepEqual(out.candidates[1].polygon,high[1].polygon);assert.equal(out.diagnostics.duplicateCount,1);assert.equal(out.diagnostics.supplementedCount,1);assert.deepEqual({base,high},before);
});
test('a complete disjoint subdivision replaces a merged region while unmatched baseline rooms remain',()=>{
 const base=[box('merged',100,100,700,700),box('preserved',750,100,950,400)],high=[box('first',100,100,300,700),box('second',310,100,700,700)],out=mergePlanCandidates(base,high);
 assert.equal(out.candidates.length,3);assert.equal(out.diagnostics.replacedBaselineCount,1);assert.equal(out.diagnostics.replacementCount,2);assert.deepEqual(out.candidates.at(-1).polygon,base[1].polygon);assert.equal(out.alternatives.length,1);assert.equal(out.alternatives[0].reason,'subdivision-parent');
});
test('sparse furniture fragments, overlapping subdivisions and escaped children never win by count',()=>{
 const base=[box('room',100,100,900,900)];
 for(const high of [
  [box('f1',200,200,300,300),box('f2',400,400,500,500)],
  [box('overlap1',100,100,600,900),box('overlap2',500,100,900,900)],
  [box('escape',0,100,500,900),box('inside',500,100,900,900)]
 ]){const out=mergePlanCandidates(base,high);assert.deepEqual(out.candidates,[{...base[0],id:'1'}]);assert.equal(out.diagnostics.replacementCount,0);assert.equal(out.alternatives.length,2);}
});
test('a child crossing another baseline room cannot replace the parent or silently override its neighbour',()=>{
 const base=[box('first',100,100,600,900),box('second',610,100,900,900)],high=[box('left',100,100,350,900),box('right',350,100,650,900)],out=mergePlanCandidates(base,high);
 assert.deepEqual(out.candidates.map(c=>c.polygon),base.map(c=>c.polygon));assert.equal(out.diagnostics.replacedBaselineCount,0);assert.equal(out.alternatives.length,2);
});
test('concave parents use polygon intersection instead of bounding-box containment',()=>{
 const parent={id:'concave',polygon:[[100,100],[900,100],[900,400],[400,400],[400,900],[100,900]]};
 const high=[box('left',100,100,400,900),box('top',410,100,900,400),box('notch',500,500,850,850)],out=mergePlanCandidates([parent],high);
 assert.equal(out.diagnostics.replacedBaselineCount,1);assert.equal(out.diagnostics.supplementedCount,1);assert.equal(out.candidates.length,3);
});
test('repeated calls produce stable ids without mutating output sources or accumulating state',()=>{
 const base=[box('b',10,10,200,200)],high=[box('h',300,300,500,500)],first=mergePlanCandidates(base,high),second=mergePlanCandidates(base,high);assert.deepEqual(first,second);first.candidates[0].polygon[0][0]=999;assert.deepEqual(mergePlanCandidates(base,high),second);
});
test('invalid or excessive candidate inputs reject instead of coercing coordinates',()=>{
 assert.throws(()=>mergePlanCandidates(null,[]));assert.throws(()=>mergePlanCandidates(Array(41).fill(box('x',0,0,100,100)),[]));assert.throws(()=>mergePlanCandidates([{polygon:[[0,0],[1001,0],[0,1]]}],[]));assert.throws(()=>mergePlanCandidates([{polygon:[[0,0],['1',0],[0,1]]}],[]));
});

test('area-filling furniture subdivisions never erase their original open-room alternative',()=>{
 const parent=box('original-room',50,50,950,950),children=[box('furniture-left',50,50,495,950),box('furniture-right',505,50,950,950)],out=mergePlanCandidates([parent],children);
 assert.equal(out.candidates.length,2);const original=out.alternatives.find(item=>item.reason==='subdivision-parent');assert.ok(original);assert.equal(original.sourceId,parent.id);assert.deepEqual(original.candidate.polygon,parent.polygon);assert.deepEqual(original.replacementIds,out.candidates.map(candidate=>candidate.id));assert.deepEqual(original.conflictsWith,original.replacementIds);assert.ok(original.candidate.id.startsWith('alternative-'));
});
