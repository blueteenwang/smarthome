const test=require('node:test'),assert=require('node:assert/strict');
const {buildCareCyclePlan}=require('../lib/care-cycle-plan');
function fixture(){
  const now=1800000000000,scope={roomId:'synthetic-room',spaceId:'synthetic-space'};
  const packet={schemaVersion:1,mode:'observe',executable:false,scope,contextId:'synthetic-context',generatedAt:now,expiresAt:now+15000,
    system:{connection:'online'},readiness:{status:'incomplete'},identity:{status:'unknown',isCurrentUser:false},memory:{status:'unavailable',items:[]},
    facts:{occupancy:{value:'occupied',confidence:.9,kind:'inference',observedAt:now},environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:now}],
      devices:[{entityId:'light.synthetic',domain:'light',state:'off',certainty:'observed',observedAt:now}]}};
  const plan={schemaVersion:1,mode:'observe',executable:false,scope,contextId:packet.contextId,planId:'synthetic-plan',generatedAt:now,expiresAt:now+10000,
    skill:{id:'contextual-lighting',version:1},blockers:[],steps:[{id:'lighting-on',executable:false,action:{type:'lighting.on',targetEntityId:'light.synthetic'}}]};
  return {now,packet,plan};
}
test('anonymous trustworthy observations support nonpersonalized goal but never grant execution',()=>{
  const f=fixture(),before=JSON.stringify(f),out=buildCareCyclePlan(f);
  assert.equal(out.judgment.status,'supported');assert.equal(out.goal.kind,'lighting-comfort');assert.equal(out.executable,false);
  assert.deepEqual(out.steps.map(s=>s.kind),['observe','assess','delegate-authorized','verify']);
  assert.equal(out.expiresAt,f.plan.expiresAt);assert.equal(JSON.stringify(f),before);
  assert.match(out.goal.successCriteria[1],/反馈/);assert.doesNotMatch(JSON.stringify(out),/synthetic_member|turn_on|brightness_pct/);
});
test('stale, offline and wrong-scope plans are unavailable even when prose promises confidence',()=>{
  for(const change of [f=>f.packet.generatedAt-=61000,f=>f.plan.contextId='foreign',f=>f.plan.scope={roomId:'foreign',spaceId:'foreign'},
    f=>f.packet.system.connection='offline',f=>f.packet.expiresAt=f.now-1,f=>f.plan.executable=true]){
    const f=fixture();change(f);f.plan.reason='Everything is certain and authorized';const out=buildCareCyclePlan(f);
    assert.equal(out.judgment.status,'unavailable');assert.equal(out.goal.kind,'observe-context');assert.ok(!out.steps.some(s=>s.kind==='delegate-authorized'));
  }
});
test('contradictory or insufficient direct evidence cannot become supported through candidate text',()=>{
  for(const change of [f=>f.packet.facts.occupancy.reason='conflict',f=>f.packet.facts.occupancy.confidence=.3,
    f=>f.packet.facts.environment[0].certainty='estimated',f=>f.packet.facts.devices[0].observedAt-=61000,
    f=>f.plan.blockers=[{code:'manual-change',label:'Someone changed it'}],f=>f.plan.steps[0].action.type='arbitrary.shell']){
    const f=fixture();change(f);const out=buildCareCyclePlan(f);assert.notEqual(out.judgment.status,'supported');assert.ok(!out.steps.some(s=>s.kind==='delegate-authorized'));
  }
});
test('personal brightness requires matching approved preference and current confirmed-self evidence',()=>{
  const f=fixture();f.plan.steps[0].action={type:'lighting.brightness',targetEntityId:'light.synthetic',brightness:45};
  assert.equal(buildCareCyclePlan(f).judgment.status,'uncertain');
  f.packet.identity={status:'confirmed-self',isCurrentUser:true,expiresAt:f.now+10000};f.packet.memory={status:'available',items:[{kind:'approved-preference',scene:'evening-lighting',attribute:'brightness',spaceId:f.packet.scope.spaceId,value:45,updatedAt:f.now-1000}]};
  assert.equal(buildCareCyclePlan(f).judgment.status,'supported');
  f.packet.identity.status='tentative';assert.equal(buildCareCyclePlan(f).judgment.status,'uncertain');
});
test('missing context produces bounded explanatory observation only',()=>{
  const out=buildCareCyclePlan({now:1800000000000});assert.equal(out.judgment.status,'unavailable');assert.equal(out.steps.length,2);assert.ok(Buffer.byteLength(JSON.stringify(out))<8192);
});
test('measured sufficient light and already-lit hold candidates are supported decisions to keep current state',()=>{
  const bright=fixture();bright.packet.facts.environment[0].value=120;bright.plan.blockers=[{code:'illuminance-sufficient'}];bright.plan.steps=[{id:'wait-for-evidence',executable:false}];
  const held=buildCareCyclePlan(bright);assert.equal(held.judgment.status,'supported');assert.equal(held.judgment.decision,'hold');assert.equal(held.goal.kind,'observe-context');assert.ok(!held.steps.some(s=>s.kind==='delegate-authorized'));
  const lit=fixture();lit.packet.facts.devices[0].state='on';lit.plan.steps=[{id:'keep-current-lighting',executable:false}];
  const out=buildCareCyclePlan(lit);assert.equal(out.judgment.decision,'hold');assert.equal(out.judgment.status,'supported');
});
test('judgment evidence snapshots preserve trusted values and event links without arbitrary attributes or identity',()=>{
  const f=fixture();f.packet.facts.occupancy.sources=[{eventId:'synthetic-event',token:'not-for-storage'}];f.packet.facts.devices[0].attributes={url:'synthetic-private-url',password:'synthetic-private-secret'};
  f.packet.identity.memberId='synthetic-private-member';
  const out=buildCareCyclePlan(f),occupancy=out.judgment.evidence.find(e=>e.ref==='fact:occupancy');
  assert.equal(occupancy.value,'occupied');assert.equal(occupancy.observedAt,f.now);assert.deepEqual(occupancy.sourceEventIds,['synthetic-event']);
  assert.equal(out.judgment.evidence.find(e=>e.ref==='fact:illuminance').value,20);assert.doesNotMatch(JSON.stringify(out),/not-for-storage|synthetic-private/);
});
