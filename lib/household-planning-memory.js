// Read-only provenance selection. Historical context never grants device authority.
const {observationDetails,observationSummary}=require('./household-knowledge');
const TYPES=['space.occupancy.observed','camera.targets.observed','environment.observed','device.state.changed'];
function planningMemory({rows=[],plan,packet,sourceKey,spaceId,now}) {
 const requirements=(plan.steps||[]).flatMap(step=>step.requirements||[]);
 const devices=new Set((plan.steps||[]).map(step=>step.action?.entityId).filter(Boolean));
 const metrics=new Set(requirements.map(row=>row.metric).filter(Boolean));
 const facts=packet.facts||{};
 const supportsVacancy=row=>{
  const p=row.payload||{},occupancy=facts.occupancy||{},scope=p.spatialScope;
  const sources=(Array.isArray(occupancy.sources)?occupancy.sources:[]).filter(source=>source?.eventId===row.id);
  // A negative observation is only a reference to a separately fused, current
  // vacancy. It must never itself establish absence or bypass coverage policy.
  return occupancy.value==='vacant'&&occupancy.kind==='inference'&&Number.isFinite(occupancy.confidence)&&occupancy.confidence>=.7&&occupancy.confidence<=1&&
    Number.isFinite(occupancy.observedAt)&&occupancy.observedAt>0&&occupancy.observedAt<=now&&now-occupancy.observedAt<=60000&&
    Number.isFinite(occupancy.expiresAt)&&occupancy.expiresAt>now&&!occupancy.conflicts?.length&&!['conflict','absence-pending','scope-limited'].includes(occupancy.phase)&&occupancy.reason!=='conflict'&&
    sources.length===1&&sources[0].adapter==='ha'&&sources[0].contributing!==false&&row.source?.adapter==='ha'&&p.signalKind==='presence'&&p.active===false&&(p.value===undefined||p.value==='vacant')&&
    scope?.version===1&&scope.kind==='room'&&scope.roomId===packet.scope?.roomId&&scope.spaceId===packet.scope?.spaceId&&scope.sensorClass==='presence'&&scope.placementProvenance==='explicit'&&
    scope.wholeRoomNegative===true&&scope.coverageVerified===true&&scope.canLocatePerson===false&&scope.canInferCount===false&&
    typeof scope.geometrySignature==='string'&&scope.geometrySignature.length>0&&scope.position?.frame==='room-local'&&['x','y','z','rotation'].every(key=>Number.isFinite(scope.position[key]))&&scope.position.y>=0;
 };
 const relevant=row=>{
  if(row.type==='space.occupancy.observed'||row.type==='camera.targets.observed')return true;
  if(row.type==='environment.observed')return metrics.has(row.payload?.metric);
  return row.type==='device.state.changed'&&devices.has(row.payload?.entity_id||row.payload?.entityId);
 };
 const consistent=row=>{
  const p=row.payload||{};
  if(row.type==='space.occupancy.observed')return facts.occupancy?.value==='vacant'?supportsVacancy(row):(p.active===true&&facts.occupancy?.value==='occupied')||(p.active!==false&&p.value==='occupied'&&facts.occupancy?.value==='occupied');
  if(row.type==='camera.targets.observed')return p.personCount>0&&facts.occupancy?.value==='occupied';
  if(row.type==='environment.observed')return (facts.environment||[]).some(f=>f.metric===p.metric&&f.certainty==='observed'&&f.value===p.value&&f.unit===p.unit);
  return (facts.devices||[]).some(f=>f.entityId===(p.entity_id||p.entityId)&&f.certainty==='observed'&&f.state===p.state);
 };
 const scoped=(Array.isArray(rows)?rows:[]).filter(row=>row&&typeof row.id==='string'&&row.id.length>0&&row.id.length<=160&&row.sourceScope===sourceKey&&row.spaceId===spaceId&&TYPES.includes(row.type)&&Number.isSafeInteger(row.occurredAt)&&row.occurredAt<=now&&now-row.occurredAt<=86400000&&relevant(row));
 const fresh=row=>now-row.occurredAt<=60000&&(!Number.isFinite(row.payload?.expiresAt)||row.payload.expiresAt>now);
 const evidence=scoped.filter(row=>fresh(row)&&consistent(row)).slice(0,16).map(row=>({eventId:row.id,relation:'supports'}));
 const observations=scoped.slice(0,16).map(row=>{
  const details=observationDetails(row.type,{...row.payload,entityId:row.payload?.entity_id||row.payload?.entityId},devices);
  return {id:row.id,type:row.type,occurredAt:row.occurredAt,kind:'historical',freshness:fresh(row)?'recent':'expired',summary:observationSummary(row.type,details),details};
 });
 return {evidence,memoryBasis:{schemaVersion:1,executable:false,authorizesActions:false,kind:'historical-context',observations,
  gaps:observations.length?[]:[{code:'no-memory-context',label:'没有相关的同来源历史观察；缺少记录不代表无人或没有发生'}],
  usage:'历史仅供核对背景；执行仍须当前情境与既有自动化许可逐步复核'}};
}
module.exports={planningMemory,TYPES};
