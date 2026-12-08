import test from 'node:test';
import assert from 'node:assert/strict';
import G from '../home-layout-model.js';
import {addLayoutOpening,removeLayoutOpening,duplicatedOpeningSources} from '../home3d/opening-model.mjs';
const room=(id,z=0)=>({id,name:'演示空间',spaceId:null,x:0,z,rotation:0,height:2.7,points:[{x:0,z:0},{x:6,z:0},{x:6,z:4},{x:0,z:4}],openings:[]});
const fixture=(near=false)=>G.validate({...G.empty(),rooms:[room('synthetic_kitchen'),room('synthetic_living',near?4.18:4)]});

test('optional sliding panel counts validate and round trip without changing missing legacy values',()=>{
 for(const panels of [undefined,2,4]){
  const source=fixture();source.rooms[0].openings=[{wall:0,type:'sliding',offset:.5,width:3.6,...(panels!==undefined?{panels}:{})}];
  const result=G.validate(source),opening=result.rooms[0].openings[0];assert.deepEqual(opening,source.rooms[0].openings[0]);
  assert.equal(Object.hasOwn(opening,'panels'),panels!==undefined);
  assert.deepEqual(G.validate(G.exportLegacyAppearance(result)),result);assert.deepEqual(G.validate(JSON.parse(JSON.stringify(result))),result);
 }
 for(const panels of [null,0,1,3,6,'2',NaN]){const source=fixture();source.rooms[0].openings=[{wall:0,type:'sliding',offset:.5,width:2,panels}];assert.throws(()=>G.validate(source),/扇数/);}
 for(const type of ['door','window','glazing','passage']){const source=fixture();source.rooms[0].openings=[{wall:0,type,offset:.5,width:2,panels:2}];assert.throws(()=>G.validate(source),/扇数/);}
});

test('explicit panel count follows shared mirrored and near-wall projections and removal from either side',()=>{
 for(const panels of [undefined,2,4])for(const near of [false,true]){
  const source=fixture(near),before=JSON.stringify(source),input={type:'sliding',wall:2,offset:.5,width:3.6,...(panels!==undefined?{panels}:{})};
  const options=near?{neighborRoomId:'synthetic_living',tolerance:.25}:{};
  const next=addLayoutOpening(source,'synthetic_kitchen',input,options);
  for(const r of next.rooms){assert.equal(r.openings.length,1);assert.equal(r.openings[0].panels,panels);assert.equal(Object.hasOwn(r.openings[0],'panels'),panels!==undefined);}
  if(near)assert.equal(duplicatedOpeningSources(next).size,1);
  for(const r of next.rooms)assert.ok(removeLayoutOpening(next,r.id,0).rooms.every(r=>r.openings.length===0));
  assert.equal(JSON.stringify(source),before);assert.deepEqual(next.devices,source.devices);
 }
 assert.throws(()=>addLayoutOpening(fixture(),'synthetic_kitchen',{type:'sliding',wall:2,offset:.5,width:2,panels:3}),/扇数/);
 assert.throws(()=>addLayoutOpening(fixture(),'synthetic_kitchen',{type:'window',wall:2,offset:.5,width:2,panels:2}),/扇数/);
});
