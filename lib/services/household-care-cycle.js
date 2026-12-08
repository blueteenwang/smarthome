const {createHash} = require('node:crypto');
const {buildCareCyclePlan} = require('../care-cycle-plan');
const text = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0,240) : '';
const fault = (message,status=409) => Object.assign(Error(message),{status});
const IN_FLIGHT = new Set(['submitted','verifying','uncertain']);
const FINAL = new Set(['verified','cancelled','expired','replan-required']);
const CHANGES = new Set(['command.requested','device.state.changed','space.occupancy.observed','environment.observed','activity.observed','person.identity.observed','camera.targets.observed']);
const actorOf = user => ({id:user?.id,memberId:user?.memberId});
const equalActor = (a,b) => a?.id===b?.id && a?.memberId===b?.memberId;

// A durable account of care intent and outcome, not an execution queue. The only
// delegate is the existing PlanHandoff, which owns its original authorization.
function createHouseholdCareCycle({store,handoff,getHousehold,getLayout,getUsers,
  runtime,definitions,resolveEventRooms=()=>[],now=Date.now}={}) {
  if (!store || !handoff?.issue || !handoff?.handoff || typeof getHousehold!=='function' || typeof getLayout!=='function' || typeof getUsers!=='function')
    throw Error('照顾闭环依赖不完整');
  const receipts = new Map();
  function active(actor) {
    return (getUsers()||[]).some(user => user?.id===actor.id && (user.memberId||user.id)===actor.memberId && user.role==='admin' && !user.disabled);
  }
  function authorize(user,assertAuthorized=()=>{}) {
    assertAuthorized();
    const actor=actorOf(user);
    if (user?.role!=='admin' || typeof actor.id!=='string' || !actor.id || typeof actor.memberId!=='string' || !actor.memberId || !active(actor))
      throw fault('当前管理员身份已失效，请重新登录后重试',403);
    return actor;
  }
  function boundary(roomId,spaceId) {
    const household=getHousehold(),layout=getLayout();
    const room=(layout?.rooms||[]).filter(row=>row?.id===roomId);
    if (room.length!==1 || !room[0].spaceId || (layout.rooms||[]).filter(other=>other?.spaceId===room[0].spaceId).length!==1 || spaceId!==undefined && room[0].spaceId!==spaceId)
      throw fault('空间已变化，请重新生成照顾计划');
    if (typeof household?.haSourceScope!=='string' || !household.haSourceScope || !Number.isSafeInteger(layout?.revision))
      throw fault('家庭来源尚未就绪，请重新读取',503);
    return {sourceKey:household.haSourceScope,layoutRevision:layout.revision,spaceId:room[0].spaceId};
  }
  function publicCycle(row) {
    if (!row) return null;
    let state=row.state,reason=row.reason;
    if (!FINAL.has(state) && row.layoutRevision!==getLayout()?.revision) {state=IN_FLIGHT.has(state)?'uncertain':'replan-required';reason='布局已变化，请重新核对照顾依据';}
    if (!FINAL.has(state) && runtime && runtime.active!==true) {state=IN_FLIGHT.has(state)?'uncertain':'blocked';reason='家庭自动化已暂停，保持当前状态';}
    if (now()>=row.expiresAt && !FINAL.has(state)) state=IN_FLIGHT.has(state)?'uncertain':'expired';
    return {id:row.id,revision:row.revision,state,
      judgment:structuredClone(row.description.judgment),goal:structuredClone(row.description.goal),
      steps:structuredClone(row.description.steps),expiresAt:row.expiresAt,createdAt:row.createdAt,updatedAt:row.updatedAt,executable:false,
      ...(reason?{reason:text(reason)}:{}),...(row.runId?{runId:row.runId}:{})};
  }
  function change(row,state,reason,extra={}) {
    return store.transition({id:row.id,actor:row.actor,expectedRevision:row.revision,
      expectedSourceKey:row.sourceKey,state,reason:text(reason),...extra});
  }
  function bindingFor(issued,packet) {
    const id=issued.handoff?.definitionId;
    const definition=typeof definitions?.list==='function' && definitions.list().find(row=>row.id===id);
    const target=issued.steps?.length===1 && issued.steps[0]?.action;
    if (!definition || target?.type!=='lighting.brightness' || packet.identity?.status!=='confirmed-self') return undefined;
    const generation=definitions.meta?.().generation;
    if (![generation,definition.revision,definition.authorization?.revision].every(n=>Number.isSafeInteger(n)&&n>=0)) return undefined;
    return {definitionId:id,targetEntityId:target.targetEntityId,generation,
      definitionRevision:definition.revision,authorizationRevision:definition.authorization.revision,brightness:target.brightness,canonicalSpaceId:packet.identity.canonicalSpaceId};
  }
  function proof(row,run) {
    const binding=row.binding;
    return Boolean(binding && run && run.kind==='lighting' && run.mode==='auto' && run.status==='succeeded' &&
      run.definitionId===binding.definitionId && run.memberId===row.actor.memberId && run.result?.verified===true &&
      run.context?.harnessPlanId===row.planId && run.context?.harnessContextId===row.contextId &&
      run.context?.spaceId===binding.canonicalSpaceId && run.context?.entityId===binding.targetEntityId &&
      (binding.brightness===undefined || run.result?.brightness===binding.brightness) &&
      run.context?.generation===binding.generation && run.context?.definitionRevision===binding.definitionRevision &&
      run.context?.authorizationRevision===binding.authorizationRevision && Array.isArray(run.actions) && run.actions.length>0 &&
      run.actions.every(action=>action.entityId===binding.targetEntityId && action.domain==='light' && action.service==='turn_on' && action.status==='completed' && action.verified===true &&
        (binding.brightness===undefined || action.params?.brightness_pct===undefined || action.params.brightness_pct===binding.brightness)));
  }
  function runFor(id) { return typeof id==='string' && typeof runtime?.records==='function' ? runtime.records()?.get(id) : null; }
  function verifiedRun(row) {
    if (row.runId) {const run=runFor(row.runId);return proof(row,run)?{id:row.runId,run}:null;}
    if([...receipts.values()].some(entry=>entry.id===row.id&&entry.busy))return null;
    // A timeout can hide the run ID even though the original runtime completed.
    // Resolve only one exact, recent provenance match; never use target proximity.
    if (!IN_FLIGHT.has(row.state) || row.sourceKey!==getHousehold()?.haSourceScope || !active(row.actor) ||
        typeof runtime?.records!=='function') return null;
    const records=runtime.records();if(typeof records?.list!=='function')return null;
    const users=getUsers()||[];
    if(users.filter(user=>!user.disabled&&user.role==='admin'&&(user.memberId||user.id)===row.actor.memberId).length!==1)return null;
    const rows=records.list({memberId:row.actor.memberId,limit:100});
    if(!Array.isArray(rows)||rows.length>100)return null;
    // The underlying store orders newest first. A full window must reach before
    // this cycle began, otherwise another matching run could be outside it.
    if(rows.some((run,index)=>!Number.isFinite(run?.startedAt)||index>0&&run.startedAt>rows[index-1].startedAt))return null;
    if(rows.length===100&&rows.at(-1).startedAt>=row.createdAt)return null;
    const matches=rows.filter(run=>typeof run?.id==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(run.id)&&
      run.startedAt>=row.createdAt&&run.startedAt<=now()&&
      Number.isFinite(run.completedAt)&&run.completedAt>=run.startedAt&&run.completedAt<=now()&&proof(row,run));
    return matches.length===1?{id:matches[0].id,run:matches[0]}:null;
  }
  function unresolved(candidate) {
    return store.pending({limit:100}).some(row=>{
      if(row.id===candidate.id || !IN_FLIGHT.has(row.state) || !equalActor(row.actor,candidate.actor) || row.sourceKey!==candidate.sourceKey || row.roomId!==candidate.roomId)return false;
      const completed=verifiedRun(row);if(completed){reconcile(row,'原运行已回读验证',completed);return false;}
      return row.contextId===candidate.contextId || row.binding?.targetEntityId===candidate.binding?.targetEntityId || row.binding?.definitionId===candidate.binding?.definitionId;
    });
  }
  function clean() {
    for (const [id,entry] of receipts) if (!entry.busy && entry.expiresAt<=now()) receipts.delete(id);
    while (receipts.size>100) { const entry=[...receipts].find(([,value])=>!value.busy);if(!entry)break;receipts.delete(entry[0]); }
  }
  function issue(input) {
    const actor=authorize(input.user,input.assertAuthorized),scope=boundary(input.packet?.scope?.roomId,input.packet?.scope?.spaceId);
    if (input.plan?.scope?.roomId!==input.packet.scope.roomId || input.plan?.scope?.spaceId!==input.packet.scope.spaceId)
      throw fault('照顾计划与空间依据不一致');
    const issued=handoff.issue(input),description=buildCareCyclePlan({packet:input.packet,plan:issued,now:now()});
    if(!equalActor(authorize(input.user,input.assertAuthorized),actor))throw fault('当前管理员已变化',403);
    const current=boundary(input.packet.scope.roomId,input.packet.scope.spaceId);
    if (current.sourceKey!==scope.sourceKey || current.layoutRevision!==scope.layoutRevision) throw fault('家庭来源或布局已变化');
    const binding=bindingFor(issued,input.packet);
    // A new trusted context supersedes idle intent even when its input arrived
    // as a snapshot. It must never erase a possibly dispatched original run.
    for (const previous of store.pending({limit:100})) {
      if (IN_FLIGHT.has(previous.state) || FINAL.has(previous.state) || !equalActor(previous.actor,actor) ||
          previous.sourceKey!==scope.sourceKey || previous.roomId!==input.packet.scope.roomId) continue;
      if (previous.planId!==input.plan.planId || previous.contextId!==input.packet.contextId || previous.layoutRevision!==scope.layoutRevision)
        change(previous,'replan-required','新的可信上下文已形成照顾计划，旧的未提交意图已被替代');
    }
    const idempotencyKey=createHash('sha256').update(JSON.stringify([actor,scope,input.plan.planId,input.packet.contextId,input.plan.generatedAt,binding])).digest('hex');
    let row=store.create({actor,sourceKey:scope.sourceKey,layoutRevision:scope.layoutRevision,
      roomId:input.packet.scope.roomId,spaceId:scope.spaceId,planId:input.plan.planId,
      contextId:input.packet.contextId,expiresAt:Math.min(input.plan.expiresAt,description.expiresAt),description,
      ...(binding?{binding}:{}),idempotencyKey});
    clean();
    if (unresolved(row) || issued.handoff?.status==='eligible' && !row.binding || IN_FLIGHT.has(row.state) || FINAL.has(row.state)) {
      if(['proposed','waiting'].includes(row.state))row=change(row,'blocked','已有照顾结果待核对，或运行绑定尚未完整；不会重复提交');
      const {receiptId,...view}=issued.handoff||{};
      return {...issued,handoff:{...view,status:'blocked',reason:'已有照顾结果待核对，或运行绑定尚未完整；不会重复提交'},careCycle:publicCycle(row)};
    }
    if (issued.handoff?.receiptId) receipts.set(issued.handoff.receiptId,{id:row.id,actor,expiresAt:row.expiresAt,busy:false,result:null});
    return {...issued,careCycle:publicCycle(row)};
  }
  async function delegate(input) {
    const actor=authorize(input.user,input.assertAuthorized),entry=receipts.get(input.receiptId);
    if (!entry || !equalActor(entry.actor,actor)) throw fault('照顾计划已过期或服务已重启，请重新生成');
    if (entry.busy) throw fault('此照顾计划正在核对，请查看运行记录，不要重复提交');
    let row=store.get({id:entry.id,actor});
    if (!row) throw fault('照顾计划暂不可读，请重新生成');
    if (entry.result) return {...structuredClone(entry.result),careCycle:publicCycle(row)};
    if (IN_FLIGHT.has(row.state) || FINAL.has(row.state)) {
      if (row.state==='verified') return {mode:input.mode||'observe',status:'verified',verified:true,runId:row.runId,reason:text(row.reason),careCycle:publicCycle(row)};
      throw fault(row.state==='uncertain'?'本次结果尚未确认，请核对原运行记录；不会自动重试':'照顾计划已失效，请重新生成');
    }
    const guard=()=>{
      if(!equalActor(authorize(input.user,input.assertAuthorized),actor))throw fault('当前管理员已变化',403);
      const current=boundary(row.roomId,row.spaceId);
      if (current.sourceKey!==row.sourceKey || current.layoutRevision!==row.layoutRevision || row.expiresAt<=now()) throw fault('照顾计划依据已变化或过期，请重新生成');
      if (runtime && runtime.active!==true) throw fault('家庭自动化已暂停，保持当前状态');
    };
    try {guard();} catch(error) {
      row=change(row,row.expiresAt<=now()?'expired':'replan-required',error.message);throw error;
    }
    if (!['observe','execute'].includes(input.mode||'observe')) throw fault('照顾请求模式无效',400);
    const execute=input.mode==='execute';
    if (execute && (row.state!=='proposed' || row.description.judgment.status!=='supported' || !row.binding))
      throw fault('当前照顾判断或授权依据不足，保持现状');
    if(execute&&unresolved(row)){row=change(row,'blocked','同一照顾目标的原运行结果待核对，不会重复提交');throw fault(row.reason);}
    entry.busy=true;
    let delegated=false,observedRunId;
    try {
      if (execute) row=change(row,'submitted','已交给原自动化执行者重新核对；结果尚未确认');
      delegated=true;
      const result=await handoff.handoff({...input,assertAuthorized:guard});
      if(typeof result?.runId==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(result.runId))observedRunId=result.runId;
      guard();
      const safe={status:result.status,reason:text(result.reason),verified:result.verified===true,
        ...(typeof result.deviceAction==='boolean'?{deviceAction:result.deviceAction}:{}),
        ...(typeof result.sessionId==='string'?{sessionId:result.sessionId}:{})};
      row=store.get({id:entry.id,actor});
      if (execute) {
        if (result.verified===true && typeof result.runId==='string' && proof(row,runFor(result.runId)))
          row=change(row,'verified',safe.reason,{runId:result.runId,result:safe});
        else if (result.verified===true) {
          safe.status='uncertain';safe.verified=false;safe.reason='原运行结果尚缺完整匹配证据，请查看运行记录';
          row=change(row,'uncertain',safe.reason,{...(typeof result.runId==='string'?{runId:result.runId}:{}),result:safe});
        } else if (result.deviceAction===false && ['blocked','waiting'].includes(result.status))
          row=change(row,'blocked',safe.reason,{result:safe});
        else row=change(row,typeof result.runId==='string'&&result.status==='running'?'verifying':'uncertain',safe.reason,
          {...(typeof result.runId==='string'?{runId:result.runId}:{}),result:safe});
      }
      const response={...result,...safe,careCycle:publicCycle(row)};
      if(execute) entry.result=response;
      return response;
    } catch (error) {
      if (execute && delegated) {
        const uncertain={mode:'execute',status:'uncertain',verified:false,reason:'已提交核对，结果尚未确认；请查看原运行记录，不会自动重试',...(observedRunId?{runId:observedRunId}:{})};
        entry.result=uncertain;
        try {const latest=store.get({id:entry.id,actor});if(latest&&!FINAL.has(latest.state)&&latest.state!=='uncertain')change(latest,'uncertain',uncertain.reason,{...(observedRunId?{runId:observedRunId}:{}),result:{status:uncertain.status,reason:uncertain.reason,verified:false}});}catch{}
      }
      throw error;
    } finally {entry.busy=false;}
  }
  function history({roomId,user,assertAuthorized=()=>{}}={}) {
    const actor=authorize(user,assertAuthorized),scope=boundary(roomId);
    const rows=store.list({actor,roomId,sourceKey:scope.sourceKey,limit:20});
    const cycles=rows.map(row=>{
      const completed=IN_FLIGHT.has(row.state)&&verifiedRun(row);
      if(completed)row=reconcile(row,'原运行已回读验证',completed);
      return publicCycle(row);
    });
    if(!equalActor(authorize(user,assertAuthorized),actor))throw fault('当前管理员已变化',403);
    const current=boundary(roomId,scope.spaceId);
    if(current.sourceKey!==scope.sourceKey||current.layoutRevision!==scope.layoutRevision)throw fault('家庭来源或布局已变化，请重新读取');
    let omitted=0;
    while(Buffer.byteLength(JSON.stringify({cycles,generatedAt:now(),omitted}))>24576){cycles.pop();omitted++;}
    return {cycles,generatedAt:now(),omitted};
  }
  function reconcile(row,reason,completed) {
    if (!IN_FLIGHT.has(row.state)) return change(row,'replan-required',reason);
    const verified=completed||verifiedRun(row);
    if (verified) return change(row,'verified','原执行器记录已完整回读验证',{runId:verified.id,result:{status:'verified',reason:'原执行器记录已完整回读验证',verified:true}});
    if (row.state!=='uncertain') return change(row,'uncertain',reason,{result:{status:'uncertain',reason:text(reason),verified:false}});
    return row;
  }
  function observe(event) {
    const household=getHousehold(),layout=getLayout(),affected=new Set(resolveEventRooms(event)||[]);
    let changed=0;
    for (const row of store.pending({limit:100})) {
      if (FINAL.has(row.state)) continue;
      const completed=IN_FLIGHT.has(row.state)&&verifiedRun(row);
      if (completed) {reconcile(row,'等待原运行结果',completed);changed++;continue;}
      const sourceChanged=row.sourceKey!==household?.haSourceScope || row.layoutRevision!==layout?.revision;
      const unavailable=!active(row.actor)||(runtime&&runtime.active!==true);
      if (sourceChanged||unavailable||row.expiresAt<=now()) {
        reconcile(row,sourceChanged?'家庭来源或布局已变化，需重新规划':unavailable?'成员权限或自动化运行状态已变化':'照顾依据已过期，需重新核对');changed++;continue;
      }
      if (IN_FLIGHT.has(row.state)) continue;
      if (!CHANGES.has(event?.type)||event?.observationKind==='snapshot'||event?.sourceScope&&event.sourceScope!==row.sourceKey||!affected.has(row.roomId)) continue;
      reconcile(row,'相关家庭状态已变化，需基于新观察重新规划');changed++;
    }
    return changed;
  }
  function invalidate(reason='家庭运行条件已变化，请重新规划') {
    let changed=0;
    for(const row of store.pending({limit:100}))if(!FINAL.has(row.state)){reconcile(row,reason);changed++;}
    return changed;
  }
  return {issue,handoff:delegate,history,observe,invalidate,recover:()=>store.recover()};
}
module.exports={createHouseholdCareCycle};
