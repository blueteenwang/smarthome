/** Pure scenario reducer: emits proposals only; device execution stays outside. */
function initialLightingSession() { return { phase: 'idle', memberId: null, memoryId: null, systemOpened: false, lastAt: 0, seen: [], pendingCommand: null }; }
function lightingTransition(state, event, policy) {
  if (event.id && (state.seen || []).includes(event.id)) return { state, effects: [], reason: 'duplicate-event' };
  if (!Number.isFinite(event.at) || event.at < state.lastAt) return { state, effects: [], reason: 'stale-event' };
  const next = { ...state, lastAt: event.at, seen: event.id ? [...(state.seen || []), event.id].slice(-256) : [...(state.seen || [])] };
  const result = (reason, effects = []) => ({ state: next, effects, reason });
  if (event.type === 'command-started' && ['verifying', 'closing'].includes(next.phase)) {
    if (next.pendingCommand) return result('command-already-started');
    if (!event.commandId || !Number.isFinite(event.deadline) || event.deadline <= event.at) return result('invalid-command');
    next.pendingCommand = { id: event.commandId, deadline: event.deadline };
    return result('command-tracked');
  }
  if (['verifying', 'closing'].includes(next.phase) && next.pendingCommand && event.at >= next.pendingCommand.deadline) {
    next.phase = 'failed'; next.systemOpened = false; return result('execution-timeout');
  }
  if (event.type === 'device-change') {
    if (event.contextId && event.contextId === next.pendingCommand?.id && event.actor !== 'human') return result('own-command-feedback');
    if (next.phase !== 'idle') { next.phase = 'manual'; next.systemOpened = false; return result(event.actor === 'human' ? 'human-takeover' : 'unattributed-takeover'); }
    return result('idle-device-change');
  }
  if (event.type === 'restart') return { state: { ...initialLightingSession(), lastAt: event.at }, effects: [], reason: 'fresh-session-required' };
  if (event.type === 'external-change' && next.phase !== 'idle') { next.phase = 'manual'; return result('human-takeover'); }
  if (event.type === 'verification' && ['verifying', 'closing'].includes(next.phase)) {
    if (next.pendingCommand && event.commandId !== next.pendingCommand.id) return result('unrelated-verification');
    if (next.phase === 'closing') return { state: event.success === true ? { ...initialLightingSession(), lastAt: event.at, seen: next.seen } : { ...next, phase: 'failed', systemOpened: false }, effects: [], reason: event.success === true ? 'off-verified' : 'off-failed' };
    next.phase = event.success === true ? 'active' : 'failed';
    next.systemOpened = event.success === true;
    return result(event.success === true ? 'verified' : 'execution-failed');
  }
  if (event.type !== 'observation') return result('ignored');
  const fresh = Number.isFinite(event.observedAt) && event.observedAt <= event.at && event.at - event.observedAt <= policy.maxAgeMs;
  if (!fresh || event.conflict || !['occupied', 'vacant'].includes(event.occupancy)) return result('unknown-evidence');
  if (event.occupancy === 'vacant') {
    if (['verifying', 'closing'].includes(next.phase)) return result('await-verification');
    if (!Number.isFinite(event.vacantSince) || event.vacantSince > event.at || event.at - event.vacantSince < policy.leaveDelayMs) return result('await-vacancy');
    const close = next.phase === 'active' && next.systemOpened && policy.authorizedOff === true;
    if (close) return { state: { ...next, phase: 'closing', pendingCommand: null }, effects: [{ type: 'propose-off' }], reason: 'session-closing' };
    return { state: { ...initialLightingSession(), lastAt: event.at }, effects: close ? [{ type: 'propose-off' }] : [], reason: 'session-ended' };
  }
  if (next.phase !== 'idle') return result('session-already-handled');
  if (event.inTimeWindow !== true || !Number.isFinite(event.lux) || event.lux >= policy.luxThreshold || event.lightOn !== false) return result('no-action-needed');
  if (policy.authorizedOn !== true) return result('not-authorized');
  const preference = event.preference;
  if (!preference || preference.approved !== true || !Number.isFinite(preference.brightness) || preference.brightness < policy.minBrightness || preference.brightness > policy.maxBrightness) return result('invalid-preference');
  const expectedMember = event.memberId || 'household';
  if (preference.memberId !== expectedMember && preference.memberId !== 'household') return result('identity-mismatch');
  if (!Number.isFinite(event.occupiedSince) || event.occupiedSince > event.at || event.at - event.occupiedSince < policy.enterDelayMs) return result('await-stability');
  next.phase = 'verifying'; next.memberId = event.memberId || null; next.memoryId = preference.id;
  return result('ready', [{ type: 'propose-on', brightness: preference.brightness, memoryId: preference.id }]);
}
module.exports = { initialLightingSession, lightingTransition };
