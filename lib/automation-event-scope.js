/** Local event routing only. It grants no authority and performs no IO. */
const EVIDENCE_EVENTS = new Set(['device.state.changed', 'environment.observed',
  'space.occupancy.observed', 'activity.observed', 'person.identity.observed']);
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256;
function aliases(value, snapshot) {
  const values = new Set();
  if (!text(value)) return values;
  values.add(value);
  for (const space of Object.values(snapshot?.spaces || {}))
    if (space?.id === value || space?.name === value) {
      if (text(space.id)) values.add(space.id);
      if (text(space.name)) values.add(space.name);
    }
  return values;
}
function scopeForEvent(event, snapshot, {allowSnapshot=false} = {}) {
  if (!event || (!EVIDENCE_EVENTS.has(event.type) && !(allowSnapshot && event.type==='device.state.observed')) || (!allowSnapshot && event.observationKind === 'snapshot')) return null;
  const entities = new Set(), spaces = new Set(), payload = event.payload || {};
  const entity = payload.entity_id || payload.entityId;
  if (text(entity)) entities.add(entity);
  for (const candidate of [event.spaceId, payload.spaceId, payload.spaceName,
    snapshot?.devices?.[entity]?.spaceId]) for (const value of aliases(candidate, snapshot)) spaces.add(value);
  return entities.size || spaces.size ? { entities, spaces } : null;
}
function policyAffected(policy, scope, snapshot) {
  if (!scope) return false;
  return (policy?.conditions || []).some(condition => {
    if (condition.kind === 'device') return scope.entities.has(condition.entityId);
    if (!['occupancy','activity','environment'].includes(condition.kind)) return false;
    if (['全屋','home'].includes(condition.space)) return true;
    return [...aliases(condition.space, snapshot)].some(value => scope.spaces.has(value));
  });
}
function planAffected(plan, scope, snapshot) {
  return Boolean(scope && (scope.entities.has(plan.entityId) ||
    [...aliases(plan.spaceId, snapshot)].some(value => scope.spaces.has(value))));
}
function createEventScopeGate({limit = 1024} = {}) {
  const seen = new Map(), latest = new Map();
  const put = (map, key, value) => { map.delete(key);map.set(key,value);while(map.size>limit)map.delete(map.keys().next().value); };
  return {
    accept(event, snapshot, now = Date.now()) {
      const scope = scopeForEvent(event, snapshot);
      if (!scope) return null;
      const at = Number(event.occurredAt || event.receivedAt || 0);
      if (!Number.isFinite(at) || at < 0 || at > now + 30000) return null;
      const channel = [event.type,...scope.entities,...scope.spaces].join('|');
      if (at && at < (latest.get(channel) || 0)) return null;
      const key = text(event.id) ? event.id : at ? channel+'|'+at+'|'+JSON.stringify(event.payload || {}) : null;
      if (key && seen.has(key)) return null;
      if (key) put(seen,key,true);
      if (at) put(latest,channel,at);
      return scope;
    },
  };
}
module.exports = {scopeForEvent, policyAffected, planAffected, createEventScopeGate};
