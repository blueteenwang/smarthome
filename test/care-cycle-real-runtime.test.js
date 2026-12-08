const test = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {authorizedRecheckFixture} = require('./helpers/authorized-recheck-fixture');
const {createCareCycleStore} = require('../lib/care-cycle-store');
const {createHouseholdPlanHandoff} = require('../lib/services/household-plan-handoff');
const {createHouseholdCareCycle} = require('../lib/services/household-care-cycle');
const {buildObservationPlan} = require('../lib/household-observation-plan');

test('care cycle uses real authorized care/runtime proof and survives a storage reopen without replaying action', async t => {
  const f = authorizedRecheckFixture(t), db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  f.state.haSourceScope = 'synthetic-source';
  const layout = {revision:1,rooms:[{id:'synthetic-layout-room',spaceId:'synthetic-area'}]};
  const makeEvidence = () => {
    const at = f.now(), entityId = 'light.synthetic_recheck';
    const packet = {schemaVersion:1,mode:'observe',executable:false,
      scope:{roomId:'synthetic-layout-room',spaceId:'synthetic-area'},
      contextId:'synthetic-context-'+at,generatedAt:at,expiresAt:at+15000,
      facts:{occupancy:{value:'occupied',confidence:1,observedAt:at,expiresAt:at+15000},
        devices:[{entityId,domain:'light',state:f.state.devices[entityId].state.value,
          certainty:'observed',observedAt:at,attributes:{brightness:0}}],
        environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:at}],activities:[]},
      identity:{status:'confirmed-self',isCurrentUser:true,canonicalSpaceId:'synthetic-room'},
      memory:{status:'available',items:[{kind:'approved-preference',scene:'evening-lighting',attribute:'brightness',
        spaceId:'synthetic-area',value:f.memory.value,updatedAt:f.memory.updatedAt,expiresAt:at+15000}]},
      history:[],knowledge:{version:'household-context-v1',constraints:['observe-only','unknown-is-not-fact','own-approved-memory'].map(code=>({code}))},
      system:{connection:'online'},readiness:{status:'ready',gaps:[]},budget:{omitted:{devices:0}}};
    const catalog = {devices:[{entity_id:entityId,state:f.state.devices[entityId].state.value,
      attributes:{friendly_name:'演示主灯',supported_color_modes:['brightness']}}]};
    return {packet,catalog,assertCurrent(){},assertBoundary(){}};
  };
  const store=createCareCycleStore({db,now:f.now});
  const original=createHouseholdPlanHandoff({definitions:f.definitions,runtime:f.runtime,Care:f.care,now:f.now});
  const service=createHouseholdCareCycle({store,handoff:original,getHousehold:()=>f.state,getLayout:()=>layout,
    getUsers:()=>f.users,runtime:f.runtime,definitions:f.definitions,now:f.now});
  service.recover();
  let result;
  for(let i=0;i<3;i++) {
    const evidence=makeEvidence(),plan=buildObservationPlan({...evidence,now:f.now()});
    const issued=service.issue({...evidence,plan,user:f.user});
    assert.equal(issued.handoff.status,'eligible');
    result=await service.handoff({receiptId:issued.handoff.receiptId,requestId:'synthetic-real-cycle-'+i,
      mode:'execute',user:f.user,readEvidence:async()=>makeEvidence()});
    if(result.verified)break;
    assert.equal(result.deviceAction,false);
    f.advance(10000);
  }
  assert.equal(result.verified,true);
  assert.equal(result.careCycle.state,'verified');
  assert.equal(f.calls(),1);
  assert.equal(f.frames(),0);
  const run=f.runtime.records().get(result.runId);
  assert.equal(run.context.harnessContextId,'synthetic-context-'+f.now());
  assert.equal(run.result.brightness,f.memory.value);
  const reopened=createCareCycleStore({db,now:f.now});reopened.recover();
  const stored=reopened.list({actor:{id:f.user.id,memberId:f.user.memberId},sourceKey:'synthetic-source',roomId:'synthetic-layout-room'});
  assert.equal(stored.some(row=>row.state==='verified'),true);
  assert.equal(f.calls(),1);
});
