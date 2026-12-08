const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createCareCycleStore}=require('../lib/care-cycle-store');
const {createHouseholdCareCycle}=require('../lib/services/household-care-cycle');

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-care-cycle-')),db=new DatabaseSync(path.join(dir,'care.sqlite'));
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  let clock=Date.now(),calls=0,receipt=0,handler=async()=>({mode:'execute',status:'verified',verified:true,runId:'synthetic-run',deviceAction:true,reason:'原执行器已完成设备回读'});
  const user={id:'synthetic-admin',memberId:'synthetic-member',role:'admin'},users=[{...user}];
  const state={haSourceScope:'synthetic-source',revision:1},layout={revision:1,rooms:[{id:'synthetic-room',spaceId:'synthetic-area'}]},runs=new Map();
  const definition={id:'synthetic-definition',revision:2,authorization:{revision:3}},runtime={active:true,records:()=>({get:id=>runs.get(id),list:({memberId,limit})=>[...runs].map(([id,run])=>({...run,id})).filter(run=>run.memberId===memberId).sort((a,b)=>b.startedAt-a.startedAt||a.id.localeCompare(b.id)).slice(0,limit)})};
  const run={startedAt:clock,completedAt:clock,kind:'lighting',mode:'auto',status:'succeeded',definitionId:definition.id,memberId:user.memberId,result:{verified:true,brightness:60},actions:[{entityId:'light.synthetic_main',domain:'light',service:'turn_on',status:'completed',verified:true}],context:{generation:1,definitionRevision:2,authorizationRevision:3,harnessPlanId:'synthetic-plan',harnessContextId:'synthetic-context',spaceId:'synthetic-canonical',entityId:'light.synthetic_main'}};runs.set('synthetic-run',run);
  const store=createCareCycleStore({db,now:()=>clock});
  const old={issue:({plan})=>({...plan,handoff:{status:'eligible',receiptId:'synthetic-receipt-'+(++receipt),definitionId:definition.id,reason:'现有授权匹配'}}),handoff:async input=>{calls++;input.assertAuthorized();return handler(input);}};
  const service=createHouseholdCareCycle({store,handoff:old,getHousehold:()=>state,getLayout:()=>layout,getUsers:()=>users,runtime,definitions:{list:()=>[definition],meta:()=>({generation:1})},resolveEventRooms:event=>event?.spaceId==='synthetic-canonical'?['synthetic-room']:[],now:()=>clock});
  function input(){const scope={roomId:'synthetic-room',spaceId:'synthetic-area'},packet={schemaVersion:1,mode:'observe',executable:false,scope,contextId:'synthetic-context',generatedAt:clock,expiresAt:clock+30000,system:{connection:'online'},readiness:{status:'ready'},facts:{occupancy:{value:'occupied',confidence:1,observedAt:clock,expiresAt:clock+30000},devices:[{entityId:'light.synthetic_main',domain:'light',state:'off',certainty:'observed',observedAt:clock}],environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:clock}]},identity:{status:'confirmed-self',isCurrentUser:true,canonicalSpaceId:'synthetic-canonical',expiresAt:clock+30000},memory:{status:'available',items:[{kind:'approved-preference',scene:'evening-lighting',attribute:'brightness',spaceId:scope.spaceId,value:60,updatedAt:clock-1000}]}};
    const plan={schemaVersion:1,mode:'observe',executable:false,scope,contextId:packet.contextId,planId:'synthetic-plan',generatedAt:clock,expiresAt:packet.expiresAt,skill:{id:'contextual-lighting',version:1},blockers:[],steps:[{id:'synthetic-candidate',executable:false,action:{type:'lighting.brightness',targetEntityId:'light.synthetic_main',brightness:60}}]};
    return {packet,plan,user,assertAuthorized(){}};}
  return {service,store,user,users,state,layout,runtime,runs,run,input,get calls(){return calls;},advance:ms=>clock+=ms,setHandler:value=>handler=value,
    execute:issued=>service.handoff({receiptId:issued.handoff.receiptId,requestId:'synthetic-request',mode:'execute',user,assertAuthorized(){}})};
}

