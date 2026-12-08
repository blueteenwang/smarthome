import test from 'node:test';
import assert from 'node:assert/strict';
import {extractPlanWallEvidence} from './helpers/plan-experiments/plan-wall-evidence.mjs';
function fixture({scale=1,angle=0,anchors=true,wallWidth=3}={}){
 const width=192*scale,height=160*scale,data=new Uint8Array(width*height*4).fill(255),a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const dx=x-width/2,dy=y-height/2,u=(dx*c+dy*s)/scale,v=(-dx*s+dy*c)/scale;
  let color=null;
  if(Math.abs(u)<=22&&Math.abs(v)<=.8)color=[140,190,235];
  else if(anchors&&Math.abs(u)>22&&Math.abs(u)<=44&&Math.abs(v)<=wallWidth/2)color=[110,110,110];
  if(color)data.set([...color,255],(y*width+x)*4);
 }
 return{data,width,height};
}
test('only thin color bands with collinear neutral wall support contribute candidate pixels at multiple scales and angles',()=>{
 for(const scale of [1,2,3])for(const angle of [0,30,45,90,135]){
  const input=fixture({scale,angle}),before=input.data.slice(),result=extractPlanWallEvidence(input);
  assert.ok(result.segments.length,JSON.stringify({scale,angle,stats:result.stats}));assert.ok(result.stats.addedPixels>0);assert.deepEqual(input.data,before);
 }
});
test('thick existing walls can support a narrow window band without becoming extra painted area',()=>{
 for(const wallWidth of [3,8,15]){const input=fixture({wallWidth}),result=extractPlanWallEvidence(input);assert.equal(result.segments.length,1);assert.ok(result.stats.addedPixels<300);}
});
test('unanchored decoration or furniture bands do not fabricate partitions through open space',()=>{
 for(const angle of [0,30,90])assert.equal(extractPlanWallEvidence(fixture({angle,anchors:false})).segments.length,0);
});
test('colored room fill, floor texture and short typography never become a wall',()=>{
 const input=fixture({anchors:false});input.data.fill(255);
 for(let y=20;y<120;y++)for(let x=20;x<150;x++)input.data.set([140,190,235,255],(y*input.width+x)*4);
 const result=extractPlanWallEvidence(input);assert.equal(result.segments.length,0);assert.equal(result.stats.addedPixels,0);
});
test('invalid or excessive input rejects before allocating or altering source pixels',()=>{
 assert.throws(()=>extractPlanWallEvidence({width:2000,height:20,data:new Uint8Array(1)}));
});
test('short colored glyphs and bounded furniture upholstery retain open-space topology',()=>{
 const input=fixture({anchors:false});input.data.fill(255);
 const rect=(x0,y0,w,h,rgb)=>{for(let y=y0;y<y0+h;y++)for(let x=x0;x<x0+w;x++)input.data.set([...rgb,255],(y*input.width+x)*4);};
 for(let x=12;x<140;x+=14){rect(x,15,3,8,[80,140,210]);rect(x,23,7,2,[80,140,210]);}
 rect(40,70,60,18,[80,140,210]);rect(40,70,60,2,[50,50,50]);rect(40,86,60,2,[50,50,50]);
 rect(120,55,45,65,[220,150,70]);
 const result=extractPlanWallEvidence(input);assert.equal(result.segments.length,0);assert.equal(result.stats.addedPixels,0);
});
