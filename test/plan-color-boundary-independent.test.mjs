import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPlan,hybridPlan,reviewCandidates} from '../home3d/plan-recognition.mjs';
import {extractPlanWindowEvidence} from '../home3d/plan-window-evidence.mjs';
import {boundaryDrawing,boundaryColors} from './helpers/plan-experiments/color-boundary-fixture.mjs';

test('solid colored windows with two neutral wall anchors restore the original closed geometry without repainting the source',()=>{
 for(const factor of [1,2]){
  const closed=detectPlan(boundaryDrawing({factor}));assert.equal(closed.regions.length,1);
  const missing=detectPlan(boundaryDrawing({factor,topGap:100}));assert.equal(missing.regions.length,0);
  for(const topColor of Object.values(boundaryColors)){
   const image=boundaryDrawing({factor,topGap:100,topColor}),before=image.data.slice(),result=detectPlan(image);
   assert.equal(result.regions.length,1,'a continuous narrow window joins two neutral wall ends with white on its exterior side');
   assert.deepEqual(result.regions.map(region=>region.points),closed.regions.map(region=>region.points),'recover the actual room outline rather than a smaller color rectangle');
   const plan={imageId:'synthetic-window-plan',width:20,depth:15,x:4,z:-2,rotation:31},saved=structuredClone(plan);
   assert.deepEqual(reviewCandidates(result,plan).map(candidate=>candidate.room),reviewCandidates(closed,plan).map(candidate=>candidate.room));
   assert.deepEqual(plan,saved);assert.deepEqual(image.data,before,'window evidence must not repaint the source raster');
  }
 }
});

test('one-ended colored strokes cannot close an otherwise open exterior boundary',()=>{
 for(const color of Object.values(boundaryColors)){
  const image=boundaryDrawing({topGap:100,topColor:color});
  image.rect(40,40,150,44,[255,255,255]);
  assert.equal(detectPlan(image).regions.length,0,'a remote wall corner does not supply the missing collinear endpoint anchor');
 }
});

test('a broad colored patch against a missing boundary is not a narrow window with a white exterior',()=>{
 for(const color of Object.values(boundaryColors)){
  const image=boundaryDrawing({topGap:100,topColor:color});image.rect(150,10,250,40,color);
  assert.equal(detectPlan(image).regions.length,0);
 }
});

test('poster borders and detached furniture-colored frames cannot add recommended spaces',()=>{
 for(const color of Object.values(boundaryColors))for(const factor of [1,2]){
  const image=boundaryDrawing({factor}),baseline=detectPlan(image);
  image.frame(5,5,395,295,color,3);image.frame(100,100,180,170,color,3);image.frame(230,110,300,185,color,3);
  const result=detectPlan(image);
  assert.equal(result.regions.length,1);assert.deepEqual(result.regions.map(region=>region.points),baseline.regions.map(region=>region.points));
 }
});

test('an enclosed neutral furnishing frame stays ambiguous and high model confidence cannot promote it',()=>{
 const image=boundaryDrawing();image.frame(110,95,190,170,[80,80,80],4);
 const detected=detectPlan(image),nested=detected.ambiguousRegions.find(region=>region.reason==='nested-outline');
 assert.ok(nested);assert.equal(nested.recommended,false);assert.equal(detected.regions.length,1);
 const plan={imageId:'synthetic-color-boundary',width:20,depth:15,x:2,z:-3,rotation:23};
 const local=reviewCandidates(detected,plan),semantic={rooms:local.map((entry,index)=>({...entry.room,id:'semantic-'+index,name:'示例候选 '+index})),assessment:local.map((_,index)=>({id:'semantic-'+index,kind:'bedroom',confidence:1})),rejectedCandidates:[]};
 const before=structuredClone(detected),hybrid=hybridPlan(detected,plan,semantic);
 assert.equal(hybrid.rooms.length,1);assert.equal(hybrid.assessment[0].confidence,null);assert.deepEqual(detected,before);
});

test('broken neutral walls are not closed by a large unanchored colored floor or refurbishment patch',()=>{
 for(const color of Object.values(boundaryColors)){
  const image=boundaryDrawing({topGap:100});image.rect(150,44,250,135,color);
  const result=detectPlan(image);assert.equal(result.regions.length,0);
 }
});

test('dashed color boundaries remain unresolved even when the three remaining sides are neutral structural walls',()=>{
 const image=boundaryDrawing({topGap:312,topColor:boundaryColors.blue,dashed:true});
 assert.equal(detectPlan(image).regions.length,0);
 const control=boundaryDrawing({topGap:312,topColor:[90,90,90],dashed:true});
 assert.equal(detectPlan(control).regions.length,1,'neutral dashes can be closed geometrically, which still cannot prove their architectural meaning');
});

test('an actually detected anchored colored interior stripe cannot partition a baseline-supported room',()=>{
 for(const wall of [6,8])for(const factor of [1,2])for(const color of Object.values(boundaryColors)){
  const image=boundaryDrawing({factor});image.frame(40,40,360,260,[90,90,90],wall);
  const baseline=detectPlan(image);assert.equal(baseline.regions.length,1);
  image.rect(40+wall,150,360-wall,151,color);
  const evidence=extractPlanWindowEvidence(image);
  assert.ok(evidence.segments.length>0,JSON.stringify({wall,factor,color})+' fixture must actually trigger the extra window evidence, not pass because its anchors are too thin');
  const detected=detectPlan(image);
  assert.equal(detected.regions.length,1,JSON.stringify({wall,factor,color})+' a decorative interior line does not establish an architectural partition');
  assert.deepEqual(detected.regions[0].points,baseline.regions[0].points,'already supported complete room geometry must survive extra colored evidence');
 }
});

test('extra colored evidence also protects complete neutral rooms restored after doorway closing',()=>{
 const width=480,height=400,data=new Uint8ClampedArray(width*height*4).fill(255);
 const rect=(x,z,r,b,color=[80,80,80])=>{for(let y=z;y<b;y++)for(let xx=x;xx<r;xx++)data.set([...color,255],(y*width+xx)*4);};
 for(const wall of [[100,100,380,108],[100,292,380,300],[100,100,108,300],[372,100,380,300],[222,100,230,300],[248,100,256,300]])rect(...wall);
 const image={data,width,height,widthMeters:24,profile:'structural'},baseline=detectPlan(image);
 assert.equal(baseline.regions.length,3);assert.equal(baseline.recoveredClosedCount,1,'the narrow room must actually rely on the neutral recovery path');
 rect(230,180,248,181,[45,135,220]);
 assert.ok(extractPlanWindowEvidence(image).segments.length>0,'the adversarial interior stripe must create a real window evidence candidate');
 const observed=detectPlan(image);
 assert.equal(observed.regions.length,3,'a previously restored complete room cannot be split into two by a decorative stripe');
 assert.deepEqual(observed.regions.map(region=>region.points),baseline.regions.map(region=>region.points));
});
