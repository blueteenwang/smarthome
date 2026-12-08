const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {RuntimeLedger} = require('../lib/runtime-ledger');
const {createHouseholdKnowledgeStore} = require('../lib/household-knowledge-store');
const {createHouseholdKnowledge} = require('../lib/services/household-knowledge');
const {createHouseholdAgentContext} = require('../lib/services/household-agent-context');
const {compileHouseholdAgentContext} = require('../lib/household-agent-context');
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-household-knowledge-')),file=path.join(dir,'runtime.sqlite');
  let at=Date.now();const ledger=new RuntimeLedger(file);const store=createHouseholdKnowledgeStore({db:ledger.db,now:()=>at});
  t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true});});
  const canonical='演示学习空间',roomId='synthetic-study',spaceId='synthetic-area',sourceKey='synthetic-ha-source';
  const household={revision:1,haSourceScope:sourceKey};
  const layout={revision:1,rooms:[{id:roomId,spaceId,name:'演示书房',points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}],decor:{items:[]}}],devices:[]};
  const occupancy={value:'occupied',kind:'inference',freshness:'fresh',observedAt:at,expiresAt:at+30000,confidence:.8,reason:'observed',sources:[{adapter:'ha',eventId:'synthetic-motion'}]};
  const context={revision:1,generatedAt:at,connection:{state:'online'},rooms:[{id:roomId,spaceId,name:'演示书房',occupancy,environment:{},devices:[{entityId:'light.synthetic_study',roomId,name:'演示书房灯',domain:'light',state:'off',available:true,freshness:'fresh',observedAt:at}]}]};
  const user={id:'synthetic-admin',role:'admin',memberId:'synthetic-member'},spaceRef={registryId:spaceId,canonicalId:canonical};
  const event=(id,active=true,extra={})=>({id,type:'space.occupancy.observed',spaceId:canonical,sourceScope:sourceKey,occurredAt:at,receivedAt:at,source:{adapter:'ha',sourceId:'binary_sensor.synthetic_motion'},confidence:.8,payload:{active,signalKind:'motion',token:'synthetic-secret',name:'private-member-name'},...extra});
  ledger.appendEvents([event('synthetic-motion')]);
  const service=createHouseholdKnowledge({store,getHousehold:()=>structuredClone(household),now:()=>at});
  const request={context,layout,roomId,spaceRef,user,assertAuthorized(){}};
  return {ledger,store,service,request,household,context,layout,occupancy,canonical,roomId,spaceId,sourceKey,user,event,setTime:value=>{at=value;},get at(){return at;}};
}

test('no-camera motion observation is indexed and reaches evidence-linked H0 context without private payloads',async t=>{
  const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-foreign',true,{sourceScope:'synthetic-other-source'}),f.event('synthetic-other-room',true,{spaceId:'演示另一空间'})]);
  const result=f.service.inspect(f.request);
  assert.equal(result.state,'ready');assert.deepEqual(result.history.map(r=>r.id),['synthetic-motion']);
  assert.deepEqual(result.situations[0].evidenceRefs,['synthetic-motion']);assert.equal(result.situations[0].current,true);assert.equal(result.situations[0].confidence,'medium');assert.equal(result.situations[0].executable,false);
  assert.equal(result.counts.devices,1);assert.equal(result.counts.relations,1);
  const projection=f.store.readProjection({sourceKey:f.sourceKey,spaceIds:[f.canonical]});assert.equal(projection.length,3);assert.equal(projection.find(r=>r.kind==='device').data.state,'off');
  const raw=JSON.stringify(result);for(const secret of ['synthetic-secret','private-member-name',f.sourceKey,'sourceId','payload'])assert.equal(raw.includes(secret),false,secret);
  const before=f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:[f.canonical],includeHistory:true}).length;f.service.inspect(f.request);assert.equal(f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:[f.canonical],includeHistory:true}).length,before);
  const agent=createHouseholdAgentContext({readIdentity:()=>({spaces:[]}),readPreferences:()=>{throw Error('Must not read anonymous preferences');},readSystem:()=>({perceptionEnabled:false}),readKnowledge:args=>f.service.inspect(args),now:()=>f.at});
  const packet=await agent.inspect(f.request);assert.equal(packet.localKnowledge.state,'ready');assert.equal(packet.identity.status,'unknown');assert.equal(packet.memory.items.length,0);assert.ok(Buffer.byteLength(JSON.stringify(packet))<=16384);
});

