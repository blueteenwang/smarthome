import test from 'node:test';
import assert from 'node:assert/strict';
import HomeLayout from '../home-layout-model.js';
import {toOwlnestPlan} from '../home3d/owlnest-adapter.mjs';
import {faces,pointInPolygon,buildPlan} from '../vendor/owlnest/index.mjs';

const rectangle=(id,x=0,z=0,width=4,depth=4)=>({id,name:'示例空间 '+id,spaceId:null,x,z,rotation:0,height:2.7,color:'#445566',points:[{x:0,z:0},{x:width,z:0},{x:width,z:depth},{x:0,z:depth}],openings:[]});
const layout=rooms=>({version:1,rooms,devices:[],hiddenDevices:[],plan:null});
function checkRooms(result,expected){
  assert.equal(result.supported,true,JSON.stringify(result.warnings));
  const all=faces(result.plan);assert.equal(all.length,expected);
  for(const room of result.plan.rooms){const found=all.filter(face=>pointInPolygon(room.seed,face.poly));assert.equal(found.length,1);}
  const built=buildPlan(result.plan);assert.equal(built.children.filter(node=>node.name.startsWith('room_')).length,expected);
}
test('upstream graph renders a translated and rotated metre room without recentering saved coordinates',()=>{
  const room=rectangle('synthetic-rotated',8,-3,4,2);room.rotation=90;
  const result=toOwlnestPlan(layout([room]));checkRooms(result,1);
  assert.equal(result.plan.origin.x,0);assert.equal(result.plan.origin.y,0);
  assert.deepEqual(result.plan.nodes.map(p=>[Math.round(p.x),Math.round(p.y)]),[[8,-3],[8,1],[6,1],[6,-3]]);
  assert.equal(result.roomIds.get(room.id),room.id);
});
test('concave and clockwise polygons retain the full floor rather than a centroid outside the room',()=>{
  const room=rectangle('synthetic-l');room.points=[{x:0,z:0},{x:6,z:0},{x:6,z:1},{x:1,z:1},{x:1,z:6},{x:0,z:6}].reverse();
  const result=toOwlnestPlan(layout([room]));checkRooms(result,1);
  assert.ok(Math.abs(faces(result.plan)[0].area-11)<1e-8);
  assert.ok(result.plan.rooms[0].seed.x<=1||result.plan.rooms[0].seed.y<=1);
});
test('shared walls are deduplicated and reversed offsets map to one opening and both source rooms',()=>{
  const first=rectangle('synthetic-a'),second=rectangle('synthetic-b',4);
  first.openings=[{type:'door',wall:1,offset:.25,width:.8}];
  second.openings=[{type:'door',wall:3,offset:.75,width:.8}];
  const result=toOwlnestPlan(layout([first,second]));checkRooms(result,2);
  assert.equal(result.plan.walls.length,7);assert.equal(result.plan.openings.length,1);
  const opening=result.plan.openings[0];assert.equal(opening.offset,1);
  assert.deepEqual(result.openingSources.get(opening.id),[{roomId:first.id,index:0},{roomId:second.id,index:0}]);
  assert.equal(result.wallSources.get(opening.wall).length,2);
});
test('T junction splits a long shared wall and keeps every upstream face and opening',()=>{
  const first=rectangle('synthetic-a'),second=rectangle('synthetic-b',4,0,3,2),third=rectangle('synthetic-c',4,2,3,2);
  first.openings=[{type:'window',wall:1,offset:.25,width:.8}];
  const result=toOwlnestPlan(layout([first,second,third]));checkRooms(result,3);
  assert.equal(result.plan.walls.length,10);assert.equal(result.plan.nodes.length,8);
  assert.equal(result.plan.openings[0].offset,1);
  assert.equal(result.plan.openings[0].sill,.8);assert.equal(result.plan.openings[0].height,1.25);
  const lengths=result.plan.walls.map(wall=>{
    const a=result.plan.nodes.find(node=>node.id===wall.a),b=result.plan.nodes.find(node=>node.id===wall.b);return Math.hypot(a.x-b.x,a.y-b.y);
  });
  assert.ok(lengths.every(length=>length>0));
});
test('unrepresentable opening across a junction and conflicting shared openings request fallback',()=>{
  const first=rectangle('synthetic-a'),second=rectangle('synthetic-b',4,0,3,2),third=rectangle('synthetic-c',4,2,3,2);
  first.openings=[{type:'door',wall:1,offset:.5,width:.8}];
  const crossing=toOwlnestPlan(layout([first,second,third]));
  assert.equal(crossing.supported,false);assert.equal(crossing.warnings[0].code,'opening-crosses-junction');
  first.openings=[{type:'door',wall:1,offset:.25,width:.8}];second.openings=[{type:'window',wall:3,offset:.5,width:.8}];
  const conflict=toOwlnestPlan(layout([first,second]));assert.equal(conflict.supported,false);assert.ok(conflict.warnings.some(item=>item.code==='conflicting-shared-opening'));
});
test('overlapping or nested rooms are not silently merged by the wall graph',()=>{
  for(const second of [rectangle('synthetic-b',2,2),rectangle('synthetic-b',1,1,2,2),rectangle('synthetic-b')]){
    const result=toOwlnestPlan(layout([rectangle('synthetic-a'),second]));
    assert.equal(result.plan.rooms.length,2);assert.equal(result.supported,false);assert.ok(result.warnings.some(item=>item.code==='overlapping-rooms'&&item.blocking));
  }
});
test('projection respects explicit finishes and never writes or copies devices into upstream data',()=>{
  const first=rectangle('synthetic-a'),second=rectangle('synthetic-b',4);
  first.decor={kind:'kitchen',floor:'walnut',wallColor:'#abcdef',reconstruction:{items:[{kind:'sofa',width:2}]}};
  second.decor={kind:'bath',floor:'auto'};
  const source=layout([first,second]);source.devices=[{entityId:'light.synthetic_fixture',roomId:first.id,x:1,z:1}];
  const before=JSON.stringify(source),result=toOwlnestPlan(source,{cutawayHeight:.55});
  assert.equal(JSON.stringify(source),before);assert.equal(result.plan.rooms[0].floorMaterial,'wood');assert.equal(result.plan.rooms[0].floor,'#79604a');assert.equal(result.plan.rooms[0].wall,'#abcdef');
  assert.equal(result.plan.rooms[1].floorMaterial,'tiles');assert.ok(result.plan.walls.every(wall=>wall.height===.55));
  assert.equal(JSON.stringify(result.plan).includes('light.synthetic_fixture'),false);assert.deepEqual(result.plan.items,[]);
});
test('twelve contiguous rooms retain twelve actual upstream faces and deterministic projection',()=>{
  const rooms=Array.from({length:12},(_,i)=>rectangle('synthetic-'+i,(i%4)*4,Math.floor(i/4)*4));
  const first=toOwlnestPlan(layout(rooms)),second=toOwlnestPlan(layout(rooms));checkRooms(first,12);
  assert.deepEqual(first,second);assert.equal(first.plan.walls.length,31);
});
test('invalid and oversized inputs fail before malformed upstream geometry is created',()=>{
  const bad=rectangle('synthetic-a');bad.points=[{x:0,z:0},{x:4,z:4},{x:0,z:4},{x:4,z:0}];
  for(const source of [null,{rooms:Array(61).fill(rectangle('synthetic-a'))},layout([bad]),layout([{...rectangle('synthetic-a'),rotation:NaN}]),layout([rectangle('synthetic-a'),rectangle('synthetic-a')])]) assert.throws(()=>toOwlnestPlan(source));
  assert.throws(()=>toOwlnestPlan(layout([]),{cutawayHeight:Infinity}));
  const room=rectangle('synthetic-a');room.openings=[{wall:8,type:'door',width:1,offset:.5}];assert.throws(()=>toOwlnestPlan(layout([room])));
});

