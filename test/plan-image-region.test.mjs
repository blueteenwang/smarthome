import test from 'node:test';
import assert from 'node:assert/strict';
import {proposePlanRegion,planRegionSampling,regionPointToSource,sourcePointToRegion} from './helpers/plan-experiments/plan-image-region.mjs';
function image(width=500,height=800){return{width,height,data:new Uint8ClampedArray(width*height*4).fill(255)}}
function fill(input,x,y,width,height,color=[65,65,65,255]){for(let py=y;py<y+height;py++)for(let px=x;px<x+width;px++)input.data.set(color,(py*input.width+px)*4);}
function box(input,x,y,width,height,t=6,color){fill(input,x,y,width,t,color);fill(input,x,y+height-t,width,t,color);fill(input,x,y,t,height,color);fill(input,x+width-t,y,t,height,color);}
function contains(region,input,{x,y,width,height}){assert.ok(region);assert.ok(region.x*input.width<=x);assert.ok(region.y*input.height<=y);assert.ok((region.x+region.width)*input.width>=x+width);assert.ok((region.y+region.height)*input.height>=y+height);}
test('optional crop concentrates a padded wall network and never mutates source pixels',()=>{
 const input=image();box(input,140,250,240,400);fill(input,255,250,6,400);fill(input,140,450,240,6);const before=input.data.slice(),proposal=proposePlanRegion(input);
 assert.equal(proposal.reason,'crop-proposed');assert.equal(proposal.fullImageRequired,true);contains(proposal.region,input,{x:140,y:250,width:240,height:400});assert.ok(proposal.evidence.areaFraction<.5);assert.deepEqual(input.data,before);
});
test('nearby detached wings are aggregated rather than retaining only the largest component',()=>{
 const input=image();box(input,110,250,125,170);box(input,250,270,110,150);const p=proposePlanRegion(input);assert.equal(p.reason,'crop-proposed');assert.equal(p.evidence.selectedComponents,2);contains(p.region,input,{x:110,y:250,width:250,height:170});
});
test('equally plausible distant wall networks retain the full image instead of discarding another layout',()=>{
 const input=image();box(input,50,100,140,190);box(input,300,520,140,190);const p=proposePlanRegion(input);assert.equal(p.region,null);assert.equal(p.reason,'separated-wall-networks');assert.equal(p.fullImageRequired,true);
});
test('page borders and isolated dimension lines do not become the crop',()=>{
 const input=image();box(input,5,5,490,790,3);fill(input,30,180,440,3);fill(input,55,190,3,510);box(input,140,250,240,400);const p=proposePlanRegion(input);assert.equal(p.reason,'crop-proposed');contains(p.region,input,{x:140,y:250,width:240,height:400});assert.ok(p.region.x>.1);assert.ok(p.region.y>.2);
});
test('blank, transparent ink, colored floor blocks and typography provide no invented wall network',()=>{
 const blank=image(300,400);assert.equal(proposePlanRegion(blank).region,null);
 const transparent=image(300,400);box(transparent,50,90,180,240,6,[0,0,0,0]);assert.equal(proposePlanRegion(transparent).region,null);
 const colored=image(300,400);fill(colored,50,90,180,240,[220,130,55,255]);assert.equal(proposePlanRegion(colored).region,null);
 const text=image(300,400);for(let y=40;y<350;y+=22)for(let x=20;x<280;x+=16)box(text,x,y,7,9,2);assert.equal(proposePlanRegion(text).region,null);
});
test('tight full-page geometry offers no crop benefit and retains the original candidate',()=>{
 const input=image(300,400);box(input,15,15,270,370);const p=proposePlanRegion(input);assert.equal(p.region,null);assert.equal(p.fullImageRequired,true);
 const sample=planRegionSampling({sourceWidth:3000,sourceHeight:4000,region:p.region});assert.deepEqual(sample.crop,{x:0,y:0,width:3000,height:4000});
});
test('normalized crop registration preserves all corners and arbitrary polygon vertices across native resolutions',()=>{
 for(const [sourceWidth,sourceHeight]of [[501,803],[4012,6457],[12000,16000]]){
  const region={x:.223,y:.307,width:.511,height:.487},sampling=planRegionSampling({sourceWidth,sourceHeight,region,maxEdge:1600,maxPixels:1000000});
  assert.ok(sampling.width<=1600&&sampling.height<=1600&&sampling.width*sampling.height<=1000000);
  for(const point of [{x:0,y:0},{x:sampling.width,y:sampling.height},{x:sampling.width*.37,y:sampling.height*.63}]){const source=regionPointToSource(point,sampling),roundtrip=sourcePointToRegion(source,sampling);assert.ok(Math.abs(roundtrip.x-point.x)<1e-8);assert.ok(Math.abs(roundtrip.y-point.y)<1e-8);}
  assert.deepEqual(regionPointToSource({x:0,y:0},sampling),{x:sampling.crop.x,y:sampling.crop.y});
  const bottom=regionPointToSource({x:sampling.width,y:sampling.height},sampling);assert.deepEqual(bottom,{x:sampling.crop.x+sampling.crop.width,y:sampling.crop.y+sampling.crop.height});
 }
});
test('sampling never enlarges small crops and rejects invalid budgets, ranges or image sizes',()=>{
 const small=planRegionSampling({sourceWidth:100,sourceHeight:200,region:{x:.2,y:.3,width:.1,height:.1}});assert.equal(small.width,small.crop.width);assert.equal(small.height,small.crop.height);
 for(const input of [{sourceWidth:NaN,sourceHeight:100},{sourceWidth:100000,sourceHeight:1},{sourceWidth:20000,sourceHeight:20000},{sourceWidth:100,sourceHeight:100,maxEdge:999999},{sourceWidth:100,sourceHeight:100,maxPixels:0},{sourceWidth:100,sourceHeight:100,region:{x:-.1,y:0,width:.5,height:.5}},{sourceWidth:100,sourceHeight:100,region:{x:0,y:0,width:NaN,height:1}},{sourceWidth:100,sourceHeight:100,region:{x:.8,y:0,width:.3,height:1}}])assert.throws(()=>planRegionSampling(input));
 for(const input of [{data:new Uint8Array(4),width:5000,height:1},{data:new Uint8Array(4),width:16,height:16},{data:[],width:16,height:16}])assert.throws(()=>proposePlanRegion(input));
 assert.throws(()=>regionPointToSource({x:Infinity,y:0},small));assert.throws(()=>sourcePointToRegion({x:0,y:0},{...small,width:0}));
});

