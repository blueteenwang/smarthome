const {randomUUID}=require('node:crypto');
const {buildHouseholdGoalPlan,hash,fault}=require('../household-goal-plan');
const {planningMemory,TYPES}=require('../household-planning-memory');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function createHouseholdGoalPlanner({store,getHousehold,definitions,runtime,AutomationEngine,now=Date.now}={}) {
  const receipts=new Map();
  const actorOf=user=>({id:user?.id,role:user?.role,memberId:user?.memberId});
  function check(user,actor,assertAuthorized) {
    assertAuthorized();
    if(!user?.id||!user.memberId||user.role!=='admin'||actor&&!same(actorOf(user),actor))throw fault('请使用当前管理员成员账号',403);
  }
  function authorization(step,scope) {
    const blocked=reason=>({status:'blocked',reason,manageUrl:'automations.html'});
    if(!step.action||step.status!=='ready')return blocked(step.status==='satisfied'?'设备已是目标状态，无需重复执行':'目标依据尚未满足');
    if(!definitions||!runtime?.active||!AutomationEngine)return blocked('家庭自动化已暂停或不可用');
    const action=step.action;
    const matches=definitions.list().filter(def=>!def.archivedAt&&def.policy?.type==='structured'&&def.mode==='auto'&&def.actions?.length===1&&def.scope?.spaceIds?.includes(scope.canonicalSpaceId)&&same(def.actions[0],action));
    if(matches.length!==1)return blocked(matches.length?'存在多个匹配许可，请在自动化中核对':'缺少完全匹配的既有自动化许可，请在自动化中管理');
    const def=matches[0],versions={generation:definitions.meta().generation,revision:def.revision,authorizationRevision:def.authorization?.revision};
    const rules=AutomationEngine.rules.filter(r=>r.automationId===def.id);
    if(rules.length!==1)return blocked('原自动化规则尚未就绪');
    const rule=rules[0];
    // The original physical-dispatch evidence guard must enforce every goal
    // prerequisite too. A weaker existing rule cannot authorize this goal.
    if(rule.policy?.logic!=='all'||!step.requirements.every(required=>(rule.policy.conditions||[]).some(condition=>condition.space===scope.canonicalSpaceId&&condition.kind===required.kind&&condition.operator===required.operator&&condition.value===required.value&&(!required.metric||condition.metric===required.metric))))return blocked('既有规则未完整约束此生活目标的在场及环境条件，请在自动化中核对');
    // Sustained conditions remain owned by the original scheduler. A goal cannot skip its timer.
    if(rule.policy?.durationSec!==0)return blocked('此自动化需要持续条件，由原自动化调度器观察，不提前触发');
    if(!same(rule.policy.actionTarget,action))return blocked('原规则完整动作与目标不一致');
    try {
      definitions.assertExecutable(def.id,versions,action);
      AutomationEngine.assertDispatchable(rule);
      AutomationEngine.assertPolicyEvidence(rule);
      if(AutomationEngine.evaluatePolicy(rule.policy)?.matched!==true)return blocked('原自动化条件尚未满足');
    }catch{return blocked('原自动化条件、授权或设备范围已变化');}
    return {status:'eligible',definitionId:def.id,versions,rule};
  }
  function sourceScope(packet,canonicalSpaceId) {
    const household=getHousehold?.(),sourceKey=household?.haSourceScope;
    canonicalSpaceId=canonicalSpaceId||packet.identity?.canonicalSpaceId||packet.scope.canonicalSpaceId;
    if(!sourceKey||!canonicalSpaceId)throw fault('家庭来源或空间关联尚未核对',409);
    return {sourceKey,canonicalSpaceId};
  }
  function unresolved(sourceKey,spaceId,actor) {
    return store.listTasks({sourceKey,spaceIds:[spaceId],idPrefix:'goal:'+hash(actor)+':',statuses:['observing','waiting'],limit:50,now:now()}).filter(task=>task.id.startsWith('goal:'+hash(actor)+':')&&['observing','waiting'].includes(task.status));
  }
  function save(receipt,status,summary) {
    const previous=receipt.task;
    receipt.task=store.saveTask({id:receipt.taskId,sourceKey:receipt.sourceKey,spaceId:receipt.canonicalSpaceId,goal:receipt.plan.goal.label,status,
      evidence:receipt.evidence,createdAt:previous?.createdAt||now(),expiresAt:Math.max(now()+1,receipt.plan.expiresAt),
      steps:[{kind:status==='completed'?'suggest':'wait',summary:'goal-plan:'+receipt.plan.planId+':'+receipt.bindings.length+'；'+summary},...(receipt.runIds||[]).map(id=>({kind:'observe',summary:'goal-run:'+id}))],...(previous?{expectedRevision:previous.revision}:{})});
  }
  function preview({goal,requestId,packet,catalog,canonicalSpaceId,user,assertAuthorized=()=>{},assertBoundary=assertAuthorized}) {
    check(user,null,assertAuthorized);assertBoundary();
    const actor=actorOf(user),scope=sourceScope(packet,canonicalSpaceId),plan=buildHouseholdGoalPlan({goal,packet,catalog,now:now()});
    if(!store)return {...plan,memoryBasis:planningMemory({plan,packet,sourceKey:scope.sourceKey,spaceId:scope.canonicalSpaceId,now:now()}).memoryBasis,handoff:{status:'blocked',reason:'本地任务存储暂不可用'}};
    const rows=store.queryEvents({sourceKey:scope.sourceKey,spaceIds:[scope.canonicalSpaceId],since:Math.max(0,now()-86400000),until:now(),limit:64,types:TYPES});
    const {evidence,memoryBasis}=planningMemory({rows,plan,packet,sourceKey:scope.sourceKey,spaceId:scope.canonicalSpaceId,now:now()});
    plan.memoryBasis=memoryBasis;
    const bindings=plan.steps.filter(step=>step.kind==='action'&&step.status!=='satisfied').map(step=>({id:step.id,...authorization(step,{...plan.scope,...scope})}));
    for(const step of plan.steps){const binding=bindings.find(x=>x.id===step.id);if(binding){const {rule,versions,...view}=binding;step.authorization=view;}}
    if(requestId!==undefined&&(typeof requestId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(requestId)))throw fault('目标请求标识无效');
    const unresolvedTasks=unresolved(scope.sourceKey,scope.canonicalSpaceId,actor);
    const pending=bindings.length>0,eligible=pending&&bindings.every(x=>x.status==='eligible')&&!plan.blockers.length&&evidence.length>0&&!unresolvedTasks.length;
    check(user,actor,assertAuthorized);assertBoundary();
    const receiptId=randomUUID(),taskId='goal:'+hash(actor)+':'+hash([scope.sourceKey,scope.canonicalSpaceId,requestId||plan.planId]);
    const prior=store.listTasks({sourceKey:scope.sourceKey,spaceIds:[scope.canonicalSpaceId],idPrefix:taskId,limit:2,now:now()}).find(task=>task.id===taskId);
    if(prior&&prior.steps[0]?.summary.split('；')[0]!=='goal-plan:'+plan.planId+':'+bindings.length)throw fault('此请求标识已用于其他计划，请重新生成请求',409);
    for(const [id,item]of receipts)if((item.taskId===taskId||same(item.actor,actor)&&item.sourceKey===scope.sourceKey&&item.canonicalSpaceId===scope.canonicalSpaceId&&item.plan.planId===plan.planId)&&item.expiresAt>now()&&item.response&&!item.result&&!unresolvedTasks.length)return structuredClone(item.response);
    const receipt={actor,...scope,plan,bindings,taskId,evidence,expiresAt:plan.expiresAt,assertBoundary,busy:false,result:null,task:prior,runIds:[]};
    for(const [id,item]of receipts)if(!item.busy&&item.expiresAt<=now())receipts.delete(id);
    if(eligible&&(!prior||prior.status==='suggested')&&receipts.size<100){if(!prior)save(receipt,'suggested','生活目标已生成；建议不是设备许可，尚未提交设备操作');receipts.set(receiptId,receipt);}
    const issued=eligible&&receipts.has(receiptId);
    const response={...plan,...(receipt.task?{taskId}:{}),unresolvedTaskIds:unresolvedTasks.slice(0,8).map(task=>task.id),handoff:{status:issued?'eligible':'blocked',reason:issued?'可逐步复核并接力现有授权；每一步回读后才继续':!evidence.length?'缺少可持久化的同来源观察证据':unresolvedTasks.length?'此前目标仍有待核对结果；不会重复派发':bindings.find(x=>x.status!=='eligible')?.reason||'当前无需设备操作，或目标依据尚未满足',...(issued?{receiptId,expiresAt:receipt.expiresAt}:{})}};
    receipt.response=response;return structuredClone(response);
  }
  async function handoff({receiptId,requestId,user,readEvidence,assertAuthorized=()=>{}}) {
    check(user,null,assertAuthorized);
    if(typeof requestId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(requestId))throw fault('目标请求标识无效');
    const receipt=receipts.get(receiptId);
    if(!receipt)throw fault('目标建议已过期或服务已重启，请重新规划',409);
    check(user,receipt.actor,assertAuthorized);
    if(receipt.result)return structuredClone(receipt.result);
    if(receipt.busy)throw fault('此目标正在核对，请勿重复提交',409);
    const guard=()=>{
      check(user,receipt.actor,assertAuthorized);receipt.assertBoundary();
      if(now()>=receipt.expiresAt||!runtime.active||getHousehold()?.haSourceScope!==receipt.sourceKey)throw fault('来源、授权或运行状态已变化，请重新规划',409);
    };
    guard();receipt.busy=true;
    let submitted=false,currentRun=null,attempted=false;
    const results=[];
    try {
      if(unresolved(receipt.sourceKey,receipt.canonicalSpaceId,receipt.actor).length)throw fault('已有待核对目标，不能重复派发',409);
      // Durable fence is written before any dispatch; restart never restores this receipt.
      save(receipt,'observing','已提交逐步核对；重启后不得重试，请先查看原自动化运行记录');submitted=true;
      for(const binding of receipt.bindings) {
        guard();
        const evidence=await readEvidence(receipt.plan.scope.roomId);guard();evidence.assertCurrent?.();
        if(!same(evidence.packet.scope,receipt.plan.scope)||sourceScope(evidence.packet,evidence.canonicalSpaceId).canonicalSpaceId!==receipt.canonicalSpaceId)throw fault('空间关联已变化',409);
        const current=buildHouseholdGoalPlan({goal:receipt.plan.goal.kind,...evidence,now:now()});
        const step=current.steps.find(x=>x.id===binding.id);
        if(!step||step.status!=='ready'||current.blockers.length)throw fault('情境已变化，请停止并重新规划',409);
        const latest=authorization(step,{...current.scope,canonicalSpaceId:receipt.canonicalSpaceId});
        if(latest.status!=='eligible'||latest.definitionId!==binding.definitionId||!same(latest.versions,binding.versions))throw fault('原自动化条件或许可已变化',409);
        evidence.assertCurrent?.();
        const checkStep=()=>{guard();evidence.assertBoundary?.();AutomationEngine.assertPolicyEvidence(latest.rule);return true;};
        checkStep();
        if(!runtime.claim('rule:cooldown:'+latest.rule.id,(latest.rule.cooldownSec||300)*1000))throw fault('原自动化仍在冷却期，停止后续步骤',409);
        const runId=randomUUID(),action=step.action;
        currentRun=runId;
        receipt.runIds.push(runId);
        runtime.records().begin({id:runId,episode:'goal:'+receipt.taskId+':'+step.id,kind:'rule',definitionId:latest.definitionId,memberId:user.memberId,mode:'auto',context:{goalTaskId:receipt.taskId,goalPlanId:receipt.plan.planId,goalStepId:step.id,goalStepCount:receipt.bindings.length,goalSourceKey:receipt.sourceKey,goalSpaceId:receipt.canonicalSpaceId,definitionRevision:latest.versions.revision,authorizationRevision:latest.versions.authorizationRevision,generation:latest.versions.generation}});
        save(receipt,'observing','正在核对原运行记录 '+runId+'；不确定时停止并禁止自动重试');
        const entity=evidence.catalog.devices.find(x=>x.entity_id===action.entityId);
        if(!entity)throw fault('设备目录已变化',409);
        attempted=true;
        const outcome=await AutomationEngine.dispatchRuleAction(latest.rule,{source:'automation',automationId:latest.definitionId,domain:action.domain,service:action.service,params:action.params,correlationId:runId},entity,checkStep);
        guard();
        const run=runtime.records().get(runId);
        if(!outcome?.length||!outcome.every(x=>x.ok===true&&x.verified===true)||!run?.actions?.length||!run.actions.every(x=>x.entityId===action.entityId&&x.domain===action.domain&&x.service===action.service&&x.status==='completed'&&x.verified===true))throw fault('设备结果尚未完整回读',409);
        runtime.records().finish(runId,'succeeded',{result:{verified:true}});currentRun=null;attempted=false;
        results.push({stepId:step.id,runId,status:'verified',verified:true});
      }
      guard();save(receipt,'completed','各设备步骤已回读；生活目标效果仍需用户反馈确认');
      receipt.result={status:'verified',verified:true,goalVerified:false,reason:'设备步骤已逐一回读；请反馈实际感受',taskId:receipt.taskId,steps:results};
      return structuredClone(receipt.result);
    }catch(error){
      if(currentRun)runtime.records().finish(currentRun,attempted?'uncertain':'cancelled',{reason:'goal-step-stopped'});
      if(submitted){save(receipt,attempted?'waiting':'blocked',attempted?'提交后结果需人工核对；请查看原自动化运行记录，不会自动重试':'新步骤派发前条件已变化，已停止；可按当前情境重新规划');receipt.result={status:attempted?'uncertain':'blocked',verified:false,goalVerified:false,reason:attempted?'已停止后续步骤，请查看运行记录并重新核对；不会自动重试':'条件已变化，后续步骤未派发；请按当前情境重新规划',taskId:receipt.taskId,steps:results};return structuredClone(receipt.result);}
      throw error;
    }finally{receipt.busy=false;}
  }
  function reconcile({taskId,canonicalSpaceId,acknowledge=false,user,assertAuthorized=()=>{}}) {
    check(user,null,assertAuthorized);
    if(typeof taskId!=='string'||!taskId.startsWith('goal:'+hash(actorOf(user))+':')||typeof canonicalSpaceId!=='string'||!canonicalSpaceId||typeof acknowledge!=='boolean')throw fault('目标核对范围无效',403);
    const sourceKey=getHousehold()?.haSourceScope;
    if(!sourceKey)throw fault('家庭来源尚未核对',409);
    const task=store.listTasks({sourceKey,spaceIds:[canonicalSpaceId],idPrefix:taskId,limit:2,now:now()}).find(row=>row.id===taskId);
    if(!task)throw fault('没有找到本人在此空间的目标记录',404);
    if(!['observing','waiting'].includes(task.status))return {status:task.status,taskId,deviceAction:false,reason:'这次目标已经关闭，不会恢复执行'};
    const busy=[...receipts.values()].some(receipt=>receipt.taskId===taskId&&receipt.busy);
    if(busy)throw fault('目标仍在运行，请等待当前请求结束再核对',409);
    const runIds=task.steps.map(step=>/^goal-run:([a-f0-9-]{36})$/.exec(step.summary)?.[1]).filter(Boolean),binding=/^goal-plan:([a-f0-9]{24}):([1-6])；/.exec(task.steps[0]?.summary||''),planId=binding?.[1],count=Number(binding?.[2]);
    const runs=runIds.map(id=>runtime.records().get(id));
    const verified=runIds.length===count&&new Set(runIds).size===count&&new Set(runs.map(run=>run?.context?.goalStepId)).size===count&&runs.every(run=>run?.kind==='rule'&&run.mode==='auto'&&run.status==='succeeded'&&run.memberId===user.memberId&&run.context?.goalTaskId===taskId&&run.context?.goalPlanId===planId&&run.context?.goalStepCount===count&&run.context?.goalSourceKey===sourceKey&&run.context?.goalSpaceId===canonicalSpaceId&&run.result?.verified===true&&run.actions?.length===1&&run.actions.every(action=>action.status==='completed'&&action.verified===true));
    if(!verified&&!acknowledge)return {status:'waiting',taskId,verified:false,deviceAction:false,reason:'尚不能由原运行记录证明全部结果；请人工核对后明确停止这次目标，不会重试'};
    check(user,null,assertAuthorized);if(getHousehold()?.haSourceScope!==sourceKey)throw fault('家庭来源已变化',409);
    store.saveTask({id:task.id,sourceKey,spaceId:canonicalSpaceId,goal:task.goal,status:verified?'completed':'cancelled',createdAt:task.createdAt,expiresAt:Math.max(now()+1,task.expiresAt),evidence:task.evidence.filter(ref=>!(task.missingEvidence||[]).includes(ref.eventId)),steps:[{kind:'observe',summary:verified?'原运行记录证明设备步骤完成；没有恢复后续执行':'用户明确确认已人工核对，并停止这次目标；原不确定记录与设备锁保留'},...task.steps.filter(step=>step.summary.startsWith('goal-run:'))],expectedRevision:task.revision});
    for(const [id,receipt]of receipts)if(receipt.taskId===taskId)receipts.delete(id);
    return {status:verified?'completed':'cancelled',taskId,verified,deviceAction:false,reason:verified?'设备步骤已从原运行记录核对；生活目标效果仍待反馈':'已停止这次目标，保留原审计与不确定设备锁；不会重试或恢复后续步骤'};
  }
  return {preview,handoff,reconcile};
}
module.exports={createHouseholdGoalPlanner};
