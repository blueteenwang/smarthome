import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPlan,reviewCandidates,roomsFromDetection} from '../home3d/plan-recognition.mjs';
function image({size=200,scale=1}={}){
 const width=size,height=size,data=new Uint8ClampedArray(width*height*4).fill(255),factor=size/200;
 const rect=(a,b,c,d)=>{for(let y=Math.round(b*factor);y<Math.round(d*factor);y++)for(let x=Math.round(a*factor);x<Math.round(c*factor);x++)data.set([0,0,0,255],(y*width+x)*4)};
 const frame=(a,b,c,d)=>{rect(a,b,c,b+3);rect(a,d-3,c,d);rect(a,b,a+3,d);rect(c-3,b,c,d)};
 frame(10,10,190,190);return {data,width,height,widthMeters:10*scale,profile:'small',rect,frame};
}
function transform(source,mirror=false){
 const data=new Uint8ClampedArray(source.data.length),n=source.width;
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const nx=mirror?n-1-x:n-1-y,ny=mirror?y:x;data.set(source.data.subarray((y*n+x)*4,(y*n+x)*4+4),(ny*n+nx)*4)}
 return {...source,data};
}
const plan={x:0,z:0,width:10,depth:10,rotation:0};
test('independent internal closed contours remain ambiguous geometry instead of recommendations or discarded detections',()=>{
 const source=image();source.frame(60,60,120,120);const result=detectPlan(source);
 assert.equal(result.regions.length,1);assert.equal(result.ambiguousRegions.length,1);assert.equal(result.candidateCount,2);assert.equal(result.recommendedCount,1);assert.equal(result.ambiguousCount,1);
 const child=result.ambiguousRegions[0],parent=result.regions[0];assert.equal(child.reason,'nested-outline');assert.equal(child.parentId,parent.id);assert.ok(parent.conflictsWith.includes(child.id));assert.ok(child.conflictsWith.includes(parent.id));
 assert.ok(child.points.length>=4);assert.ok(child.area>0);assert.equal(result.rawRegions.length,2);assert.equal(roomsFromDetection(result,plan).length,1);
 const all=reviewCandidates(result,plan);assert.equal(all.length,2);assert.equal(all.filter(candidate=>!candidate.recommended).length,1);assert.equal(all[1].room.id,'detected-1');assert.deepEqual(all[1].points,child.points);
});
test('floating inner architecture and decorative outlines have identical conservative treatment under resolution, scale, rotation and mirror',()=>{
 for(const size of [160,240])for(const scale of [.8,1.5]){const source=image({size,scale});source.frame(60,60,125,125);for(const sample of [source,transform(source),transform(source,true)]){
  const result=detectPlan(sample);assert.equal(result.recommendedCount,1);assert.equal(result.ambiguousCount,1);assert.equal(result.candidateCount,2);assert.equal(result.ambiguousRegions[0].reason,'nested-outline');
 }}
});
test('strict containment never labels a touching or an edge-crossing polygon as nested from vertices or bounding boxes alone',()=>{
 const parent={points:[{x:0,z:0},{x:10,z:0},{x:10,z:10},{x:7,z:10},{x:7,z:3},{x:3,z:3},{x:3,z:10},{x:0,z:10}],area:72};
 const crossing={points:[{x:1,z:1},{x:9,z:1},{x:9,z:8},{x:1,z:8}],area:56};
 const touching={points:[{x:0,z:1},{x:2,z:1},{x:2,z:2},{x:0,z:2}],area:2};
 const candidates=reviewCandidates({regions:[parent,crossing,touching],width:10,height:10},plan);
 assert.equal(candidates.find(candidate=>candidate.id==='region-2').reason,null);assert.equal(candidates.find(candidate=>candidate.id==='region-3').reason,null);
});
test('nearest parent and all ancestor conflicts remain explicit for multi-level nesting, with stable geometry IDs on reread',()=>{
 const square=(a,b)=>({points:[{x:a,z:a},{x:b,z:a},{x:b,z:b},{x:a,z:b}],area:(b-a)**2});
 const result={regions:[square(0,10),square(2,8),square(3,5)],width:10,height:10},before=structuredClone(result);
 const candidates=reviewCandidates(result,plan,'synthetic');assert.deepEqual(result,before);assert.deepEqual(candidates.map(candidate=>candidate.parentId),[null,'region-1','region-2']);assert.deepEqual(candidates[2].conflictsWith,['region-1','region-2']);assert.deepEqual(reviewCandidates(result,plan,'synthetic'),candidates);assert.equal(roomsFromDetection(result,plan,'synthetic')[0].id,'synthetic-0');
});
test('attached interior enclosure and missing exterior boundaries are retained without claiming furniture or a complete outer room',()=>{
 const source=image();source.frame(10,60,65,125);const result=detectPlan(source);assert.ok(result.candidateCount>=1);assert.equal(result.rawRegions.length,result.candidateCount);assert.ok(result.rawRegions.some(region=>region.area>0));assert.ok(result.rawRegions.every(region=>region.reason===null||region.reason==='nested-outline'));
 const open=image();open.rect(10,70,13,130); // Erase a broad outer wall segment.
 for(let y=70;y<130;y++)for(let x=10;x<13;x++)open.data.set([255,255,255,255],(y*open.width+x)*4);
 open.frame(65,65,125,125);const missing=detectPlan(open);assert.equal(missing.candidateCount,1);assert.equal(missing.recommendedCount,1);assert.equal(missing.ambiguousCount,0);assert.ok(missing.rawRegions[0].area<20);
});

