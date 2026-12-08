import test from 'node:test';import assert from 'node:assert/strict';
import {extractPlanExteriorGapEvidence as extract} from '../home3d/plan-exterior-gap-evidence.mjs';
function image({vertical=false,gray=true,outside=true,inside=true}={}){
 const width=300,height=220,data=new Uint8ClampedArray(width*height*4).fill(255),paint=(x,y,rgb)=>{const p=(y*width+x)*4;data.set([...rgb,255],p);};
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const u=vertical?y:x,v=vertical?x:y;if(v<110&&inside)paint(x,y,[162,195,224]);if(v>=110&&!outside)paint(x,y,[242,212,148]);
  if(v>=108&&v<=112&&u>=45&&u<190&&inside)paint(x,y,[80,170,225]);
  if(gray&&v>=108&&v<=112&&(u>=30&&u<45||u>=190&&u<205))paint(x,y,[110,110,110]);
 }
 return {width,height,data};
}
test('long window merged into blue floor is closed only between neutral exterior wall stubs',()=>{
 const input=image(),before=new Uint8ClampedArray(input.data),out=extract(input);assert.ok(out.segments.length);assert.ok(out.mask[110*300+150]);assert.deepEqual(input.data,before);assert.equal(out.mask[110*300+15],0);assert.equal(out.mask[80*300+150],0);
});
test('lack of wall anchors, white exterior or colored interior fails closed',()=>{
 for(const options of [{gray:false},{outside:false},{inside:false}])assert.equal(extract(image(options)).segments.length,0);
});
test('policy can reject every candidate without adding pixels and malformed inputs reject',()=>{
 const out=extract({...image(),acceptSegment:()=>false});assert.equal(out.stats.addedPixels,0);assert.equal(out.segments.length,0);assert.ok(out.stats.rejectedPolicy);assert.throws(()=>extract({data:[],width:20,height:20}));
});
test('vertical exterior gaps use the same evidence and preserve unrelated pixels',()=>{
 const out=extract(image({vertical:true}));assert.ok(out.segments.some(segment=>segment.axis.z===1));assert.ok(out.mask[150*300+110]);assert.equal(out.mask[15*300+110],0);
});
test('short typography strokes cannot serve as wall stubs even next to colored floor',()=>{
 const input=image({gray:false});for(let y=108;y<=112;y++)for(const x of [43,44,190,191])input.data.set([110,110,110,255],(y*input.width+x)*4);
 assert.equal(extract(input).segments.length,0);
});
test('transparency is composited against white rather than treating invisible RGB as walls or floors',()=>{
 const input=image({gray:false,inside:false});for(let i=0;i<input.data.length;i+=4)input.data.set([110,110,110,0],i);
 assert.equal(extract(input).segments.length,0);
});
