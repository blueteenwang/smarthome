const { projectSession } = require('./automation-session-result');

/** Re-read canonical facts at the decision boundary; cached session booleans are not evidence. */
function feedbackSession(session, { records, memberId, now }) {
  if (!session || session.memberId !== memberId || !session.runId || !Number.isFinite(session.endedAt) ||
      session.endedAt < session.startedAt || session.endedAt > now || session.manual) return null;
  const run = records.get(session.runId), context = run?.context;
  const fields = context && ['spaceId', 'entityId', 'memoryId'].every(key =>
    typeof context[key] === 'string' && Boolean(context[key].trim()));
  if (!fields || !Number.isFinite(context.occupancySince) ||
      !Number.isSafeInteger(context.planVersion) || context.planVersion < 1 ||
      !Number.isFinite(run?.startedAt) || run.startedAt > now ||
      context.occupancySince > run.startedAt || !run || run.kind !== 'lighting' || run.memberId !== memberId ||
      run.definitionId !== (session.automationId || session.planId) || !context ||
      context.spaceId !== session.spaceId || context.entityId !== session.entityId ||
      context.memoryId !== session.memoryId || context.occupancySince !== session.occupancySince ||
      context.planVersion !== session.planVersion || !Number.isFinite(run.completedAt) ||
      run.completedAt > session.endedAt || run.completedAt < run.startedAt || run.completedAt > now ||
      now - run.completedAt > 30 * 86400000) return null;
  const observed = session.mode === 'observe' && run.mode === 'suggest' && run.status === 'suggested' &&
    run.result?.observedProposal === true && !session.claimedAt && run.actions.length === 0;
  const executed = session.mode === 'execute' && run.mode === 'auto' && run.status === 'succeeded' &&
    run.result?.verified === true && run.actions.length > 0 && run.actions.every(action => action.verified === true && action.status === 'completed' && action.entityId === context.entityId);
  return observed || executed ? { ...projectSession(session, run), evidenceAt: run.completedAt } : null;
}
function independentEvidence(sessions) {
  const runs = new Set(), occupancy = new Set(), selected = [];
  // Recent independent results are preferred; repeated references never increase evidence.
  for (const session of [...sessions].reverse()) {
    const id = session.runId || session.id;
    if (runs.has(id) || occupancy.has(session.occupancySince)) continue;
    runs.add(id); occupancy.add(session.occupancySince); selected.push(session);
    if (selected.length === 3) break;
  }
  return selected;
}
module.exports = { feedbackSession, independentEvidence };