test('trusted care judgment persists and delegates once through original handoff with verified readback',async t=>{
  const f=fixture(t),issued=f.service.issue(f.input());assert.equal(issued.careCycle.state,'proposed');assert.equal(issued.careCycle.judgment.status,'supported');assert.equal(issued.careCycle.executable,false);assert.equal(f.calls,0);
  const result=await f.execute(issued);assert.equal(result.status,'verified');assert.equal(result.careCycle.state,'verified');assert.equal(result.careCycle.runId,'synthetic-run');
  const repeated=await f.execute(issued);assert.equal(repeated.verified,true);assert.equal(f.calls,1);
  const history=f.service.history({roomId:'synthetic-room',user:f.user});assert.equal(history.cycles[0].state,'verified');assert.doesNotMatch(JSON.stringify(history),/sourceKey|synthetic-source|authorizationRevision|receiptId|actor|targetEntityId/);
});

test('unknown identity cannot be promoted into a personal lighting delegation',async t=>{
  const f=fixture(t),input=f.input();input.packet.identity={status:'unknown',isCurrentUser:false};input.packet.memory={status:'missing',items:[]};
  const issued=f.service.issue(input);assert.equal(issued.careCycle.judgment.status,'uncertain');assert.equal(issued.careCycle.state,'blocked');
  await assert.rejects(f.execute(issued));assert.equal(f.calls,0);
});

test('runtime proof mismatch is uncertain and duplicate/new-receipt submissions never retry the original action',async t=>{
  const f=fixture(t);f.run.context.authorizationRevision=4;const issued=f.service.issue(f.input());
  const result=await f.execute(issued);assert.equal(result.status,'uncertain');assert.equal(result.verified,false);assert.equal(result.careCycle.state,'uncertain');
  await f.execute(issued);assert.equal(f.calls,1);
  f.advance(1000);const fresh=f.service.issue(f.input());assert.equal(fresh.handoff.status,'blocked');assert.equal(fresh.handoff.receiptId,undefined);assert.equal(f.calls,1);
});

test('in-flight concurrent previews cannot expose a new eligible receipt for the same target',async t=>{
  const f=fixture(t);let finish;f.setHandler(()=>new Promise(resolve=>finish=resolve));const issued=f.service.issue(f.input());const pending=f.execute(issued);
  await Promise.resolve();f.advance(1000);const other=f.service.issue(f.input());assert.equal(other.handoff.status,'blocked');assert.equal(other.handoff.receiptId,undefined);
  await assert.rejects(f.execute(issued),/正在核对/);finish({mode:'execute',status:'running',verified:false,runId:'synthetic-pending',deviceAction:true,reason:'等待回读'});const result=await pending;assert.equal(result.careCycle.state,'verifying');assert.equal(f.calls,1);
});

test('source, layout, pause and user revocation prevent new execution and preserve in-flight uncertainty',async t=>{
  for(const mutate of [f=>f.state.haSourceScope='synthetic-replacement',f=>f.layout.revision++,f=>f.runtime.active=false,f=>f.users[0].disabled=true]){
    const f=fixture(t),issued=f.service.issue(f.input());mutate(f);await assert.rejects(f.execute(issued));assert.equal(f.calls,0);
  }
  const f=fixture(t);f.setHandler(async()=>{f.state.haSourceScope='synthetic-other';throw Error('synthetic connection loss');});const issued=f.service.issue(f.input());await assert.rejects(f.execute(issued));assert.equal(f.calls,1);
  const row=f.store.get({id:issued.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}});assert.equal(row.state,'uncertain');
});

test('history and event observation reconcile a late original runtime proof without executing',async t=>{
  const f=fixture(t);f.setHandler(async()=>({mode:'execute',status:'running',verified:false,runId:'synthetic-late',deviceAction:true,reason:'原运行等待回读'}));const issued=f.service.issue(f.input());
  assert.equal((await f.execute(issued)).careCycle.state,'verifying');f.runs.set('synthetic-late',f.run);
  const history=f.service.history({roomId:'synthetic-room',user:f.user});assert.equal(history.cycles[0].state,'verified');assert.equal(f.calls,1);
  assert.equal(f.service.observe({type:'device.state.observed',observationKind:'snapshot'}),0);assert.equal(f.calls,1);
});

