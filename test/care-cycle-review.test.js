const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createCareCycleStore}=require('../lib/care-cycle-store');
const {createHouseholdCareCycle}=require('../lib/services/household-care-cycle');
function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());let at=Date.now(),count=0,receipt=0,handler;
 const actor={id:'synthetic-admin',memberId:'synthetic-member'},user={...actor,role:'admin'},users=[{...user}];
 const household={haSourceScope:'synthetic-source'},layout={revision:1,rooms:[{id:'synthetic-room',spaceId:'synthetic-space'}]};
 const definition={id:'synthetic-definition',revision:1,authorization:{revision:1}},runs=new Map();
 const run={kind:'lighting',mode:'auto',status:'succeeded',definitionId:definition.id,memberId:actor.memberId,result:{verified:true,brightness:60},context:{generation:1,definitionRevision:1,authorizationRevision:1,harnessPlanId:'synthetic-plan',harnessContextId:'synthetic-context',spaceId:'synthetic-canonical',entityId:'light.synthetic'},actions:[{entityId:'light.synthetic',domain:'light',service:'turn_on',status:'completed',verified:true,params:{brightness_pct:60}}]};runs.set('synthetic-run',run);
 const runtime={active:true,records:()=>runs},store=createCareCycleStore({db,now:()=>at});
 const outcome=()=>({mode:'execute',status:'verified',verified:true,runId:'synthetic-run',deviceAction:true,reason:'合成回读结果'});handler=async()=>outcome();
 const handoff={issue:({plan})=>({...plan,handoff:{status:'eligible',receiptId:'synthetic-receipt-'+(++receipt),definitionId:definition.id}}),handoff:async input=>{count++;input.assertAuthorized();return handler(input);}};
 const service=createHouseholdCareCycle({store,handoff,getHousehold:()=>household,getLayout:()=>layout,getUsers:()=>users,runtime,definitions:{list:()=>[definition],meta:()=>({generation:1})},resolveEventRooms:()=>['synthetic-room'],now:()=>at});
 const input=()=>{const scope={roomId:'synthetic-room',spaceId:'synthetic-space'};return {user,assertAuthorized(){},packet:{schemaVersion:1,mode:'observe',executable:false,scope,contextId:'synthetic-context',generatedAt:at,expiresAt:at+30000,system:{connection:'online'},readiness:{status:'ready'},facts:{occupancy:{value:'occupied',confidence:1,observedAt:at,expiresAt:at+30000},environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:at}],devices:[{entityId:'light.synthetic',domain:'light',state:'off',certainty:'observed',observedAt:at}]},identity:{status:'confirmed-self',isCurrentUser:true,canonicalSpaceId:'synthetic-canonical',expiresAt:at+30000},memory:{status:'available',items:[{kind:'approved-preference',scene:'evening-lighting',attribute:'brightness',spaceId:scope.spaceId,value:60,updatedAt:at-1000}]}},plan:{schemaVersion:1,mode:'observe',executable:false,scope,contextId:'synthetic-context',planId:'synthetic-plan',generatedAt:at,expiresAt:at+30000,skill:{id:'contextual-lighting',version:1},blockers:[],steps:[{id:'synthetic-action',executable:false,action:{type:'lighting.brightness',targetEntityId:'light.synthetic',brightness:60}}]}};};
 return {db,store,service,actor,user,users,household,layout,runtime,definition,runs,run,input,outcome,get calls(){return count;},advance:ms=>at+=ms,setHandler:next=>handler=next,execute:issued=>service.handoff({receiptId:issued.handoff.receiptId,mode:'execute',requestId:'synthetic-request',user,assertAuthorized(){}})};
}

test('late actor/source/layout/pause boundary changes cannot return a fresh verified care response',async t=>{
 for(const mutate of [f=>f.users[0].disabled=true,f=>f.household.haSourceScope='synthetic-other-source',f=>f.layout.revision++,f=>f.runtime.active=false]){
  const f=setup(t),issued=f.service.issue(f.input());f.setHandler(async()=>{mutate(f);return f.outcome();});
  await assert.rejects(f.execute(issued));assert.equal(f.calls,1);
  const row=f.store.get({id:issued.careCycle.id,actor:f.actor});assert.ok(['uncertain','verifying','verified'].includes(row.state));assert.notEqual(row.state,'cancelled');
 }
});

test('unrelated verified runs and conflicting brightness never become the new care goal completion',async t=>{
 for(const mutate of [f=>f.run.context.harnessPlanId='synthetic-other-plan',f=>f.run.context.harnessContextId='synthetic-other-context',f=>f.run.context.spaceId='synthetic-other-space',f=>f.run.result.brightness=30,f=>f.run.actions[0].params.brightness_pct=30]){
  const f=setup(t);mutate(f);const result=await f.execute(f.service.issue(f.input()));assert.equal(result.verified,false);assert.equal(result.careCycle.state,'uncertain');assert.equal(f.calls,1);
 }
});

