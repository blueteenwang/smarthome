import test from 'node:test';import assert from 'node:assert/strict';
import{extractPlanWindowEvidence}from '../home3d/plan-window-evidence.mjs';import{detectPlan}from '../home3d/plan-recognition.mjs';
function image(width=240,height=200){return{width,height,data:new Uint8Array(width*height*4).fill(255)}}
function rect(im,x,y,w,h,color){for(let py=y;py<y+h;py++)for(let px=x;px<x+w;px++)im.data.set(color,(py*im.width+px)*4)}
function band(){const im=image();rect(im,30,99,180,3,[110,110,110,255]);rect(im,75,99,90,3,[140,190,235,255]);return im;}
test('local RGB transitions can preserve an antialiased colored band without mutating source bytes',()=>{
 const im=band();for(let x=75;x<165;x++)rect(im,x,99,1,3,[140+Math.floor((x-75)/4),190,235,255]);const before=im.data.slice(),r=extractPlanWindowEvidence(im);assert.equal(r.segments.length,1);assert.ok(r.stats.addedPixels>0);assert.deepEqual(im.data,before);assert.equal(r.mask.reduce((a,b)=>a+b,0),r.stats.addedPixels);
});
test('an indistinguishable same-color room fill is conservative instead of painting its whole connected component',()=>{
 const im=band();rect(im,75,102,90,55,[140,190,235,255]);const r=extractPlanWindowEvidence(im);assert.equal(r.segments.length,0);assert.equal(r.stats.addedPixels,0);
});
test('opaque grayscale and transparent color do not authorize extra wall pixels',()=>{
 for(const color of [[170,170,170,255],[140,190,235,100],[0,0,0,0]]){const im=band();rect(im,75,99,90,3,color);const r=extractPlanWindowEvidence(im);assert.equal(r.segments.length,0);assert.equal(r.stats.addedPixels,0);}
});
test('candidate evidence alone cannot disambiguate a narrow furnishing stripe across a white closed room',()=>{
 const im=image();rect(im,20,20,200,6,[110,110,110,255]);rect(im,20,174,200,6,[110,110,110,255]);rect(im,20,20,6,160,[110,110,110,255]);rect(im,214,20,6,160,[110,110,110,255]);rect(im,26,99,188,1,[140,190,235,255]);
 const original=im.data.slice(),e=extractPlanWindowEvidence(im);assert.equal(e.segments.length,1);assert.equal(e.segments[0].confidence,'candidate');
 const baseline=detectPlan({...im,widthMeters:20,profile:'structural'}),painted=im.data.slice();for(let i=0;i<e.mask.length;i++)if(e.mask[i])painted.set([0,0,0,255],i*4);
 const withEvidence=detectPlan({...im,data:painted,widthMeters:20,profile:'structural'});assert.equal(baseline.regions.length,1);assert.equal(withEvidence.regions.length,2,'a caller must preserve the original closed region rather than accepting this split');assert.deepEqual(im.data,original);
});
test('maximum raster with a broad colored component produces no segment and no unbounded candidate area',()=>{
 const im=image(1536,1536);for(let i=0;i<im.data.length;i+=4)im.data.set([140,190,235,255],i);const r=extractPlanWindowEvidence(im);assert.equal(r.segments.length,0);assert.equal(r.stats.addedPixels,0);assert.ok(r.stats.components<=1);
});
test('invalid reference scale fails before classifying or mutating image data',()=>{
 const im=band(),before=im.data.slice();for(const referenceSide of [NaN,Infinity,0,3073])assert.throws(()=>extractPlanWindowEvidence({...im,referenceSide}));assert.deepEqual(im.data,before);
});
test('colored candidates cannot erase or shrink a neutral closed space restored after doorway closing',()=>{
 for(const corridorHeight of [8,10,12]){
  const im=image();for(const [x,y,w,h]of [[20,20,200,6],[20,174,200,6],[20,20,6,160],[214,20,6,160],[20,26,200,54],[20,80+corridorHeight,200,6]])rect(im,x,y,w,h,[100,100,100,255]);
  const baseline=detectPlan({...im,widthMeters:20,profile:'structural'});assert.equal(baseline.regions.length,2);assert.equal(baseline.recoveredClosedCount,1);
  rect(im,26,80+Math.floor(corridorHeight/2),188,1,[140,190,235,255]);const before=im.data.slice(),observed=detectPlan({...im,widthMeters:20,profile:'structural'});
  assert.deepEqual(observed.regions.map(r=>({points:r.points,area:r.area})),baseline.regions.map(r=>({points:r.points,area:r.area})),`preserve ${corridorHeight}px corridor geometry, not only the candidate count`);assert.deepEqual(im.data,before);
 }
});
test('the policy envelope includes every painted pixel of an asymmetric narrow color component',()=>{
 const im=image(600,500);rect(im,160,248,280,3,[140,190,235,255]);rect(im,120,245,40,8,[100,100,100,255]);rect(im,440,245,40,8,[100,100,100,255]);
 for(let j=0;j<4;j++)rect(im,296+j,251+j,8-j*2,1,[140,190,235,255]);
 let envelope;const result=extractPlanWindowEvidence({...im,acceptSegment:candidate=>{envelope=candidate;return true;}});assert.equal(result.segments.length,1);assert.ok(Number.isFinite(envelope.halfWidth));assert.ok(envelope.halfWidth>envelope.thickness/2,'asymmetric color mass cannot shrink its own support envelope');
 for(let p=0;p<result.mask.length;p++)if(result.mask[p]){const x=p%im.width,z=Math.floor(p/im.width),normal=Math.abs((x-envelope.a.x)*-envelope.axis.z+(z-envelope.a.z)*envelope.axis.x);assert.ok(normal<=envelope.halfWidth+.5+1e-8,`pixel ${x},${z} must remain inside the main policy guard`);}
 const denied=extractPlanWindowEvidence({...im,acceptSegment:()=>false});assert.equal(denied.stats.addedPixels,0);assert.ok(denied.mask.every(v=>v===0));
});
test('even a tiny valid window cannot bypass the strict added-pixel fraction',()=>{
 const im=image(16,32);for(let y=3;y<30;y++)for(let x=7;x<10;x++)if(y<10||y>22||x===8)rect(im,x,y,1,1,y<10||y>22?[100,100,100,255]:[140,190,235,255]);
 const result=extractPlanWindowEvidence(im);assert.ok(result.stats.addedPixels<=Math.floor(im.width*im.height*.025));assert.equal(result.segments.length,0);assert.ok(result.stats.rejectedBudget>0);
});
