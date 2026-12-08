import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../home-layout-model.js';
import { createRoomOutlineModel, intersectionArea } from '../home3d/room-outline-model.mjs';

const edit = createRoomOutlineModel({ Model });
const square = [{x:0,z:0},{x:6,z:0},{x:6,z:6},{x:0,z:6}];
function fixture(points=square, openings=[]) {
  return Model.validate({...Model.empty(), rooms:[{id:'room',name:'房间',spaceId:'ha-room',x:10,z:12,rotation:30,height:2.7,
    points,openings,decor:{kind:'none',items:[{id:'manual_table',model:'table',x:2,z:2}]}}],
    devices:[{entityId:'light.test',roomId:'room',x:2,z:2,y:1,rotation:0}]});
}
const opening = (wall,offset=.5,width=1)=>({wall,offset,width,type:'window'});
function unchangedOnThrow(layout, action) {
  const before=structuredClone(layout); assert.throws(action); assert.deepEqual(layout,before);
}

test('insert maps physical opening centers on both split walls and retains all attachment data',()=>{
  const layout=fixture(square,[opening(0,.25),opening(0,.75),opening(3)]), before=structuredClone(layout);
  const next=edit.insert(layout,'room',0);
  assert.deepEqual(next.rooms[0].points,[square[0],{x:3,z:0},...square.slice(1)]);
  assert.deepEqual(next.rooms[0].openings,[opening(0),opening(1),opening(4)]);
  assert.deepEqual({...next.rooms[0],points:before.rooms[0].points,openings:before.rooms[0].openings},before.rooms[0]);
  assert.deepEqual(next.devices,before.devices); assert.deepEqual(layout,before);
});
test('wrap insertion and both wrap removals preserve opening physical centers',()=>{
  const base=fixture(square,[opening(3,.25),opening(3,.75),opening(0)]);
  const split=edit.insert(base,'room',3);
  assert.deepEqual(split.rooms[0].openings,[opening(3),opening(4),opening(0)]);
  assert.deepEqual(edit.remove(split,'room',4),base);
  const shifted=fixture([{x:0,z:3},...square], [opening(0),opening(4)]);
  const merged=edit.remove(shifted,'room',0);
  assert.deepEqual(merged.rooms[0].points,square);
  assert.deepEqual(merged.rooms[0].openings,[opening(3,.75),opening(3,.25)]);
});
test('crossing a split, insufficient edge margin and non-collinear openings reject without moving objects',()=>{
  for(const o of [opening(0),opening(0,.4,1.1)]) {
    const layout=fixture(square,[o]); unchangedOnThrow(layout,()=>edit.insert(layout,'room',0));
  }
  const layout=fixture(square,[opening(0)]);
  unchangedOnThrow(layout,()=>edit.remove(layout,'room',1));
});
test('move remaps offset to preserve opening world positions, while exclusions and self intersection reject',()=>{
  const layout=fixture(square,[opening(0)]), next=edit.move(layout,'room',1,{x:7.5,z:0});
  assert.equal(next.rooms[0].openings[0].wall,0);
  assert.equal(next.rooms[0].openings[0].offset,.4);
  assert.deepEqual(next.devices,layout.devices); assert.deepEqual(next.rooms[0].decor,layout.rooms[0].decor);
  assert.deepEqual(Model.localToWorld(next.rooms[0],next.devices[0]),Model.localToWorld(layout.rooms[0],layout.devices[0]));
  unchangedOnThrow(layout,()=>edit.move(layout,'room',0,{x:5,z:5}));
  unchangedOnThrow(layout,()=>edit.move(layout,'room',1,{x:-1,z:5}));
  for(const action of [()=>edit.insert(layout,'room',0,0),()=>edit.insert(layout,'room',0,1),
    ()=>edit.remove(layout,'room',-1),()=>edit.move(layout,'room',4,{x:0,z:0}),
    ()=>edit.move(layout,'missing',0,{x:0,z:0})]) unchangedOnThrow(layout,action);
});
test('triangle floor and 32 vertex ceiling remain enforced',()=>{
  const triangle=fixture([{x:0,z:0},{x:6,z:0},{x:0,z:6}]);
  unchangedOnThrow(triangle,()=>edit.remove(triangle,'room',0));
  const many=fixture(Array.from({length:32},(_,i)=>({x:3+3*Math.cos(i*Math.PI/16),z:3+3*Math.sin(i*Math.PI/16)})));
  unchangedOnThrow(many,()=>edit.insert(many,'room',0));
});
test('offset rounding cannot silently relocate a door during insertion or removal',()=>{
  const rectangle=[{x:0,z:0},{x:8,z:0},{x:8,z:6},{x:0,z:6}];
  const layout=fixture(rectangle,[opening(0,.25)]);
  unchangedOnThrow(layout,()=>edit.insert(layout,'room',0,.15));
  const split=fixture([{x:0,z:0},{x:1.2,z:0},...rectangle.slice(1)], [opening(1,.118)]);
  unchangedOnThrow(split,()=>edit.remove(split,'room',1));
});
test('device, visible manual furniture and photo centers each independently prevent exclusion',()=>{
  for(const kind of ['device','manual','photo']) {
    const layout=fixture();
    layout.devices[0].x=4; layout.devices[0].z=4;
    layout.rooms[0].decor.items=[];
    if(kind==='device') {layout.devices[0].x=2;layout.devices[0].z=2;}
    if(kind==='manual') layout.rooms[0].decor.items=[{id:'manual_table',model:'table',x:2,z:2}];
    if(kind==='photo') layout.rooms[0].decor.reconstruction={items:[{kind:'coffee',name:'茶几',color:'#bbbbbb',
      x:2,z:2,y:0,width:1,depth:1,height:.5,rotation:0}]};
    unchangedOnThrow(layout,()=>edit.move(layout,'room',0,{x:3,z:3}));
  }
});
test('exact area supports concave polygons, world rotations, contact, and does not allow increased overlap',()=>{
  const concave=[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];
  assert.equal(intersectionArea(concave,[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]),7);
  assert.equal(intersectionArea(square,square.map(p=>({x:p.x+6,z:p.z}))),0);
  const layout=fixture(), other={...structuredClone(layout.rooms[0]),id:'other',spaceId:null,x:16,z:12,rotation:30,decor:{kind:'none'}};
  layout.rooms.push(other);
  unchangedOnThrow(layout,()=>edit.move(layout,'room',1,{x:10,z:0}));
  const identity=square.map(p=>Model.localToWorld(layout.rooms[0],p));
  assert.ok(Math.abs(intersectionArea(identity,identity)-36)<1e-9);
  const overlap=fixture();
  overlap.rooms.push({...structuredClone(overlap.rooms[0]),id:'neighbor',spaceId:null,x:12,z:12,decor:{kind:'none'}});
  assert.ok(edit.insert(overlap,'room',0));
  assert.ok(edit.move(overlap,'room',1,{x:5,z:0}));
});
