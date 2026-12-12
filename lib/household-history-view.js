// Bounded, read-only projections and process-local pagination. No external IO.
const {createHash,createHmac,randomBytes,timingSafeEqual}=require('node:crypto');
const {clean}=require('./household-history-query');
const {observationDetails,observationSummary}=require('./household-knowledge');
const problem=(message,status=400)=>Object.assign(Error(message),{status});
const STATES=new Set(['on','off','open','closed','opening','closing','playing','paused','idle','standby','cool','heat','auto','heat_cool','fan_only','dry','unavailable','unknown','occupied','vacant']);
const stamp=value=>Number.isSafeInteger(value)&&value>0?value:null;
const scalar=value=>Number.isFinite(value)||typeof value==='boolean'?value:STATES.has(value)?value:'unknown';
const sourceLabel=value=>['ha','camera-local','local-identity','manual','system','presence','motion'].includes(value)?value:'unknown';
const CATEGORY_TYPES={
 all:['person.identity.observed','space.occupancy.observed','camera.targets.observed','device.state.changed','environment.observed','device.action.verified'],
 presence:['person.identity.observed','space.occupancy.observed','camera.targets.observed'],
 devices:['device.state.changed','device.action.verified'],environment:['environment.observed'],
};
function deviceCatalog(household, mappings, projection=[]) {
 const catalog=new Map(),current=household?.devices||{};
 for(const [id,device] of Object.entries(current)) {
  const entityId=device.entityId||id;
  if(!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(entityId)||!mappings.some(row=>row.canonicalId===device.spaceId)||device.removed)continue;
  catalog.set(entityId,{entityId,name:clean(device.name,64),spaceId:device.spaceId});
 }
 for(const row of projection) {
  if(row?.kind!=='device'||!mappings.some(item=>item.canonicalId===row.spaceId)||current[row.id]||!row.data?.entityId)continue;
  if(/^[a-z0-9_]+\.[a-z0-9_]+$/.test(row.id)&&row.id===row.data.entityId)catalog.set(row.id,{entityId:row.id,name:clean(row.data.name,64),spaceId:row.spaceId});
 }
 return catalog;
}
function projectEvent(event,mapping,deviceIds) {
 const p=event.payload||{},changes=event.changes?.attributes||p.changes?.attributes||{};
 const details=observationDetails(event.type,{...p,entityId:p.entity_id||p.entityId,
  changes:Object.entries(changes).map(([field,value])=>({field,from:value?.before,to:value?.after}))},deviceIds);
 const item={id:clean(event.id,160),type:event.type,occurredAt:event.occurredAt,
  receivedAt:stamp(event.receivedAt),roomId:mapping.roomId,roomName:mapping.name,kind:'observed',
  source:sourceLabel(event.source?.adapter),evidenceRefs:[clean(event.id,160)],details,summary:observationSummary(event.type,details)};
 if(details.entityId)item.entityId=details.entityId;
 if(event.type==='device.action.verified')item.summary='记录了一次设备执行结果；仅以已有回读记录为准';
 if(Number.isSafeInteger(event.modelRevision)&&event.modelRevision>=0)item.modelRevision=event.modelRevision;
 else if(Number.isSafeInteger(p.layoutRevision)&&p.layoutRevision>=0)item.modelRevision=p.layoutRevision;
 if(stamp(p.expiresAt))item.evidenceExpiresAt=p.expiresAt;
 return item;
}
function currentRows(household,mappings,at,category='all',entityId) {
 const rows=[],gaps=[];
 const add=(type,mapping,value,extra={})=>{
  const evidence=value&&typeof value==='object'?value:{value};
  const observedAt=stamp(evidence.observedAt)||stamp(evidence.updatedAt)||stamp(extra.observedAt);
  const expiry=stamp(evidence.expiresAt);
  const invalidExpiry=Object.hasOwn(evidence,'expiresAt')&&evidence.expiresAt!==null&&!expiry;
  const raw=scalar(evidence.value),conflict=Boolean(evidence.conflicts?.length||evidence.decision?.status==='conflict'||evidence.phase==='conflict');
  const future=observedAt>at||stamp(evidence.receivedAt)>at;
  const freshness=extra.available===false||raw==='unavailable'?'unavailable':conflict||invalidExpiry||!observedAt||future?'unknown':at-observedAt>60000||expiry&&expiry<=at?'stale':raw==='unknown'?'unknown':'fresh';
  const reason=conflict?'conflict':invalidExpiry?'invalid-evidence-time':freshness==='unavailable'?'source-unavailable':future?'future-evidence':freshness==='stale'?'expired':freshness==='unknown'?'insufficient-evidence':'observed';
  const fresh=freshness==='fresh';
  const valueNow=fresh?raw:'unknown';
  const refs=(Array.isArray(evidence.sources)?evidence.sources:[]).flatMap(row=>typeof row?.eventId==='string'&&row.eventId.length<=160?[row.eventId]:[]).slice(0,8);
  const subject=extra.name?clean(extra.name,64):mapping.name;
  rows.push({type,roomId:mapping.roomId,roomName:mapping.name,kind:extra.kind||'observed',source:sourceLabel(evidence.sources?.[0]?.adapter),occurredAt:observedAt,
   receivedAt:stamp(evidence.receivedAt),freshness,reason,value:valueNow,evidenceRefs:refs,...(expiry?{evidenceExpiresAt:expiry}:{}),...(extra.entityId?{entityId:extra.entityId}:{}),
   details:{...(extra.metric?{metric:extra.metric,unit:clean(extra.unit,16)}:{}),value:valueNow},
   summary:`${subject}${extra.metric?' · '+clean(extra.metric,32):''}：${valueNow==='unknown'?'当前状态待确认':String(valueNow)}${reason==='conflict'?'（证据冲突）':reason==='invalid-evidence-time'?'（观察有效期异常）':reason==='future-evidence'?'（观察时间异常）':freshness==='stale'?'（此前记录已过期）':freshness==='unavailable'?'（设备不可用）':''}`});
 };
 for(const mapping of mappings) {
  const space=household?.spaces?.[mapping.canonicalId];
  if(!entityId&&['all','presence'].includes(category))add('space.current',mapping,space?.occupancy,{kind:'inferred'});
  if(!entityId&&['all','environment'].includes(category))for(const [metric,value] of Object.entries(space?.environment||{}).slice(0,32))add('environment.current',mapping,value,{metric,unit:value?.unit,name:mapping.name});
  if(['all','devices'].includes(category)||entityId)for(const [id,device] of Object.entries(household?.devices||{})) {
   const eid=device.entityId||id;if(device.spaceId!==mapping.canonicalId||device.removed||entityId&&eid!==entityId||!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(eid))continue;
   add('device.current',mapping,device.state,{entityId:eid,name:device.name,observedAt:device.observedAt||device.updatedAt,available:device.available});
  }
 }
 if(!rows.length)gaps.push({code:'no-current-observations',label:'没有可展示的当前观察，历史记录不能替代当前状态'});
 if(rows.some(row=>row.freshness!=='fresh'))gaps.push({code:'current-evidence-unavailable',label:'部分当前资料过期、离线或缺失，保留未知，不用历史记录补造'});
 return {rows,gaps};
}
function pagination() {
 const key=randomBytes(32);
 const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
 return {
  decode(cursor,context){
   if(!cursor)return null;
   try {
    const [encoded,mac,...extra]=cursor.split('.');if(extra.length||!encoded||!mac)throw Error();
    const expected=createHmac('sha256',key).update(encoded).digest(),given=Buffer.from(mac,'base64url');
    if(given.length!==expected.length||!timingSafeEqual(expected,given))throw Error();
    const row=JSON.parse(Buffer.from(encoded,'base64url').toString());
    if(row.scope!==digest(context)||!Number.isSafeInteger(row.at)||typeof row.id!=='string'||!row.id||row.id.length>160)throw Error();
    return {at:row.at,id:row.id};
   }catch{throw problem('分页依据已变化或过期，请重新查询',409);}
  },
  encode(last,context){const encoded=Buffer.from(JSON.stringify({at:last.occurredAt,id:last.id,scope:digest(context)})).toString('base64url');return encoded+'.'+createHmac('sha256',key).update(encoded).digest('base64url');},
 };
}
module.exports={CATEGORY_TYPES,deviceCatalog,projectEvent,currentRows,pagination};
