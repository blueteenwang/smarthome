// Minimal local provenance from the identity owner; never a source of grants.
function createIdentityObservationBridge({snapshot,emit,now=Date.now}) {
  const recent = new Map();
  return ({spaceId,memberId,method,at,occupancySince,ttlMs,retracted=false}) => {
    const current=snapshot(),clock=now();
    if (!current.haSourceScope || !current.spaces?.[spaceId] ||
        typeof memberId!=='string' || !memberId || !['manual','face'].includes(method) ||
        !Number.isFinite(at) || at>clock || clock-at>15000) return;
    const key=JSON.stringify([current.haSourceScope,spaceId,memberId,method,occupancySince]);
    const previous=recent.get(key);
    if (previous?.retracted===retracted && at-previous.at<10000) return;
    emit({type:retracted?'person.identity.retracted':'person.identity.observed',spaceId,personId:memberId,occurredAt:at,
      observationKind:'change',source:{adapter:'local-identity',sourceId:method},confidence:1,
      payload:{memberId,name:'已确认成员',identityStatus:retracted?'retracted':'confirmed',verified:true,
        consentGranted:true,method,occupancySince,...(!retracted?{ttlMs:Math.min(method==='manual'?600000:20000,ttlMs)}:{})}});
    recent.set(key,{at,retracted});
    for (const [id,value] of recent) if(clock-value.at>600000)recent.delete(id);
  };
}
module.exports={createIdentityObservationBridge};
