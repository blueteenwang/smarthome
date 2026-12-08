const test = require('node:test');
const assert = require('node:assert/strict');
const {projectHouseholdContext} = require('../lib/household-context');

const NOW = 200000;
function fixture() {
  return {
    now:NOW,
    layout:{rooms:[
      {id:'synthetic-room-a',name:'示例起居室',spaceId:'synthetic-area-a',x:1,z:2,height:2.7,rotation:15,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[{type:'door',wall:0,offset:.5,width:.9}]},
      {id:'synthetic-room-b',name:'示例书房',spaceId:'synthetic-area-b',points:[{x:5,z:0},{x:8,z:0},{x:8,z:4},{x:5,z:4}]}
    ],devices:[{entityId:'light.synthetic_a',roomId:'synthetic-room-a',x:1,y:2,z:1,inferredPosition:true}],hiddenDevices:[]},
    catalog:{updatedAt:NOW,devices:[
      {entity_id:'light.synthetic_a',state:'on',attributes:{friendly_name:'示例主灯'},space:{id:'synthetic-area-a',provenance:'ha-area'}},
      {entity_id:'cover.synthetic_b',state:'open',attributes:{friendly_name:'示例窗帘'},space:{id:'synthetic-area-b',provenance:'ha-area'}}
    ]},
    household:{devices:{
      'light.synthetic_a':{entityId:'light.synthetic_a',name:'示例主灯',state:{value:'on',updatedAt:NOW-1000},updatedAt:NOW-1000,attributes:{brightness:128,access_token:'synthetic-do-not-project',entity_picture:'https://example.invalid/private'},available:true},
      'cover.synthetic_b':{state:{value:'open',updatedAt:NOW-2000},attributes:{current_position:70},available:true}
    },spaces:{'synthetic-area-a':{occupancy:{value:'occupied',kind:'inference',updatedAt:NOW-1000,expiresAt:NOW+5000,confidence:.85,sources:[{adapter:'ha',eventId:'synthetic-presence'}]},environment:{temperature:{value:25,updatedAt:NOW-1000,unit:'°C',sources:[{adapter:'ha'}]}}}},people:{},activities:{}},
    events:[],realtime:{connected:true,authenticated:true}
  };
}
test('one projection ties saved geometry, canonical spaces, fresh facts and existing positions without mutation',()=>{
  const input=fixture(),before=JSON.stringify(input),context=projectHouseholdContext(input),room=context.rooms[0];
  assert.equal(JSON.stringify(input),before);assert.equal(context.version,1);assert.equal(room.spaceId,'synthetic-area-a');
  assert.deepEqual(room.geometry.points,input.layout.rooms[0].points);assert.notEqual(room.geometry.points,input.layout.rooms[0].points);
  assert.equal(room.geometry.openings[0].type,'door');assert.equal(room.geometry.certainty,'estimated');
  assert.equal(room.devices[0].state,'on');assert.equal(room.devices[0].position.provenance,'inferred');assert.equal(room.occupancy.value,'occupied');assert.equal(room.occupancy.label,'检测到持续存在');assert.equal(room.environment.temperature.value,25);
  assert.equal(context.rooms[1].devices[0].position,null);assert.equal(context.coverage.positionedDevices,1);
  const text=JSON.stringify(context);assert.doesNotMatch(text,/synthetic-do-not-project|entity_picture|access_token/);
});
test('catalog state, HA timestamps and a new catalog fetch never make old device evidence fresh',()=>{
  const input=fixture();input.household.devices['light.synthetic_a'].state.updatedAt=NOW-61000;input.household.devices['light.synthetic_a'].last_updated=new Date(NOW).toISOString();input.catalog.updatedAt=NOW;
  const device=projectHouseholdContext(input).devices.find(row=>row.entityId==='light.synthetic_a');assert.equal(device.state,'unknown');assert.equal(device.freshness,'stale');assert.deepEqual(device.attributes,{});
  delete input.household.devices['light.synthetic_a'];const missing=projectHouseholdContext(input).devices.find(row=>row.entityId==='light.synthetic_a');assert.equal(missing.state,'unknown');assert.equal(missing.observedAt,null);
});
test('receive time is authoritative for freshness, future clocks and expiry remain unknown',()=>{
  const input=fixture(),row=input.household.devices['light.synthetic_a'];row.state.updatedAt=1;row.receivedAt=NOW-100;
  assert.equal(projectHouseholdContext(input).devices[1].entityId,'light.synthetic_a');assert.equal(projectHouseholdContext(input).devices[1].state,'on');
  row.receivedAt=NOW+1;assert.equal(projectHouseholdContext(input).devices[1].state,'unknown');row.receivedAt=NOW-100;row.state.expiresAt=NOW;assert.equal(projectHouseholdContext(input).devices[1].state,'unknown');
});
test('explicit disconnect downgrades HA device, occupancy and environment facts without asserting vacancy',()=>{
  const input=fixture();input.realtime.connected=false;const context=projectHouseholdContext(input);
  assert.equal(context.connection.state,'offline');assert.ok(context.devices.every(device=>device.state==='unknown'));assert.equal(context.rooms[0].occupancy.value,'unknown');assert.equal(context.rooms[0].environment.temperature.value,null);assert.equal(context.rooms[1].occupancy.value,'unknown');
});
test('a fresh verified REST snapshot keeps current facts available while events reconnect, but an expired snapshot or source fence cannot',()=>{
  const input=fixture();input.realtime={connected:false,authenticated:false,snapshotAvailable:true,snapshotVerifiedAt:NOW-500};
  let context=projectHouseholdContext(input);assert.equal(context.devices.find(row=>row.domain==='light').state,'on');assert.equal(context.connection.state,'online');assert.equal(context.connection.transport,'snapshot');
  input.realtime.snapshotVerifiedAt=NOW-61000;context=projectHouseholdContext(input);assert.equal(context.devices.find(row=>row.domain==='light').state,'unknown');
  input.realtime.snapshotVerifiedAt=NOW;input.realtime.sourceReady=false;context=projectHouseholdContext(input);assert.equal(context.devices.find(row=>row.domain==='light').state,'unknown');
  input.realtime={snapshotAvailable:false};context=projectHouseholdContext(input);assert.equal(context.devices.find(row=>row.domain==='light').state,'unknown');
});
test('no room-name matching or fabricated placement, manual positions outrank an inferred association',()=>{
  const input=fixture();input.catalog.devices[0].space={name:'示例起居室',provenance:'name-inference'};input.layout.devices=[];
  let context=projectHouseholdContext(input);assert.equal(context.devices.find(device=>device.domain==='light').roomId,null);
  input.catalog.devices[0].space={id:'synthetic-area-b',provenance:'ha-area'};input.layout.devices=[{entityId:'light.synthetic_a',roomId:'synthetic-room-a',x:1,z:1,inferredPosition:true}];
  context=projectHouseholdContext(input);assert.equal(context.devices.find(device=>device.domain==='light').membership,'conflict');assert.equal(context.devices.find(device=>device.domain==='light').roomId,null);
  input.layout.devices[0].inferredPosition=false;context=projectHouseholdContext(input);assert.equal(context.devices.find(device=>device.domain==='light').roomId,'synthetic-room-a');assert.equal(context.devices.find(device=>device.domain==='light').position.provenance,'user');
});
test('hidden and auxiliary entities keep their facts while display decisions stay explicit',()=>{
  const input=fixture();input.layout.hiddenDevices=['light.synthetic_a'];input.catalog.devices.push({entity_id:'switch.synthetic_indicator',attributes:{friendly_name:'示例指示灯'},space:{id:'synthetic-area-a'}});input.household.devices['switch.synthetic_indicator']={state:{value:'off',updatedAt:NOW-500},available:true,attributes:{device_class:'switch'}};
  const context=projectHouseholdContext(input),hidden=context.rooms[0].devices.find(device=>device.entityId==='light.synthetic_a');assert.equal(hidden.state,'on');assert.equal(hidden.displayed,false);assert.equal(context.rooms[0].devices.find(device=>device.entityId==='switch.synthetic_indicator').state,'off');assert.equal(context.coverage.devices,3);
});
test('HA person reports only household presence, a tracker and matching names never become a member identity',()=>{
  const input=fixture();input.catalog.devices.push({entity_id:'person.synthetic_person',attributes:{friendly_name:'示例成员'},space:{id:'synthetic-area-a'}},{entity_id:'device_tracker.synthetic_phone',attributes:{friendly_name:'示例成员'}});
  input.household.devices['person.synthetic_person']={state:{value:'home',updatedAt:NOW-1000},available:true,attributes:{latitude:10,longitude:20,user_id:'synthetic-user-id'}};
  input.household.devices['device_tracker.synthetic_phone']={state:{value:'home',updatedAt:NOW-1000},available:true};
  const context=projectHouseholdContext(input);assert.equal(context.people.length,1);assert.equal(context.people[0].source,'ha-person');assert.equal(context.people[0].presence,'home');assert.equal(context.people[0].roomId,null);assert.equal(context.rooms[0].people.length,0);assert.doesNotMatch(JSON.stringify(context),/latitude|longitude|user_id/);
});
test('HA person changes remain household-level and never imply a particular room',()=>{
  const input=fixture();input.catalog.devices.push({entity_id:'person.synthetic_person',attributes:{friendly_name:'示例成员'},space:{id:'synthetic-area-a'}});
  input.household.devices['person.synthetic_person']={state:{value:'not_home',updatedAt:NOW-1000},available:true};
  input.events=[{id:'synthetic-person-change',type:'device.state.changed',spaceId:'synthetic-area-a',occurredAt:NOW-1000,receivedAt:NOW-900,payload:{entity_id:'person.synthetic_person',state:'not_home'},changes:{state:{before:'home',after:'not_home'}}}];
  const context=projectHouseholdContext(input);assert.equal(context.people[0].presence,'away');assert.equal(context.recentChanges[0].roomId,null);assert.equal(context.recentChanges[0].personId,'person.synthetic_person');assert.match(context.recentChanges[0].label,/在家 → 离家/);assert.ok(context.rooms.every(room=>room.recentChanges.length===0));
});
test('observed HA person entities survive the control catalog domain filter without inventing other entities',()=>{
  const input=fixture();input.household.devices['person.synthetic_person']={name:'示例家人',state:{value:'home',updatedAt:NOW-5000},observedAt:NOW-500,available:true,attributes:{user_id:'synthetic-private-person',latitude:1,longitude:2}};
  input.household.devices['device_tracker.synthetic_unlisted']={state:{value:'home',updatedAt:NOW-500},available:true};
  let context=projectHouseholdContext(input);assert.equal(context.people.length,1);assert.equal(context.people[0].presence,'home');assert.equal(context.people[0].roomId,null);assert.equal(context.people[0].observedAt,NOW-500);assert.equal(context.devices.some(device=>device.entityId==='device_tracker.synthetic_unlisted'),false);assert.doesNotMatch(JSON.stringify(context),/synthetic-private-person|latitude|longitude/);
  input.realtime.sourceReady=false;context=projectHouseholdContext(input);assert.equal(context.people[0].presence,'unknown');
});
test('fresh identity is room-scoped only by exact supporting event, and remains an inference rather than a login',()=>{
  const input=fixture();input.household.people['synthetic-member']={name:'示例家人',identity:{value:'示例家人',updatedAt:NOW-1000,expiresAt:NOW+5000,confidence:.9,sources:[{adapter:'camera',eventId:'synthetic-face'}]}};
  input.events=[{id:'synthetic-face',type:'person.identity.observed',personId:'synthetic-member',spaceId:'synthetic-area-a',occurredAt:NOW-1000,receivedAt:NOW-900,payload:{name:'示例家人'}}];
  let context=projectHouseholdContext(input);assert.equal(context.people[0].roomId,'synthetic-room-a');assert.equal(context.people[0].identity.status,'inferred');assert.equal(context.people[0].presence,'unknown');assert.equal(context.rooms[0].people.length,1);assert.equal(context.people[0].memberId,undefined);
  input.events[0].id='different-event';context=projectHouseholdContext(input);assert.equal(context.people[0].roomId,null);
  input.household.people['synthetic-member'].identity.expiresAt=NOW;context=projectHouseholdContext(input);assert.equal(context.people[0].identity.status,'unknown');assert.equal(context.people[0].roomId,null);
});
test('expired occupancy and activities do not pretend the room is vacant or still active',()=>{
  const input=fixture();input.household.spaces['synthetic-area-a'].occupancy.expiresAt=NOW;
  input.household.activities={synthetic:{id:'synthetic',spaceId:'synthetic-area-a',label:{value:'reading',updatedAt:NOW-1000,expiresAt:NOW-1,confidence:.8}}};
  const room=projectHouseholdContext(input).rooms[0];assert.equal(room.occupancy.value,'unknown');assert.equal(room.activities.length,0);
});
test('recent changes are scoped, deduplicated, ordered and redacted without rewriting current facts',()=>{
  const input=fixture();input.events=[
    {id:'synthetic-old',type:'device.state.changed',spaceId:'synthetic-area-a',occurredAt:NOW-5000,receivedAt:NOW-5000,payload:{entity_id:'light.synthetic_a',state:'off',attributes:{access_token:'synthetic-sensitive'}},sourceContext:{user_id:'synthetic-user-id',id:'synthetic-private-context'}},
    {id:'synthetic-new',type:'device.state.changed',spaceId:'synthetic-area-a',occurredAt:NOW-1000,receivedAt:NOW-900,payload:{entity_id:'light.synthetic_a',state:'on'},changes:[{field:'state',from:'off',to:'on'},{field:'attributes.brightness',from:10,to:128},{field:'access_token',from:'synthetic-sensitive',to:'synthetic-user-id'}]},
    {id:'foreign',type:'device.state.changed',spaceId:'synthetic-area-a',occurredAt:NOW-100,receivedAt:NOW-100,payload:{entity_id:'light.other_home',state:'on'}}
  ];input.events.push(structuredClone(input.events[1]));
  const context=projectHouseholdContext(input),room=context.rooms[0];assert.equal(room.recentChanges.length,2);assert.equal(room.recentChanges[0].id,'synthetic-new');assert.equal(room.recentChanges[0].changes.length,2);assert.equal(room.recentChanges[0].actor,'unknown');assert.equal(room.devices[0].state,'on');
  assert.doesNotMatch(JSON.stringify(context),/synthetic-sensitive|synthetic-user-id|synthetic-private-context|sourceContext/);assert.equal(context.rooms[1].recentChanges.length,0);
});
test('only explicit local run evidence can label an operation as system, HA user context cannot',()=>{
  const input=fixture();input.events=[
    {id:'synthetic-system',type:'device.action.verified',source:{adapter:'automation'},spaceId:'synthetic-area-a',payload:{entity_id:'light.synthetic_a',runId:'synthetic-run'},occurredAt:NOW-1000,receivedAt:NOW-1000},
    {id:'synthetic-ha',type:'device.state.changed',source:{adapter:'ha'},spaceId:'synthetic-area-a',payload:{entity_id:'light.synthetic_a',state:'on',runId:'synthetic-untrusted'},sourceContext:{user_id:'synthetic-local-user'},occurredAt:NOW-500,receivedAt:NOW-500}
  ];const changes=projectHouseholdContext(input).rooms[0].recentChanges;assert.equal(changes[0].actor,'unknown');assert.equal(changes[1].actor,'system');
});
test('HA ingress nested change envelopes retain safe attribute changes and snapshots never become change rows',()=>{
  const input=fixture();input.events=[
    {id:'synthetic-envelope',type:'device.state.changed',observationKind:'change',spaceId:'synthetic-area-a',occurredAt:NOW-1000,receivedAt:NOW-900,payload:{entity_id:'light.synthetic_a',state:'on'},haContext:{id:'synthetic-private-context',user_id:'synthetic-private-user'},changes:{state:{before:'off',after:'on'},attributes:{brightness:{before:10,after:128},access_token:{before:'synthetic-secret-a',after:'synthetic-secret-b'}}}},
    {id:'synthetic-snapshot',type:'device.state.observed',observationKind:'snapshot',spaceId:'synthetic-area-a',occurredAt:NOW-200,receivedAt:NOW-200,payload:{entity_id:'light.synthetic_a',state:'on'}},
    {id:'synthetic-presence-snapshot',type:'space.occupancy.observed',observationKind:'snapshot',spaceId:'synthetic-area-a',occurredAt:NOW-100,receivedAt:NOW-100,payload:{active:true}}
  ];const context=projectHouseholdContext(input),rows=context.rooms[0].recentChanges;assert.equal(rows.length,1);assert.deepEqual(rows[0].changes,[{field:'state',from:'off',to:'on'},{field:'brightness',from:10,to:128}]);assert.doesNotMatch(JSON.stringify(context),/synthetic-private|synthetic-secret|haContext/);
});
test('stable projection revisions ignore the wall clock until freshness actually changes',()=>{
  const input=fixture(),first=projectHouseholdContext(input);input.now+=1000;const next=projectHouseholdContext(input);assert.equal(first.revision,next.revision);assert.notEqual(first.generatedAt,next.generatedAt);
  input.catalog.devices.reverse();assert.equal(projectHouseholdContext(input).revision,next.revision);input.now+=61000;assert.notEqual(projectHouseholdContext(input).revision,next.revision);
});


test('motion retention and pending departure are projected truthfully without changing occupancy values',()=>{
 const input=fixture(),o=input.household.spaces['synthetic-area-a'].occupancy;
 o.phase='motion-held';o.confidence=.65;
 let room=projectHouseholdContext(input).rooms[0];assert.equal(room.occupancy.value,'occupied');assert.equal(room.occupancy.label,'活动待确认');assert.equal(room.occupancy.phase,'motion-held');
 o.phase='absence-pending';o.value='unknown';o.confidence=0;
 room=projectHouseholdContext(input).rooms[0];assert.equal(room.occupancy.value,'unknown');assert.equal(room.occupancy.label,'等待离开确认');
 input.now=NOW+6001;room=projectHouseholdContext(input).rooms[0];assert.equal(room.occupancy.freshness,'stale');assert.notEqual(room.occupancy.label,'等待离开确认');
});
