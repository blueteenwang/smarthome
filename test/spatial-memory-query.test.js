// Real SQLite storage; all records and identities are synthetic.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {RuntimeLedger}=require('../lib/runtime-ledger');
const {createHouseholdHistory}=require('../lib/services/household-history');
const {interpretHouseholdQuestion}=require('../lib/household-history-query');
const at=Date.parse('2026-12-10T07:00:00Z');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-memory-query-'));let ledger=new RuntimeLedger(path.join(dir,'runtime.sqlite'));
 const source='synthetic-memory-source',space='synthetic-memory-room',entity='light.synthetic_memory';
 const layout={revision:2,rooms:[{id:'synthetic-room',spaceId:'synthetic-registry',name:'演示空间甲'}]},spaceRefs=[{roomId:'synthetic-room',registryId:'synthetic-registry',canonicalId:space}];
 const household={haSourceScope:source,revision:1,spaces:{[space]:{occupancy:{value:'occupied',observedAt:at-1000,expiresAt:at+1000,sources:[]}}},devices:{[entity]:{entityId:entity,spaceId:space,name:'演示灯具',available:true,observedAt:at-1000,state:{value:'off',updatedAt:at-1000,sources:[]}}}};
 const user={id:'synthetic-admin',memberId:'synthetic-member',role:'admin'};
 const service=()=>createHouseholdHistory({store:ledger.knowledge,getHousehold:()=>household,now:()=>at});
 const input={roomId:'synthetic-room',layout,spaceRefs,user};
 const event=(id,extra={})=>({id,type:'device.state.changed',sourceScope:source,spaceId:space,source:{adapter:'ha'},occurredAt:at-10000,receivedAt:at-9999,observationKind:'change',payload:{entity_id:entity,state:'on',attributes:{apiKey:'synthetic-secret-marker'}},...extra});
 t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true});});
 return {get ledger(){return ledger;},household,layout,source,space,entity,input,service,event,reopen(){ledger.close();ledger=new RuntimeLedger(path.join(dir,'runtime.sqlite'));}};
}
const window={since:at-300000,until:at};
test('relative Chinese time and device name interpretation retain explicit meaning',()=>{
 const base={now:at,roomId:'synthetic-room',rooms:[{id:'synthetic-room',name:'演示空间甲'}],devices:[{entityId:'light.synthetic_memory',name:'演示灯具'}]};
 let q=interpretHouseholdQuestion({...base,question:'最近半小时演示灯具发生什么'});assert.equal(q.kind,'device');assert.equal(q.entityId,'light.synthetic_memory');assert.equal(q.since,at-1800000);
 q=interpretHouseholdQuestion({...base,question:'刚才发生什么'});assert.equal(q.since,at-300000);assert.match(q.assumptions.join(''),/5分钟/);
 assert.equal(interpretHouseholdQuestion({...base,question:'现在的状态'}).kind,'current');
 assert.ok(interpretHouseholdQuestion({...base,question:'昨晚发生什么'}).assumptions.some(x=>x.includes('18:00')));
 assert.throws(()=>interpretHouseholdQuestion({now:at,query:{kind:'timeline',since:at-1000,until:at,category:'private'}}),/类别/);
 assert.throws(()=>interpretHouseholdQuestion({now:at,query:{kind:'timeline',since:at-1000,until:at,page:{limit:81}}}),/分页/);
});
test('current state uses fresh live facts and lowers stale evidence to unknown without reviving history',async t=>{
 const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-old-on')]);
 let r=await f.service().query({...f.input,query:{kind:'current'}});assert.ok(r.observations.some(x=>x.entityId===f.entity&&x.value==='off'));assert.equal(r.observations.some(x=>x.id==='synthetic-old-on'),false);
 f.household.devices[f.entity].state.updatedAt=at-120000;f.household.devices[f.entity].observedAt=at-120000;
 r=await f.service().query({...f.input,query:{kind:'current',category:'devices'}});assert.equal(r.observations[0].value,'unknown');assert.equal(r.observations[0].freshness,'stale');assert.equal(r.status,'insufficient-evidence');
});
test('device history preserves safe attributes and provenance while withholding raw private fields',async t=>{
 const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-brightness',{changes:{attributes:{brightness:{before:0,after:120}}}})]);
 const r=await f.service().query({...f.input,query:{kind:'device',entityId:f.entity,...window}});
 assert.equal(r.observations[0].entityId,f.entity);assert.equal(r.observations[0].source,'ha');assert.equal(r.observations[0].receivedAt,at-9999);assert.deepEqual(r.observations[0].details.changes,[{field:'brightness',from:0,to:120}]);assert.equal(JSON.stringify(r).includes('synthetic-secret-marker'),false);
});
test('timeline excludes heartbeat snapshots before limit but exact evidence can retrieve their record',async t=>{
 const f=fixture(t);const rows=[f.event('synthetic-real-change',{occurredAt:at-200000})];
 for(let i=0;i<150;i++)rows.push(f.event('synthetic-snapshot-'+i,{observationKind:'snapshot',occurredAt:at-1000-i}));f.ledger.appendEvents(rows);
 const svc=f.service(),r=await svc.query({...f.input,query:{kind:'timeline',...window,page:{limit:2}}});assert.deepEqual(r.observations.map(x=>x.id),['synthetic-real-change']);
 const detail=await svc.query({...f.input,query:{kind:'evidence',eventId:'synthetic-snapshot-0',...window}});assert.equal(detail.observations[0].id,'synthetic-snapshot-0');
});
test('equal-time pages survive unrelated newer events, bind filters and reject tampering',async t=>{
 const f=fixture(t);f.ledger.appendEvents(Array.from({length:7},(_,i)=>f.event('synthetic-event-'+i)));const svc=f.service();
 const query={kind:'timeline',...window,page:{limit:2}},first=await svc.query({...f.input,query});let cursor=first.page.nextCursor;const ids=first.observations.map(x=>x.id);
 f.ledger.appendEvents([f.event('synthetic-newer',{occurredAt:at-500})]);
 while(cursor){const next=await svc.query({...f.input,query:{...query,page:{limit:2,cursor}}});ids.push(...next.observations.map(x=>x.id));cursor=next.page.nextCursor;}
 assert.equal(ids.length,7);assert.equal(new Set(ids).size,7);assert.equal(ids.includes('synthetic-newer'),false);
 await assert.rejects(svc.query({...f.input,query:{...query,category:'devices',page:{limit:2,cursor:first.page.nextCursor}}}),e=>e.status===409);
 await assert.rejects(svc.query({...f.input,query:{...query,page:{limit:2,cursor:first.page.nextCursor+'x'}}}),e=>e.status===409);
});
test('stored history persists across restart, deleted evidence is not reconstructed and old projection revisions cannot authorize device history',async t=>{
 const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-kept-event')]);f.reopen();
 let r=await f.service().query({...f.input,query:{kind:'evidence',eventId:'synthetic-kept-event',...window}});assert.equal(r.observations.length,1);
 f.ledger.db.prepare('DELETE FROM household_events WHERE id=?').run('synthetic-kept-event');r=await f.service().query({...f.input,query:{kind:'evidence',eventId:'synthetic-kept-event',...window}});assert.equal(r.observations.length,0);assert.ok(r.gaps.some(x=>x.code==='evidence-unavailable'));
 delete f.household.devices[f.entity];f.ledger.knowledge.replaceProjection({sourceKey:f.source,revision:1,observedAt:at,records:[{kind:'device',id:f.entity,spaceId:f.space,data:{entityId:f.entity,name:'演示旧设备'}}]});
 await assert.rejects(f.service().query({...f.input,query:{kind:'device',entityId:f.entity,...window}}),e=>e.status===409);
});