test('pre-closing independent enclosure evidence survives a morphology bridge under transformed rasters',()=>{
 for(const size of [160,240]){const source=image({size});source.frame(20,60,80,120);
  for(const sample of [source,transform(source),transform(source,true)]){const result=detectPlan(sample);assert.equal(result.recommendedCount,1);assert.equal(result.ambiguousCount,1);const child=result.ambiguousRegions[0];assert.equal(child.nestingEvidence.stage,'pre-closing');assert.ok(result.preClosingRegions.find(region=>region.id===child.nestingEvidence.sourceId));assert.equal(reviewCandidates(result,plan).find(candidate=>candidate.id===child.id).recommended,false)}
 }
});
test('a raw parent split by doorway closing leaves no invented single parent or source-only conflict',()=>{
 const source=image();source.rect(100,10,103,96);source.rect(100,102,103,190);source.frame(20,60,70,120);
 const result=detectPlan(source);assert.equal(result.recommendedCount,2);assert.equal(result.ambiguousCount,1);const child=result.ambiguousRegions[0];assert.equal(child.parentId,null);assert.deepEqual(child.conflictsWith,[]);assert.ok(child.nestingEvidence);assert.equal(result.candidateCount,3);
});

function assertConflict(first,second,expected){
 const result=reviewCandidates({width:100,height:100,regions:[{points:first,area:1},{points:second,area:1}]},plan);
 assert.deepEqual(result[0].conflictsWith,expected?['region-2']:[]);assert.deepEqual(result[1].conflictsWith,expected?['region-1']:[]);
}
test('collinear positive-area rectangle intersections and identical outlines conflict, unlike pure edge or point contact',()=>{
 const rectangle=(x,z=0)=>[{x,z},{x:x+20,z},{x:x+20,z:z+20},{x,z:z+20}];
 for(const offset of [0,10,19,20,25])for(const reverse of [false,true])assertConflict(rectangle(0),reverse?rectangle(offset).toReversed():rectangle(offset),offset<20);
 assertConflict(rectangle(0),rectangle(20,20),false);
});
test('concave collinear overlaps are checked through interior intervals rather than overlapping enclosing boxes',()=>{
 const corner=[{x:0,z:0},{x:30,z:0},{x:30,z:10},{x:10,z:10},{x:10,z:30},{x:0,z:30}];
 assertConflict(corner,corner.map(point=>({x:point.x+5,z:point.z})),true);
 assertConflict(corner,corner.toReversed(),true);
 const notch=[{x:10,z:10},{x:30,z:10},{x:30,z:30},{x:10,z:30}];
 assertConflict(corner,notch,false);assertConflict(corner,notch.map(point=>({x:point.x+1,z:point.z+1})),false);
 assertConflict(corner,corner.map(point=>({x:point.x+30,z:point.z})),false);
});
