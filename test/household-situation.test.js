const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createHouseholdKnowledgeStore}=require('../lib/household-knowledge-store');
const {createHouseholdSituation}=require('../lib/services/household-situation');
const {buildHouseholdSituation,parsePresenceHypothesisId}=require('../lib/household-situation');
function fixture(t){
  let at=Date.UTC(2026,11,4,5,2),allowed=true;
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE household_events(id TEXT PRIMARY KEY,occurred_at INTEGER,type TEXT,body TEXT)');
  const store=createHouseholdKnowledgeStore({db,now:()=>at}),sourceKey='synthetic-source';
  const layout={revision:1,rooms:[{id:'living',spaceId:'area-living'},{id:'study',spaceId:'area-study'}],connections:[{fromRoomId:'living',toRoomId:'study'}]};
  const spaceRefs=new Map([['living',{registryId:'area-living',canonicalId:'canonical-living'}],['study',{registryId:'area-study',canonicalId:'canonical-study'}]]);
  const context={generatedAt:at,connection:{state:'online'}},household={haSourceScope:sourceKey,revision:1};
  const event=(id,type,spaceId,time,payload,extra={})=>({id,type,spaceId,occurredAt:time,sourceScope:sourceKey,payload,...extra});
  const identity=event('identity-a','person.identity.observed','canonical-living',at-120000,{memberId:'member-a',identityStatus:'confirmed',verified:true,consentGranted:true,method:'manual'});
  const motion=event('motion-study','space.occupancy.observed','canonical-study',at,{active:true,signalKind:'motion'});
  function append(rows){for(const e of rows)db.prepare('INSERT INTO household_events VALUES(?,?,?,?)').run(e.id,e.occurredAt,e.type,JSON.stringify(e));}
  append([identity,motion]);store.replaceProjection({sourceKey,revision:1,records:[],observedAt:at});
  const service=createHouseholdSituation({store,getHousehold:()=>household,isMemberAllowed:()=>allowed,now:()=>at});
  const request={layout,context,roomId:'study',spaceRef:spaceRefs.get('study'),spaceRefs,user:{id:'admin-synthetic',role:'admin',memberId:'member-a'}};
  return {service,request,store,append,event,identity,motion,layout,context,household,sourceKey,get at(){return at;},advance(ms){at+=ms;context.generatedAt=at;},revoke(){allowed=false;}};
}
test('two-minute cross-room association persists evidence and deduplicates without granting identity',t=>{
  const f=fixture(t),result=f.service.inspect(f.request);
  assert.equal(result.state,'inferred');assert.equal(result.candidates[0].memberId,'member-a');assert.equal(result.candidates[0].confidence,'medium');
  assert.equal(result.candidates[0].status,'inferred');assert.equal(result.executable,false);
  assert.deepEqual(new Set(result.candidates[0].evidenceRefs),new Set(['identity-a','motion-study']));
  assert.deepEqual(parsePresenceHypothesisId(result.candidates[0].hypothesisId),{roomId:'study',memberId:'member-a'});
  f.service.inspect(f.request);const rows=f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:['canonical-study'],includeHistory:true});
  assert.equal(rows.length,1);assert.equal(rows[0].current,true);assert.equal(JSON.stringify(result).includes(f.sourceKey),false);
});
test('multiple people and partially recorded topology keep missing paths unknown',t=>{
  const f=fixture(t);delete f.layout.connections;
  assert.equal(f.service.inspect(f.request).candidates[0].confidence,'low');
  f.append([{...f.identity,id:'identity-b',payload:{...f.identity.payload,memberId:'member-b'}}]);
  assert.equal(f.service.inspect(f.request).state,'ambiguous');
  f.layout.connections=[];assert.equal(f.service.inspect(f.request).candidates.length,2);
  f.layout.connections=[{fromRoomId:'living',toRoomId:'study',passable:false}];
  assert.ok(f.service.inspect(f.request).candidates.every(c=>c.topology==='unknown'&&c.confidence==='low'));
});
test('foreign source, weak identity and unscoped events cannot identify anyone',t=>{
  const f=fixture(t);f.household.haSourceScope='other-source';assert.equal(f.service.inspect(f.request).state,'unknown');
  const base={layout:f.layout,roomId:'study',canonicalId:'canonical-study',roomBySpace:new Map([['canonical-living','living'],['canonical-study','study']]),now:f.at};
  for(const payload of [{...f.identity.payload,verified:false},{...f.identity.payload,consentGranted:false},{memberId:'member-a',name:'synthetic-name'}])
    assert.equal(buildHouseholdSituation({...base,events:[{...f.identity,payload},f.motion]}).candidates.length,0);
});
test('contradicting later identity, stale target and revoked consent retract prior association',t=>{
  const f=fixture(t);f.service.inspect(f.request);f.advance(1000);
  f.append([{...f.identity,id:'later-elsewhere',occurredAt:f.at}]);
  let result=f.service.inspect(f.request);assert.equal(result.candidates.length,0);assert.equal(result.hypotheses[0].status,'retracted');
  const g=fixture(t);g.service.inspect(g.request);g.revoke();assert.equal(g.service.inspect(g.request).hypotheses[0].status,'retracted');
  const h=fixture(t);h.service.inspect(h.request);h.advance(61000);assert.equal(h.service.inspect(h.request).state,'unknown');
});
test('new opposite presence, count multiplicity and truncation never produce high certainty',t=>{
  const f=fixture(t);f.append([f.event('count','camera.targets.observed','canonical-study',f.at,{personCount:2})]);
  assert.equal(f.service.inspect(f.request).candidates[0].confidence,'low');
  f.append([f.event('negative','space.occupancy.observed','canonical-study',f.at,{active:false,signalKind:'presence'})]);
  assert.equal(f.service.inspect(f.request).state,'unknown');
  assert.equal(buildHouseholdSituation({events:[f.identity,f.motion],layout:f.layout,roomId:'study',canonicalId:'canonical-study',roomBySpace:new Map([['canonical-living','living']]),now:f.at,truncated:true}).candidates.length,0);
});
test('role, duplicate registry mapping, unavailable source and state races fail closed',t=>{
  const f=fixture(t);assert.throws(()=>f.service.inspect({...f.request,user:{id:'member',role:'member'}}),e=>e.status===403);
  f.layout.rooms.push({id:'duplicate',spaceId:'area-study'});assert.equal(f.service.inspect(f.request).state,'unknown');f.layout.rooms.pop();
  f.context.connection.state='offline';assert.equal(f.service.inspect(f.request).state,'unknown');f.context.connection.state='online';
  const read=f.store.queryEvents;f.store.queryEvents=input=>{const value=read(input);f.household.revision++;return value;};
  assert.throws(()=>f.service.inspect(f.request),e=>e.status===409);
});
test('event-driven observation persists without opening UI, ignores snapshots and collapses heartbeats',t=>{
  const f=fixture(t),request={event:f.motion,layout:f.layout,spaceRefs:f.request.spaceRefs,user:f.request.user};
  assert.equal(f.service.observe({...request,event:{...f.motion,observationKind:'snapshot'}}).processed,0);
  assert.equal(f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:['canonical-study']}).length,0);
  assert.equal(f.service.observe(request).processed,1);assert.equal(f.service.observe(request).processed,0);
  assert.equal(f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:['canonical-study']})[0].kind,'cross-room-presence');
  f.advance(1);f.append([f.event('off','space.occupancy.observed','canonical-study',f.at,{active:false})]);
  assert.equal(f.service.observe({...request,event:f.event('off','space.occupancy.observed','canonical-study',f.at,{active:false})}).processed,1);
  assert.equal(f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:['canonical-study']})[0].status,'retracted');
});
test('snapshot polls and simultaneous contradictory identity cannot extend temporal association',t=>{
  const f=fixture(t);f.append([{...f.identity,id:'simultaneous',spaceId:'canonical-study'}]);
  assert.equal(f.service.inspect(f.request).state,'unknown');
  const g=fixture(t);g.advance(61000);g.append([{...g.motion,id:'poll',occurredAt:g.at,observationKind:'snapshot'}]);
  assert.equal(g.service.inspect(g.request).state,'unknown');
});
test('member display resolver is explicit, bounded and separate from confirmed identity',t=>{
  const f=fixture(t);const service=createHouseholdSituation({store:f.store,getHousehold:()=>f.household,now:()=>f.at,isMemberAllowed:(id,{method})=>id==='member-a'&&method==='manual',resolveMember:()=>({name:'演示成员A',consentGranted:true})});
  const result=service.inspect(f.request);assert.match(result.hypotheses[0].summary,/演示成员A可能/);assert.equal(result.candidates[0].status,'inferred');
  f.revoke();const blocked=createHouseholdSituation({store:f.store,getHousehold:()=>f.household,now:()=>f.at,isMemberAllowed:()=>false});
  assert.equal(JSON.stringify(blocked.inspect(f.request)).includes('演示成员A'),false);
});
test('background initialization and model revision changes preserve projected device facts',t=>{
  const f=fixture(t);f.store.replaceProjection({sourceKey:f.sourceKey,revision:1,records:[{kind:'device',id:'light.synthetic',spaceId:'canonical-study',data:{state:'off',observedAt:f.at}}],observedAt:f.at});
  f.layout.revision=2;const result=f.service.observe({event:f.motion,layout:f.layout,spaceRefs:f.request.spaceRefs,user:f.request.user});
  assert.equal(result.processed,1);assert.equal(f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:['canonical-study']})[0].current,true);
  assert.equal(f.store.readProjection({sourceKey:f.sourceKey,spaceIds:['canonical-study']})[0].data.state,'off');
  assert.throws(()=>f.store.ensureModelRevision({sourceKey:f.sourceKey,revision:-1,observedAt:f.at}));
});
test('explicit identity clearance invalidates prior anchor across rooms until a new confirmation',t=>{
  const f=fixture(t);f.service.inspect(f.request);f.advance(1);
  const cleared=f.event('clear-member','person.identity.retracted','canonical-living',f.at,{memberId:'member-a',method:'manual'});f.append([cleared]);
  assert.equal(f.service.observe({event:cleared,layout:f.layout,spaceRefs:f.request.spaceRefs,user:f.request.user}).processed,2);
  const old=f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:['canonical-study'],includeHistory:true});
  assert.equal(old[0].status,'retracted');assert.equal(old.length,2);
  assert.ok(old[0].evidence.some(e=>e.eventId==='clear-member'&&e.relation==='contradicts'));
  f.advance(1);f.append([{...f.motion,id:'new-motion',occurredAt:f.at}]);
  assert.equal(f.service.inspect(f.request).state,'unknown');
  f.advance(1);f.append([{...f.identity,id:'confirmed-again',occurredAt:f.at}]);f.advance(2000);f.append([{...f.motion,id:'after-reconfirm',occurredAt:f.at}]);
  assert.equal(f.service.inspect(f.request).state,'inferred');
});
