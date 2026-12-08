import test from 'node:test';
import assert from 'node:assert/strict';
import {extractPlanOpenRegionEvidence} from '../home3d/plan-open-region-evidence.mjs';
import {detectPlan} from '../home3d/plan-recognition.mjs';
const blue=[70,130,210],gray=[70,70,70],floor=[240,231,209];
function fixture({anchors=true,background=true,dashed=true,transpose=false}={}){
 const width=320,height=320,data=new Uint8ClampedArray(width*height*4);
 const paint=(a,b,c,d,color)=>{for(let y=b;y<d;y++)for(let x=a;x<c;x++){const px=transpose?y:x,py=transpose?x:y;data.set([...color,255],(py*width+px)*4);}};
 paint(0,0,width,height,background?[255,255,255]:floor);paint(120,83,260,220,floor);
 if(anchors){paint(35,78,121,83,gray);paint(35,218,121,223,gray);paint(35,78,40,223,gray);paint(117,78,122,223,gray);}
 const line=(horizontal,coordinate,start,end)=>{for(let p=start;p<end;p+=dashed?14:end-start){const next=Math.min(end,p+(dashed?8:end-start));horizontal?paint(p,coordinate-1,next,coordinate+2,blue):paint(coordinate-1,p,coordinate+2,next,blue);}};
 line(true,80,120,261);line(true,220,120,261);line(false,260,80,221);
 return {data,width,height};
}
test('anchored colored dashed exterior corners recover closed space under axis transposition',()=>{
 for(const transpose of [false,true]){
  const input=fixture({transpose}),before=new Uint8ClampedArray(input.data),out=extractPlanOpenRegionEvidence(input);
  assert.ok(out.segments.length>=3);assert.ok(out.stats.addedPixels>0);assert.deepEqual(input.data,before);
  const result=detectPlan({...input,widthMeters:16,profile:'structural'});
  assert.equal(result.regions.length,2);assert.ok(result.regions.every(region=>!region.reason));
 }
});
test('isolated dashed rectangles and unanchored corner chains cannot become wall authority',()=>{
 const out=extractPlanOpenRegionEvidence(fixture({anchors:false}));assert.equal(out.segments.length,0);assert.equal(out.stats.addedPixels,0);
});
test('colored floor interiors and solid colored frames are not exterior dashed evidence',()=>{
 for(const options of [{background:false},{dashed:false}]){
  const out=extractPlanOpenRegionEvidence(fixture(options));assert.equal(out.segments.length,0);assert.equal(out.stats.addedPixels,0);
 }
});
test('protected room policy remains authoritative for every admitted or clipped stroke',()=>{
 const input=fixture(),out=extractPlanOpenRegionEvidence({...input,acceptSegment:()=>false});assert.equal(out.segments.length,0);assert.equal(out.stats.addedPixels,0);assert.ok(out.stats.rejectedPolicy>0);
 const clipped=extractPlanOpenRegionEvidence({...input,acceptSegment:segment=>segment.a.x>=123});
 assert.ok(clipped.segments.length>=2);assert.ok(clipped.segments.every(segment=>segment.a.x>=123));
});
test('evidence selection does not depend on metre calibration',()=>{
 const input=fixture(),a=detectPlan({...input,widthMeters:12}),b=detectPlan({...input,widthMeters:37});
 assert.deepEqual(a.regions.map(r=>r.points),b.regions.map(r=>r.points));
});
test('malformed input and policy are rejected before scanning',()=>{
 assert.throws(()=>extractPlanOpenRegionEvidence({data:[],width:Infinity,height:320}));assert.throws(()=>extractPlanOpenRegionEvidence({...fixture(),acceptSegment:true}));
});
test('dense colored patterns exceed a bounded candidate budget without partial evidence',()=>{
 const width=512,height=512,data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)data.set([...(x%16<8?(Math.floor(x/64)%2?blue:[210,70,70]):[255,255,255]),255],(y*width+x)*4);
 const out=extractPlanOpenRegionEvidence({data,width,height});assert.equal(out.stats.rejectedBudget,1);assert.equal(out.stats.addedPixels,0);assert.equal(out.segments.length,0);
});
test('transparent colored pixels and neutral anchors do not claim wall authority',()=>{
 const input=fixture();for(let i=3;i<input.data.length;i+=4)input.data[i]=0;
 const out=extractPlanOpenRegionEvidence(input);assert.equal(out.stats.addedPixels,0);assert.equal(out.segments.length,0);
});
test('dense repeated color bands cannot exceed the bounded candidate budget',()=>{
 const width=512,height=512,data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)data.set([...(x%16<8?(Math.floor(x/64)%2?[210,70,70]:blue):[255,255,255]),255],(y*width+x)*4);
 const out=extractPlanOpenRegionEvidence({data,width,height});assert.ok(out.stats.rejectedBudget);assert.equal(out.segments.length,0);assert.equal(out.stats.addedPixels,0);
 const normal=extractPlanOpenRegionEvidence(fixture());assert.ok(normal.stats.addedPixels<=320*320*.025);
});
