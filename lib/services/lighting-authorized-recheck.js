const {
  assessLightingContext,
  LIGHTING_POLICY,
} = require("../lighting-context");
// A one-request restriction around the existing lighting policy, never an executor or grant writer.
function createLightingAuthorizedRecheck({
  definitions,
  now = Date.now,
  readPlan,
  mode,
  activeUser,
  snapshot,
  identity,
  readMemories,
  resolveSpace,
  claim,
  release,
  evaluate,
  readOutcome,
  readSessions = () => [],
  readRun = () => null,
  hasPendingTarget = () => false,
  timeoutMs = 8000,
  memoryTimeoutMs = 1000,
}) {
  const entries = new Map();
  const currentOutcome =
    readOutcome ||
    ((planId) => {
      const session = readSessions(planId).at(-1);
      if (!session) return null;
      const run = session.runId && readRun(session.runId);
      return {
        sessionId: session.id,
        runId: session.runId,
        verified: session.verified === true,
        manual: session.manual === true,
        claimed: Boolean(session.claimedAt || session.observedProposal),
        runStatus: run?.status,
      };
    });
  const blocked = (reason) => ({
    status: "blocked",
    reason,
    verified: false,
    deviceAction: false,
  });
  const failure = (reason) =>
    Object.assign(Error(reason), { code: "LIGHTING_RECHECK_BLOCKED" });
  const milliseconds = Math.max(10, Math.min(8000, timeoutMs)),
    memoryLimit = Math.max(10, Math.min(1000, memoryTimeoutMs));
  function bounded(operation, entry, limit = memoryLimit) {
    entry.guard();
    let timer, abort;
    return new Promise((resolve, reject) => {
      abort = () => reject(failure("本次复核已结束或取消"));
      entry.controller.signal.addEventListener("abort", abort, { once: true });
      timer = setTimeout(
        () => reject(failure("本次照明复核超时，保持现状")),
        limit,
      );
      Promise.resolve().then(operation).then(resolve, reject);
    }).finally(() => {
      clearTimeout(timer);
      entry.controller.signal.removeEventListener("abort", abort);
      entry.guard();
    });
  }
  function readForPlan(planId, operation) {
    const entry = entries.get(planId);
    return entry
      ? bounded(operation, entry).then((value) => {
          entry.memories = value;
          entry.guard();
          return value;
        })
      : operation();
  }
  function matches(planId, context) {
    const entry = entries.get(planId);
    if (!entry) return true;
    entry.guard();
    return (
      context?.memory?.brightness === entry.brightness &&
      context.memory.updatedAt === entry.memoryUpdatedAt
    );
  }
  function capture(planId, effect) {
    const entry = entries.get(planId);
    if (!entry) return null;
    entry.guard();
    if (effect.type !== "propose-on" || effect.brightness !== entry.brightness)
      throw failure("建议参数已变化，未派发设备动作");
    entry.effectStarted = true;
    const evidenceGuard = (options) => {
      entry.guard();
      if (options?.phase === "dispatch") entry.dispatched = true;
    };
    if (entry.provenance)
      Object.defineProperty(evidenceGuard, "provenance", {
        value: entry.provenance,
      });
    return Object.freeze(evidenceGuard);
  }
  async function request({
    user,
    definitionId,
    versions,
    expectedBrightness,
    expectedMemoryUpdatedAt,
    provenance,
    assertAuthorized = () => {},
  } = {}) {
    assertAuthorized();
    const actor = Object.freeze({
      id: user?.id,
      memberId: user?.memberId,
      role: user?.role,
    });
    if (
      actor.role !== "admin" ||
      typeof actor.id !== "string" ||
      !actor.memberId
    )
      return blocked("仅当前管理员可复核既有照明授权");
    if (
      typeof definitionId !== "string" ||
      !definitionId ||
      !versions ||
      !["generation", "revision", "authorizationRevision"].every(
        (key) => Number.isSafeInteger(versions[key]) && versions[key] > 0,
      ) ||
      !Number.isFinite(expectedBrightness) ||
      expectedBrightness < 1 ||
      expectedBrightness > 100 ||
      !Number.isFinite(expectedMemoryUpdatedAt) ||
      expectedMemoryUpdatedAt <= 0 ||
      expectedMemoryUpdatedAt > now()
    )
      return blocked("建议或授权版本无效，请重新核对");
    const validProvenance =
      provenance === undefined ||
      (provenance &&
        typeof provenance === "object" &&
        !Array.isArray(provenance) &&
        Object.keys(provenance).length === 2 &&
        ["planId", "contextId"].every(
          (key) =>
            Object.hasOwn(provenance, key) &&
            typeof provenance[key] === "string" &&
            /^[A-Za-z0-9_-]{1,80}$/.test(provenance[key]),
        ));
    if (!validProvenance) return blocked("建议来源标识无效，请重新生成建议");
    const origin =
      provenance === undefined
        ? null
        : Object.freeze({
            planId: provenance.planId,
            contextId: provenance.contextId,
          });
    if (!definitions?.get || !definitions?.assertExecutable)
      return blocked("统一照明授权暂不可用");
    const definition = definitions.get(definitionId);
    if (definition?.policy?.type !== "lighting")
      return blocked("此建议没有匹配的既有照明策略");
    const plan = readPlan(definitionId);
    if (plan && entries.has(plan.id))
      return blocked("此照明会话仍有未结束的复核，不重复请求");
    if (!plan || plan.automationId !== definitionId || plan.mode !== "execute")
      return blocked("这项照明自动化尚未获得执行授权");
    const versionsMatch = () =>
      plan.generation === versions.generation &&
      plan.aggregateRevision === versions.revision &&
      plan.authorizationRevision === versions.authorizationRevision;
    if (!versionsMatch()) return blocked("照明授权版本已变化，请重新核对");
    if (!mode(plan).canExecute) return blocked("照明自动化已暂停或系统未就绪");
    if (hasPendingTarget(plan.entityId))
      return blocked("此设备仍有在途或未确认操作，暂不重复请求");
    const prior = currentOutcome(plan.id);
    if (prior && !prior.ended && (prior.manual || prior.claimed))
      return {
        status: prior.manual ? "blocked" : "already-handled",
        reason: prior.manual
          ? "此照明会话已由手动操作接管"
          : "此照明会话已有处理记录，不重复派发",
        verified: false,
        deviceAction: false,
        ...(prior.sessionId ? { sessionId: prior.sessionId } : {}),
        ...(prior.runId ? { runId: prior.runId } : {}),
      };
    const lease = claim();
    if (!lease) return blocked("照明系统正在检查其他事件，请稍后重试");
    const entry = {
      active: true,
      controller: new AbortController(),
      brightness: expectedBrightness,
      memoryUpdatedAt: expectedMemoryUpdatedAt,
      effectStarted: false,
      provenance: origin,
    };
    const identityRevision = identity.resolve(plan.spaceId, snapshot().spaces?.[plan.spaceId]?.occupancy).revision;
    let evaluationPromise = null,
      evaluationSettled = false;
    const guard = () => {
      assertAuthorized();
      if (
        !entry.active ||
        entry.controller.signal.aborted ||
        now() > entry.deadline
      )
        throw failure("本次建议复核已结束");
      if (
        user?.id !== actor.id ||
        user?.memberId !== actor.memberId ||
        user?.role !== actor.role ||
        activeUser(actor.memberId)?.id !== actor.id ||
        activeUser(actor.memberId)?.role !== "admin"
      )
        throw Object.assign(Error("当前管理员会话已变化"), { status: 403 });
      const current = readPlan(definitionId),
        state = snapshot(),
        who = identity.resolve(
          plan.spaceId,
          state.spaces?.[plan.spaceId]?.occupancy,
        );
      if (
        !lease.current() ||
        !current ||
        !mode(current).canExecute ||
        current.version !== plan.version ||
        current.entityId !== plan.entityId ||
        current.spaceId !== plan.spaceId ||
        !(current.allowedMemberIds || [current.ownerId]).includes(
          actor.memberId,
        ) ||
        activeUser(current.ownerId)?.role !== "admin" ||
        who.status !== "confirmed" ||
        who.memberId !== actor.memberId ||
        who.revision !== identityRevision
      )
        throw failure("照明范围、身份或运行状态已变化");
      definitions.assertExecutable(definitionId, versions, {
        entityId: plan.entityId,
        domain: "light",
        service: "turn_on",
        params: { brightness_pct: expectedBrightness },
      });
      if (entry.eligible) {
        const ready = assessLightingContext({
          snapshot: state,
          spaceId: plan.spaceId,
          entityId: plan.entityId,
          memberId: actor.memberId,
          memories: Array.isArray(entry.memories) ? entry.memories : [],
          useMyPreference: true,
          resolveSpace,
          now: now(),
        });
        if (
          !ready.ready ||
          !ready.inTimeWindow ||
          ready.memory?.brightness !== expectedBrightness ||
          ready.memory.updatedAt !== expectedMemoryUpdatedAt ||
          ready.values.lux >= LIGHTING_POLICY.luxThreshold ||
          (!entry.dispatched && ready.values.lightOn !== false) ||
          currentOutcome(plan.id)?.manual
        )
          throw failure("照明事实、手动接管或个人偏好已变化");
      }
    };
    entry.deadline = now() + milliseconds;
    entry.guard = guard;
    entries.set(plan.id, entry);
    const timer = setTimeout(() => entry.controller.abort(), milliseconds);
    try {
      guard();
      const approved = await bounded(() => readMemories(actor), entry);
      entry.memories = approved;
      guard();
      const context = assessLightingContext({
        snapshot: snapshot(),
        spaceId: plan.spaceId,
        entityId: plan.entityId,
        memberId: actor.memberId,
        memories: Array.isArray(approved) ? approved : [],
        useMyPreference: true,
        resolveSpace,
        now: now(),
      });
      if (
        !context.ready ||
        !context.inTimeWindow ||
        context.values.lightOn !== false ||
        !matches(plan.id, context)
      )
        return blocked("当前状态或本人偏好与建议不一致，保持现状");
      if (
        !Number.isFinite(context.values.occupiedSince) ||
        context.values.occupiedSince > now() ||
        now() - context.values.occupiedSince < LIGHTING_POLICY.enterDelayMs
      )
        return {
          status: "waiting",
          reason: "人员在场尚未稳定，未排队或派发动作",
          verified: false,
          deviceAction: false,
        };
      entry.eligible = true;
      guard();
      evaluationPromise = Promise.resolve().then(() =>
        evaluate(plan, lease.current),
      );
      evaluationPromise
        .finally(() => {
          evaluationSettled = true;
        })
        .catch(() => {});
      await bounded(() => evaluationPromise, entry, milliseconds);
      guard();
      const outcome = currentOutcome(plan.id) || {};
      const result = {
        ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
        ...(outcome.runId ? { runId: outcome.runId } : {}),
        verified:
          outcome.verified === true && outcome.runStatus === "succeeded",
      };
      if (result.verified)
        return {
          ...result,
          status: "verified",
          reason: "既有照明策略已完成设备回读确认",
          deviceAction: true,
        };
      if (outcome.manual)
        return {
          ...result,
          status: "blocked",
          reason: "已交由手动操作接管",
          ...(entry.effectStarted ? {} : { deviceAction: false }),
        };
      if (outcome.claimed)
        return {
          ...result,
          status:
            outcome.runStatus === "uncertain" ? "uncertain" : "already-handled",
          reason: "本次照明会话已有处理记录，不重复派发",
        };
      return {
        ...result,
        status: "waiting",
        reason: "既有策略尚未产生执行结果，未创建额外定时任务",
        deviceAction: false,
      };
    } catch (error) {
      if (
        error.status === 403 ||
        error.status === 409 ||
        error.statusCode === 403 ||
        error.statusCode === 409
      )
        throw error;
      const outcome = currentOutcome(plan.id) || {};
      return {
        status: entry.effectStarted ? "uncertain" : "blocked",
        reason: entry.effectStarted
          ? "本次操作结果尚未确认，不会自动重试"
          : "当前照明授权或依据未通过复核，保持现状",
        verified: false,
        ...(entry.effectStarted ? {} : { deviceAction: false }),
        ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
        ...(outcome.runId ? { runId: outcome.runId } : {}),
      };
    } finally {
      clearTimeout(timer);
      entry.active = false;
      entry.controller.abort();
      const clear = () => {
        if (entries.get(plan.id) === entry) entries.delete(plan.id);
      };
      if (evaluationPromise && !evaluationSettled)
        evaluationPromise.finally(clear).catch(() => {});
      else clear();
      release(lease);
    }
  }
  return { request, capture, matches, readForPlan };
}
module.exports = { createLightingAuthorizedRecheck };
