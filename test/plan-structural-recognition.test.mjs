import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPlan} from '../home3d/plan-recognition.mjs';
function fixture(factor=1,rotated=false,tone=190,gap=10){
  const w=320,h=240,width=(rotated?h:w)*factor,height=(rotated?w:h)*factor;
  const data=new Uint8ClampedArray(width*height*4).fill(255);
  function mark(x,y,color){for(let j=0;j<factor;j++)for(let i=0;i<factor;i++){
    const xx=(rotated?h-1-y:x)*factor+i,yy=(rotated?x:y)*factor+j,p=(yy*width+xx)*4;
    [data[p],data[p+1],data[p+2]]=Array.isArray(color)?color:[color,color,color];
  }}
  function rect(x,y,r,b,color){for(let yy=y;yy<b;yy++)for(let xx=x;xx<r;xx++)mark(xx,yy,color);}
  rect(20,20,300,220,[211,158,107]); // Colored flooring is not a wall.
  for(const box of [[20,20,300,25],[20,215,300,220],[20,20,25,220],[295,20,300,220],[158,20,163,108-gap/2],[158,108+gap/2,163,220]])rect(...box,tone);
  // Repeated small glyph strokes and furniture fragments inside both rooms.
  for(const offset of [0,140])for(let y=45;y<180;y+=12)for(let x=45;x<115;x+=9)rect(x+offset,y,x+offset+4,y+4,40);
  return {data,width,height,widthMeters:16,profile:'structural'};
}
test('structural profile recovers light walls while excluding short ink and colored floors',()=>{
  const image=fixture();assert.equal(detectPlan({...image,profile:'standard'}).regions.length,0);
  const result=detectPlan(image);assert.equal(result.regions.length,2);
  assert.ok(result.regions.every(r=>r.area>10));
});
test('changing metre calibration does not alter structural image segmentation',()=>{
  const image=fixture(),expected=detectPlan(image).regions.map(r=>r.points);
  for(const widthMeters of [4,8,24,48,100])assert.deepEqual(detectPlan({...image,widthMeters}).regions.map(r=>r.points),expected);
});
test('structural filtering retains room counts across image scaling, orientation and neutral wall tones',()=>{
  for(const factor of [1,2,3])for(const rotated of [false,true])for(const tone of [90,150,190]){
    assert.equal(detectPlan(fixture(factor,rotated,tone)).regions.length,2,JSON.stringify({factor,rotated,tone}));
  }
});
test('blank and short scattered marks never become structural rooms',()=>{
  const image=fixture();image.data.fill(255);assert.equal(detectPlan(image).regions.length,0);
  for(let y=40;y<200;y+=12)for(let x=40;x<280;x+=12)for(let j=0;j<3;j++)for(let i=0;i<3;i++){
    const p=((y+j)*image.width+x+i)*4;image.data[p]=image.data[p+1]=image.data[p+2]=50;
  }
  assert.equal(detectPlan(image).regions.length,0);
});

test('default segmentation closes ordinary doorway gaps independently of calibration and image resolution',()=>{
  for(const factor of [1,2,3])for(const gap of [10,14,16])for(const widthMeters of [4,16,48]){
    const {profile,...image}=fixture(factor,false,150,gap);
    const result=detectPlan({...image,widthMeters});
    assert.equal(result.regions.length,2,JSON.stringify({factor,gap,widthMeters}));
  }
});
