const RESULT_FIELDS = ['outcome', 'verified', 'brightness', 'observedProposal', 'proposedAt'];
function sessionResult(session) {
  return Object.fromEntries(RESULT_FIELDS.filter(key => session[key] !== undefined).map(key => [key, session[key]]));
}
function sessionReference(session) {
  if (!session.runId) return session;
  return Object.fromEntries(Object.entries(session).filter(([key]) => !RESULT_FIELDS.includes(key) && !['feedback', 'feedbackId', 'evidenceAt'].includes(key)));
}
function projectSession(session, run) {
  if (!session.runId) return session;
  if (!run) throw Error('自动化运行记录缺失，已阻止执行');
  const result = run.result || { outcome: run.status, verified: false };
  const legacyFeedback = session.legacyFeedback || (!session.feedback?.id ? session.feedback : null);
  return { ...sessionReference(session), ...result,
    ...(legacyFeedback ? { legacyFeedback } : {}),
    ...(run.feedback ? { feedback: run.feedback, feedbackId: run.feedback.id } : {}),
    verified: run.status === 'succeeded' && result.verified === true };
}
module.exports = { sessionResult, sessionReference, projectSession };
