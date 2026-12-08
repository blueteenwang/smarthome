import test from 'node:test';
import assert from 'node:assert/strict';
import {extractLocalWindowCorridors} from './helpers/plan-experiments/local-window-corridor.mjs';
import {intersectionArea} from '../home3d/room-outline-model.mjs';
const color=[140,190,235,255],wall=[100,100,100,255];
function image(width,height=width){return{width,height,data:new Uint8Array(width*height*4).fill(255)}}
function corridor({scale=1,angle=0,fill='neck',anchors=true,multicolor=false,alpha=255}={}){const im=image(Math.round(320*scale)),theta=angle*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta),cx=im.width/2,cz=im.height/2;
 for(let z=0;z<im.height;z++)for(let x=0;x<im.width;x++){const dx=(x-cx)/scale,dz=(z-cz)/scale,u=dx*c+dz*s,v=-dx*s+dz*c;let pixel;
  if(anchors&&Math.abs(u)>=55&&Math.abs(u)<=110&&Math.abs(v)<=4)pixel=wall;
  if(Math.abs(u)<55&&Math.abs(v)<=1.5)pixel=multicolor?[140+Math.round((u+55)/8),190,235,alpha]:[...color.slice(0,3),alpha];
  if(fill==='neck'&&((Math.abs(u)<=2&&v>1.5&&v<=22)||(Math.abs(u)<=35&&v>22&&v<=60)))pixel=color;
  if(fill==='whole'&&Math.abs(u)<55&&v>1.5&&v<=60)pixel=color;
  if(pixel)im.data.set(pixel,(z*im.width+x)*4);
 }
 return im;
}
function painted(r){return r.mask.reduce((a,b)=>a+(b?1:0),0)}
function assertBounded(im,r,segments=r.segments){assert.equal(r.mask.length,im.width*im.height);assert.equal(painted(r),r.stats.addedPixels);assert.ok(painted(r)<=Math.floor(im.width*im.height*.025));assert.ok(r.segments.length<=128);for(let p=0;p<r.mask.length;p++)if(r.mask[p]){const x=p%im.width,z=Math.floor(p/im.width);assert.ok(segments.some(q=>{const dx=x-q.a.x,dz=z-q.a.z,along=dx*q.axis.x+dz*q.axis.z,normal=Math.abs(dx*-q.axis.z+dz*q.axis.x),length=Math.hypot(q.b.x-q.a.x,q.b.z-q.a.z),margin=.5*(Math.abs(q.axis.x)+Math.abs(q.axis.z));return along>=-margin-1e-7&&along<=length+margin+1e-7&&normal<=q.halfWidth+margin+1e-7}),`painted pixel ${x},${z} escapes all approved envelopes`);}}
test('independent rotated and scaled narrow-neck fixtures produce bounded local candidates without painting connected floors',()=>{for(const scale of [.7,1,1.6])for(const angle of [0,27,73,121]){const im=corridor({scale,angle,multicolor:true}),before=im.data.slice(),approved=[],r=extractLocalWindowCorridors({...im,acceptSegment:q=>{approved.push(structuredClone(q));return true}});assert.ok(r.segments.length>0,`no local candidate at scale ${scale}, angle ${angle}`);assertBounded(im,r,approved);assert.ok(painted(r)<2000*scale*scale,'connected floor must not become a wall');assert.deepEqual(im.data,before);assert.ok(r.segments.every(q=>q.confidence==='candidate'));}});
test('a caller rejection authorizes no painted pixels even when local evidence is sufficient',()=>{const im=corridor(),before=im.data.slice();let calls=0;const r=extractLocalWindowCorridors({...im,acceptSegment:()=>{calls++;return false}});assert.ok(calls>0);assert.equal(r.segments.length,0);assert.equal(painted(r),0);assert.deepEqual(im.data,before)});
test('whole-edge same-color floor, missing neutral end walls, and transparent narrow bands cannot authorize bridges',()=>{for(const options of [{fill:'whole'},{anchors:false},{fill:'none',alpha:0},{fill:'none',alpha:90}]){const im=corridor(options),before=im.data.slice(),r=extractLocalWindowCorridors(im);assert.equal(r.segments.length,0,JSON.stringify(options));assert.equal(painted(r),0);assert.deepEqual(im.data,before)}});
test('a furnishing stripe through an existing closed white room remains rejectable by the original caller polygon policy',()=>{const im=corridor({fill:'none'}),closed=[{x:50,z:90},{x:270,z:90},{x:270,z:230},{x:50,z:230}],r=extractLocalWindowCorridors({...im,acceptSegment:q=>{const half=q.halfWidth+.5*(Math.abs(q.axis.x)+Math.abs(q.axis.z)),normal={x:-q.axis.z*half,z:q.axis.x*half},envelope=[{x:q.a.x+normal.x,z:q.a.z+normal.z},{x:q.b.x+normal.x,z:q.b.z+normal.z},{x:q.b.x-normal.x,z:q.b.z-normal.z},{x:q.a.x-normal.x,z:q.a.z-normal.z}];return intersectionArea(envelope,closed)<=1e-7}});assert.equal(r.segments.length,0);assert.equal(painted(r),0)});
test('broad opaque colored room fill stays empty and output budgets are strict even on small inputs',()=>{for(const size of [16,32,320]){const im=image(size);for(let p=0;p<size*size;p++)im.data.set(color,p*4);const r=extractLocalWindowCorridors(im);assert.equal(r.segments.length,0);assertBounded(im,r);assert.equal(painted(r),0)}});
test('invalid raster and reference bounds fail before pixel access without coercion',()=>{const im=corridor(),before=im.data.slice();for(const patch of [{width:15},{height:1537},{referenceSide:0},{referenceSide:NaN},{referenceSide:3073},{referenceSide:'320'},{data:new Uint8Array(4)}])assert.throws(()=>extractLocalWindowCorridors({...im,...patch}));assert.deepEqual(im.data,before)});
