const { deploymentOf } = require('./token-usage');
const { hash, fail } = require('../automation-learning');
const { buildModelInput } = require('../automation-learning-model');
const { resolvePlanModelSettings } = require('../adapters/automation-learning-model');
const { createLearningBudget, DEFAULT_POLICY, RESERVATION, dayKey } = require('../automation-learning-budget');
function createAutomationLearningBackground({ db, getScope, getActor, readAccounts, getAccounts, canRun = () => true, sourceReady = () => true, readSamples, analyze,
  readModelSettings = () => ({}), readPricing = () => ({}), now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout }) {
  const store = createLearningBudget({ db });
  let running = false, stopped = false, timer = null, pending = null, controller = null, reason = 'disabled';
  function admin(user) {
    if (user?.role !== 'admin' || !user.id || !user.memberId || user.disabled === true) throw fail('仅当前管理员成员可管理后台学习', 403);
    return hash([user.id, user.memberId]);
  }
  function resolveActor(state) {
    const user = getActor ? getActor(state.owner) : (getAccounts || readAccounts)?.().find(a => a.id === state.owner.id && a.memberId === state.owner.memberId);
    if (!user || admin(user) !== state.actor) throw fail('后台学习管理员已失效', 403);
    return user;
  }
  function context(user) {
    const scope = getScope(user), settings = readModelSettings();
    if (!scope?.sourceKey || !Number.isSafeInteger(scope.modelRevision) || !Array.isArray(scope.spaceIds)) throw fail('家庭来源或布局尚未核对');
    const model = resolvePlanModelSettings(settings), pricing = readPricing();
    const rate = (pricing.llmPricing || pricing)[model.model];
    const local = deploymentOf(settings.baseUrl, settings.deployment) === 'local';
    // Local API calls have no remote billing; remote calls require existing explicit pricing.
    if (!local && (!rate || !Number.isFinite(rate.in) || rate.in < 0 || !Number.isFinite(rate.out) || rate.out < 0)) throw Object.assign(fail('后台学习需要已配置的模型价格'), {code:'pricing_unavailable'});
    const cost = local ? 0 : (RESERVATION.inputTokens * rate.in + RESERVATION.outputTokens * rate.out) / 1000;
    return { scope, model, cost, binding: hash([admin(user), scope, settings, rate]) };
  }
  function revoke(message) {
    const state = store.read();
    if (state.enabled) store.write({ ...state, enabled: false, revision: state.revision + 1 });
    controller?.abort(); reason = message;
  }
  function inspect(state) {
    try {
      const user = resolveActor(state);
      if (!sourceReady()) { controller?.abort(); reason = 'waiting_for_connection'; return null; }
      if (!canRun()) { controller?.abort(); reason = 'paused'; return null; }
      const ctx = context(user);
      if (ctx.binding !== state.binding) { revoke('configuration_changed'); return null; }
      return { user, ctx };
    } catch { revoke('authorization_or_model_unavailable'); return null; }
  }
  function status(user) {
    const actor = admin(user); let state = store.read();
    const checked = state.enabled ? inspect(state) : null;
    state = store.read();
    const at = now(), budget = store.usage(at);
    let nextEligibleAt = state.lastAttemptAt == null ? state.nextEligibleAt || null : Math.max(state.nextEligibleAt || 0, state.lastAttemptAt + state.policy.intervalMs);
    if (state.enabled) {
      const p = state.policy;
      const full = budget.attempts >= p.maxCallsPerDay || budget.tokens + RESERVATION.tokens > p.maxTokensPerDay ||
        (checked && budget.estimatedCost + checked.ctx.cost > p.maxEstimatedRmbPerDay);
      if (full) nextEligibleAt = Math.max(nextEligibleAt || 0, (Number(dayKey(at)) + 1) * 86400000 - 28800000);
    }
    return { enabled: state.enabled, revision: state.revision, owner: !state.actor || state.actor === actor,
      policy: state.policy, limits: {minIntervalMs:state.policy.intervalMs,maxAttemptsPerDay:state.policy.maxCallsPerDay,maxTokensPerDay:state.policy.maxTokensPerDay,maxCostPerDay:state.policy.maxEstimatedRmbPerDay}, budget, lastAttemptAt: state.lastAttemptAt || null,
      nextEligibleAt, reason: state.enabled ? reason : reason === 'disabled' ? 'disabled' : reason,
      model: state.model || null, proposalsOnly: true };
  }
  function configure(user, input, assertCurrent = () => {}) {
    assertCurrent(); const actor = admin(user);
    store.transaction(() => {
      const state = store.read();
      if (input.expectedRevision !== state.revision) throw fail('后台学习设置已变化，请刷新');
      if (typeof input.enabled !== 'boolean') throw fail('后台学习设置无效', 400);
      if (!input.enabled) { store.write({ ...state, enabled: false, revision: state.revision + 1 }); return; }
      if (input.consent !== true) throw fail('请明确同意持续匿名模型分析', 400);
      if (state.enabled && state.actor !== actor) throw fail('请先关闭原管理员的后台学习');
      const limits = input.limits;
      if (limits && Object.keys(limits).some(k => !['minIntervalMs','maxAttemptsPerDay','maxTokensPerDay','maxCostPerDay'].includes(k))) throw fail('后台学习预算字段无效',400);
      const policy = { ...DEFAULT_POLICY, ...(input.policy || {}), ...(limits ? {intervalMs:limits.minIntervalMs ?? DEFAULT_POLICY.intervalMs,maxCallsPerDay:limits.maxAttemptsPerDay ?? DEFAULT_POLICY.maxCallsPerDay,maxTokensPerDay:limits.maxTokensPerDay ?? DEFAULT_POLICY.maxTokensPerDay,maxEstimatedRmbPerDay:limits.maxCostPerDay ?? DEFAULT_POLICY.maxEstimatedRmbPerDay} : {}) };
      if (Object.keys(policy).some(k => !(k in DEFAULT_POLICY)) || !Number.isSafeInteger(policy.intervalMs) || policy.intervalMs < DEFAULT_POLICY.intervalMs || !Number.isSafeInteger(policy.maxCallsPerDay) || policy.maxCallsPerDay < 1 || policy.maxCallsPerDay > 2 || !Number.isSafeInteger(policy.maxTokensPerDay) || policy.maxTokensPerDay < RESERVATION.tokens || policy.maxTokensPerDay > DEFAULT_POLICY.maxTokensPerDay || !Number.isFinite(policy.maxEstimatedRmbPerDay) || policy.maxEstimatedRmbPerDay <= 0 || policy.maxEstimatedRmbPerDay > 1) throw fail('后台学习预算超出安全范围', 400);
      const ctx = context(user); assertCurrent();
      store.write({ ...state, enabled: true, revision: state.revision + 1, actor,
        owner: { id: user.id, memberId: user.memberId }, binding: ctx.binding, model: ctx.model.model, policy, nextEligibleAt: Math.max(state.nextEligibleAt || 0, state.lastAttemptAt == null ? 0 : state.lastAttemptAt + policy.intervalMs) });
    });
    controller?.abort(); reason = input.enabled ? 'waiting_for_new_evidence' : 'disabled'; wake(); return { background: status(user) };
  }
  function assertBound(state) {
    const current = store.read(), user = resolveActor(state);
    if (!sourceReady() || !canRun() || !current.enabled || current.revision !== state.revision || context(user).binding !== state.binding) throw fail('后台学习授权已变化');
    return user;
  }
  async function run() {
    const state = store.read(); if (!state.enabled) { reason = 'disabled'; return; }
    const checked = inspect(state); if (!checked) return;
    const { user, ctx } = checked;
    if (now() < Math.max(state.nextEligibleAt || 0, state.lastAttemptAt == null ? 0 : state.lastAttemptAt + state.policy.intervalMs)) { reason = 'cooldown'; return; }
    const samples = await readSamples(ctx.scope, user); assertBound(state);
    if (!running && stopped) return;
    const packet = buildModelInput(samples, ctx.scope, now());
    const evidence = [...packet.aliases.values()].map(r => r.sample);
    const fresh = evidence.filter(s => !store.consumed(hash(['run', s.runId])) && !store.consumed(hash(['episode', s.sourceKey, s.spaceId, s.entityId, s.service, s.at])));
    if (fresh.length < 3) { reason = 'waiting_for_new_evidence'; return; }
    const keys = evidence.flatMap(s => [hash(['run', s.runId]), hash(['episode', s.sourceKey, s.spaceId, s.entityId, s.service, s.at])]);
    // Reserve just the fresh keys: old evidence remains usable context without billing twice.
    const freshKeys = keys.filter(key => !store.consumed(key));
    const id = store.reserve({ state, at: now(), cost: ctx.cost, evidence: freshKeys });
    if (!id) { reason = 'daily_budget_or_cooldown'; return; }
    controller = new AbortController(); reason = 'analyzing';
    try {
      const result = await analyze(user, () => { if (controller.signal.aborted) throw fail('后台学习已停止'); return assertBound(state); }, { provider: 'model', consent: true, requestId: 'background:' + id, signal: controller.signal });
      const succeeded = result?.model?.status === 'completed';
      store.finish(id, succeeded, now()); reason = succeeded ? 'waiting_for_new_evidence' : 'failed_backoff';
    } catch { store.finish(id, false, now()); reason = 'failed_backoff'; }
    finally { controller = null; const current = store.read(); if (current.enabled) inspect(current); }
  }
  function tick() {
    if (pending) return pending;
    pending = run().catch(() => { reason = 'unavailable'; }).finally(() => { pending = null; });
    return pending;
  }
  function schedule() {
    if (!running || timer !== null) return;
    timer = setTimer(() => { timer = null; wake(); schedule(); }, 10000); timer?.unref?.();
  }
  function wake() {
    if (!running) return;
    // Recheck authorization immediately, including while a model request is active.
    const state = store.read();
    if (state.enabled) inspect(state);
    tick().finally(schedule);
  }
  function start() { if (!running) { running = true; stopped = false; wake(); schedule(); } }
  function stop() { running = false; stopped = true; if (timer !== null) clearTimer(timer); timer = null; controller?.abort(); return pending || Promise.resolve(); }
  return { start, stop, wake, tick, status, configure };
}
module.exports = { createAutomationLearningBackground };
