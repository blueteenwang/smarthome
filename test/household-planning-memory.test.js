// All events and actors below are synthetic; no model or device calls.
const test=require('node:test'),assert=require('node:assert/strict');
const {planningMemory}=require('../lib/household-planning-memory');
const {createHouseholdGoalPlanner}=require('../lib/services/household-goal-planner');
const at=Date.now(),sourceKey='synthetic-source',spaceId='synthetic-space';
const packet={schemaVersion:1,executable:false,mode:'observe',scope:{roomId:'synthetic-room',spaceId:'synthetic-registry'},identity:{canonicalSpaceId:spaceId},generatedAt:at,expiresAt:at+60000,system:{connection:'online'},facts:{occupancy:{value:'occupied',confidence:1,observedAt:at},environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:at}],devices:[{entityId:'light.synthetic',domain:'light',state:'off',certainty:'observed',observedAt:at}]}};
const plan={steps:[{action:{entityId:'light.synthetic'},requirements:[{kind:'occupancy',value:'occupied'},{kind:'environment',metric:'illuminance',operator:'lt',value:80}]}]};
const event=(id,type,payload={},extra={})=>({id,type,payload,sourceScope:sourceKey,spaceId,occurredAt:at-100,...extra});
const select=rows=>planningMemory({rows,plan,packet,sourceKey,spaceId,now:at});
test('only relevant fresh same-source same-room observations consistent with current facts support a plan',()=>{
 const rows=[event('synthetic-good','space.occupancy.observed',{active:true}),
 event('synthetic-wrong-source','space.occupancy.observed',{active:true},{sourceScope:'synthetic-other'}),
 event('synthetic-wrong-room','space.occupancy.observed',{active:true},{spaceId:'synthetic-other'}),
 event('synthetic-expired','space.occupancy.observed',{active:true,expiresAt:at-1}),
 event('synthetic-old','space.occupancy.observed',{active:true},{occurredAt:at-120000}),
 event('synthetic-empty','camera.targets.observed',{personCount:0}),
 event('synthetic-negative','space.occupancy.observed',{active:false}),
 event('synthetic-unrelated','environment.observed',{metric:'humidity',value:40,unit:'%'}),
 event('synthetic-contradiction','environment.observed',{metric:'illuminance',value:900,unit:'lx'}),
 event('synthetic-lux','environment.observed',{metric:'illuminance',value:20,unit:'lx'})];
 const result=select(rows);
 assert.deepEqual(result.evidence.map(row=>row.eventId),['synthetic-good','synthetic-lux']);
 assert.equal(result.memoryBasis.authorizesActions,false);assert.equal(result.memoryBasis.executable,false);
 assert.ok(result.memoryBasis.observations.some(row=>row.id==='synthetic-old'&&row.freshness==='expired'));
 assert.equal(result.memoryBasis.observations.some(row=>row.id==='synthetic-wrong-source'),false);
});
test('missing provenance and raw payload content never become supporting evidence or returned household data',()=>{
 const result=select([{id:'synthetic-unscoped'},event('synthetic-safe','space.occupancy.observed',{active:true,access_token:'synthetic-hidden-marker',image:'synthetic-hidden-marker'})]);
 assert.deepEqual(result.evidence.map(row=>row.eventId),['synthetic-safe']);
 assert.equal(JSON.stringify(result).includes('synthetic-hidden-marker'),false);
});
test('historical occupancy cannot make an otherwise authorized goal eligible or mint a task',()=>{
 const action={entityId:'light.synthetic',domain:'light',service:'turn_on',params:{}};
 const rule={id:'synthetic-rule',automationId:'synthetic-definition',policy:{logic:'all',durationSec:0,actionTarget:action,conditions:[{space:spaceId,kind:'occupancy',operator:'eq',value:'occupied'},{space:spaceId,kind:'environment',metric:'illuminance',operator:'lt',value:80}]}};
 let saved=0;
 const planner=createHouseholdGoalPlanner({now:()=>at,getHousehold:()=>({haSourceScope:sourceKey}),store:{queryEvents:()=>[event('synthetic-history','space.occupancy.observed',{active:true},{occurredAt:at-120000})],listTasks:()=>[],saveTask(){saved++;}},definitions:{list:()=>[{id:'synthetic-definition',policy:{type:'structured'},mode:'auto',actions:[action],scope:{spaceIds:[spaceId]},revision:1,authorization:{revision:1}}],meta:()=>({generation:1}),assertExecutable(){}},runtime:{active:true},AutomationEngine:{rules:[rule],assertDispatchable(){},assertPolicyEvidence(){},evaluatePolicy:()=>({matched:true})}});
 const result=planner.preview({goal:'reading',packet,catalog:{devices:[{entity_id:'light.synthetic',state:'off',attributes:{}}]},user:{id:'synthetic-admin',memberId:'synthetic-member',role:'admin'}});
 assert.equal(result.handoff.status,'blocked');assert.equal(result.handoff.receiptId,undefined);assert.equal(saved,0);
 assert.equal(result.memoryBasis.observations[0].id,'synthetic-history');assert.equal(result.memoryBasis.authorizesActions,false);
});
