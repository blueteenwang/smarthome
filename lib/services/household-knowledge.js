const {text,publicKnowledge,unavailableKnowledge,observationDetails,observationSummary} = require('../household-knowledge');
const finite = value => Number.isFinite(value) && value > 0;
const recent = (at,now) => finite(at) && at<=now && now-at<=60000;
const eventLabels = {'space.occupancy.observed':'传感器报告了空间存在或活动变化','device.state.changed':'设备报告了状态变化','device.state.observed':'读取到设备状态','environment.observed':'读取到环境状态','camera.targets.observed':'本地画面目标检测已更新'};
function createHouseholdKnowledge({store,getHousehold,now=Date.now}={}) {
  if (typeof getHousehold!=='function') throw Error('缺少家庭状态读取依赖');
  function inspect({context,layout,roomId,spaceRef,user,assertAuthorized=()=>{}}={}) {
    const at=now(),scope={roomId,spaceId:null},actor={id:user?.id,role:user?.role,memberId:user?.memberId};
    const checkRole=()=>{assertAuthorized();if(actor.role!=='admin'||typeof actor.id!=='string'||!actor.id||user?.id!==actor.id||user?.role!==actor.role||user?.memberId!==actor.memberId)throw Object.assign(Error('仅当前管理员可查看本地结构化依据'),{status:403});};
    checkRole();
    const matches=(layout?.rooms||[]).filter(room=>room?.id===roomId),projected=(context?.rooms||[]).filter(room=>room?.id===roomId);
    if(matches.length!==1||projected.length!==1)throw Object.assign(Error('请选择一个已保存的空间'),{status:404});
    const saved=matches[0],room=projected[0];scope.spaceId=saved.spaceId||null;
    if(!scope.spaceId||room.spaceId!==scope.spaceId||spaceRef?.registryId!==scope.spaceId||typeof spaceRef?.canonicalId!=='string'||!spaceRef.canonicalId||(layout.rooms||[]).filter(r=>r.spaceId===scope.spaceId).length!==1)return unavailableKnowledge(scope,at,'knowledge_scope');
    if(!store)return unavailableKnowledge(scope,at,'knowledge_storage');
    const household=getHousehold(),sourceKey=household?.haSourceScope,canonical=spaceRef.canonicalId;
    if(typeof sourceKey!=='string'||!sourceKey||context.connection?.state!=='online'||!recent(context.generatedAt,at))return unavailableKnowledge(scope,at,'knowledge_source');
    const stamp=JSON.stringify([layout,context,spaceRef]),sourceStamp=JSON.stringify([sourceKey,household.revision]);
    const check=()=>{checkRole();const current=getHousehold();if(JSON.stringify([current?.haSourceScope,current?.revision])!==sourceStamp||JSON.stringify([layout,context,spaceRef])!==stamp)throw Object.assign(Error('家庭来源或状态已变化，请重新读取'),{status:409});};
    check();
    const records=[{kind:'space',id:roomId,spaceId:canonical,data:{roomId,spaceId:scope.spaceId,name:text(saved.name,64),model:'saved-layout',certainty:'estimated',geometry:{x:Number.isFinite(saved.x)?saved.x:0,z:Number.isFinite(saved.z)?saved.z:0,height:Number.isFinite(saved.height)?saved.height:null,rotation:Number.isFinite(saved.rotation)?saved.rotation:0,points:(saved.points||[]).slice(0,32).filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.z)).map(p=>({x:p.x,z:p.z}))}}}];
    for(const device of (room.devices||[]).slice(0,1200)) {
      if(device?.roomId!==roomId||typeof device.entityId!=='string'||!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(device.entityId))continue;
      const available=device.available===true&&device.freshness==='fresh'&&recent(device.observedAt,at);
      records.push({kind:'device',id:device.entityId,spaceId:canonical,data:{entityId:device.entityId,roomId,name:text(device.name,64),domain:text(device.domain,32),state:available?text(device.state,40):'unknown',available,observedAt:finite(device.observedAt)?device.observedAt:null}});
      records.push({kind:'relation',id:'contains:'+roomId+':'+device.entityId,spaceId:canonical,data:{kind:'contains',from:roomId,to:device.entityId,certainty:'explicit'}});
    }
    // This is a derived local index; layout, event and identity ownership stays unchanged.
    check();store.replaceProjection({sourceKey,revision:Number.isSafeInteger(layout.revision)?layout.revision:0,records,spaceIds:[canonical],observedAt:at});
    check();
    const rows=store.queryEvents({sourceKey,spaceIds:[canonical],since:at-24*60*60*1000,until:at,limit:200});
    const events=rows.filter(event=>event?.sourceScope===sourceKey&&event.spaceId===canonical&&finite(event.occurredAt)&&event.occurredAt<=at&&Object.hasOwn(eventLabels,event.type));
    const eventById=new Map(events.map(event=>[event.id,event]));
    const occupancy=room.occupancy||{},ids=[...new Set((occupancy.sources||[]).map(source=>source?.eventId).filter(id=>eventById.get(id)?.type==='space.occupancy.observed'))].slice(0,8);
    const prior=store.listHypotheses({sourceKey,spaceIds:[canonical],now:at,limit:20}).find(row=>row.id==='occupancy:'+roomId);
    const conflict=occupancy.reason==='conflict',fresh=occupancy.freshness==='fresh'&&recent(occupancy.observedAt,at);
    if(ids.length&&fresh&&(conflict||['occupied','vacant'].includes(occupancy.value))) {
      const record={id:'occupancy:'+roomId,sourceKey,spaceId:canonical,kind:'occupancy-context',summary:conflict?'空间证据存在冲突，暂不确定在场情况':occupancy.value==='occupied'?'存在或活动证据支持空间被占用，未确认人员身份':'来源持续未报告存在，仍需考虑覆盖盲区',status:conflict?'contested':'supported',confidence:conflict?'unknown':'medium',evidence:ids.map(eventId=>({eventId,relation:conflict&&eventById.get(eventId)?.payload?.active===false?'contradicts':'supports'})),modelRevision:Number.isSafeInteger(layout.revision)?layout.revision:0,createdAt:prior?.createdAt||at,expiresAt:Math.min(at+60000,occupancy.observedAt+60000,finite(occupancy.expiresAt)?occupancy.expiresAt:Infinity)};
      if(record.expiresAt>at) {
        const signature=row=>JSON.stringify([row?.summary,row?.status,row?.confidence,row?.evidence,row?.expiresAt,row?.modelRevision]);
        if(signature(record)!==signature(prior)){check();store.saveHypothesis({...record,...(prior?{expectedRevision:prior.revision}:{})});}
        if(conflict){const taskId='review-evidence:'+roomId,previous=store.listTasks({sourceKey,spaceIds:[canonical],now:at,limit:20}).find(row=>row.id===taskId),task={id:taskId,sourceKey,spaceId:canonical,goal:'等待新的独立观察以核对空间证据冲突',status:'waiting',evidence:record.evidence,steps:[{kind:'observe',summary:'等待已有来源的新观察；不新增采集或执行设备动作'}],modelRevision:Number.isSafeInteger(layout.revision)?layout.revision:0,createdAt:previous?.createdAt||at,expiresAt:record.expiresAt};if(JSON.stringify([previous?.evidence,previous?.expiresAt,previous?.status,previous?.modelRevision])!==JSON.stringify([task.evidence,task.expiresAt,task.status,task.modelRevision])){check();store.saveTask({...task,...(previous?{expectedRevision:previous.revision}:{})});}}
      }
    }
    // New uncertainty invalidates an older supported interpretation immediately.
    // Terminal records retain provenance but never become a source of live identity.
    const liveSupport = ids.length && fresh && (conflict || ['occupied','vacant'].includes(occupancy.value));
    if (!liveSupport && prior && !['retracted'].includes(prior.status)) {
      const evidence = (prior.evidence || []).filter(ref=>eventById.has(ref.eventId));
      check();
      store.saveHypothesis({id:prior.id,sourceKey,spaceId:canonical,kind:prior.kind,
        summary:'当前观察不再支持此前占用判断，已撤回',status:'retracted',confidence:'unknown',
        evidence,modelRevision:Number.isSafeInteger(layout.revision)?layout.revision:0,createdAt:prior.createdAt,expiresAt:Math.max(at+1,prior.expiresAt),expectedRevision:prior.revision});
    }
    const previousTask = store.listTasks({sourceKey,spaceIds:[canonical],now:at,limit:20}).find(row=>row.id==='review-evidence:'+roomId);
    if (!conflict && previousTask && ['waiting','observing','suggested'].includes(previousTask.status)) {
      const evidence = (ids.length ? ids.map(eventId=>({eventId,relation:'supports'})) : previousTask.evidence || []).filter(ref=>eventById.has(ref.eventId));
      check();
      store.saveTask({id:previousTask.id,sourceKey,spaceId:canonical,goal:previousTask.goal,
        status:liveSupport?'completed':'cancelled',steps:previousTask.steps,evidence,
        modelRevision:Number.isSafeInteger(layout.revision)?layout.revision:0,createdAt:previousTask.createdAt,expiresAt:Math.max(at+1,previousTask.expiresAt),expectedRevision:previousTask.revision});
    }
    check();
    const situations=store.listHypotheses({sourceKey,spaceIds:[canonical],now:at,limit:12}).map(row=>({id:row.id,kind:row.kind,summary:row.summary,status:row.status,confidence:row.confidence,evidenceRefs:row.evidence.map(e=>e.eventId),expiresAt:row.expiresAt,revision:row.revision,current:row.current,validity:row.validity,executable:false}));
    const tasks=store.listTasks({sourceKey,spaceIds:[canonical],now:at,limit:8}).map(row=>({id:row.id,goal:row.goal,status:row.status,evidenceRefs:row.evidence.map(e=>e.eventId),steps:row.steps,expiresAt:row.expiresAt,revision:row.revision,current:row.current,validity:row.validity,executable:false}));
    const deviceIds=new Set(records.filter(row=>row.kind==='device').map(row=>row.id));
    const history=events.sort((a,b)=>b.occurredAt-a.occurredAt||a.id.localeCompare(b.id)).slice(0,24).map(event=>{
      const payload=event.payload||{},changes=event.changes?.attributes||payload.changes?.attributes||{};
      const details=observationDetails(event.type,{...payload,entityId:payload.entity_id||payload.entityId,changes:Object.entries(changes).map(([field,value])=>({field,from:value?.before,to:value?.after}))},deviceIds);
      return {id:event.id,type:event.type,occurredAt:event.occurredAt,receivedAt:finite(event.receivedAt)?event.receivedAt:null,spaceId:scope.spaceId,source:event.source?.adapter,details,summary:observationSummary(event.type,details)};
    });
    const gaps=[];
    if(rows.length===200)gaps.push({code:'knowledge_history_bounded',label:'近期观察较多，仅纳入有界片段，不代表完整历史'});
    if(!events.length)gaps.push({code:'knowledge_no_scoped_events',label:'暂无带有效来源范围的空间观察；旧记录不会自动继承到新来源'});
    if(fresh&&!ids.length)gaps.push({code:'knowledge_occupancy_evidence',label:'当前占用判断尚缺可追溯的同来源事件'});
    if(situations.some(row=>!row.current))gaps.push({code:'knowledge_historical',label:'部分判断已失效，仅作历史依据'});
    check();
    return publicKnowledge({schemaVersion:1,state:gaps.length?'incomplete':'ready',generatedAt:at,scope,counts:{spaces:1,devices:records.filter(r=>r.kind==='device').length,relations:records.filter(r=>r.kind==='relation').length,observations:events.length,situations:situations.length,tasks:tasks.length},history,situations,tasks,gaps,omitted:{history:Math.max(0,events.length-history.length),situations:0,tasks:0}},scope,at,deviceIds);
  }
  return {inspect};
}
module.exports={createHouseholdKnowledge};
