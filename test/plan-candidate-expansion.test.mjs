import test from 'node:test';import assert from 'node:assert/strict';
import {extendPlanCandidates} from '../home3d/plan-multiresolution.mjs';
const box=(id,x,z,right,bottom)=>({id,polygon:[[x,z],[right,z],[right,bottom],[x,bottom]]});
test('a unique supported concave expansion is preferred while its baseline remains mutually exclusive',()=>{
 const base=[box('base',100,100,400,600)],aux=[{id:'larger',polygon:[[100,100],[400,100],[400,600],[50,600],[50,400],[100,400]]}],before=structuredClone({base,aux}),out=extendPlanCandidates(base,aux);
 assert.deepEqual(out.candidates[0].polygon,aux[0].polygon);assert.equal(out.diagnostics.expandedCount,1);assert.equal(out.alternatives.length,1);assert.equal(out.alternatives[0].reason,'expansion-original');assert.deepEqual(out.alternatives[0].candidate.polygon,base[0].polygon);assert.deepEqual(out.alternatives[0].conflictsWith,['base']);assert.deepEqual(out.alternatives[0].replacementIds,['base']);assert.deepEqual({base,aux},before);
});
test('auxiliary shrinkage, excessive growth and weak containment never replace the baseline',()=>{
 const base=[box('base',100,100,500,500)];for(const aux of [box('smaller',110,110,490,490),box('too-large',0,0,700,700),box('shifted',200,100,650,500)]){const out=extendPlanCandidates(base,[aux]);assert.deepEqual(out.candidates[0].polygon,base[0].polygon);assert.equal(out.diagnostics.expandedCount,0);}
});
test('expansion into a neighbouring baseline is rejected without changing either room',()=>{
 const base=[box('one',100,100,400,500),box('two',420,100,700,500)],out=extendPlanCandidates(base,[box('crossing',100,100,450,500)]);assert.deepEqual(out.candidates.map(r=>r.polygon),base.map(r=>r.polygon));assert.equal(out.diagnostics.expandedCount,0);
});
test('an auxiliary outline encompassing two baseline rooms remains a merge alternative',()=>{
 const base=[box('one',100,100,300,500),box('two',310,100,500,500)],aux=[box('merged',95,95,505,505)],out=extendPlanCandidates(base,aux);
 assert.deepEqual(out.candidates.map(r=>r.polygon),base.map(r=>r.polygon));assert.equal(out.diagnostics.expandedCount,0);assert.equal(out.alternatives[0].reason,'multi-room-merge');assert.deepEqual(out.alternatives[0].conflictsWith,['one','two']);
});
test('different plausible extensions of one room remain alternatives independent of array order',()=>{
 const base=[box('base',200,100,500,500)],aux=[box('west',170,100,500,500),box('east',200,100,530,500)];
 for(const source of [aux,[...aux].reverse()]){const out=extendPlanCandidates(base,source);assert.deepEqual(out.candidates[0].polygon,base[0].polygon);assert.equal(out.diagnostics.expandedCount,0);assert.equal(out.alternatives.length,2);assert.ok(out.alternatives.every(r=>r.reason==='expansion-conflict'));}
});
test('extensions from different rooms cannot silently claim the same unassigned gap',()=>{
 const base=[box('one',100,100,300,500),box('two',400,100,600,500)],aux=[box('grow-one',100,100,370,500),box('grow-two',330,100,600,500)],out=extendPlanCandidates(base,aux);
 assert.deepEqual(out.candidates.map(r=>r.polygon),base.map(r=>r.polygon));assert.equal(out.diagnostics.expandedCount,0);assert.equal(out.alternatives.length,2);
});
test('unmatched and near-duplicate auxiliary shapes do not become extra furniture rooms',()=>{
 const base=[box('base',100,100,500,500)],aux=[box('near',99,99,501,501),box('detached',600,100,800,500)],out=extendPlanCandidates(base,aux);assert.equal(out.candidates.length,1);assert.deepEqual(out.candidates[0].polygon,base[0].polygon);assert.equal(out.alternatives.length,0);
});

test('stable source ids survive preferred expansions and duplicate merge evidence retains its trace',()=>{
 const base=[box('room-a',100,100,300,500),box('room-b',310,100,500,500)],merged=box('aux-merge',95,95,505,505),out=extendPlanCandidates(base,[merged,{...merged,id:'duplicate-evidence'}]);
 assert.deepEqual(out.candidates.map(r=>r.id),['room-a','room-b']);assert.equal(out.alternatives.length,1);assert.deepEqual(out.alternatives[0].replacementIds,['room-a','room-b']);assert.equal(out.alternatives[0].additionalSources[0].sourceId,'duplicate-evidence');assert.equal(out.diagnostics.duplicateMergeCount,1);
});
test('an enormous containing auxiliary page frame is not a bounded room-merge option',()=>{
 const base=[box('one',200,200,300,400),box('two',310,200,400,400)],out=extendPlanCandidates(base,[box('page',0,0,1000,1000)]);assert.equal(out.alternatives.length,0);assert.equal(out.diagnostics.expandedCount,0);
});
test('a uniform shallow halo or lettering bulge cannot masquerade as a deep restored room arm',()=>{
 const base=[box('base',100,100,500,500)];
 for(const aux of [box('halo',95,95,505,505),{id:'letter-bulge',polygon:[[100,100],[180,100],[180,80],[500,80],[500,500],[100,500]]}]){
  const out=extendPlanCandidates(base,[aux]);assert.equal(out.diagnostics.expandedCount,0);assert.deepEqual(out.candidates[0].polygon,base[0].polygon);assert.equal(out.alternatives.length,1);assert.equal(out.alternatives[0].reason,'shallow-expansion');assert.deepEqual(out.alternatives[0].replacementIds,['base']);
 }
});
test('the depth test remains geometrically meaningful after rotation rather than relying on bounding boxes',()=>{
 const rotate=polygon=>polygon.map(([x,z])=>{const c=Math.cos(.37),s=Math.sin(.37),dx=x-300,dz=z-300;return [300+dx*c-dz*s,300+dx*s+dz*c];});
 const base=box('base',100,100,500,500),aux=box('halo',95,95,505,505),out=extendPlanCandidates([{...base,polygon:rotate(base.polygon)}],[{...aux,polygon:rotate(aux.polygon)}]);assert.equal(out.diagnostics.expandedCount,0);assert.equal(out.alternatives[0].reason,'shallow-expansion');
});
