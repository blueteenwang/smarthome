// Independent adversarial checks. All households, devices and observations are synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {RuntimeLedger} = require('../lib/runtime-ledger');
const {createHouseholdHistory} = require('../lib/services/household-history');
const {createCameraHouseholdObservations} = require('../lib/adapters/camera-household-observations');

function fixture(t) {
  const at=Date.now(), root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-spatial-memory-review-')),file=path.join(root,'runtime.sqlite');
  let ledger=new RuntimeLedger(file), source='synthetic-household-a';
  const layout={revision:1,rooms:[{id:'synthetic-alpha',spaceId:'synthetic-area-alpha',name:'演示甲空间'},{id:'synthetic-beta',spaceId:'synthetic-area-beta',name:'演示乙空间'}]};
  const refs=layout.rooms.map((r,i)=>({roomId:r.id,registryId:r.spaceId,canonicalId:'synthetic-canonical-'+(i?'beta':'alpha')}));
  const entity='light.synthetic_alpha',household={haSourceScope:source,revision:1,devices:{},spaces:{}};
  const user={id:'synthetic-admin',memberId:'synthetic-member',role:'admin'};
  const projection=()=>ledger.knowledge.replaceProjection({sourceKey:source,revision:1,observedAt:at,records:[{kind:'device',id:entity,spaceId:refs[0].canonicalId,data:{entityId:entity,roomId:layout.rooms[0].id,name:'演示灯具',domain:'light',state:'unknown',available:false,observedAt:at-120000}}]});
  projection();
  const event=(id,extra={})=>({id,type:'device.state.changed',occurredAt:at-60000,receivedAt:at-59999,sourceScope:source,spaceId:refs[0].canonicalId,source:{adapter:'ha',sourceId:entity},observationKind:'change',payload:{entity_id:entity,state:'on'},...extra});
  let service;
  const query=(query,extra={})=>(service ||= createHouseholdHistory({store:ledger.knowledge,getHousehold:()=>household,now:()=>at})).query({roomId:layout.rooms[0].id,query,layout,spaceRefs:refs,user,assertAuthorized(){},...extra});
  t.after(()=>{try{ledger.close();}finally{fs.rmSync(root,{recursive:true,force:true});}});
  return {at,entity,layout,refs,user,household,event,query,get ledger(){return ledger;},reopen(){ledger.close();ledger=new RuntimeLedger(file);service=null;},sourceChange(){source='synthetic-household-b';household.haSourceScope=source;}};
}
const requestWindow=f=>({since:f.at-300000,until:f.at});

async function assertNoEvidence(promise,forbidden) {
  try {
    const answer=await promise;
    for(const row of answer.observations||[])assert.notEqual(row.id,forbidden);
    assert.equal(JSON.stringify(answer).includes('synthetic-hidden-marker'),false);
  } catch(error) {assert.ok([400,403,404,409].includes(error.status),error.message);}
}

test('real SQLite history survives reopening while absent current facts never revive old device state',async t=>{
  const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-before-restart')]);f.reopen();
  const historical=await f.query({kind:'timeline',...requestWindow(f)});
  assert.ok(historical.observations.some(row=>row.id==='synthetic-before-restart'));
  const current=await f.query({kind:'current'});
  assert.equal(current.executable,false);
  assert.equal((current.observations||[]).some(row=>row.details?.state==='on'),false);
  assert.ok((current.gaps||[]).length,'missing current evidence must be explained');
});