test('meaningful same-room changes require replanning but repeated snapshots and unrelated rooms do not',t=>{
  const f=fixture(t),issued=f.service.issue(f.input());f.service.observe({type:'device.state.observed',spaceId:'synthetic-canonical',observationKind:'snapshot'});
  assert.equal(f.service.history({roomId:'synthetic-room',user:f.user}).cycles[0].state,'proposed');
  f.service.observe({type:'space.occupancy.observed',spaceId:'unrelated',sourceScope:'synthetic-source'});assert.equal(f.service.history({roomId:'synthetic-room',user:f.user}).cycles[0].state,'proposed');
  f.service.observe({type:'space.occupancy.observed',spaceId:'synthetic-canonical',sourceScope:'synthetic-source'});assert.equal(f.service.history({roomId:'synthetic-room',user:f.user}).cycles[0].state,'replan-required');assert.equal(f.calls,0);
});

test('restart recovery never resumes queued work or accepts an old receipt',async t=>{
  const f=fixture(t);f.setHandler(async()=>({mode:'execute',status:'running',verified:false,runId:'synthetic-pending',deviceAction:true,reason:'等待回读'}));const issued=f.service.issue(f.input());await f.execute(issued);f.service.recover();
  assert.equal(f.service.history({roomId:'synthetic-room',user:f.user}).cycles[0].state,'uncertain');await f.execute(issued);assert.equal(f.calls,1);
});

test('persistence failure before delegate stops action; after delegate uncertainty never causes retry',async t=>{
  const f=fixture(t),issued=f.service.issue(f.input()),transition=f.store.transition;f.store.transition=input=>{if(input.state==='submitted')throw Error('synthetic disk failure');return transition(input);};
  await assert.rejects(f.execute(issued),/disk failure/);assert.equal(f.calls,0);f.store.transition=transition;
  f.setHandler(async()=>{throw Error('synthetic upstream timeout');});await assert.rejects(f.execute(issued),/timeout/);assert.equal(f.calls,1);await f.execute(issued);assert.equal(f.calls,1);
});

test('history enforces actor and room ownership and stays bounded',t=>{
  const f=fixture(t);f.service.issue(f.input());assert.throws(()=>f.service.history({roomId:'synthetic-room',user:{...f.user,role:'member'}}),e=>e.status===403);
  f.users.push({id:'synthetic-other',memberId:'synthetic-other-member',role:'admin'});const other={id:'synthetic-other',memberId:'synthetic-other-member',role:'admin'};
  assert.deepEqual(f.service.history({roomId:'synthetic-room',user:other}).cycles,[]);assert.throws(()=>f.service.history({roomId:'unknown',user:f.user}),e=>e.status===409);
  assert.ok(Buffer.byteLength(JSON.stringify(f.service.history({roomId:'synthetic-room',user:f.user})))<=24576);
});

test('late actor/source/layout change after accepted result withholds disclosure and preserves run reference as uncertain',async t=>{
  for(const mutate of [f=>f.users[0].disabled=true,f=>f.state.haSourceScope='synthetic-switched-source',f=>f.layout.revision++]){
    const f=fixture(t);f.setHandler(async()=>{mutate(f);return {mode:'execute',status:'verified',verified:true,runId:'synthetic-run',deviceAction:true,reason:'回读完成'};});
    const issued=f.service.issue(f.input());await assert.rejects(f.execute(issued));assert.equal(f.calls,1);
    const row=f.store.get({id:issued.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}});assert.equal(row.state,'uncertain');assert.equal(row.runId,'synthetic-run');
  }
});

test('matching actor and target alone cannot attribute unrelated runtime provenance or brightness',async t=>{
  for(const mutate of [run=>run.context.harnessPlanId='unrelated-plan',run=>run.context.harnessContextId='unrelated-context',run=>run.context.spaceId='another-space',run=>run.result.brightness=45,run=>run.actions[0].params={brightness_pct:45}]){
    const f=fixture(t);mutate(f.run);const issued=f.service.issue(f.input()),result=await f.execute(issued);assert.equal(result.careCycle.state,'uncertain');assert.equal(result.verified,false);assert.equal(f.calls,1);
  }
});

test('a timeout without runId resolves only a later unique exact runtime proof, never by retry',async t=>{
  const f=fixture(t);f.runs.clear();f.setHandler(async()=>{throw Error('synthetic timeout before run ID');});
  const issued=f.service.issue(f.input());await assert.rejects(f.execute(issued),/before run ID/);assert.equal(f.calls,1);
  assert.equal(f.service.history({roomId:'synthetic-room',user:f.user}).cycles[0].state,'uncertain');
  f.advance(1000);f.run.startedAt+=500;f.run.completedAt+=500;f.runs.set('synthetic-discovered',f.run);
  const history=f.service.history({roomId:'synthetic-room',user:f.user});assert.equal(history.cycles[0].state,'verified');assert.equal(history.cycles[0].runId,'synthetic-discovered');assert.equal(f.calls,1);
  assert.equal((await f.execute(issued)).careCycle.state,'verified');assert.equal(f.calls,1);
});

