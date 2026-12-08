import test from 'node:test';import assert from 'node:assert/strict';import Model from '../home-layout-model.js';
import {createRoomOutlineModel,intersectionArea} from '../home3d/room-outline-model.mjs';
const edit=createRoomOutlineModel({Model}),rect=(w=8,h=6)=>[{x:0,z:0},{x:w,z:0},{x:w,z:h},{x:0,z:h}],room=(patch={})=>({id:'synthetic-room',name:'Synthetic room',spaceId:'synthetic-ha-area',x:13,z:-7,rotation:37,height:2.7,color:'#40586b',points:rect(),openings:[],...patch});
const layout=(r=room(),extra={})=>Model.validate({...Model.empty(),name:'Synthetic home',revision:7,rooms:[r],...extra});
function centers(r){return r.openings.map(o=>{const a=r.points[o.wall],b=r.points[(o.wall+1)%r.points.length];return Model.localToWorld(r,{x:a.x+(b.x-a.x)*o.offset,z:a.z+(b.z-a.z)*o.offset})})}
function unchangedFailure(input,fn){const before=structuredClone(input);assert.throws(fn);assert.deepEqual(input,before)}
function sameCenters(a,b){assert.equal(a.length,b.length);a.forEach((p,i)=>assert.ok(Math.hypot(p.x-b[i].x,p.z-b[i].z)<=1e-7))}
test('wrap-edge insertion preserves each original door/window physical position, order and all supported attachment data',()=>{
 const r=room({openings:[{type:'door',wall:3,offset:.25,width:1},{type:'window',wall:0,offset:.5,width:1}],decor:{kind:'none',floor:'auto',wallColor:'#123456',floorColor:'#654321',items:[{id:'synthetic_sofa',name:'Synthetic sofa',x:1,z:1,rotation:17,color:'#998877'}]}}),base=layout(r,{devices:[{entityId:'light.synthetic_outline',roomId:r.id,x:2,z:2,y:2,rotation:11,appearance:{model:'auto',color:'#abcdef'}}]}),saved=structuredClone(base),next=edit.insert(base,r.id,3,.5),actual=next.rooms[0];
 assert.deepEqual(base,saved);assert.equal(actual.points.length,5);sameCenters(centers(base.rooms[0]),centers(actual));assert.deepEqual(actual.openings.map(o=>o.type),['door','window']);assert.deepEqual(next.devices,base.devices);assert.deepEqual(actual.decor,base.rooms[0].decor);for(const key of ['id','name','spaceId','x','z','rotation','height','color'])assert.deepEqual(actual[key],base.rooms[0][key]);
});
test('splitting through a door or near its end clearance, and quantized physical displacement, are rejected unchanged',()=>{
 const base=layout(room({openings:[{type:'door',wall:0,offset:.25,width:1}]}));for(const t of [.25,1.45/8,.15])unchangedFailure(base,()=>edit.insert(base,'synthetic-room',0,t));
});
test('deleting a wrap collinear vertex keeps opening direction and original array order',()=>{
 const r=room({points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:-4,z:4},{x:-4,z:0}],openings:[{type:'window',wall:0,offset:.5,width:1},{type:'door',wall:4,offset:.5,width:1}]}),base=layout(r),next=edit.remove(base,r.id,0);sameCenters(centers(base.rooms[0]),centers(next.rooms[0]));assert.deepEqual(next.rooms[0].openings.map(o=>o.type),['window','door']);assert.deepEqual(next.rooms[0].openings.map(o=>o.wall),[3,3]);
});
test('deleting noncollinear door corners refuses movement while unaffected walls remap indices',()=>{
 const base=layout(room({openings:[{type:'door',wall:0,offset:.25,width:1}]}));unchangedFailure(base,()=>edit.remove(base,'synthetic-room',1));unchangedFailure(base,()=>edit.remove(base,'synthetic-room',0));
 const other=layout(room({openings:[{type:'window',wall:2,offset:.5,width:1}]})),next=edit.remove(other,'synthetic-room',1);sameCenters(centers(other.rooms[0]),centers(next.rooms[0]));assert.equal(next.rooms[0].openings[0].wall,1);
});
test('moving vertices preserves physical opening centers and refuses invalid geometry or attachment centers',()=>{
 const base=layout(room({openings:[{type:'door',wall:0,offset:.25,width:1}]})),next=edit.move(base,'synthetic-room',1,{x:10,z:0});assert.equal(next.rooms[0].openings[0].wall,0);assert.equal(next.rooms[0].openings[0].offset,.2);
 for(const p of [{x:0,z:0},{x:0,z:6},{x:NaN,z:1},{x:.8,z:0}])unchangedFailure(base,()=>edit.move(base,'synthetic-room',1,p));
 const occupied=layout(room({x:0,z:0,rotation:0}),{devices:[{entityId:'light.synthetic_outline',roomId:'synthetic-room',x:7,z:1,y:2,rotation:0}]});unchangedFailure(occupied,()=>edit.move(occupied,'synthetic-room',1,{x:1,z:0}));assert.equal(occupied.devices[0].x,7);
 const decorated=layout(room({decor:{kind:'none',items:[{id:'synthetic_item',name:'Synthetic furniture',x:7,z:1}]}}));unchangedFailure(decorated,()=>edit.move(decorated,'synthetic-room',1,{x:1,z:0}));assert.equal(decorated.rooms[0].decor.items[0].hidden,false);
});
test('three-vertex and thirty-two-vertex limits fail without changing data',()=>{
 const triangle=layout(room({points:[{x:0,z:0},{x:4,z:0},{x:0,z:4}]}));unchangedFailure(triangle,()=>edit.remove(triangle,'synthetic-room',0));const points=Array.from({length:32},(_,i)=>({x:10*Math.cos(i*Math.PI/16),z:10*Math.sin(i*Math.PI/16)})),full=layout(room({points}));unchangedFailure(full,()=>edit.insert(full,'synthetic-room',31));
});
test('concave intersection area is geometric rather than center or vertex sampling',()=>{
 const a=[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}],b=[{x:.5,z:.5},{x:3.5,z:.5},{x:3.5,z:3.5},{x:.5,z:3.5}];assert.equal(intersectionArea(a,b),2.75);const transform=p=>Model.localToWorld({x:7,z:-3,rotation:37},p);assert.ok(Math.abs(intersectionArea(a.map(transform),b.map(transform))-2.75)<1e-9);assert.equal(intersectionArea(rect(4,4),rect(4,4).map(p=>({x:p.x+4,z:p.z}))),0);
});
test('existing neighbor overlap may be reduced but no edit may increase it',()=>{
 const main=room({x:0,z:0,rotation:0,points:rect(4,4)}),neighbor=room({id:'synthetic-neighbor',name:'Synthetic neighbor',spaceId:null,x:3,z:1,rotation:0,points:rect(2,2)}),base=layout(main,{rooms:[main,neighbor]});unchangedFailure(base,()=>edit.move(base,main.id,1,{x:5,z:0}));const shrunk=edit.move(base,main.id,2,{x:3,z:4});assert.equal(shrunk.rooms.length,2);assert.deepEqual(shrunk.rooms[1],base.rooms[1]);
});
