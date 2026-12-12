const {randomUUID}=require('node:crypto');
const fresh=(value,at)=>Number.isFinite(value?.updatedAt)&&value.updatedAt<=at&&at-value.updatedAt<=30000&&(!value.expiresAt||value.expiresAt>at)&&Number.isFinite(value.confidence)&&value.confidence>=.7&&value.confidence<=1&&!value.conflicts?.length&&value.phase!=='conflict';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Only the authenticated direct-control route supplies these arguments. No HA
// state change, model answer or automated action is treated as a manual choice.
function createManualLearningEvidence({snapshot,getScope,options,haRequest,emit,onSample=()=>{},now=Date.now}) {
 const pending=new Map();
 async function read(entityId) {
  let timer;
  try{return await Promise.race([haRequest('GET','/api/states/'+encodeURIComponent(entityId)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('状态读取超时')),1500);})]);}
  finally{clearTimeout(timer);}
 }
 async function begin({servicePath,input,actor,assertCurrent}) {
  if(actor?.role!=='admin'||!actor.id||!actor.memberId||typeof assertCurrent!=='function')return null;
  const match=/^light\/(turn_on|turn_off)$/.exec(servicePath);
  if(!match||!input||Object.keys(input).some(key=>key!=='entity_id'))return null;
  const entityId=Array.isArray(input.entity_id)&&input.entity_id.length===1?input.entity_id[0]:input.entity_id;
  if(typeof entityId!=='string'||!/^light\.[a-z0-9_]+$/.test(entityId))return null;
  const at=now(),scope=getScope(actor),state=snapshot();
  const device=options().devices.find(row=>row.entityId===entityId&&row.available!==false);
  if(!device||!scope.spaceIds.includes(device.spaceId)||state.haSourceScope!==scope.sourceKey)return null;
  const space=state.spaces?.[device.spaceId],occupancy=space?.occupancy,lux=space?.environment?.illuminance;
  const service=match[1],expected=service==='turn_on'?'on':'off';
  if(!fresh(occupancy,at)||!['occupied','vacant'].includes(occupancy.value))return null;
  const validLux=fresh(lux,at)&&['lx','lux'].includes(String(lux.unit).toLowerCase())&&Number.isFinite(lux.value)&&lux.value>=0;
  const token=randomUUID();pending.set(entityId,token);
  if(pending.size>100)pending.delete(pending.keys().next().value);
  const guard=()=>{assertCurrent();return pending.get(entityId)===token&&same(scope,getScope(actor))&&snapshot().haSourceScope===scope.sourceKey&&options().devices.some(row=>row.entityId===entityId&&row.spaceId===device.spaceId&&row.available!==false);};
  let before;
  try{before=await read(entityId);if(!guard()||before?.entity_id!==entityId||!['on','off'].includes(before.state)||before.state===expected)return null;}catch{return null;}
  return async()=>{
   try {
    if(!guard()||now()-at>30000)return false;
    let result;
    for(let attempt=0;attempt<3;attempt++){
     if(attempt)await new Promise(resolve=>setTimeout(resolve,250));
     if(!guard())return false;
     result=await read(entityId);
     if(result?.entity_id===entityId&&result.state===expected)break;
    }
    if(!guard()||now()-at>30000||result?.entity_id!==entityId||result.state!==expected)return false;
    const current=snapshot().spaces?.[device.spaceId];
    if(!fresh(current?.occupancy,now())||current.occupancy.value!==occupancy.value)return false;
    const sample={runId:token,sourceKey:scope.sourceKey,modelRevision:scope.modelRevision,spaceId:device.spaceId,entityId,domain:'light',service,params:{},manual:true,origin:'manual',verified:true,at,occurredAt:at,contextAt:Math.min(occupancy.updatedAt,validLux?lux.updatedAt:occupancy.updatedAt),confidence:occupancy.confidence,occupancy:occupancy.value,...(validLux?{illuminance:lux.value}:{})};
    const event=emit({type:'automation.learning.sample',spaceId:device.spaceId,correlationId:token,source:{adapter:'manual',sourceId:'authenticated-device-control'},occurredAt:at,payload:sample});
    await onSample(actor,assertCurrent,event);return true;
   }catch{return false;}finally{if(pending.get(entityId)===token)pending.delete(entityId);}
  };
 }
 return {begin};
}
function readLearningSamples({store,scope,now=Date.now()}) {
 if(!scope.spaceIds.length)return [];
 return store.queryEvents({sourceKey:scope.sourceKey,spaceIds:scope.spaceIds,since:Math.max(1,now-30*86400000),until:now,limit:500,types:['automation.learning.sample']})
  .filter(row=>row.sourceScope===scope.sourceKey&&row.type==='automation.learning.sample'&&row.source?.adapter==='manual'&&row.source?.sourceId==='authenticated-device-control'&&row.modelRevision===scope.modelRevision&&row.spaceId===row.payload?.spaceId)
  .map(row=>({...row.payload,id:row.id,evidenceRefs:[row.id]}));
}
module.exports={createManualLearningEvidence,readLearningSamples};