test('missing runId discovery rejects unrelated, old, multiple, incomplete-window and wrong-source evidence',async t=>{
  for(const variant of ['unrelated','old','multiple','full-window','source','completion-missing','completion-nan']){
    const f=fixture(t);f.runs.clear();f.setHandler(async()=>{throw Error('synthetic missing run');});const issued=f.service.issue(f.input());await assert.rejects(f.execute(issued));
    const candidate=structuredClone(f.run);
    if(variant==='unrelated')candidate.context.harnessContextId='unrelated-context';
    if(variant==='old'){candidate.startedAt--;candidate.completedAt--;}
    if(variant==='completion-missing')delete candidate.completedAt;
    if(variant==='completion-nan')candidate.completedAt=NaN;
    f.runs.set('synthetic-candidate',candidate);
    if(variant==='multiple')f.runs.set('synthetic-second-candidate',structuredClone(candidate));
    if(variant==='full-window')for(let i=0;i<99;i++)f.runs.set('synthetic-unrelated-'+i,{...structuredClone(candidate),context:{...candidate.context,harnessPlanId:'unrelated-plan-'+i}});
    if(variant==='source')f.state.haSourceScope='synthetic-replacement';
    f.service.observe({type:'device.state.observed',observationKind:'snapshot'});
    const row=f.store.get({id:issued.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}});assert.equal(row.state,'uncertain',variant);assert.equal(row.runId,undefined,variant);assert.equal(f.calls,1,variant);
  }
});

test('a fresh preview supersedes idle intent after a snapshot while identical semantic heartbeat does not',async t=>{
  const f=fixture(t),old=f.service.issue(f.input());
  f.service.observe({type:'environment.observed',spaceId:'synthetic-canonical',sourceScope:'synthetic-source',observationKind:'snapshot'});
  f.advance(1000);f.service.issue(f.input());
  assert.equal(f.store.get({id:old.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}}).state,'proposed');
  const next=f.input();next.packet.contextId='synthetic-new-context';next.plan.contextId=next.packet.contextId;next.plan.planId='synthetic-new-plan';next.packet.facts.environment[0].value=200;
  const replacement=f.service.issue(next);assert.equal(replacement.careCycle.judgment.status,'supported');assert.equal(replacement.careCycle.judgment.decision,'hold');
  assert.equal(f.store.get({id:old.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}}).state,'replan-required');
  await assert.rejects(f.execute(old));assert.equal(f.calls,0);
});

test('a new context never supersedes unresolved dispatched intent or exposes a retry receipt',async t=>{
  const f=fixture(t);f.runs.clear();f.setHandler(async()=>{throw Error('synthetic unknown side effect');});
  const old=f.service.issue(f.input());await assert.rejects(f.execute(old));assert.equal(f.calls,1);
  f.advance(1000);const next=f.input();next.packet.contextId='synthetic-new-context';next.plan.contextId=next.packet.contextId;next.plan.planId='synthetic-new-plan';
  const replacement=f.service.issue(next);assert.equal(replacement.handoff.status,'blocked');assert.equal(replacement.handoff.receiptId,undefined);
  assert.equal(f.store.get({id:old.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}}).state,'uncertain');assert.equal(f.calls,1);
});

test('explicit manual takeover invalidates only the relevant idle care plan and never executes',t=>{
  const f=fixture(t),issued=f.service.issue(f.input());
  f.service.observe({type:'command.requested',spaceId:'another-room',sourceScope:'synthetic-source',payload:{entityId:'light.synthetic_elsewhere'}});
  assert.equal(f.store.get({id:issued.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}}).state,'proposed');
  f.service.observe({type:'command.requested',spaceId:'synthetic-canonical',sourceScope:'synthetic-source',payload:{entityId:'light.synthetic_main'}});
  assert.equal(f.store.get({id:issued.careCycle.id,actor:{id:f.user.id,memberId:f.user.memberId}}).state,'replan-required');assert.equal(f.calls,0);
});
