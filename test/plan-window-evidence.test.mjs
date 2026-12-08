import test from 'node:test';
import assert from 'node:assert/strict';
import {extractPlanWindowEvidence} from '../home3d/plan-window-evidence.mjs';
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
  const input=fixture({scale,angle}),before=input.data.slice(),result=extractPlanWindowEvidence(input);
  assert.ok(result.segments.length,JSON.stringify({scale,angle,stats:result.stats}));assert.ok(result.stats.addedPixels>0);assert.deepEqual(input.data,before);
 }
});
test('thick existing walls can support a narrow window band without becoming extra painted area',()=>{
 for(const wallWidth of [3,8,15]){const input=fixture({wallWidth}),result=extractPlanWindowEvidence(input);assert.equal(result.segments.length,1);assert.ok(result.stats.addedPixels<300);}
});
test('unanchored decoration or furniture bands do not fabricate partitions through open space',()=>{
 for(const angle of [0,30,90])assert.equal(extractPlanWindowEvidence(fixture({angle,anchors:false})).segments.length,0);
});
test('colored room fill, floor texture and short typography never become a wall',()=>{
 const input=fixture({anchors:false});input.data.fill(255);
 for(let y=20;y<120;y++)for(let x=20;x<150;x++)input.data.set([140,190,235,255],(y*input.width+x)*4);
 const result=extractPlanWindowEvidence(input);assert.equal(result.segments.length,0);assert.equal(result.stats.addedPixels,0);
});
test('invalid or excessive input rejects before allocating or altering source pixels',()=>{
 assert.throws(()=>extractPlanWindowEvidence({width:2000,height:20,data:new Uint8Array(1)}));
});
test('short colored glyphs and bounded furniture upholstery retain open-space topology',()=>{
 const input=fixture({anchors:false});input.data.fill(255);
 const rect=(x0,y0,w,h,rgb)=>{for(let y=y0;y<y0+h;y++)for(let x=x0;x<x0+w;x++)input.data.set([...rgb,255],(y*input.width+x)*4);};
 for(let x=12;x<140;x+=14){rect(x,15,3,8,[80,140,210]);rect(x,23,7,2,[80,140,210]);}
 rect(40,70,60,18,[80,140,210]);rect(40,70,60,2,[50,50,50]);rect(40,86,60,2,[50,50,50]);
 rect(120,55,45,65,[220,150,70]);
 const result=extractPlanWindowEvidence(input);assert.equal(result.segments.length,0);assert.equal(result.stats.addedPixels,0);
});
test('a window joined to differently colored flooring remains a thin candidate rather than merging the floor into a wall',()=>{
 const input=fixture();
 for(let y=input.height/2+1;y<input.height/2+35;y++)for(let x=input.width/2-21;x<input.width/2+22;x++)input.data.set([245,225,130,255],(y*input.width+x)*4);
 const result=extractPlanWindowEvidence(input);assert.equal(result.segments.length,1);assert.ok(result.stats.addedPixels<200);
 for(let y=input.height/2+5;y<input.height/2+30;y++)assert.equal(result.mask[y*input.width+input.width/2],0);
});
test('window evidence is based on shape and wall support rather than a hardcoded blue hue',()=>{
 for(const rgb of [[100,190,140],[215,130,180],[210,160,90]]){
  const input=fixture();for(let p=0;p<input.data.length;p+=4)if(input.data[p]===140&&input.data[p+1]===190&&input.data[p+2]===235)input.data.set([...rgb,255],p);
  assert.equal(extractPlanWindowEvidence(input).segments.length,1,JSON.stringify(rgb));
 }
});
test('transparent colored pixels do not claim wall authority',()=>{
 const input=fixture();for(let p=0;p<input.data.length;p+=4)input.data[p+3]=0;
 assert.equal(extractPlanWindowEvidence(input).segments.length,0);
});
test('bounded candidate area rejects dense repeated bands instead of painting large image regions',()=>{
 const width=256,height=256,data=new Uint8Array(width*height*4).fill(255);
 for(let cy=12;cy<244;cy+=12)for(let x=20;x<235;x++)for(let y=cy-1;y<=cy+1;y++)data.set(x<80||x>170?[100,100,100,255]:[140,190,235,255],(y*width+x)*4);
 const result=extractPlanWindowEvidence({data,width,height});assert.ok(result.stats.rejectedBudget>0);assert.ok(result.stats.addedPixels<=width*height*.025);assert.equal(result.mask.reduce((a,b)=>a+b,0),result.stats.addedPixels);
});
test('a caller can reject a candidate before any mask or budget change without modifying source pixels',()=>{
 const input=fixture(),before=input.data.slice(),seen=[];
 const result=extractPlanWindowEvidence({...input,acceptSegment:segment=>{seen.push(segment);return false;}});
 assert.equal(seen.length,1);assert.ok(seen[0].a&&seen[0].b&&seen[0].center&&seen[0].axis);assert.ok(seen[0].length>0&&seen[0].thickness>0);
 assert.equal(result.segments.length,0);assert.equal(result.stats.addedPixels,0);assert.equal(result.stats.rejectedBudget,0);assert.equal(result.stats.rejectedPolicy,1);assert.equal(result.mask.some(Boolean),false);assert.deepEqual(input.data,before);
});
test('omitting the predicate retains the same result as explicit acceptance',()=>{
 const input=fixture();const ordinary=extractPlanWindowEvidence(input),accepted=extractPlanWindowEvidence({...input,acceptSegment:()=>true});assert.deepEqual(accepted,ordinary);
 assert.throws(()=>extractPlanWindowEvidence({...input,acceptSegment:false}),/过滤器/);
});
test('the candidate mask budget remains at most 2.5 percent even on small supported inputs',()=>{
 const width=32,height=16,data=new Uint8Array(width*height*4).fill(255);
 for(let y=7;y<=9;y++)for(let x=0;x<width;x++){if(x<8||x>23)data.set([100,100,100,255],(y*width+x)*4);else if(y===8)data.set([140,190,235,255],(y*width+x)*4);}
 const result=extractPlanWindowEvidence({data,width,height});assert.ok(result.stats.rejectedBudget>0);assert.ok(result.stats.addedPixels<=Math.floor(width*height*.025));assert.ok(result.mask.reduce((sum,pixel)=>sum+pixel,0)<=Math.floor(width*height*.025));
});
test('asymmetric colored wedges expose their actual perpendicular envelope before caller filtering',()=>{
 const width=600,height=500,data=new Uint8Array(width*height*4).fill(255);
 const paint=(x0,y0,x1,y1,rgb)=>{for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)data.set([...rgb,255],(y*width+x)*4);};
 paint(160,250,439,252,[140,190,235]);paint(435,253,438,256,[140,190,235]);
 paint(80,248,159,254,[105,105,105]);paint(440,248,520,254,[105,105,105]);
 let inspected;const result=extractPlanWindowEvidence({data,width,height,acceptSegment:segment=>{inspected=segment;return true;}});
 assert.equal(result.segments.length,1);const segment=result.segments[0];assert.equal(inspected.halfWidth,segment.halfWidth);
 let maximum=0;
 for(let i=0;i<result.mask.length;i++)if(result.mask[i]){
  const dx=i%width-segment.center.x,dz=((i/width)|0)-segment.center.z;
  maximum=Math.max(maximum,Math.abs(-segment.axis.z*dx+segment.axis.x*dz));
 }
 assert.ok(maximum>segment.thickness/2+.5,'the wedge must reproduce the symmetric-width underestimation');
 const rounding=.5*(Math.abs(segment.axis.x)+Math.abs(segment.axis.z));
 assert.ok(maximum<=segment.halfWidth+rounding+1e-8,JSON.stringify({maximum,halfWidth:segment.halfWidth,rounding}));
});
