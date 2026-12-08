const { randomUUID } = require('node:crypto');
const { buildObservationPlan, semanticEvidenceId } = require('../household-observation-plan');

// A short-lived reference to advice, never a grant, execution queue or fact store.
function createHouseholdPlanHandoff({ definitions, runtime, Care, now = Date.now } = {}) {
  const receipts = new Map();
  const fault = (message, status = 409) => Object.assign(Error(message), { status });
  const actorOf = user => ({ id: user?.id, memberId: user?.memberId, role: user?.role });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function checkActor(user, expected, assertAuthorized) {
    assertAuthorized();
    if (user?.role !== 'admin' || !user.id || !user.memberId ||
      (expected && !same(actorOf(user), expected))) throw fault('当前管理员会话已变化', 403);
  }
  function clean() {
    for (const [id, receipt] of receipts) if (!receipt.busy && receipt.expiresAt <= now()) receipts.delete(id);
  }
  function assess({ plan, packet, catalog, user }) {
    const observe = reason => ({ status: 'observe', reason });
    const step = plan.steps?.length === 1 && plan.steps[0];
    const local = buildObservationPlan({ packet, catalog, now: now() });
    if (!same(plan.scope, local.scope) || plan.contextId !== local.contextId ||
      !step || !local.steps.some(candidate => same(candidate, step)))
      return observe('建议与当前本地依据不一致，请重新生成');
    if (plan.mode !== 'observe' || plan.executable !== false || plan.expiresAt <= now())
      return observe('建议已失效，请重新生成');
    if (step?.action?.type !== 'lighting.brightness' || packet.identity?.status !== 'confirmed-self' ||
      packet.identity?.isCurrentUser !== true || !packet.identity?.canonicalSpaceId)
      return observe('此建议仅供观察；受限照明需要本人已确认的偏好与身份');
    const target = packet.facts?.devices?.find(d => d.entityId === step.action.targetEntityId);
    if (target?.state !== 'off') return observe('当前灯具已开启，此调整不在原照明执行边界内');
    const memory = packet.memory?.items?.find(item => item.kind === 'approved-preference' &&
      item.scene === 'evening-lighting' && item.attribute === 'brightness' &&
      item.spaceId === packet.scope.spaceId && item.value === step.action.brightness);
    if (!memory || !Number.isFinite(memory.updatedAt)) return observe('本人批准的照明偏好尚未核对');
    if (!definitions || !runtime || !Care?.requestAuthorizedRecheck)
      return { status: 'unavailable', reason: '自动化运行服务暂不可用' };
    const matches = definitions.list().filter(def => !def.archivedAt && def.policy?.type === 'lighting' &&
      def.scope?.spaceIds?.length === 1 && def.scope.spaceIds[0] === packet.identity.canonicalSpaceId &&
      def.scope?.memberIds?.includes(user.memberId) && def.actions?.length === 1 &&
      def.actions[0].entityId === target.entityId && def.actions[0].domain === 'light' &&
      def.actions[0].service === 'turn_on' && def.preferenceUse?.scene === 'evening-lighting' &&
      def.preferenceUse?.attribute === 'brightness' &&
      (def.preferenceUse.timeWindow === undefined || def.preferenceUse.timeWindow === 'evening'));
    if (matches.length !== 1) return observe(matches.length ? '存在多个匹配自动化，请在自动化中核对范围' : '尚无匹配的照明自动化，请在自动化中管理');
    const def = matches[0], meta = definitions.meta();
    const versions = { generation: meta.generation, revision: def.revision,
      authorizationRevision: def.authorization?.revision };
    const bound = { definitionId: def.id, definitionName: def.name, versions,
      expectedBrightness: step.action.brightness, expectedMemoryUpdatedAt: memory.updatedAt };
    if (def.mode !== 'auto') return { ...observe('已有自动化未允许自动执行，本次仅观察'), definitionId: def.id, definitionName: def.name };
    try {
      definitions.assertExecutable(def.id, versions, { entityId: target.entityId,
        domain: 'light', service: 'turn_on', params: { brightness_pct: step.action.brightness } });
    } catch { return { status: 'blocked', reason: '现有授权或设备范围已变化，请在自动化中核对', definitionId: def.id }; }
    if (!runtime.active) return { status: 'blocked', reason: '家庭自动化已暂停，本次仅观察', definitionId: def.id };
    if (typeof Care.list === 'function') {
      const current = Care.list(user).plans?.find(item => item.automationId === def.id);
      if (!current || current.paused || current.runtimeMode?.canExecute !== true)
        return { status: 'blocked', reason: '此照明自动化已暂停或尚未就绪，本次仅观察', definitionId: def.id };
    }
    return { status: 'eligible', reason: '已匹配现有授权；本次仅观察，提交后仍须重新核对', ...bound };
  }
  function issue({ plan, packet, catalog, user, assertAuthorized = () => {}, assertBoundary = assertAuthorized }) {
    checkActor(user, null, assertAuthorized);
    clean();
    let binding;
    try { binding = assess({ plan, packet, catalog, user }); }
    catch { return { ...plan, handoff: { status: 'unavailable', reason: '现有自动化暂无法核对，本次仅观察' } }; }
    const { versions, expectedBrightness, expectedMemoryUpdatedAt, ...view } = binding;
    if (binding.status !== 'eligible') return { ...plan, handoff: view };
    if (receipts.size >= 100) return { ...plan, handoff: { status: 'unavailable', reason: '待核对建议较多，请稍后重新生成' } };
    const receiptId = randomUUID(), expiresAt = Math.min(plan.expiresAt, now() + 60000);
    receipts.set(receiptId, { actor: actorOf(user), scope: structuredClone(plan.scope),
      semanticId: semanticEvidenceId({ packet, catalog, now: now() }), binding,
      planId: plan.planId, contextId: plan.contextId,
      expiresAt, assertIssuedBoundary: assertBoundary, busy: false, result: null });
    return { ...plan, handoff: { ...view, receiptId, expiresAt } };
  }
  async function handoff({ receiptId, requestId, mode = 'observe', user,
    readEvidence, assertAuthorized = () => {} }) {
    checkActor(user, null, assertAuthorized);
    if (!/^[a-f0-9-]{36}$/.test(receiptId || '') || !/^[A-Za-z0-9._:-]{8,160}$/.test(requestId || '') ||
      !['observe', 'execute'].includes(mode)) throw fault('请核对观察建议请求', 400);
    clean();
    const receipt = receipts.get(receiptId);
    if (!receipt) throw fault('建议已过期或服务已重启，请重新生成');
    checkActor(user, receipt.actor, assertAuthorized);
    if (receipt.result) return structuredClone(receipt.result);
    if (receipt.busy) throw fault('此建议正在核对，请查看运行记录，不要重复提交');
    receipt.busy = true;
    let accepted = false;
    const boundary = () => {
      checkActor(user, receipt.actor, assertAuthorized);
      receipt.assertIssuedBoundary();
      if (now() >= receipt.expiresAt) throw fault('建议已过期，请重新生成');
    };
    try {
      boundary();
      const evidence = await readEvidence(receipt.scope.roomId);
      boundary(); evidence.assertCurrent?.();
      if (!same(evidence.packet.scope, receipt.scope) || semanticEvidenceId({ ...evidence, now: now() }) !== receipt.semanticId)
        throw fault('家庭依据已变化，请重新生成建议');
      const plan = buildObservationPlan({ ...evidence, now: now() });
      const current = assess({ ...evidence, plan, user });
      if (current.status !== 'eligible' || !same(current.versions, receipt.binding.versions) ||
        current.definitionId !== receipt.binding.definitionId ||
        current.expectedBrightness !== receipt.binding.expectedBrightness ||
        current.expectedMemoryUpdatedAt !== receipt.binding.expectedMemoryUpdatedAt)
        throw fault(current.reason || '现有授权已变化，请重新核对');
      if (mode === 'observe') return { mode, status: 'waiting', reason: '已核对现有授权，本次仅观察，未发送设备指令', verified: false, deviceAction: false };
      // The original owner re-evaluates policy. Never dispatch advice payloads here.
      const guard = () => { boundary(); evidence.assertBoundary?.(); };
      guard();
      accepted = true;
      const result = await Care.requestAuthorizedRecheck({ user: actorOf(user),
        definitionId: current.definitionId, versions: current.versions,
        expectedBrightness: current.expectedBrightness,
        expectedMemoryUpdatedAt: current.expectedMemoryUpdatedAt,
        provenance: { planId: receipt.planId, contextId: receipt.contextId },
        assertAuthorized: guard });
      const allowed = ['waiting', 'blocked', 'running', 'verified', 'uncertain', 'already-handled'];
      if (!allowed.includes(result?.status) || typeof result.reason !== 'string' ||
        typeof result.verified !== 'boolean' || (result.status === 'verified' && result.verified !== true))
        throw fault('运行结果待核对，请查看自动化运行记录');
      if (result.verified) {
        const run = typeof result.runId === 'string' && runtime.records().get(result.runId);
        if (!run || run.kind !== 'lighting' || run.mode !== 'auto' || run.status !== 'succeeded' ||
          run.definitionId !== current.definitionId || run.memberId !== user.memberId ||
          run.result?.verified !== true || !run.actions?.length ||
          !run.actions.every(action => action.status === 'completed' && action.verified === true &&
            action.entityId === plan.steps[0].action.targetEntityId && action.domain === 'light' && action.service === 'turn_on') ||
          run.context?.generation !== current.versions.generation ||
          run.context?.definitionRevision !== current.versions.revision ||
          run.context?.authorizationRevision !== current.versions.authorizationRevision)
          throw fault('设备结果尚未完整回读，请查看自动化运行记录');
      }
      const response = { mode: 'execute', status: result.status, reason: result.reason.slice(0, 240), verified: result.verified,
        ...(typeof result.deviceAction === 'boolean' ? { deviceAction: result.deviceAction } : {}),
        ...(typeof result.runId === 'string' ? { runId: result.runId } : {}),
        ...(typeof result.sessionId === 'string' ? { sessionId: result.sessionId } : {}) };
      receipt.result = response;
      return structuredClone(response);
    } catch (error) {
      if (accepted) receipt.result = { mode: 'execute', status: 'uncertain',
        reason: '已提交核对，结果尚未确认，请查看自动化运行记录；不会自动重试', verified: false };
      throw error;
    } finally { receipt.busy = false; }
  }
  return { issue, handoff };
}
module.exports = { createHouseholdPlanHandoff };