test('diagonal wall evidence remains an optional registered candidate at another page scale',()=>{
 const input=image(420,600);for(let y=180;y<380;y++)for(let x=110;x<310;x++)if(Math.abs(Math.abs(x-210)+Math.abs(y-280)-90)<4)fill(input,x,y,1,1);
 const proposal=proposePlanRegion(input);assert.ok(proposal.region);assert.equal(proposal.fullImageRequired,true);contains(proposal.region,input,{x:117,y:187,width:186,height:186});
 const sample=planRegionSampling({sourceWidth:1680,sourceHeight:2400,region:proposal.region,maxEdge:1000});
 for(const p of [{x:0,y:0},{x:sample.width,y:sample.height},{x:sample.width/3,y:sample.height/7}]){const back=sourcePointToRegion(regionPointToSource(p,sample),sample);assert.ok(Math.abs(back.x-p.x)<1e-8);assert.ok(Math.abs(back.y-p.y)<1e-8);}
});
test('maximum preview is bounded and invalid registered points never escape the source crop',()=>{
 assert.equal(proposePlanRegion(image(1600,1600)).region,null);const sample=planRegionSampling({sourceWidth:4000,sourceHeight:6000,region:{x:.2,y:.3,width:.5,height:.4},maxEdge:1600,maxPixels:500000});assert.ok(sample.width*sample.height<=500000);
 assert.throws(()=>regionPointToSource({x:sample.width+1,y:0},sample));assert.throws(()=>sourcePointToRegion({x:sample.crop.x-1,y:sample.crop.y},sample));assert.throws(()=>regionPointToSource({x:0,y:0},{...sample,sourceWidth:1e308}));
});

test('extreme source aspect ratios respect the exact sampling pixel budget without upscaling',()=>{
 for(const [sourceWidth,sourceHeight]of [[32768,1],[1,32768],[17,1],[1,17]]){const s=planRegionSampling({sourceWidth,sourceHeight,maxEdge:1600,maxPixels:256});assert.ok(s.width*s.height<=256);assert.ok(s.width<=sourceWidth);assert.ok(s.height<=sourceHeight);}
 assert.throws(()=>planRegionSampling({sourceWidth:100,sourceHeight:100,region:{x:1,y:0,width:1e-12,height:.5}}));
 assert.throws(()=>proposePlanRegion({width:16,height:16,data:new Int8Array(16*16*4)}));
});
