import test from 'node:test';
import assert from 'node:assert/strict';
import {projectHouseholdContext} from '../lib/household-context.js';
import {roomContextSummary,homeOccupancyLabel} from '../home3d/household-context.mjs';
import {roomPresence} from '../home3d/spatial-presence.mjs';
const NOW=1700000000000;
function fixture(){return{now:NOW,layout:{rooms:[{id:'synthetic_room',spaceId:'synthetic_area',name:'演示空间',x:0,z:0,height:2.7,rotation:0,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]}],devices:[]},catalog:{devices:[{entity_id:'light.synthetic',attributes:{friendly_name:'演示灯'},space:{id:'synthetic_area',provenance:'ha-area'}}]},household:{devices:{'light.synthetic':{state:{value:'on',observedAt:NOW-1000,expiresAt:NOW+2000},attributes:{brightness:100},available:true},'person.synthetic':{name:'演示在家成员',state:{value:'home',observedAt:NOW-1000,expiresAt:NOW+2000},available:true}},spaces:{synthetic_area:{occupancy:{value:'occupied',observedAt:NOW-1000,expiresAt:NOW+500,confidence:1}}},people:{synthetic_identity:{name:'演示身份成员',spaceId:'synthetic_area',identity:{value:'synthetic_member',observedAt:NOW-1000,expiresAt:NOW+10000,confidence:1,sources:[{adapter:'manual',eventId:'synthetic_identity_event'}]}}},activities:{synthetic_activity:{id:'synthetic_activity',spaceId:'synthetic_area',label:{value:'正在阅读',observedAt:NOW-1000,expiresAt:NOW+3000,confidence:1}}}},events:[{id:'synthetic_identity_event',type:'person.identity.observed',personId:'synthetic_identity',spaceId:'synthetic_area',receivedAt:NOW-59000}],realtime:{connected:true,authenticated:true}}}

test('projection retains source observation times and exposes bounded display deadlines without renewing them on read',()=>{const input=fixture(),before=structuredClone(input),a=projectHouseholdContext(input),b=projectHouseholdContext({...input,now:NOW+100});const device=a.devices.find(d=>d.entityId==='light.synthetic'),ha=a.people.find(p=>p.source==='ha-person'),identity=a.people.find(p=>p.source==='identity-observation');assert.equal(device.observedAt,NOW-1000);assert.equal(device.expiresAt,NOW+2000);assert.equal(ha.expiresAt,NOW+2000);assert.equal(identity.expiresAt,NOW+1000,'room-location source expires before identity value');assert.equal(a.rooms[0].activities[0].expiresAt,NOW+3000);assert.equal(a.rooms[0].activities[0].freshness,'fresh');assert.equal(b.devices.find(d=>d.entityId==='light.synthetic').expiresAt,device.expiresAt);assert.equal(b.people.find(p=>p.source==='identity-observation').expiresAt,identity.expiresAt);assert.deepEqual(input,before)});
test('real projected activity appears while current and disappears at its original deadline without refetch or mutation',()=>{const input=fixture(),context=projectHouseholdContext(input),room=context.rooms[0],before=structuredClone(context);assert.equal(roomContextSummary(room,{now:NOW}).activity,'正在阅读');assert.equal(roomContextSummary(room,{now:NOW+3000}).activity,'');assert.deepEqual(context,before)});
test('room summary, spatial overlay and whole-home count downgrade the same cached occupancy at expiry',()=>{const input=fixture(),context=projectHouseholdContext(input),room=context.rooms[0];assert.equal(roomContextSummary(room,{now:NOW}).occupancy,'持续存在');assert.equal(roomPresence(room,room,{now:NOW}).kind,'presence');assert.equal(homeOccupancyLabel(input.layout,input.layout,context,{now:NOW}),'演示空间 · 持续存在');assert.equal(roomContextSummary(room,{now:NOW+500}).occupancy,'空间状态待确认');assert.equal(roomPresence(room,room,{now:NOW+500}).kind,'unknown');assert.equal(homeOccupancyLabel(input.layout,input.layout,context,{now:NOW+500}),'');room.occupancy.freshness='stale';assert.equal(roomContextSummary(room,{now:NOW}).occupancy,'空间状态待确认')});
test('cached identity and device availability expire independently of a fresh context envelope',()=>{const context=projectHouseholdContext(fixture()),room=context.rooms[0];assert.match(roomContextSummary(room,{now:NOW}).people,/演示身份成员/);assert.equal(roomContextSummary(room,{now:NOW+1000}).people,'');assert.match(roomContextSummary(room,{now:NOW}).devices,/1 \/ 1/);assert.match(roomContextSummary(room,{now:NOW+2000}).devices,/0 \/ 1/);assert.equal(context.generatedAt,NOW);assert.equal(context.people.find(p=>p.source==='ha-person').expiresAt,NOW+2000)});
test('missing explicit expiry still gets only the original sixty-second lease, never a lease from projection time',()=>{const input=fixture();delete input.household.devices['light.synthetic'].state.expiresAt;input.household.devices['light.synthetic'].state.observedAt=NOW-59000;const context=projectHouseholdContext(input),device=context.devices.find(d=>d.entityId==='light.synthetic');assert.equal(device.expiresAt,NOW+1000);assert.match(roomContextSummary(context.rooms[0],{now:NOW+1000}).devices,/0 \/ 1/)});

test('malformed explicit occupancy expiry cannot make scene, summary, or whole-home count remain occupied',()=>{
  const input=fixture(),context=projectHouseholdContext(input),room=context.rooms[0];
  for(const expiresAt of [0,-1,NaN,Infinity,String(NOW+10000),'invalid']){
    room.occupancy.expiresAt=expiresAt;
    assert.equal(roomPresence(room,room,{now:NOW}).kind,'unknown');
    assert.equal(roomContextSummary(room,{now:NOW}).occupancy,'空间状态待确认');
    assert.equal(homeOccupancyLabel(input.layout,input.layout,context,{now:NOW}),'');
  }
});

test('refresh after a location event expires cannot reattach its old room or extend the original location lease',()=>{
  const input=fixture(),first=projectHouseholdContext(input),id='synthetic_identity';
  for(const now of [NOW+1001,NOW+2000]){
    const next=projectHouseholdContext({...input,now}),person=next.people.find(p=>p.id===id);
    assert.equal(person.roomId,null);
    assert.equal(next.rooms[0].people.length,0);
    assert.equal(person.expiresAt,first.people.find(p=>p.id===id).expiresAt);
    assert.notEqual(person.freshness,'fresh');
    assert.equal(roomContextSummary(next.rooms[0],{now}).people,'');
  }
});
test('a pruned or conflicting exact location event cannot be replaced by a bare person spaceId',()=>{
  const input=fixture();input.events=[];
  assert.equal(projectHouseholdContext(input).people.find(p=>p.id==='synthetic_identity').roomId,null);
  input.events=fixture().events;input.household.people.synthetic_identity.spaceId='synthetic_other_area';
  assert.equal(projectHouseholdContext(input).people.find(p=>p.id==='synthetic_identity').roomId,null);
});