test('device filtering precedes limits and never reveals other devices, rooms or sources',async t=>{
  const f=fixture(t),events=[f.event('synthetic-requested-device',{occurredAt:f.at-240000})];
  for(let i=0;i<550;i++)events.push(f.event('synthetic-noise-'+i,{payload:{entity_id:'light.synthetic_other',state:'off'},source:{adapter:'ha',sourceId:'light.synthetic_other'},occurredAt:f.at-1000-i}));
  events.push(f.event('synthetic-foreign-source',{sourceScope:'synthetic-household-foreign',payload:{entity_id:f.entity,state:'on',token:'synthetic-hidden-marker'}}));
  events.push(f.event('synthetic-foreign-room',{spaceId:f.refs[1].canonicalId,payload:{entity_id:f.entity,state:'on',token:'synthetic-hidden-marker'}}));
  f.ledger.appendEvents(events);
  const answer=await f.query({kind:'device',entityId:f.entity,...requestWindow(f),page:{limit:2}});
  assert.deepEqual(answer.observations.map(row=>row.id),['synthetic-requested-device']);
  assert.equal(JSON.stringify(answer).includes('synthetic-hidden-marker'),false);
});

test('exact evidence lookup cannot escape source, room or requested time interval',async t=>{
  const f=fixture(t);f.ledger.appendEvents([
    f.event('synthetic-private-other-room',{spaceId:f.refs[1].canonicalId,payload:{state:'on',name:'synthetic-hidden-marker'}}),
    f.event('synthetic-private-other-source',{sourceScope:'synthetic-foreign',payload:{state:'on',name:'synthetic-hidden-marker'}}),
    f.event('synthetic-outside-time',{occurredAt:f.at-600000,payload:{state:'on',name:'synthetic-hidden-marker'}}),
  ]);
  for(const eventId of ['synthetic-private-other-room','synthetic-private-other-source','synthetic-outside-time'])await assertNoEvidence(f.query({kind:'evidence',eventId,...requestWindow(f)}),eventId);
});

test('a changed current device room cannot be overridden by an old projected association',async t=>{
  const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-old-association')]);
  f.household.devices[f.entity]={entityId:f.entity,spaceId:f.refs[1].canonicalId,state:{value:'on',updatedAt:f.at},observedAt:f.at};
  await assert.rejects(f.query({kind:'device',entityId:f.entity,...requestWindow(f)}),error=>[400,404,409].includes(error.status));
});

test('history pages cannot reuse a cursor under another actor or household source',async t=>{
  const f=fixture(t);f.ledger.appendEvents(Array.from({length:5},(_,i)=>f.event('synthetic-page-'+i,{occurredAt:f.at-5000+i})));
  const query={kind:'timeline',...requestWindow(f),page:{limit:2}},first=await f.query(query);
  assert.equal(first.page.hasMore,true);assert.ok(first.page.nextCursor);
  await assert.rejects(f.query({...query,page:{limit:2,cursor:first.page.nextCursor}},{user:{id:'synthetic-other-admin',memberId:'synthetic-other-member',role:'admin'}}),error=>[400,403,409].includes(error.status));
  f.sourceChange();
  await assert.rejects(f.query({...query,page:{limit:2,cursor:first.page.nextCursor}}),error=>[400,403,409].includes(error.status));
});

test('permission revocation during an awaited event read cannot return remembered facts',async t=>{
  const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-before-revocation')]);
  const original=f.ledger.knowledge.queryEvents;
  f.ledger.knowledge.queryEvents=async input=>{const rows=original(input);f.user.role='guest';return rows;};
  await assert.rejects(f.query({kind:'timeline',...requestWindow(f)}),error=>error.status===403);
});

test('camera count recording rejects contradictory source revisions and unavailable registry rooms',()=>{
  const at=Date.now();
  for(const invalid of ['source-revision','unavailable-room']){
    const events=[];const bridge=createCameraHouseholdObservations({now:()=>at,getSourceScope:()=> 'synthetic-household',emit:event=>events.push(event),resolveSpace:()=>({id:'synthetic-area',registryId:'synthetic-area',name:'synthetic-canonical',sourceArea:{available:invalid!=='unavailable-room'}})});
    const snapshot={enabled:true,generatedAt:at,sourceRevision:'synthetic-new-camera',detector:{state:'ready'},cameras:[{id:'synthetic_camera',spaceId:'synthetic-area',sourceRevision:invalid==='source-revision'?'synthetic-old-camera':'synthetic-new-camera',frameAt:at-10,status:'ready',counts:{person:1,cat:0,dog:0}}]};
    assert.equal(bridge.accept(snapshot),0,invalid);assert.deepEqual(events,[]);
  }
});

