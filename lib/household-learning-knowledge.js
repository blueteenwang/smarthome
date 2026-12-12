const { hash } = require('./automation-learning');
const { buildModelInput } = require('./automation-learning-model');

// Only typed model conditions enter memory. Prose, personal identity and
// executable policy are outside this vocabulary.
function claimFromCandidate(candidate) {
  const d = candidate.draft, p = d?.policy?.config, conditions = p?.conditions;
  if (d?.scope?.spaceIds?.length !== 1 || d.scope.memberIds?.length || d.actions?.length !== 1 ||
      !Array.isArray(conditions) || conditions.length < 1 || conditions.length > 2 || p.logic !== 'all') return null;
  const a = d.actions[0], occupancy = conditions.find(c => c.kind === 'occupancy'), lux = conditions.find(c => c.kind === 'environment');
  if (a.domain !== 'light' || !/^light\.[a-z0-9_]+$/.test(a.entityId) || !['turn_on', 'turn_off'].includes(a.service) ||
      !a.params || Object.keys(a.params).length || !occupancy || occupancy.space !== d.scope.spaceIds[0] ||
      occupancy.operator !== 'eq' || !['occupied', 'vacant'].includes(occupancy.value) ||
      !Number.isInteger(p.durationSec) || p.durationSec < 0 || p.durationSec > 3600 ||
      !Number.isInteger(d.constraints?.cooldownSec) || d.constraints.cooldownSec < 1 || d.constraints.cooldownSec > 86400) return null;
  if (a.service === 'turn_on' ? conditions.length !== 2 || occupancy.value !== 'occupied' || !lux ||
      lux.space !== occupancy.space || lux.metric !== 'illuminance' || lux.operator !== 'lt' ||
      !Number.isFinite(lux.value) || lux.value < 1 || lux.value > 500 : conditions.length !== 1) return null;
  return { spaceId: occupancy.space, entityId: a.entityId, service: a.service, occupancy: occupancy.value,
    ...(lux ? { illuminanceBelow: lux.value } : {}), durationSec: p.durationSec, cooldownSec: d.constraints.cooldownSec };
}
function groundClaim(claim, refs, samples, scope, at, reference = 'runId') {
  if (!claim || !Array.isArray(refs) || refs.length < 3 || refs.length > 12 || new Set(refs).size !== refs.length) return null;
  // Reuse the model's conflict, independent episode, freshness and provenance
  // guards, without replacing actual occupancy or proposed lux by a template.
  const packet = buildModelInput(samples, scope, at);
  const eligibleRuns = new Set(packet.groups.flatMap(group => group.evidence));
  const eligible = packet.eligibleSamples.filter(sample => eligibleRuns.has(sample.runId));
  const selected = refs.map(id => eligible.find(s => s[reference] === id));
  if (selected.some(s => !s || !s.id || s.spaceId !== claim.spaceId || s.entityId !== claim.entityId || s.service !== claim.service ||
      s.occupancy !== claim.occupancy || (claim.service === 'turn_on' && (!Number.isFinite(s.illuminance) || s.illuminance >= claim.illuminanceBelow)))) return null;
  if (new Set(selected.map(s => s.runId)).size !== selected.length || new Set(selected.map(s => Math.floor((s.at + 28800000) / 86400000))).size < 2) return null;
  return { key: hash(claim), claim, evidence: selected.map(s => s.id).sort(), runs: selected.map(s => s.runId).sort(),
    count: selected.length, firstAt: Math.min(...selected.map(s => s.at)), lastAt: Math.max(...selected.map(s => s.at)) };
}
module.exports = { claimFromCandidate, groundClaim };
