import test from 'node:test';import assert from 'node:assert/strict';
import {hybridPlan,reviewCandidates} from '../home3d/plan-recognition.mjs';
const box=(a,b,c,d)=>[{x:a,z:b},{x:c,z:b},{x:c,z:d},{x:a,z:d}];
function fixture(points=[box(10,10,45,90),box(55,10,90,90)],rotation=0){const result={width:100,height:100,regions:points.map((p,i)=>({id:'local-'+i,points:p,area:10,recommended:true,reason:null,conflictsWith:[]}))};const plan={imageId:'synthetic-image',x:3,z:-4,width:12,depth:12,rotation};const rooms=reviewCandidates(result,plan).map((c,i)=>({...c.room,id:'semantic-'+i,name:'示例空间 '+i}));return {result,plan,semantic:{plan,rooms,assessment:rooms.map(r=>({id:r.id,kind:'bedroom',confidence:1})),warnings:[]}};}
test('complete model rooms use uniquely agreeing local boundary refinements without gaining HA scope',()=>{for(const rotation of [0,37,90,180]){const f=fixture(undefined,rotation),before=structuredClone(f);const h=hybridPlan(f.result,f.plan,f.semantic);assert.equal(h.hybrid.matchedNames,2);const local=reviewCandidates(f.result,f.plan,'hybrid');for(const [i,r]of h.rooms.entries()){assert.deepEqual(r.points,local[i].room.points);assert.equal(r.name,f.semantic.rooms[i].name);assert.equal(r.spaceId,null);assert.equal(h.assessment[i].confidence,null);}assert.deepEqual(f,before);}});
test('multiple local contours do not split a model room or falsely confirm a possibly merged model box',()=>{const f=fixture();const merged=fixture([box(10,10,90,90)]).semantic.rooms[0];f.semantic.rooms=[merged];const h=hybridPlan(f.result,f.plan,f.semantic);assert.equal(h.rooms.length,1);assert.equal(h.hybrid.matchedNames,0);assert.equal(h.hybrid.unmatchedSemantic,1);assert.equal(h.assessment[0].geometrySource,'model');assert.equal(h.assessment[0].requiresReview,true);assert.equal(h.assessment[0].localSupportCount,2);assert.deepEqual(h.rooms[0].points,merged.points);});
test('a local merged contour cannot collapse multiple distinct model rooms',()=>{const f=fixture([box(10,10,90,90)]);f.semantic.rooms=fixture().semantic.rooms;const h=hybridPlan(f.result,f.plan,f.semantic);assert.equal(h.hybrid.matchedNames,0);assert.equal(h.hybrid.unmatchedSemantic,2);});
test('mirrored, scaled, translated and concave contours retain local shape, independent of model confidence',()=>{for(const scale of [0.7,1,1.8])for(const mirror of [false,true]){const p=[{x:10,z:10},{x:80,z:10},{x:80,z:40},{x:40,z:40},{x:40,z:90},{x:10,z:90}].map(p=>({x:(mirror?100-p.x:p.x)*scale,z:p.z*scale}));const f=fixture([p]);f.result.width=f.result.height=100*scale;f.semantic.rooms=reviewCandidates(f.result,f.plan).map(c=>({...c.room,name:'示例凹空间'}));const h=hybridPlan(f.result,f.plan,f.semantic);assert.equal(h.hybrid.matchedNames,1);assert.deepEqual(h.rooms[0].points,reviewCandidates(f.result,f.plan,'hybrid')[0].room.points);}});
test('missing local walls retain model geometry as explicit unverified drafts instead of losing rooms',()=>{const f=fixture();f.result.regions=[];const h=hybridPlan(f.result,f.plan,f.semantic);assert.equal(h.rooms.length,2);assert.equal(h.hybrid.matchedNames,0);assert.equal(h.hybrid.unmatchedSemantic,2);assert.ok(h.assessment.every(a=>a.geometrySource==='model'&&a.requiresReview&&a.confidence===null));assert.deepEqual(h.rooms,f.semantic.rooms);});
test('overlapping competing semantic labels do not silently win by input order',()=>{const f=fixture([box(10,10,90,90)]);f.semantic.rooms.push({...f.semantic.rooms[0],id:'competing',name:'冲突示例'});const h=hybridPlan(f.result,f.plan,f.semantic);assert.equal(h.hybrid.matchedNames,0);assert.equal(h.rooms[0].spaceId,null);});

test('semantic matches cannot promote fragmented geometry over structural walls', async () => {
  const {chooseHybridGeometry}=await import('../home3d/plan-recognition.mjs');
  const structural={hybrid:{localCount:3,matchedNames:0}},fragmented={hybrid:{localCount:7,matchedNames:4}},empty={hybrid:{localCount:0,matchedNames:0}};
  assert.equal(chooseHybridGeometry([structural,fragmented]),structural);
  assert.equal(chooseHybridGeometry([empty,structural,fragmented]),structural);
  assert.equal(chooseHybridGeometry([empty]),empty);
});


test('real raster segmentation keeps enclosing rooms while excluding inner frames from hybrid output',async()=>{
 const {detectPlan}=await import('../home3d/plan-recognition.mjs');
 const width=320,height=240,data=new Uint8ClampedArray(width*height*4).fill(255);
 for(const [x,y,w,h]of [[20,20,280,4],[20,216,280,4],[20,20,4,200],[296,20,4,200],[158,20,4,80],[158,114,4,106],[45,60,65,3],[45,127,65,3],[45,60,3,70],[107,60,3,70]])for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){const p=(j*width+i)*4;data[p]=data[p+1]=data[p+2]=40;}
 const local=detectPlan({data,width,height,widthMeters:16});
 assert.equal(local.regions.length,2);assert.ok(local.ambiguousRegions.length>0);
 const plan={width:16,depth:12,x:0,z:0,rotation:0},hybrid=hybridPlan(local,plan,{rooms:[],assessment:[],warnings:[]});
 assert.equal(hybrid.rooms.length,2);assert.deepEqual(hybrid.rooms.map(r=>r.points),reviewCandidates(local,plan).filter(r=>r.recommended).map(r=>r.room.points));
 assert.ok(hybrid.warnings.some(w=>w.includes('内嵌或冲突')));
});
