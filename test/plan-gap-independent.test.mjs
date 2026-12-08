import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPlan,reviewCandidates} from '../home3d/plan-recognition.mjs';

// Synthetic strokes only. Padding changes paper margins, never pixels per metre.
function drawing({padding=0,factor=1,wall=4,corridor=18,door=false,rotate=false,marks=false,offsetX=0,offsetZ=0}={}){
 const w=(320+padding*2)*factor,h=(240+padding*2)*factor,width=rotate?h:w,height=rotate?w:h;
 const data=new Uint8ClampedArray(width*height*4).fill(255);
 function rect(x,z,r,b,tone=80){for(let y=(z+padding+offsetZ)*factor;y<(b+padding+offsetZ)*factor;y++)for(let xx=(x+padding+offsetX)*factor;xx<(r+padding+offsetX)*factor;xx++){
  const px=rotate?h-1-y:xx,py=rotate?xx:y;data.set([tone,tone,tone,255],(py*width+px)*4);
 }}
 function frame(x,z,r,b){rect(x,z,r,z+wall);rect(x,b-wall,r,b);rect(x,z,x+wall,b);rect(r-wall,z,r,b);}
 frame(20,20,300,220);
 if(door){rect(158,20,158+wall,102);rect(158,116,158+wall,220);}
 else {rect(150-wall,20,150,220);rect(150+corridor,20,150+corridor+wall,220);}
 if(marks){
  // Short annotation glyphs and an interior table outline cannot partition rooms.
  for(let z=50;z<180;z+=18)for(let x=45;x<120;x+=12)rect(x,z,x+3,z+4,35);
  rect(220,70,250,72,110);rect(220,88,250,90,110);rect(220,70,222,90,110);rect(248,70,250,90,110);
 }
 return{data,width,height,widthMeters:width/(20*factor),profile:'structural'};
}
const shapes=result=>result.regions.map(region=>Number(region.area.toFixed(3))).sort((a,b)=>a-b);

test('a genuine narrow closed passage survives paper margins without losing supported adjacent rooms',()=>{
 for(const wall of [2,4,8])for(const corridor of [14,18,26,38]){
  const baseline=detectPlan(drawing({wall,corridor,padding:0}));
  for(const padding of [0,40,100,160]){
   const observed=detectPlan(drawing({wall,corridor,padding}));
   assert.equal(observed.regions.length,3,JSON.stringify({wall,corridor,padding}));
   assert.deepEqual(shapes(observed),shapes(baseline),'paper margins cannot change true room area at identical physical scale');
  }
 }
});

test('two real rooms connected through a doorway stay separate across scale, position and orientation',()=>{
 for(const factor of [1,2])for(const padding of [0,60])for(const rotate of [false,true]){
  const image=drawing({door:true,factor,padding,rotate}),before=image.data.slice();
  const observed=detectPlan(image);
  assert.equal(observed.regions.length,2,JSON.stringify({factor,padding,rotate}));
  assert.deepEqual(image.data,before,'recognition cannot rewrite the raster used for review');
 }
});

test('typography and an enclosed interior table do not become recommended rooms or erase the narrow passage',()=>{
 for(const factor of [1,2])for(const padding of [0,80]){
  const observed=detectPlan(drawing({factor,padding,corridor:26,marks:true}));
  assert.equal(observed.regions.length,3,JSON.stringify({factor,padding}));
  assert.ok(observed.regions.every(region=>region.reason==null));
 }
});

test('separate supported building wings remain separate rather than being merged by a common enclosing rectangle',()=>{
 const width=480,height=280,data=new Uint8ClampedArray(width*height*4).fill(255);
 const rect=(x,z,r,b)=>{for(let y=z;y<b;y++)for(let xx=x;xx<r;xx++)data.set([80,80,80,255],(y*width+xx)*4);};
 for(const offset of [20,270]){
  rect(offset,30,offset+180,34);rect(offset,226,offset+180,230);rect(offset,30,offset+4,230);rect(offset+176,30,offset+180,230);  rect(offset+88,30,offset+92,100);rect(offset+88,114,offset+92,230);
 }
 const result=detectPlan({data,width,height,widthMeters:24,profile:'structural'});
 assert.equal(result.regions.length,4);
 const plan={imageId:'synthetic-gap-plan',x:3,z:-4,width:24,depth:14,rotation:31},copy=structuredClone(plan);
 assert.equal(reviewCandidates(result,plan).filter(candidate=>candidate.recommended).length,4);
 assert.deepEqual(plan,copy,'room reconstruction must leave ruler, source and placement unchanged');
});


test('moving the same drawing around a fixed sheet does not remove or resize its closed narrow passage',()=>{
 const expected=shapes(detectPlan(drawing({padding:80,corridor:26})));
 for(const [offsetX,offsetZ]of [[-40,-35],[35,-30],[-30,35],[40,30]]){
  const image=drawing({padding:80,corridor:26,offsetX,offsetZ}),detected=detectPlan(image);
  assert.equal(detected.regions.length,3,JSON.stringify({offsetX,offsetZ}));
  assert.deepEqual(shapes(detected),expected);
 }
});

test('nearby isolated long-stroke frames are not recovered across actual white gaps',()=>{
 for(const wall of [1,2,4,8])for(const gap of [1,2,4,8]){
  const width=320,height=240,data=new Uint8ClampedArray(width*height*4).fill(255);
  const rect=(x,z,r,b)=>{for(let y=z;y<b;y++)for(let xx=x;xx<r;xx++)data.set([80,80,80,255],(y*width+xx)*4);};
  const frame=(x,z,r,b)=>{rect(x,z,r,z+wall);rect(x,b-wall,r,b);rect(x,z,x+wall,b);rect(r-wall,z,r,b);};
  frame(20,20,140,220);frame(140+gap,70,156+gap,130);
  const detected=detectPlan({data,width,height,widthMeters:16,profile:'structural'});
  assert.equal(detected.recoveredClosedCount,0,JSON.stringify({wall,gap})+' an intervening white pixel is not a wall joining two spaces');
 }
});
