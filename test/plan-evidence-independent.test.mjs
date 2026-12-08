import test from 'node:test';
import assert from 'node:assert/strict';
import {mergePlanEvidence} from './helpers/plan-experiments/plan-evidence-merge.mjs';
import {reviewCandidates,hybridPlan} from '../home3d/plan-recognition.mjs';
const width=300,height=240;
const box=(x,z,r,b)=>[{x,z},{x:r,z},{x:r,z:b},{x,z:b}];
const region=(id,points,extra={})=>({id,points,area:1,recommended:true,reason:null,parentId:null,conflictsWith:[],...extra});
const result=raw=>({width,height,regions:raw.filter(r=>r.recommended),ambiguousRegions:raw.filter(r=>!r.recommended),rawRegions:raw,candidateCount:raw.length,method:'synthetic-test'});
function evidence(){
 const wallMask=new Uint8Array(width*height);
 function line(a,b){
  const length=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z));
  for(let step=0;step<=length;step++){
   const x=Math.round(a.x+(b.x-a.x)*step/length),z=Math.round(a.z+(b.z-a.z)*step/length);
   for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)if(x+dx>=0&&x+dx<width&&z+dz>=0&&z+dz<height)wallMask[(z+dz)*width+x+dx]=1;
  }
 }
 const outline=(points,skip=-1)=>points.forEach((point,index)=>{if(index!==skip)line(point,points[(index+1)%points.length]);});
 return{width,height,wallMask,windowSegments:[],line,outline};
}
const key=points=>points.map(p=>p.x+','+p.z).sort().join('|');
const outlines=value=>value.rawRegions.map(r=>key(r.points));

test('supported additional room is appended in original pixels while every baseline contour and input remains unchanged',()=>{
 const kept=region('kept',box(15,15,110,110)),added=region('added',box(110,15,260,110));
 const base=result([kept]),alternative=result([kept,added]),before=structuredClone({base,alternative}),e=evidence();e.outline(kept.points);e.outline(added.points);
 const merged=mergePlanEvidence(base,[alternative],e);
 assert.equal(merged.width,width);assert.equal(merged.height,height);assert.deepEqual(merged.rawRegions[0],kept);
 assert.deepEqual(new Set(outlines(merged)),new Set([key(kept.points),key(added.points)]));
 assert.deepEqual({base,alternative},before);
});

test('a wall-anchored window can support a missing edge but unanchored or window-only frames cannot create rooms',()=>{
 const candidate=region('window-room',box(25,25,125,125)),kept=region('kept',box(125,25,225,125)),base=result([kept]),e=evidence();e.outline(candidate.points,2);e.outline(kept.points);
 const segment={a:{x:25,z:125},b:{x:125,z:125},anchored:true};
 e.windowSegments=[segment];assert.equal(mergePlanEvidence(base,[result([candidate])],e).rawRegions.length,2);
 e.windowSegments=[{...segment,anchored:false}];assert.deepEqual(mergePlanEvidence(base,[result([candidate])],e).rawRegions,[kept]);
 const windowsOnly=evidence();windowsOnly.windowSegments=candidate.points.map((a,index)=>({a,b:candidate.points[(index+1)%4],anchored:true}));
 assert.deepEqual(mergePlanEvidence(base,[result([candidate])],windowsOnly).rawRegions,[kept]);
});

test('color-floor, furniture and dimension-box hypotheses with no wall support, plus open regions, are rejected',()=>{
 for(const id of ['colored-floor','furniture-outline','dimension-frame']){
  const candidate=region(id,box(25,25,125,125)),e=evidence();
  assert.equal(mergePlanEvidence(result([]),[result([candidate])],e).rawRegions.length,0,id);
 }
 const open=region('open-area',box(25,25,125,125)),e=evidence();e.outline(open.points,2);
 assert.equal(mergePlanEvidence(result([]),[result([open])],e).rawRegions.length,0);
});

test('supported merged, nested or overlapping alternatives never discard or replace the original supported spaces',()=>{
 const first=region('first',box(20,20,110,120)),second=region('second',box(120,20,210,120));
 const base=result([first,second]);
 for(const points of [box(20,20,210,120),box(40,40,90,90),box(90,60,180,150)]){
  const e=evidence();e.outline(first.points);e.outline(second.points);e.outline(points);
  const merged=mergePlanEvidence(base,[result([region('unsafe-alternative',points)])],e);
  assert.deepEqual(merged.rawRegions,base.rawRegions);
 }
});

test('higher candidate counts, malformed positions and already ambiguous contours do not bypass evidence acceptance',()=>{
 const kept=region('baseline',box(20,20,110,120)),e=evidence();e.outline(kept.points);
 const goodPoints=box(160,20,260,120);e.outline(goodPoints);
 const bad=[region('nested-flag',goodPoints,{recommended:false,reason:'nested-outline'}),region('overlap-flag',goodPoints,{conflictsWith:['other']}),region('outside',box(280,20,330,120)),region('not-finite',[{x:NaN,z:20},{x:200,z:20},{x:200,z:120}])];
 const merged=mergePlanEvidence(result([kept]),[result(bad)],e);assert.deepEqual(merged.rawRegions,[kept]);
});

test('evidence merging preserves source pixel registration and the existing metre ruler under rotated placement',()=>{
 const points=box(30,30,90,90),e=evidence();e.outline(points);
 const base=result([region('kept',points)]),plan={imageId:'synthetic-plan',width:15,depth:12,x:4,z:-3,rotation:37};
 const before=structuredClone(plan),merged=mergePlanEvidence(base,[],e);
 assert.deepEqual(plan,before);assert.deepEqual(reviewCandidates(merged,plan),reviewCandidates(base,plan));
});

