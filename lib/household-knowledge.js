// Public metadata only: this projection never includes source keys, HA payloads or identities.
const text = (value, limit = 120) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, limit) : '';
const number = value => Number.isFinite(value) ? value : null;
const gap = (code, label) => ({code, label});
const states = new Set(['on','off','open','closed','opening','closing','playing','paused','idle','standby','cool','heat','auto','heat_cool','fan_only','dry','unavailable','unknown']);
const metrics = new Set(['temperature','humidity','illuminance','co2','pm25','noise']);
const units = new Set(['°C','°F','%','lx','lux','ppm','µg/m³','ug/m3','dB','']);
const scalarState = value => typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)||states.has(value) ? value : null;
function observationDetails(type,input={},deviceIds=new Set()) {
  const out={};
  if(type==='space.occupancy.observed') {
    if(['motion','presence'].includes(input.signalKind))out.signalKind=input.signalKind;
    if(typeof input.active==='boolean')out.active=input.active;
    if(['person','cat','dog','unknown-object'].includes(input.targetKind))out.targetKind=input.targetKind;
  } else if(type==='camera.targets.observed') {
    for(const key of ['personCount','catCount','dogCount'])if(Number.isSafeInteger(input[key])&&input[key]>=0)out[key]=Math.min(32,input[key]);
    if(input.observationMode==='on_demand')out.observationMode='on_demand';
    if(input.detectionStatus==='observed')out.detectionStatus='observed';
    if(['mapped','unknown'].includes(input.positionStatus))out.positionStatus=input.positionStatus;
    if(['ready','view_changed','view_verifying'].includes(input.viewStatus))out.viewStatus=input.viewStatus;
  } else if(['device.state.observed','device.state.changed'].includes(type)) {
    if(typeof input.entityId==='string'&&deviceIds.has(input.entityId))out.entityId=input.entityId;
    const state=scalarState(input.state);if(state!==null)out.state=state;
    out.changes=(Array.isArray(input.changes)?input.changes:[]).slice(0,4).filter(row=>['brightness','current_position','temperature','percentage'].includes(row?.field)).map(row=>({field:row.field,from:typeof row.from==='boolean'||Number.isFinite(row.from)?row.from:null,to:typeof row.to==='boolean'||Number.isFinite(row.to)?row.to:null}));
    if(!out.changes.length)delete out.changes;
  } else if(type==='environment.observed') {
    if(metrics.has(input.metric))out.metric=input.metric;
    if(Number.isFinite(input.value))out.value=input.value;
    if(units.has(input.unit))out.unit=input.unit;
  }
  return out;
}
function observationSummary(type,details) {
  if(type==='space.occupancy.observed')return details.signalKind==='motion' ? details.active===true?'运动传感器报告了活动':'运动传感器未报告移动，不代表无人' : details.active===true?'存在传感器报告了存在':'存在传感器未报告存在，尚需核对覆盖与持续时间';
  if(type==='camera.targets.observed')return `本地画面报告 ${details.personCount??0} 个人形目标；未检出不等于无人`;
  if(type==='environment.observed'&&details.metric&&details.value!==undefined)return `环境观察：${details.metric} ${details.value}${details.unit||''}`;
  if(type.startsWith('device.state.')&&details.state!==undefined)return `设备报告状态：${String(details.state)}`;
  return '读取到空间观察';
}
function unavailableKnowledge(scope, generatedAt, code = 'knowledge_unavailable') {
  return {schemaVersion:1,state:'unavailable',generatedAt,scope,counts:{spaces:0,devices:0,relations:0,observations:0,situations:0,tasks:0},history:[],situations:[],tasks:[],gaps:[gap(code,'本地结构化依据暂不可用，请重新读取')],omitted:{history:0,situations:0,tasks:0}};
}
function publicKnowledge(input, scope, generatedAt, deviceIds=new Set()) {
  if (!input || input.schemaVersion !== 1 || input.scope?.roomId !== scope.roomId || input.scope?.spaceId !== scope.spaceId || !Number.isFinite(input.generatedAt) || input.generatedAt > generatedAt || generatedAt-input.generatedAt > 60000) return unavailableKnowledge(scope, generatedAt);
  const out = unavailableKnowledge(scope, generatedAt);
  out.state = ['ready','incomplete','unavailable'].includes(input.state) ? input.state : 'unavailable';
  out.generatedAt = number(input.generatedAt) ?? generatedAt;
  out.gaps = (Array.isArray(input.gaps) ? input.gaps : []).slice(0,8).map(row=>({code:text(row?.code,48),label:text(row?.label,120)}));
  for (const key of Object.keys(out.counts)) out.counts[key] = Number.isSafeInteger(input.counts?.[key]) && input.counts[key]>=0 ? Math.min(input.counts[key],100000) : 0;
  const refs = value => (Array.isArray(value) ? value : []).slice(0,8).map(id=>text(id,120)).filter(Boolean);
  out.history = (Array.isArray(input.history) ? input.history : []).slice(0,12).map(row=>({id:text(row?.id,120),type:text(row?.type,64),occurredAt:number(row?.occurredAt),receivedAt:number(row?.receivedAt),spaceId:scope.spaceId,summary:text(row?.summary,160),source:['ha','camera','manual','system'].includes(row?.source)?row.source:'unknown',details:observationDetails(row?.type,row?.details,deviceIds)}));
  const validity = row => row?.validity==='current' && (!Number.isFinite(row.expiresAt)||row.expiresAt<=generatedAt) ? 'expired' : ['current','expired','missing-evidence','model-changed','terminal'].includes(row?.validity) ? row.validity : 'expired';
  out.situations = (Array.isArray(input.situations) ? input.situations : []).slice(0,6).map(row=>({id:text(row?.id,120),kind:text(row?.kind,48),summary:text(row?.summary,160),status:['proposed','supported','contested','retracted'].includes(row?.status)?row.status:'proposed',confidence:['unknown','low','medium','high'].includes(row?.confidence)?row.confidence:'unknown',evidenceRefs:refs(row?.evidenceRefs),expiresAt:number(row?.expiresAt),revision:Number.isSafeInteger(row?.revision)?row.revision:0,validity:validity(row),current:row?.current===true&&validity(row)==='current',executable:false}));
  out.tasks = (Array.isArray(input.tasks) ? input.tasks : []).slice(0,4).map(row=>({id:text(row?.id,120),goal:text(row?.goal,160),status:['observing','waiting','suggested','completed','cancelled','blocked'].includes(row?.status)?row.status:'blocked',evidenceRefs:refs(row?.evidenceRefs),expiresAt:number(row?.expiresAt),revision:Number.isSafeInteger(row?.revision)?row.revision:0,validity:validity(row),current:row?.current===true&&validity(row)==='current',executable:false,steps:(Array.isArray(row?.steps)?row.steps:[]).slice(0,3).map(step=>({kind:['observe','wait','suggest'].includes(step?.kind)?step.kind:'observe',summary:text(step?.summary,120)}))}));
  for (const key of Object.keys(out.omitted)) out.omitted[key] = Math.max(0,Number.isSafeInteger(input.omitted?.[key])?input.omitted[key]:0)+(Array.isArray(input[key])?Math.max(0,input[key].length-out[key].length):0);
  while (Buffer.byteLength(JSON.stringify(out)) > 3800) {
    const key = out.history.length ? 'history' : out.tasks.length ? 'tasks' : out.situations.length ? 'situations' : null;
    if (!key) return unavailableKnowledge(scope,generatedAt,'knowledge_oversize');
    out[key].pop();out.omitted[key]++;
  }
  if (Object.values(out.omitted).some(n=>n>0)) {out.state=out.state==='unavailable'?'unavailable':'incomplete';if(!out.gaps.some(g=>g.code==='knowledge_truncated'))out.gaps.push(gap('knowledge_truncated','部分结构化依据已按大小限制省略'));}
  return out;
}
module.exports = {text,publicKnowledge,unavailableKnowledge,observationDetails,observationSummary};
