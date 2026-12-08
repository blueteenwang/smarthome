const { feedbackSession, independentEvidence } = require('./preference-evidence');
function stale() { throw Object.assign(Error('反馈依据已变化，请重新整理偏好建议'), { statusCode: 409, code: 'preference_evidence_conflict' }); }
/** Pure app-level guard; the independent memory core does not own run evidence. */
function assertPreferenceEvidence({ candidate, user, sessions, records, now }) {
  if (!candidate || candidate.predicate !== 'preference.candidate' || candidate.scopeId !== user.memberId) stale();
  const evidence = candidate.metadata?.evidence;
  if (!Array.isArray(evidence)) stale();
  if (!evidence.length) return; // Explicit personal proposals have no inferred evidence.
  if (!records || evidence.length !== 3) stale();
  const context = candidate.metadata.context, selected = [];
  for (const item of evidence) {
    if (!item || typeof item.runId !== 'string' || typeof item.feedbackId !== 'string') stale();
    const session = sessions.find(s => s.runId === item.runId && s.memberId === user.memberId);
    const valid = feedbackSession(session, { records, memberId: user.memberId, now });
    if (!valid || valid.spaceId !== context?.spaceId || valid.memoryId !== candidate.metadata.baseMemoryId ||
        valid.feedback?.id !== item.feedbackId || valid.feedback.verdict !== 'adjust' || valid.feedback.value !== candidate.value) stale();
    selected.push(valid);
  }
  if (new Set(selected.map(s => s.mode)).size !== 1 || independentEvidence(selected).length !== 3) stale();
}
module.exports = { assertPreferenceEvidence };