test('conflicting observation creates waiting-only task and resolution completes it with a new revision',t=>{
  const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-negative',false)]);f.occupancy.value='unknown';f.occupancy.reason='conflict';f.occupancy.sources.push({eventId:'synthetic-negative'});
  const disputed=f.service.inspect(f.request);assert.equal(disputed.situations[0].status,'contested');assert.equal(disputed.tasks[0].status,'waiting');assert.equal(disputed.tasks[0].executable,false);assert.deepEqual(disputed.tasks[0].steps.map(s=>s.kind),['observe']);
  f.occupancy.value='occupied';f.occupancy.reason='observed';f.occupancy.sources=[{eventId:'synthetic-motion'}];f.household.revision++;
  const resolved=f.service.inspect(f.request);assert.equal(resolved.situations[0].status,'supported');assert.equal(resolved.situations[0].revision,2);assert.equal(resolved.tasks[0].status,'completed');assert.equal(resolved.tasks[0].current,false);
});

test('new unknown/stale state immediately retracts prior interpretation rather than waiting for old TTL',t=>{
  const f=fixture(t);const known=f.service.inspect(f.request);assert.equal(known.situations[0].current,true);
  f.occupancy.value='unknown';f.occupancy.reason='insufficient-evidence';f.household.revision++;
  const unknown=f.service.inspect(f.request);assert.equal(unknown.situations[0].status,'retracted');assert.equal(unknown.situations[0].current,false);assert.equal(unknown.situations[0].validity,'terminal');
  const history=f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:[f.canonical],includeHistory:true});assert.equal(history.length,2);assert.equal(history[1].validity,'superseded');
});

test('offline, ambiguous room, missing source, role and source switches fail closed',t=>{
  const f=fixture(t);f.context.connection.state='offline';assert.equal(f.service.inspect(f.request).state,'unavailable');assert.equal(f.store.readProjection({sourceKey:f.sourceKey,spaceIds:[f.canonical]}).length,0);
  f.context.connection.state='online';f.layout.rooms.push({...f.layout.rooms[0],id:'synthetic-duplicate'});assert.equal(f.service.inspect(f.request).state,'unavailable');f.layout.rooms.pop();
  assert.throws(()=>f.service.inspect({...f.request,user:{id:'synthetic-user',role:'member'}}),e=>e.status===403);
  const replace=f.store.replaceProjection;f.store.replaceProjection=input=>{const result=replace(input);f.household.haSourceScope='synthetic-replacement-source';return result;};
  assert.throws(()=>f.service.inspect(f.request),e=>e.status===409);
  f.store.replaceProjection=replace;const newSource=f.service.inspect(f.request);assert.equal(newSource.state,'incomplete');assert.equal(newSource.history.length,0);assert.equal(newSource.situations.length,0);
});

test('legacy unscoped observations are not relabeled and source model changes invalidate old interpretations',t=>{
  const f=fixture(t);f.ledger.appendEvents([f.event('synthetic-legacy',true,{sourceScope:undefined})]);
  f.service.inspect(f.request);f.layout.revision++;
  f.store.replaceProjection({sourceKey:f.sourceKey,revision:f.layout.revision,records:[],spaceIds:[f.canonical],observedAt:f.at});
  const historical=f.store.listHypotheses({sourceKey:f.sourceKey,spaceIds:[f.canonical]});assert.equal(historical[0].validity,'model-changed');assert.equal(historical[0].current,false);
  const refreshed=f.service.inspect(f.request);assert.equal(refreshed.situations[0].revision,2);assert.equal(refreshed.history.some(row=>row.id==='synthetic-legacy'),false);
});

