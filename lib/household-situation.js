// Evidence association only: this output must never enter confirmed identity or grants.
const WINDOW_MS = 5 * 60000;
const TTL_MS = 60000;
const identityMethods = new Set(['manual', 'face']);
function trustedIdentity(event) {
  const p = event?.payload || {}, memberId = p.memberId || event?.personId || p.personId;
  return event?.type === 'person.identity.observed' && p.identityStatus === 'confirmed' &&
    p.verified === true && p.consentGranted === true && p.ambiguous !== true && identityMethods.has(p.method) &&
    typeof memberId === 'string' && memberId.length > 0 && memberId.length <= 160 ? memberId : null;
}
function parsePresenceHypothesisId(id) {
  const parts = typeof id === 'string' ? id.split(':') : [];
  if (parts.length !== 3 || parts[0] !== 'presence-link') return null;
  try { const roomId = decodeURIComponent(parts[1]), memberId = decodeURIComponent(parts[2]);
    return roomId && memberId ? {roomId, memberId} : null;
  } catch { return null; }
}
function topologyDistance(layout, from, to) {
  if (from === to) return 0;
  // A partial explicit graph may establish reachability. Missing paths mean unknown,
  // never an invented doorway based on room labels or nearby drawing positions.
  if (!Array.isArray(layout.connections)) return null;
  const graph = new Map((layout.rooms || []).map(r => [r.id, new Set()]));
  for (const edge of layout.connections.slice(0,500)) {
    if (edge?.passable === false || !graph.has(edge?.fromRoomId) || !graph.has(edge?.toRoomId)) continue;
    graph.get(edge.fromRoomId).add(edge.toRoomId); graph.get(edge.toRoomId).add(edge.fromRoomId);
  }
  const queue = [[from,0]], seen = new Set([from]);
  for (let i=0; i<queue.length; i++) { const [id,d] = queue[i];
    for (const next of graph.get(id)||[]) { if(next===to)return d+1;
      if(!seen.has(next)){seen.add(next);queue.push([next,d+1]);} }
  }
  return null;
}
function buildHouseholdSituation({events=[],layout={},roomId,canonicalId,roomBySpace=new Map(),now=Date.now(),truncated=false}={}) {
  const rows = events.filter(e => e?.observationKind!=='snapshot' && Number.isSafeInteger(e?.occurredAt) && e.occurredAt<=now && e.occurredAt>=now-WINDOW_MS)
    .sort((a,b)=>a.occurredAt-b.occurredAt||a.id.localeCompare(b.id));
  const target = rows.filter(e=>e.spaceId===canonicalId && e.type==='space.occupancy.observed' && e.payload?.active===true).at(-1);
  const gaps = ['未感应到人不能证明无人；传感器覆盖和访客身份可能未知'];
  if(truncated)gaps.push('事件窗口已截断，身份关联暂停');
  if(!target || now-target.occurredAt>TTL_MS || truncated)return {candidates:[],gaps,observedAt:target?.occurredAt||null};
  const negative = rows.findLast(e=>e.spaceId===canonicalId && e.type==='space.occupancy.observed' && e.payload?.active===false && e.occurredAt>=target.occurredAt);
  if(negative){gaps.push('目标空间存在新的相反观察');return {candidates:[],gaps,observedAt:target.occurredAt};}
  const latest = new Map();
  for (const e of rows) { const id=trustedIdentity(e); if(id)latest.set(id,e); }
  const candidates=[];
  for (const [memberId,origin] of latest) {
    if(rows.some(e=>e.type==='person.identity.retracted'&&
      (e.payload?.memberId||e.personId||e.payload?.personId)===memberId&&e.occurredAt>=origin.occurredAt))continue;
    if(rows.some(e=>trustedIdentity(e)===memberId&&e.occurredAt===origin.occurredAt&&e.spaceId!==origin.spaceId))continue;
    if(origin.occurredAt>target.occurredAt || target.occurredAt-origin.occurredAt>WINDOW_MS)continue;
    const fromRoomId=roomBySpace.get(origin.spaceId); if(!fromRoomId)continue;
    const distance=topologyDistance(layout,fromRoomId,roomId), elapsed=target.occurredAt-origin.occurredAt;
    if(distance===Infinity || distance!==null && elapsed<distance*1000)continue;
    const laterContradictions=rows.filter(e=>trustedIdentity(e)===memberId && e.spaceId!==canonicalId && e.occurredAt>target.occurredAt);
    if(laterContradictions.length)continue;
    candidates.push({memberId,status:'inferred',confidence:'low',identityMethod:origin.payload.method,fromRoomId,observedAt:target.occurredAt,
      expiresAt:target.occurredAt+TTL_MS,topology:distance===null?'unknown':'reachable',
      evidenceRefs:[...new Set([origin.id,target.id])],executable:false});
  }
  const multi = rows.some(e=>e.spaceId===canonicalId && e.type==='camera.targets.observed' && e.payload?.personCount>1 && Math.abs(e.occurredAt-target.occurredAt)<TTL_MS);
  if(candidates.length===1 && candidates[0].topology==='reachable' && !multi)candidates[0].confidence='medium';
  if(candidates.some(c=>c.topology==='unknown'))gaps.push('空间通路尚未确认，仅保留低证据等级候选');
  if(candidates.length>1||multi){gaps.push('存在多名候选或多人证据，不能确定唯一身份');for(const c of candidates)c.confidence='low';}
  return {candidates:candidates.slice(0,8),gaps,observedAt:target.occurredAt};
}
module.exports={buildHouseholdSituation,trustedIdentity,parsePresenceHypothesisId,topologyDistance,WINDOW_MS,TTL_MS};