test('the shared contour budget cannot evict already supported baseline rooms',()=>{
 const regions=Array.from({length:60},(_,index)=>region('baseline-'+index,box(5+(index%10)*20,5+Math.floor(index/10)*20,17+(index%10)*20,17+Math.floor(index/10)*20)));
 const extra=region('extra-supported',box(235,160,285,215)),e=evidence();
 for(const room of [...regions,extra])e.outline(room.points);
 assert.deepEqual(mergePlanEvidence(result(regions),[result([extra])],e).rawRegions,regions);
});


function semanticFor(local,plan){
 const rooms=reviewCandidates(local,plan).map((candidate,index)=>({...candidate.room,id:'semantic-'+index,name:'虚构语义空间 '+index}));
 return {rooms,assessment:rooms.map(room=>({id:room.id,kind:'bedroom',confidence:1})),rejectedCandidates:[{id:'semantic-rejected',reason:'unsupported-geometry'}]};
}
test('high-confidence semantic matches cannot promote nested local outlines, while rejected semantic history and baseline survive',()=>{
 const plan={imageId:'synthetic-plan',width:15,depth:12,x:4,z:-3,rotation:37};
 const outer=region('outer',box(20,20,130,160)),nested=region('nested',box(45,45,95,95),{recommended:false,reason:'nested-outline',parentId:'outer'});
 const local=result([outer,nested]),semantic=semanticFor(local,plan),before=structuredClone({local,semantic});
 const hybrid=hybridPlan(local,plan,semantic),kept=reviewCandidates(local,plan,'hybrid')[0].room;
 assert.equal(hybrid.rooms.length,1);assert.deepEqual(hybrid.rooms[0].points,kept.points);assert.equal(hybrid.rooms[0].spaceId,null);
 assert.deepEqual(hybrid.rejectedCandidates.slice(0,semantic.rejectedCandidates.length),semantic.rejectedCandidates);assert.equal(hybrid.hybrid.conflictCount,2);assert.equal(hybrid.assessment[0].confidence,null);
 assert.ok(hybrid.warnings.some(warning=>warning.includes('内嵌')||warning.includes('冲突')));
 assert.deepEqual({local,semantic},before);
});
test('a recommended conflict flag still blocks overlapping semantic rooms and cannot suppress an unrelated supported room',()=>{
 const plan={imageId:'synthetic-plan',width:15,depth:12,x:0,z:0,rotation:0};
 const left=region('conflict-a',box(20,20,110,130),{conflictsWith:['conflict-b']}),right=region('conflict-b',box(80,30,170,140),{conflictsWith:['conflict-a']}),kept=region('kept',box(210,160,280,220));
 const local=result([left,right,kept]),semantic=semanticFor(local,plan),before=structuredClone({local,semantic});
 const hybrid=hybridPlan(local,plan,semantic),expected=reviewCandidates(local,plan,'hybrid')[2].room;
 assert.equal(hybrid.rooms.length,1);assert.deepEqual(hybrid.rooms[0].points,expected.points);
 assert.equal(hybrid.rooms[0].x,expected.x);assert.equal(hybrid.rooms[0].z,expected.z);
 assert.deepEqual(hybrid.rejectedCandidates.slice(0,semantic.rejectedCandidates.length),semantic.rejectedCandidates);assert.equal(hybrid.hybrid.conflictCount,2);assert.equal(hybrid.hybrid.localCount,1);
 assert.deepEqual({local,semantic},before);
});

test('aligned partial overlaps with every vertex on an edge remain conflicts; an actual shared boundary is permitted',()=>{
 const kept=region('kept',box(20,20,130,100)),overlap=region('aligned-overlap',box(80,20,190,100)),neighbor=region('shared-wall-room',box(130,20,240,100));
 const blocked=evidence();blocked.outline(kept.points);blocked.outline(overlap.points);
 assert.deepEqual(mergePlanEvidence(result([kept]),[result([overlap])],blocked).rawRegions,[kept],
   'positive-area overlap cannot evade the check because all corner vertices lie on common horizontal boundary lines');
 const allowed=evidence();allowed.outline(kept.points);allowed.outline(neighbor.points);
 const merged=mergePlanEvidence(result([kept]),[result([neighbor])],allowed);
 assert.equal(merged.rawRegions.length,2,'touching a common wall has zero overlap area and is a valid neighboring room');
 assert.deepEqual(merged.rawRegions[0],kept);
});

test('crossed, collapsed or repeated-vertex loops cannot become rooms even with perfect neutral stroke support',()=>{
 const examples=[
  [{x:30,z:30},{x:130,z:130},{x:30,z:130},{x:130,z:30}],
  [{x:30,z:30},{x:80,z:30},{x:130,z:30}],
  [{x:30,z:30},{x:130,z:30},{x:130,z:130},{x:30,z:30},{x:30,z:130}],
 ];
 for(const points of examples){const e=evidence();e.outline(points);assert.equal(mergePlanEvidence(result([]),[result([region('invalid-loop',points)])],e).rawRegions.length,0);}
});


test('long neutral furniture or dimension frames disconnected from the supported home wall network remain unaccepted',()=>{
 const kept=region('kept',box(15,15,110,110)),isolated=region('independent-frame',box(180,140,270,215)),e=evidence();
 e.outline(kept.points);e.outline(isolated.points);
 assert.deepEqual(mergePlanEvidence(result([kept]),[result([isolated])],e).rawRegions,[kept],
  'a fully supported closed stroke alone cannot distinguish a detached furniture/dimension frame from a room');
});