test('equal-time SQLite history pages enumerate every event exactly once within a stable query',async t=>{
 const f=fixture(t);f.ledger.appendEvents(Array.from({length:7},(_,i)=>f.event('synthetic-equal-time-'+i)));
 const ids=[];let cursor;
 for(let i=0;i<5;i++){
  const result=await f.query({kind:'timeline',...requestWindow(f),page:{limit:2,...(cursor?{cursor}:{})}});
  ids.push(...result.observations.map(row=>row.id));
  if(!result.page.hasMore)break;
  assert.ok(result.page.nextCursor);cursor=result.page.nextCursor;
 }
 assert.equal(ids.length,7);assert.equal(new Set(ids).size,7);
});

test('explicit expiry and unavailability override recently updated current device values',async t=>{
 const f=fixture(t);
 f.household.devices[f.entity]={entityId:f.entity,spaceId:f.refs[0].canonicalId,available:true,state:{value:'on',updatedAt:f.at-10,expiresAt:f.at-1}};
 let result=await f.query({kind:'current',category:'devices',entityId:f.entity});
 assert.equal(result.observations[0].value,'unknown');assert.equal(result.observations[0].freshness,'stale');
 f.household.devices[f.entity].state.expiresAt=f.at+10000;
 result=await f.query({kind:'current',category:'devices',entityId:f.entity});
 assert.equal(result.observations[0].value,'on');assert.equal(result.observations[0].id,undefined);
 f.household.devices[f.entity].available=false;
 result=await f.query({kind:'current',category:'devices',entityId:f.entity});
 assert.equal(result.observations[0].value,'unknown');assert.equal(result.observations[0].freshness,'unavailable');
});

test('same-room history projects safe details without returning arbitrary raw payload fields',async t=>{
 const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-redaction',{payload:{entity_id:f.entity,state:'on',token:'synthetic-sensitive-marker',attributes:{access_token:'synthetic-sensitive-marker'},url:'synthetic-sensitive-marker',image:'synthetic-sensitive-marker'}})]);
 const result=await f.query({kind:'evidence',eventId:'synthetic-redaction',...requestWindow(f)});
 assert.equal(result.observations[0].details.state,'on');assert.equal(result.observations[0].entityId,f.entity);
 assert.equal(JSON.stringify(result).includes('synthetic-sensitive-marker'),false);
});

test('layout reassignment during an awaited read invalidates the whole historical response',async t=>{
 const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-before-remapping')]);
 const original=f.ledger.knowledge.queryEvents;
 f.ledger.knowledge.queryEvents=async input=>{const rows=original(input);f.layout.rooms[0].spaceId='synthetic-reassigned-area';return rows;};
 await assert.rejects(f.query({kind:'timeline',...requestWindow(f)}),error=>error.status===409);
});

test('mixed punctuation and case event IDs retain SQLite page ordering at equal timestamps',async t=>{
 const f=fixture(t),eventIds=['synthetic-a','synthetic_A','synthetic:B','synthetic-b','synthetic-aZ','synthetic-az'];
 f.ledger.appendEvents(eventIds.map(id=>f.event(id)));
 const seen=[];let cursor;
 for(let i=0;i<8;i++){
  const result=await f.query({kind:'timeline',...requestWindow(f),page:{limit:2,...(cursor?{cursor}:{})}});
  seen.push(...result.observations.map(row=>row.id));
  if(!result.page.hasMore)break;cursor=result.page.nextCursor;
 }
 assert.equal(seen.length,eventIds.length);assert.deepEqual(new Set(seen),new Set(eventIds));
});
