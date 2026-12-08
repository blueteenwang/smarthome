import test from 'node:test';
import assert from 'node:assert/strict';
import {homeOccupancyLabel} from '../home3d/household-context.mjs';
const now=100000;
const room=(id,spaceId,phase='presence-active')=>({id,name:'示例'+id,spaceId,occupancy:{value:'occupied',confidence:1,phase,freshness:'fresh',observedAt:now}});
test('home summary counts fresh spaces without inventing identity or counting duplicate HA areas twice',()=>{
  const rooms=[room('a','synthetic-a'),room('b','synthetic-a'),room('c','synthetic-c','motion-active')];
  const state={rooms},layout={rooms};
  assert.equal(homeOccupancyLabel(layout,layout,state,{now}),'示例a · 有人；示例c · 检测到移动');
  assert.equal(homeOccupancyLabel(layout,layout,state,{now:now+60001}),'');
  assert.equal(homeOccupancyLabel(layout,layout,state,{now,stale:true}),'');
});
test('uncommitted re-association and same-name rooms cannot borrow another room evidence',()=>{
  const a=room('a','synthetic-a'),b=room('b','synthetic-b');
  assert.equal(homeOccupancyLabel({rooms:[{...a,spaceId:'synthetic-changed'}]},{rooms:[a]},{rooms:[a,b]},{now}),'');
  assert.equal(homeOccupancyLabel({rooms:[a]},{rooms:[a]},{rooms:[b]},{now}),'');
});
test('held and conflicting evidence remains distinguishable from confirmed occupancy',()=>{
  const rooms=[room('a','synthetic-a','motion-held'),{...room('b','synthetic-b'),occupancy:{...room('b','synthetic-b').occupancy,phase:'conflict',reason:'conflict'}}];
  assert.equal(homeOccupancyLabel({rooms},{rooms},{rooms},{now}),'示例b · 证据冲突；示例a · 可能仍有人');
});

test('home summary shows at most two named spaces and counts the rest without inventing absence',()=>{
 const rooms=[room('a','synthetic-a'),room('b','synthetic-b'),room('c','synthetic-c','absence-pending'),room('d','synthetic-d','motion-active')];
 assert.equal(homeOccupancyLabel({rooms},{rooms},{rooms},{now}),'示例a · 有人；示例b · 有人；另 2 处');
 const pending=[room('c','synthetic-c','absence-pending')];assert.equal(homeOccupancyLabel({rooms:pending},{rooms:pending},{rooms:pending},{now}),'示例c · 等待离开确认');
});
