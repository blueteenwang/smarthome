const test=require('node:test'),assert=require('node:assert/strict'),Model=require('../device-model');
const rooms=[{id:'synthetic-area-a',name:'起居室'},{id:'synthetic-area-b',name:'起居室'},{id:'synthetic-study',name:'书房'}];
test('room identity uses exact IDs before labels and never redirects an unknown or conflicting source by name',()=>{
 assert.equal(Model.roomId({space:{id:'synthetic-area-b',name:'起居室'}},rooms),'synthetic-area-b');
 assert.equal(Model.roomId({space:{id:'synthetic-missing',name:'起居室'}},rooms),'other');
 assert.equal(Model.roomId({space:{id:'synthetic-area-a',registryId:'synthetic-area-b',name:'起居室'}},rooms),'other');
 assert.equal(Model.roomId({attributes:{area_id:'synthetic-area-b',area_name:'起居室'}},rooms),'synthetic-area-b');
 assert.equal(Model.roomId({attributes:{area_id:'synthetic-missing',area_name:'书房'}},rooms),'other');
});
test('legacy explicit area labels require a unique room; accessory names never manufacture an assignment',()=>{
 assert.equal(Model.roomId({attributes:{area_name:'书房'}},rooms),'synthetic-study');
 assert.equal(Model.roomId({attributes:{area_name:'起居室'}},rooms),'other');
 assert.equal(Model.roomId({space:{name:'书房'}},rooms),'synthetic-study');
 assert.equal(Model.roomId({attributes:{friendly_name:'书房灯'}},rooms),'other');
});

test('explicit HA source bindings map to local spaces without relying on labels',()=>{
 const bound=[{id:'synthetic-local',name:'书房',sources:[{id:'synthetic-ha-area',spaceId:'synthetic-local',available:true}]}];
 assert.equal(Model.roomId({space:{registryId:'synthetic-ha-area',name:'另一个名称'}},bound),'synthetic-local');
 assert.equal(Model.roomId({attributes:{area_id:'synthetic-ha-area'}},bound),'synthetic-local');
 assert.equal(Model.roomId({space:{registryId:'synthetic-ha-area'}},[{...bound[0],sources:[{id:'synthetic-ha-area',available:false}]}]),'other');
 assert.equal(Model.roomId({space:{registryId:'synthetic-ha-area'}},[...bound,{id:'synthetic-conflict',sources:[{id:'synthetic-ha-area'}]}]),'other');
});

test('cover controls and physical views agree on unknown, invalid and moving HA positions',()=>{
 const cover=(state,position,extra={})=>({entity_id:'cover.synthetic_state',state,attributes:{current_position:position,supported_features:15},...extra});
 for(const value of [-1,101,null,'50',NaN])assert.equal(Model.describe(cover('open',value)).position,null);
 for(const state of ['unknown','unavailable']){const view=Model.describe(cover(state,50));assert.equal(view.position,null);assert.equal(view.ranges.find(r=>r.key==='position').value,null);assert.doesNotMatch(view.value,/50/);}
 assert.equal(Model.describe(cover('open',50,{stateObservation:{status:'stale'}})).position,null);
 assert.equal(Model.describe(cover('closing',50)).value,'正在合拢');
 assert.equal(Model.describe(cover('closing',50)).positionLabel,'最近回报开度：50%');
});