test('re-authorized plan with unchanged observed context obtains a new binding instead of a stale invalidated cycle',t=>{
 const f=setup(t),first=f.service.issue(f.input()),expiry=first.expiresAt;f.service.invalidate('synthetic authorization change');f.definition.authorization.revision++;f.advance(1000);
 const next=f.input();next.packet.expiresAt=expiry;next.plan.expiresAt=expiry;const revised=f.service.issue(next);
 assert.notEqual(revised.careCycle.id,first.careCycle.id);assert.equal(revised.careCycle.state,'proposed');assert.equal(revised.handoff.status,'eligible');
 const saved=f.store.get({id:revised.careCycle.id,actor:f.actor});assert.equal(saved.binding.authorizationRevision,2);assert.equal(f.calls,0);
});

test('expired unsubmitted previews do not permanently consume all active cycle capacity',t=>{
 const f=setup(t),issued=f.service.issue(f.input()),row=f.store.get({id:issued.careCycle.id,actor:f.actor});
 const make=(number,expiresAt)=>({actor:f.actor,sourceKey:row.sourceKey,layoutRevision:row.layoutRevision,roomId:row.roomId,spaceId:row.spaceId,planId:'synthetic-plan-'+number,contextId:'synthetic-context-'+number,expiresAt,description:{...row.description,expiresAt,judgment:{...row.description.judgment,evidence:row.description.judgment.evidence.map(item=>({...item,observedAt:item.observedAt+(expiresAt-row.expiresAt),expiresAt:item.expiresAt+(expiresAt-row.expiresAt)}))}},binding:row.binding});
 for(let i=1;i<100;i++)f.store.create(make(i,row.expiresAt));f.advance(60000);
 const created=f.store.create(make(101,row.expiresAt+60000));assert.equal(created.state,'proposed');assert.ok(f.store.pending().length<100);
});

test('missing-runId recovery uses only unique complete bounded provenance evidence and never executes again',async t=>{
 for(const variant of ['unique','multiple','missing-completion','nan-completion','old','full-window','source']){
  const f=setup(t);f.runs.clear();f.runtime.records=()=>({get:id=>f.runs.get(id),list:({memberId,limit})=>[...f.runs].map(([id,run])=>({...run,id})).filter(run=>run.memberId===memberId).sort((a,b)=>b.startedAt-a.startedAt||b.id.localeCompare(a.id)).slice(0,limit)});
  f.setHandler(async()=>{throw Error('synthetic missing run ID');});const issued=f.service.issue(f.input());await assert.rejects(f.execute(issued));
  f.advance(1000);const candidate=structuredClone(f.run);candidate.startedAt=issued.careCycle.createdAt+10;candidate.completedAt=issued.careCycle.createdAt+20;
  if(variant==='missing-completion')delete candidate.completedAt;if(variant==='nan-completion')candidate.completedAt=NaN;if(variant==='old')candidate.startedAt=issued.careCycle.createdAt-1;
  f.runs.set('synthetic-discovered',candidate);
  if(variant==='multiple')f.runs.set('synthetic-second',structuredClone(candidate));
  if(variant==='full-window')for(let i=0;i<99;i++)f.runs.set('synthetic-other-'+i,{...structuredClone(candidate),context:{...candidate.context,harnessContextId:'synthetic-unrelated'}});
  if(variant==='source')f.household.haSourceScope='synthetic-other';
  f.service.observe({type:'device.state.observed',observationKind:'snapshot'});
  const row=f.store.get({id:issued.careCycle.id,actor:f.actor});assert.equal(row.state,variant==='unique'?'verified':'uncertain',variant);assert.equal(row.runId,variant==='unique'?'synthetic-discovered':undefined,variant);assert.equal(f.calls,1,variant);
 }
});

test('new trusted hold plan supersedes idle action intent but keeps unresolved dispatched intent blocked',async t=>{
 for(const inflight of [false,true]){
  const f=setup(t);f.runs.clear();if(inflight)f.setHandler(async()=>{throw Error('synthetic uncertain dispatch');});
  const first=f.service.issue(f.input());if(inflight)await assert.rejects(f.execute(first));f.advance(1000);
  const next=f.input();next.packet.contextId='synthetic-new-context';next.plan.contextId=next.packet.contextId;next.plan.planId='synthetic-new-plan';next.packet.facts.environment[0].value=200;
  const issued=f.service.issue(next),old=f.store.get({id:first.careCycle.id,actor:f.actor});
  assert.equal(old.state,inflight?'uncertain':'replan-required');assert.equal(issued.careCycle.judgment.decision,'hold');
  if(inflight){assert.equal(issued.handoff.status,'blocked');assert.equal(issued.handoff.receiptId,undefined);}
  if(inflight)assert.equal((await f.execute(first)).status,'uncertain');else await assert.rejects(f.execute(first));assert.equal(f.calls,inflight?1:0);
 }
});
