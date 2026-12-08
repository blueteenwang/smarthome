const { evaluatePolicy } = require('./rule-policy');
/** Freshness belongs to evidence, not the age of a stable physical state. */
function evaluateAutomationPolicy(policy, snapshot, { now = Date.now(), maxAgeMs = 60000 } = {}) {
  const spaces = Object.values(snapshot.spaces || {});
  const evaluation = evaluatePolicy(policy, snapshot);
  const results = evaluation.results.map(result => {
    const space = spaces.find(s => s.id === result.space || s.name === result.space);
    let evidence;
    if (result.kind === 'occupancy') evidence = space?.occupancy;
    else if (result.kind === 'environment') evidence = space?.environment?.[result.metric];
    else if (result.kind === 'device') evidence = snapshot.devices?.[result.entityId]?.state;
    else if (result.kind === 'activity') evidence = Object.values(snapshot.activities || {}).find(a => a.spaceId === result.space)?.label;
    const fresh = Number.isFinite(evidence?.updatedAt) && evidence.updatedAt <= now &&
      now - evidence.updatedAt <= maxAgeMs && (!evidence.expiresAt || evidence.expiresAt > now);
    return { ...result, fresh, matched: fresh && result.matched };
  });
  return { results, matched: results.length > 0 && (policy.logic === 'any' ? results.some(r => r.matched) : results.every(r => r.matched)) };
}
module.exports = { evaluateAutomationPolicy };
