import test from 'node:test';import assert from 'node:assert/strict';
import {adjacentRooms,floorMap} from '../home3d/space-navigation.mjs';
const room=(id,x,z,rotation=0)=>({id,name:id,x,z,rotation,points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}],openings:[]});
test('space navigation follows shared boundaries and door evidence, not center proximity or diagonal corners',()=>{
 const a=room('living',0,0),b=room('balcony',0,3.2),corner=room('corner',4,3),far=room('far',20,20);a.openings=[{wall:2,type:'door',offset:.5,width:1}];
 const neighbors=adjacentRooms({rooms:[a,b,corner,far]},'living');assert.deepEqual(neighbors.map(v=>v.id),['balcony']);assert.equal(neighbors[0].via,'door');assert.equal(adjacentRooms({rooms:[a,b]},'balcony')[0].via,'door');
 a.openings=[];assert.equal(adjacentRooms({rooms:[a,b]},'living')[0].via,'boundary');assert.equal(adjacentRooms({rooms:[a]},'unknown').length,0);
});
test('room navigation projects rotated geometry into a common whole-home coordinate system',()=>{
 const a=room('living',0,0),b=room('study',4.2,0,90);assert.equal(adjacentRooms({rooms:[a,b]},'living')[0].id,'study');const map=floorMap({rooms:[b]});assert.ok(Math.abs(map[0].points[1].z-4)<.001);
});

test('paired open passages and sliding doors are traversable links without device commands',()=>{for(const type of ['passage','sliding']){const a=room('synthetic-a',0,0),b=room('synthetic-b',0,3.2);a.openings=[{wall:2,type,offset:.5,width:2}];assert.equal(adjacentRooms({rooms:[a,b]},a.id)[0].via,'door');assert.equal(adjacentRooms({rooms:[a,b]},b.id)[0].via,'door');}});