test('automatic floor finish recommendations remain separate from explicit furniture presets',()=>{
  for(const [name,kind] of [['示例厨房','kitchen'],['示例客卫','bath'],['示例露台','balcony']]){
    const room=rectangle('synthetic-auto');room.name=name;room.decor={kind:'auto',floor:'auto'};
    assert.equal(HomeLayout.roomKind(room),'none');
    assert.equal(HomeLayout.roomPurpose(room),kind);
    const result=toOwlnestPlan(layout([room]),{roomKind:HomeLayout.roomPurpose});
    assert.equal(result.plan.rooms[0].floorMaterial,'tiles');
    room.decor.floor='walnut';
    assert.equal(toOwlnestPlan(layout([room]),{roomKind:HomeLayout.roomPurpose}).plan.rooms[0].floorMaterial,'wood');
  }
  const previous=globalThis.HomeLayout;globalThis.HomeLayout=HomeLayout;
  try{const room=rectangle('synthetic-global');room.name='示例浴室';assert.equal(toOwlnestPlan(layout([room])).plan.rooms[0].floorMaterial,'tiles');}
  finally{if(previous===undefined)delete globalThis.HomeLayout;else globalThis.HomeLayout=previous;}
});

test('raised measured windows project the same sill and glass span as the native opening, with unchanged defaults',()=>{for(const [patch,sill,height]of [[{},.8,1.25],[{sill:.93,height:1.5},.93,1.5],[{sill:1},1,1.05]]){const room=rectangle('synthetic-measured-window');room.openings=[{type:'window',wall:0,offset:.5,width:2,...patch}];const source=HomeLayout.validate({...HomeLayout.empty(),...layout([room])}),before=JSON.stringify(source),result=toOwlnestPlan(source);assert.equal(result.supported,true);assert.equal(result.plan.openings.length,1);const o=result.plan.openings[0];assert.ok(Math.abs(o.sill-sill)<1e-7);assert.ok(Math.abs(o.height-height)<1e-7);assert.equal(JSON.stringify(source),before);}});
test('paired raised windows deduplicate only when both vertical measurements agree',()=>{const a=rectangle('synthetic-a'),b=rectangle('synthetic-b',0,4);a.openings=[{type:'window',wall:2,offset:.5,width:2,sill:.93,height:1.5}];b.openings=[{type:'window',wall:0,offset:.5,width:2,sill:.93,height:1.5}];const result=toOwlnestPlan(HomeLayout.validate({...HomeLayout.empty(),...layout([a,b])}));assert.equal(result.plan.openings.length,1);assert.equal(result.plan.openings[0].sill,.93);assert.equal(result.openingSources.get(result.plan.openings[0].id).length,2);});
