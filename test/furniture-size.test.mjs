import test from 'node:test';
import assert from 'node:assert/strict';
import {furnitureDimensions,scaleForFurnitureDimension,stepFurnitureDimension,FURNITURE_SCALE_LIMITS} from '../home3d/furniture-size.mjs';

const shape=(patch={})=>({width:1.8,depth:.81,bottom:.12,top:.95,rotation:0,...patch});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} ≈ ${b}`);

test('dimensions come from live local geometry, exclude the floor offset and expose truthful proportional limits',()=>{
 const measured=shape(),before=JSON.stringify(measured),size=furnitureDimensions({shape:measured,scale:1});
 near(size.width,1.8);near(size.depth,.81);near(size.height,.83);
 assert.deepEqual(size.limits.width,{min:.54,max:3.6});
 assert.equal(size.minScale,.3);assert.equal(size.maxScale,2);assert.equal(JSON.stringify(measured),before);
 assert.deepEqual(FURNITURE_SCALE_LIMITS,{min:.3,max:2});
});

test('changing any measured dimension returns one scale and retains the original aspect ratios',()=>{
 const measured=shape();
 for(const [dimension,current] of [['width',1.8],['depth',.81],['height',.83]]){
  const next=scaleForFurnitureDimension({shape:measured,scale:1,dimension,target:current*1.25});
  near(next,1.25);
  const projected=furnitureDimensions({shape:shape({width:1.8*next,depth:.81*next,top:.12+.83*next}),scale:next});
  near(projected.width/projected.depth,1.8/.81);near(projected.height,.83*1.25);
 }
});

test('non-right-angle yaw and translated rooms do not change object-local sizing',()=>{
 for(const rotation of [0,17,37,-73,90,159.471]){
  const measured=shape({rotation,x:20,z:-30,anchor:{x:19.9,z:-30.1}});
  const size=furnitureDimensions({shape:measured,scale:1});
  near(size.width,1.8);near(size.depth,.81);
  near(scaleForFurnitureDimension({shape:measured,scale:1,dimension:'width',target:2.16}),1.2);
 }
});

test('resizing an already scaled model retains precision instead of rounding its multiplier',()=>{
 const scale=1.137,measured=shape({width:1.8*scale,depth:.81*scale,top:.12+.83*scale});
 const size=furnitureDimensions({shape:measured,scale});near(size.scale,1.137);
 const next=scaleForFurnitureDimension({shape:measured,scale,dimension:'width',target:2.34567});
 near(next,2.34567/1.8);assert.notEqual(next,Math.round(next*100)/100);
 near(scaleForFurnitureDimension({shape:measured,scale,dimension:'width',target:size.width}),scale);
});

test('ten-centimetre controls use metres rather than changing the multiplier by 0.1',()=>{
 const measured=shape(),next=stepFurnitureDimension({shape:measured,scale:1,dimension:'width',delta:.1});
 near(next,1.9/1.8);assert.notEqual(next,1.1);
 near(stepFurnitureDimension({shape:measured,scale:1,dimension:'depth',delta:-.1}),.71/.81);
 assert.throws(()=>stepFurnitureDimension({shape:measured,scale:1,dimension:'width',delta:.5}),/0.1/);
});

test('scale endpoints are accepted, nearby out-of-range requests fail, and no clamped size is falsely accepted',()=>{
 const measured=shape(),size=furnitureDimensions({shape:measured,scale:1});
 near(scaleForFurnitureDimension({shape:measured,scale:1,dimension:'width',target:size.limits.width.min}),.3);
 near(scaleForFurnitureDimension({shape:measured,scale:1,dimension:'width',target:size.limits.width.max}),2);
 assert.throws(()=>scaleForFurnitureDimension({shape:measured,scale:1,dimension:'width',target:.5399}),/范围/);
 assert.throws(()=>scaleForFurnitureDimension({shape:measured,scale:1,dimension:'width',target:3.6001}),/范围/);
 const small=shape({width:.54,depth:.243,top:.12+.249});
 assert.throws(()=>stepFurnitureDimension({shape:small,scale:.3,dimension:'width',delta:-.1}),/范围/);
});

test('invalid geometry, non-numeric form values and unsupported independent axes cannot produce a scale',()=>{
 for(const measured of [null,shape({width:0}),shape({depth:NaN}),shape({top:.1}),shape({height:Infinity})])
  assert.throws(()=>furnitureDimensions({shape:measured,scale:1}));
 for(const scale of [0,.2999,2.0001,NaN,Infinity,'1'])assert.throws(()=>furnitureDimensions({shape:shape(),scale}));
 for(const target of [0,-1,NaN,Infinity,'2'])assert.throws(()=>scaleForFurnitureDimension({shape:shape(),scale:1,dimension:'width',target}));
 assert.throws(()=>scaleForFurnitureDimension({shape:shape(),scale:1,dimension:'x',target:1}));
});

test('explicit object-local height can be used without world-coordinate extents',()=>{
 const size=furnitureDimensions({shape:{width:2,depth:1,height:.8},scale:1.5});
 near(size.height,.8);near(size.limits.height.max,.8*2/1.5);
});


test('readback normalizes only floating-point endpoint noise and keeps exact sizing available',()=>{
 const source={width:1,depth:.5,height:.4};
 for(const [ratio,endpoint] of [[(.4168*.3)/.4168,.3],[2+Number.EPSILON*2,2]]){
  const dimensions=furnitureDimensions({shape:source,scale:ratio});assert.equal(dimensions.scale,endpoint);
  assert.equal(scaleForFurnitureDimension({shape:source,scale:ratio,dimension:'width',target:1}),endpoint);
 }
 for(const ratio of [.2999,2.0001])assert.throws(()=>furnitureDimensions({shape:source,scale:ratio}),/比例/);
});
