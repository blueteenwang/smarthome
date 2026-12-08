const test = require('node:test');
const assert = require('node:assert/strict');
const {createLightingAuthorizedRecheck} = require('../lib/services/lighting-authorized-recheck');

// Synthetic evidence only. This file never connects to HA or a configured model.
function recheckFixture(options = {}) {
  let at = new Date(2026, 0, 1, 20).getTime();
  const user = {id:'synthetic-account',memberId:'synthetic-member',role:'admin'};
  const versions = {generation:1,revision:2,authorizationRevision:3};
  const plan = {id:'synthetic-plan',automationId:'synthetic-definition',mode:'execute',spaceId:'synthetic-room',entityId:'light.synthetic_handoff',ownerId:user.memberId,allowedMemberIds:[user.memberId],generation:1,aggregateRevision:2,authorizationRevision:3,version:2};
  const value = v => ({value:v,updatedAt:at,since:at-20000,confidence:1});
  const state = {spaces:{'synthetic-room':{occupancy:value('occupied'),environment:{illuminance:value(20)}}},devices:{'light.synthetic_handoff':{entityId:'light.synthetic_handoff',domain:'light',spaceId:'synthetic-room',name:'演示主灯',available:true,state:value('off'),attributes:{supported_color_modes:['brightness']}}}};
  const memory = {id:'synthetic-approved-memory',kind:'preference',status:'active',predicate:'preference.approved',scopeId:user.memberId,value:60,updatedAt:at-1000,metadata:{context:{spaceId:plan.spaceId,scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'}}};
  let active = true, busy = false, reads = 0, evaluations = 0, grantChecks = 0;
  let recheck;
  const args = {
    now:()=>at, definitions:{get:()=>({policy:{type:"lighting"}}),assertExecutable(id,v,action){grantChecks++;assert.equal(id,plan.automationId);assert.deepEqual(v,versions);assert.deepEqual(action,{entityId:plan.entityId,domain:'light',service:'turn_on',params:{brightness_pct:60}});if(!active)throw Object.assign(Error('revoked'),{status:409});}},
    readPlan:id=>id===plan.automationId?plan:null,mode:()=>({canExecute:active}),activeUser:id=>id===user.memberId?user:null,snapshot:()=>structuredClone(state),identity:{resolve:()=>({status:'confirmed',memberId:user.memberId})},resolveSpace:d=>d.spaceId,
    readMemories:async()=>{reads++;return [memory];},claim:()=>{if(busy)return null;busy=true;return {current:()=>active};},release:()=>{busy=false;},evaluate:async()=>{evaluations++;},readOutcome:()=>null,timeoutMs:50,memoryTimeoutMs:30,
    ...options,
  };
  recheck=createLightingAuthorizedRecheck(args);
  return {recheck,args,user,versions,plan,state,memory,request:extra=>recheck.request({user,definitionId:plan.automationId,versions,expectedBrightness:60,expectedMemoryUpdatedAt:memory.updatedAt,...extra}),get reads(){return reads;},get evaluations(){return evaluations;},get grantChecks(){return grantChecks;},get busy(){return busy;},revoke(){active=false;},advance(n){at+=n;}};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('authorised recheck delegates only the chosen existing plan without declaring unverified success',async()=>{
  const f=recheckFixture();const result=await f.request();
  assert.equal(f.evaluations,1);assert.ok(f.grantChecks>=2);assert.equal(result.status,'waiting');assert.equal(result.verified,false);assert.equal(result.deviceAction,false);assert.equal(f.busy,false);
});

test('unsupported actor, versions, pending target or already-on lamp never reaches evaluation',async()=>{
  for(const setup of [f=>({user:{...f.user,role:'member'}}),f=>({versions:{...f.versions,revision:999}}),f=>{f.state.devices[f.plan.entityId].state.value='on';return {};}]){
    const f=recheckFixture();const result=await f.request(setup(f));assert.equal(result.status,'blocked');assert.equal(f.evaluations,0);
  }
  const pending=recheckFixture({hasPendingTarget:()=>true});assert.equal((await pending.request()).status,'blocked');assert.equal(pending.reads,0);
});

test('same-value preference version drift blocks handoff instead of silently adopting newer memory',async()=>{
  const f=recheckFixture();const expected=f.memory.updatedAt;f.memory.updatedAt++;
  const result=await f.request({expectedMemoryUpdatedAt:expected});assert.equal(result.status,'blocked');assert.equal(f.evaluations,0);
});

test('actor revocation during memory lookup rejects before the existing evaluator can run',async()=>{
  const gate=deferred();const f=recheckFixture({readMemories:()=>gate.promise});const pending=f.request();await Promise.resolve();f.user.role='member';gate.resolve([f.memory]);
  await assert.rejects(pending,e=>e.status===403);assert.equal(f.evaluations,0);assert.equal(f.busy,false);
});

test('captured effect restriction expires with request and cannot authorise a late cached runner',async()=>{
  let captured;const f=recheckFixture({evaluate:async(plan)=>{captured=f.recheck.capture(plan.id,{type:'propose-on',brightness:60});}});
  await f.request();assert.equal(typeof captured,'function');assert.throws(captured,/结束/);assert.equal(f.recheck.matches(f.plan.id,{memory:{brightness:70}}),true);
});

test('the request restriction rejects changed brightness before any existing executor is reached',async()=>{
  let attempted=false;const f=recheckFixture({evaluate:async plan=>{f.recheck.capture(plan.id,{type:'propose-on',brightness:61});attempted=true;}});
  const result=await f.request();assert.equal(attempted,false);assert.equal(result.status,'blocked');assert.equal(result.deviceAction,false);
});

test('a non-cooperative in-flight evaluation cannot hang handoff beyond its deadline or revive late effects',async()=>{
  const gate=deferred();let captured;
  const f=recheckFixture({timeoutMs:15,evaluate:async plan=>{captured=f.recheck.capture(plan.id,{type:'propose-on',brightness:60});await gate.promise;}});
  const pending=f.request();let timer;
  const result=await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(()=>resolve({status:'test-deadline-exceeded'}),100);})]);
  clearTimeout(timer);const repeated=await f.request();gate.resolve();await pending;
  assert.notEqual(result.status,'test-deadline-exceeded','total deadline must settle the request even when provider ignores cancellation');assert.equal(result.status,'uncertain');assert.equal(result.verified,false);assert.throws(captured,/结束|取消/);assert.equal(repeated.status,'blocked');assert.equal(f.busy,false);
});