test('optional provider failures are explicit gaps and malicious oversize data stays bounded',async t=>{
  const f=fixture(t);const agent=createHouseholdAgentContext({readIdentity:()=>({spaces:[]}),readPreferences:()=>[],readSystem:()=>({perceptionEnabled:false}),readKnowledge:()=>{throw Error('private failure');},now:()=>f.at});
  const unavailable=await agent.inspect(f.request);assert.equal(unavailable.localKnowledge.state,'unavailable');assert.ok(unavailable.readiness.gaps.some(g=>g.code==='knowledge_unavailable'));assert.equal(JSON.stringify(unavailable).includes('private failure'),false);
  const huge={...f.service.inspect(f.request),history:Array.from({length:40},(_,i)=>({id:'synthetic-'+i,type:'device.state.changed',occurredAt:f.at,receivedAt:f.at,spaceId:f.spaceId,summary:'状态'.repeat(1000),token:'do-not-leak'})),situations:Array.from({length:20},(_,i)=>({id:'synthetic-situation-'+i,kind:'occupancy-context',status:'supported',confidence:'medium',summary:'解释'.repeat(1000),evidenceRefs:['synthetic-motion'],expiresAt:f.at+10000,revision:1,validity:'current',current:true,privateProfile:'do-not-leak'}))};
  const packet=compileHouseholdAgentContext({...f.request,identity:{spaces:[]},localKnowledge:huge,system:{perceptionEnabled:false},now:f.at});assert.ok(Buffer.byteLength(JSON.stringify(packet))<=16384);assert.ok(Buffer.byteLength(JSON.stringify(packet.localKnowledge))<=4096);assert.equal(JSON.stringify(packet).includes('do-not-leak'),false);assert.ok(packet.localKnowledge.omitted.history>0);
});


test('real household projection preserves conflict provenance into structured situations',t=>{
  const f=fixture(t),{projectHouseholdContext}=require('../lib/household-context');
  f.ledger.appendEvents([f.event('synthetic-negative',false)]);
  const raw={revision:2,spaces:{[f.spaceId]:{occupancy:{value:'unknown',kind:'inference',updatedAt:f.at,expiresAt:f.at+30000,confidence:0,decision:{status:'conflict'},sources:[{adapter:'ha',eventId:'synthetic-motion'},{adapter:'ha',eventId:'synthetic-negative'}]}}},devices:{},people:{},activities:{}};
  const projected=projectHouseholdContext({layout:f.layout,catalog:{devices:[]},household:raw,events:[],now:f.at,realtime:{connected:true,authenticated:true,sourceReady:true}});
  assert.equal(projected.rooms[0].occupancy.reason,'conflict');assert.equal(projected.rooms[0].occupancy.sources.length,2);
  const result=f.service.inspect({...f.request,context:projected});assert.equal(result.situations[0].status,'contested');assert.deepEqual(new Set(result.situations[0].evidenceRefs),new Set(['synthetic-motion','synthetic-negative']));assert.equal(result.tasks[0].status,'waiting');
});

test('safe typed history preserves useful sensor and device values without raw attributes',t=>{
  const f=fixture(t);
  f.ledger.appendEvents([
    f.event('synthetic-camera',true,{type:'camera.targets.observed',source:{adapter:'camera'},payload:{personCount:2,catCount:0,dogCount:0,observationMode:'on_demand',cameraId:'private-camera-id',url:'private-url'}}),
    f.event('synthetic-device',true,{type:'device.state.changed',payload:{entity_id:'light.synthetic_study',state:'on',attributes:{secret:'private-attribute'}},changes:{attributes:{brightness:{before:10,after:120},password:{before:'private-password',after:'private-token'}}}}),
    f.event('synthetic-env',true,{type:'environment.observed',payload:{metric:'temperature',value:24.5,unit:'°C',entityId:'private-environment-id',token:'private-token'}}),
    f.event('synthetic-motion-off',false,{payload:{active:false,signalKind:'motion',embedding:[1,2,3]}}),
  ]);
  const result=f.service.inspect(f.request),find=id=>result.history.find(row=>row.id===id);
  assert.deepEqual(find('synthetic-camera').details,{personCount:2,catCount:0,dogCount:0,observationMode:'on_demand'});
  assert.deepEqual(find('synthetic-device').details,{entityId:'light.synthetic_study',state:'on',changes:[{field:'brightness',from:10,to:120}]});
  assert.deepEqual(find('synthetic-env').details,{metric:'temperature',value:24.5,unit:'°C'});
  assert.deepEqual(find('synthetic-motion-off').details,{signalKind:'motion',active:false});assert.match(find('synthetic-motion-off').summary,/不代表无人/);
  assert.equal(find('synthetic-motion').source,'ha');assert.equal(find('synthetic-camera').source,'camera');
  for(const forbidden of ['private-camera-id','private-url','private-attribute','private-password','private-token','private-environment-id','embedding'])assert.equal(JSON.stringify(result).includes(forbidden),false);
});
