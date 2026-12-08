/** Device arbitration adds restrictions only; caller and adapter still check their grants. */
function createAutomationExecution({ records, active, fence }) {
  const pending = new Set();
  function failure(code) {
    const error = Error('自动化操作已阻止：' + code);
    error.code = code;
    return error;
  }
  return {
    async execute(runId, action, entity, dispatch, authorized = () => true, timeoutMs = 15000) {
      const current = fence(), target = entity.entity_id;
      if (!active() || !authorized()) throw failure('paused-or-revoked');
      if (!records().acquire(runId, target)) throw failure('target-conflict');
      let valid = true, timer, sent = false;
      const guard = () => {
        if (!valid || !current() || !active() || !authorized() || !records().owns(runId, target))
          throw failure('paused-or-revoked');
      };
      const operation = { target, runId };
      pending.add(operation);
      try {
        guard();
        // Retained until the underlying request settles, even when the caller times out.
        const request = Promise.resolve().then(() => {
          guard(); sent = true;
          return dispatch({ ...action, automationGuard: guard }, entity);
        });
        request.finally(() => pending.delete(operation)).catch(() => {});
        const result = await Promise.race([request, new Promise((_, reject) => {
          timer = setTimeout(() => reject(failure('result-uncertain')), timeoutMs);
        })]);
        // A reservation refusal is a known non-dispatch, not verified idempotence.
        if (result.length && result.every(record => record.skipped && record.ok === false)) {
          records().action(runId, target, { status: 'blocked', domain: action.domain,
            service: action.service, verified: false });
          return result;
        }
        // Failed network/verification results cannot prove the physical action did not occur.
        const certain = current() && active() && records().owns(runId, target) && authorized() &&
          result.length > 0 && result.every(r => r.ok || (r.skipped && r.ok !== false));
        records().action(runId, target, { status: certain ? 'completed' : 'uncertain',
          domain: action.domain, service: action.service,
          verified: certain && result.every(record => record.verified === true || (record.skipped && record.ok !== false)) });
        if (!certain) throw failure('result-uncertain');
        return result;
      } catch (error) {
        if (records().targets().some(t => t.runId === runId && t.entityId === target))
          records().action(runId, target, { status: sent ? 'uncertain' : 'cancelled',
            domain: action.domain, service: action.service });
        throw error;
      } finally {
        valid = false; clearTimeout(timer);
        if (!sent) pending.delete(operation);
      }
    },
    async acknowledge(entityId, runId, getEntity, {assertAuthorized=()=>{}}={}) {
      assertAuthorized();
      if (pending.size && [...pending].some(p => p.target === entityId))
        throw failure('request-still-pending');
      const lease = records().targets().find(t => t.entityId === entityId && t.runId === runId && t.uncertain);
      if (!lease) throw failure('target-state-changed');
      const state = await getEntity(entityId);
      assertAuthorized();
      if (state?.entity_id !== entityId || ['unavailable', 'unknown'].includes(state.state) || !state.state)
        throw failure('target-unavailable');
      if ([...pending].some(p => p.target === entityId)) throw failure('request-still-pending');
      records().resolve(entityId, runId);
      return { acknowledged: true, deviceAction: false };
    },
  };
}
module.exports = { createAutomationExecution };