const {createHouseholdPlanHandoff}=require('../lib/services/household-plan-handoff');
const Plan=require('../lib/household-observation-plan');
function handoffFixture(options={}){
 let at=new Date(2026,0,1,20).getTime(),active=true,calls=0,granted=true;
 const user={id:'synthetic-admin-handoff',memberId:'synthetic-member-handoff',role:'admin'},entityId='light.synthetic_handoff_service';
 const packet={schemaVersion:1,mode:'observe',executable:false,scope:{roomId:'synthetic-room',spaceId:'synthetic-area'},contextId:'synthetic-context',generatedAt:at,expiresAt:at+15000,facts:{occupancy:{value:'occupied',confidence:1,observedAt:at},devices:[{entityId,domain:'light',state:'off',certainty:'observed',observedAt:at,attributes:{brightness:0}}],environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:at}],activities:[],furnishings:[],geometry:null},identity:{status:'confirmed-self',isCurrentUser:true,canonicalSpaceId:'synthetic-canonical-room'},memory:{status:'available',items:[{kind:'approved-preference',scene:'evening-lighting',attribute:'brightness',spaceId:'synthetic-area',value:60,updatedAt:at-1000,expiresAt:at+15000}]},history:[],knowledge:{version:'household-context-v1',constraints:['observe-only','unknown-is-not-fact','own-approved-memory'].map(code=>({code}))},system:{connection:'online'},readiness:{status:'ready',gaps:[]},budget:{omitted:{devices:0}}};
 const catalog={devices:[{entity_id:entityId,state:'off',attributes:{friendly_name:'演示主灯',supported_color_modes:['brightness']}}]};
 const def={id:'synthetic-authorised-definition',name:'演示照明',revision:2,mode:'auto',authorization:{revision:3},policy:{type:'lighting'},scope:{spaceIds:['synthetic-canonical-room'],memberIds:[user.memberId]},actions:[{entityId,domain:'light',service:'turn_on'}],preferenceUse:{scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'}};
 const definitions={list:()=>[def],meta:()=>({generation:1}),assertExecutable(id,versions,action){assert.equal(id,def.id);if(!granted||def.mode!=='auto')throw Error('grant revoked');assert.equal(versions.revision,def.revision);assert.equal(versions.authorizationRevision,def.authorization.revision);assert.equal(action.params.brightness_pct,60);}};
 const run={kind:'lighting',mode:'auto',status:'succeeded',definitionId:def.id,memberId:user.memberId,result:{verified:true},actions:[{entityId,domain:'light',service:'turn_on',status:'completed',verified:true}],context:{generation:1,definitionRevision:2,authorizationRevision:3}};
 const service=createHouseholdPlanHandoff({definitions,runtime:{get active(){return active;},records:()=>({get:()=>options.invalidRun?null:run})},Care:{requestAuthorizedRecheck:async input=>{calls++;input.assertAuthorized();return options.care?options.care(input):{status:'waiting',reason:'合成策略等待',verified:false,deviceAction:false};}},now:()=>at});
 const evidence=()=>({packet:structuredClone(packet),catalog:structuredClone(catalog),assertCurrent(){if(!active)throw Object.assign(Error('source changed'),{status:409});},assertBoundary(){if(!active)throw Object.assign(Error('source changed'),{status:409});}});
 const issue=()=>service.issue({plan:Plan.buildObservationPlan({packet,catalog,now:at}),packet,catalog,user,assertBoundary:options.assertBoundary||(()=>{})});
 const plan=issue();assert.equal(plan.steps[0].action.brightness,60);assert.equal(plan.handoff.status,'eligible');
 return {service,user,packet,catalog,def,plan,issue,evidence,definitions,get calls(){return calls;},advance:n=>at+=n,revoke(){granted=false;},disconnect(){active=false;},handoff:(extra={})=>service.handoff({receiptId:plan.handoff.receiptId,requestId:'synthetic-handoff-request',user,readEvidence:async()=>evidence(),...extra})};
}

test('receipt issue and omitted-mode handoff remain observe-only without invoking the existing runtime owner',async()=>{
 const f=handoffFixture();assert.equal(f.plan.executable,false);assert.equal(f.plan.mode,'observe');assert.equal(f.calls,0);const result=await f.handoff();assert.equal(result.mode,'observe');assert.equal(result.deviceAction,false);assert.equal(f.calls,0);
 const executed=await f.handoff({mode:'execute'});assert.equal(executed.mode,'execute');assert.equal(executed.verified,false);assert.equal(f.calls,1);
});

test('opaque receipt binds account and member and does not survive service restart or expiry',async()=>{
 const fresh=createHouseholdPlanHandoff();const original=handoffFixture();await assert.rejects(fresh.handoff({receiptId:original.plan.handoff.receiptId,requestId:'synthetic-restart-request',user:original.user}),error=>error.status===409);
 for(const mutation of ['account','member','expiry','unknown']){const f=handoffFixture();const extra={mode:'execute'};if(mutation==='account')extra.user={...f.user,id:'synthetic-other-account'};if(mutation==='member')extra.user={...f.user,memberId:'synthetic-other-member'};if(mutation==='expiry')f.advance(15001);if(mutation==='unknown')extra.receiptId='00000000-0000-4000-8000-000000000000';await assert.rejects(f.handoff(extra),error=>[403,409].includes(error.status));assert.equal(f.calls,0,mutation);}
});

test('semantic state, capability, preference version and grant changes invalidate old receipts before delegation',async()=>{
 for(const mutation of ['state','capability','memory','grant','revision','pause']){const f=handoffFixture();if(mutation==='state')f.packet.facts.devices[0].state='on';if(mutation==='capability')f.catalog.devices[0].attributes.supported_color_modes=['onoff'];if(mutation==='memory')f.packet.memory.items[0].updatedAt++;if(mutation==='grant')f.revoke();if(mutation==='revision')f.def.revision++;if(mutation==='pause')f.disconnect();await assert.rejects(f.handoff({mode:'execute'}),error=>error.status===409);assert.equal(f.calls,0,mutation);}
});

test('in-flight receipt claims and completed replies prevent duplicate delegation even with different request IDs',async()=>{
 const gate=deferred(),f=handoffFixture({care:async()=>{await gate.promise;return {status:'verified',reason:'合成回读通过',verified:true,deviceAction:true,runId:'synthetic-existing-run'};}});
 const first=f.handoff({mode:'execute'});await Promise.resolve();await Promise.resolve();await assert.rejects(f.handoff({mode:'execute',requestId:'synthetic-another-request'}),error=>error.status===409);gate.resolve();const result=await first;assert.equal(result.verified,true);assert.deepEqual(await f.handoff({mode:'execute',requestId:'synthetic-third-request'}),result);assert.equal(f.calls,1);
});

test('a failed delegated attempt consumes that receipt as uncertain and is never silently retried',async()=>{
 const f=handoffFixture({care:async()=>{throw Error('synthetic downstream failure');}});await assert.rejects(f.handoff({mode:'execute'}));const retry=await f.handoff({mode:'execute',requestId:'synthetic-retry-request'});assert.equal(retry.status,'uncertain');assert.equal(retry.verified,false);assert.equal(f.calls,1);
});

test('handoff uses the original boundary during delegated async work, without requiring expected lamp transition to remain off',async()=>{
 const gate=deferred(),f=handoffFixture({care:async input=>{await gate.promise;input.assertAuthorized();return {status:'verified',reason:'合成验证',verified:true};}});const pending=f.handoff({mode:'execute'});await Promise.resolve();await Promise.resolve();f.disconnect();gate.resolve();await assert.rejects(pending,error=>error.status===409);assert.equal(f.calls,1);
});

const {Readable}=require('node:stream');const {EventEmitter}=require('node:events');
const {handleHome3dHandoff}=require('../lib/routes/home3d-handoff');
async function transport(input,query=''){
 const req=Readable.from([Buffer.from(JSON.stringify(input))]);req.url='/api/home3d/agent-plan/handoff'+query;req.account={id:'synthetic-admin',memberId:'synthetic-member',role:'admin'};const res=new EventEmitter();let calls=0,reply;
 await handleHome3dHandoff({req,res,url:new URL(req.url,'http://localhost'),PlanHandoff:{handoff:async args=>{calls++;assert.equal(args.mode,'observe');return {mode:'observe',status:'waiting',verified:false,deviceAction:false};}},readEvidence:async()=>({}),assertAuthorized(){},body:async r=>{const data=[];for await(const chunk of r)data.push(chunk);return Buffer.concat(data);},send:(_res,status,data)=>reply={status,data}});return {calls,reply};
}
test('HTTP handoff accepts only receipt/request/mode and defaults to observe, rejecting arbitrary action or query payloads',async()=>{
 const clean={receiptId:'00000000-0000-4000-8000-000000000000',requestId:'synthetic-request'};const ok=await transport(clean);assert.equal(ok.reply.status,200);assert.equal(ok.calls,1);
 for(const field of ['entityId','action','params','brightness','authorization','plan']){const result=await transport({...clean,[field]:{synthetic:true}});assert.equal(result.reply.status,400);assert.equal(result.calls,0,field);}
 for(const query of ['?mode=execute','?entityId=light.synthetic']){const result=await transport(clean,query);assert.equal(result.reply.status,400);assert.equal(result.calls,0);}
});

test('same-value source replacement still invalidates the originally issued boundary',async()=>{
 let changed=false;const f=handoffFixture({assertBoundary(){if(changed)throw Object.assign(Error('source generation replaced'),{status:409});}});changed=true;await assert.rejects(f.handoff({mode:'execute'}),e=>e.status===409);assert.equal(f.calls,0);
});

test('a forged action supplied to internal issue cannot receive an executable handoff receipt',()=>{
 const f=handoffFixture(),plan=structuredClone(f.plan);plan.steps[0].action.brightness=90;
 const result=f.service.issue({plan,packet:f.packet,catalog:f.catalog,user:f.user});assert.equal(result.handoff.status,'observe');assert.equal(result.handoff.receiptId,undefined);assert.equal(f.calls,0);
});

test('ambiguous existing definitions and wrong scope, member or preference contexts remain observation only',()=>{
 for(const mutation of ['duplicate','space','member','scene','mode']){const f=handoffFixture();if(mutation==='duplicate')f.definitions.list=()=>[f.def,{...f.def,id:'synthetic-second-definition'}];if(mutation==='space')f.def.scope.spaceIds=['synthetic-other-space'];if(mutation==='member')f.def.scope.memberIds=['synthetic-other-member'];if(mutation==='scene')f.def.preferenceUse.scene='synthetic-other-scene';if(mutation==='mode')f.def.mode='suggest';const result=f.issue();assert.equal(result.handoff.status,'observe',mutation);assert.equal(result.handoff.receiptId,undefined);assert.equal(f.calls,0);}
});

test('a helper claiming verified without a matching successful shared run cannot certify success or retry',async()=>{
 const f=handoffFixture({invalidRun:true,care:async()=>({status:'verified',reason:'not authoritative',verified:true,runId:'synthetic-missing-run'})});await assert.rejects(f.handoff({mode:'execute'}),e=>e.status===409);const repeat=await f.handoff({mode:'execute'});assert.equal(repeat.status,'uncertain');assert.equal(repeat.verified,false);assert.equal(f.calls,1);
});

const {authorizedRecheckFixture}=require('./helpers/authorized-recheck-fixture');
test('actual existing care/runtime rejects lux or capability changes while waiting on the target lookup',async t=>{
 for(const mutation of ['illuminance','capability']){
  const f=authorizedRecheckFixture(t),entered=deferred(),gate=deferred();f.setEntityReader(()=>{entered.resolve();return gate.promise;});
  const pending=f.request();await entered.promise;
  if(mutation==='illuminance')f.state.spaces['synthetic-room'].environment.illuminance.value=200;
  else f.state.devices['light.synthetic_recheck'].attributes.supported_color_modes=['onoff'];
  gate.resolve({entity_id:'light.synthetic_recheck',state:'off',attributes:{supported_color_modes:['brightness']}});
  const result=await pending;assert.notEqual(result.status,'verified',mutation);assert.equal(f.calls(),0,mutation);assert.equal(f.frames(),0);assert.equal(f.runtime.records().targets().length,0);
 }
});
