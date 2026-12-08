const {
  PLAN_LIMITS,
  lightingCandidates,
  semanticEvidenceId,
  prepareModelSelection,
  validateModelSelection,
  buildObservationPlan,
} = require("../household-observation-plan");
const {
  resolvePlanModelSettings,
  requestHouseholdPlanModel,
} = require("../adapters/household-plan-model");
// Process-local cost guards only, not another household state or execution owner.
function createHouseholdObservationPlan({
  readModelSettings,
  recordUsage,
  requestModel = requestHouseholdPlanModel,
  now = Date.now,
} = {}) {
  if (
    typeof readModelSettings !== "function" ||
    typeof recordUsage !== "function"
  )
    throw Error("观察建议依赖不完整");
  const actors = new Map();
  let globalBusy = false;
  const fault = (message, status, retryAfterMs) =>
    Object.assign(Error(message), {
      status,
      ...(retryAfterMs ? { retryAfterMs } : {}),
    });
  function actorState(id) {
    for (const [key, value] of actors)
      if (!value.busy && now() - value.touchedAt > 120000) actors.delete(key);
    if (!actors.has(id)) {
      if (actors.size >= 100)
        throw fault("当前请求较多，请稍后重试", 429, PLAN_LIMITS.cooldownMs);
      actors.set(id, {
        busy: false,
        touchedAt: now(),
        lastAttemptAt: null,
        cache: null,
      });
    }
    return actors.get(id);
  }
  async function preview({
    packet,
    catalog,
    user,
    assertAuthorized = () => {},
    refreshContext,
    signal,
    provider = "local",
    consent = false,
    requestId,
  }) {
    const actor = Object.freeze({
      id: user?.id,
      memberId: user?.memberId,
      role: user?.role,
    });
    const check = () => {
      assertAuthorized();
      if (
        actor.role !== "admin" ||
        typeof actor.id !== "string" ||
        !actor.id ||
        user?.id !== actor.id ||
        user?.memberId !== actor.memberId ||
        user?.role !== actor.role
      )
        throw fault("仅当前管理员可生成观察建议", 403);
      if (signal?.aborted)
        throw Object.assign(fault("已取消生成建议", 409), {
          name: "AbortError",
        });
    };
    check();
    if (
      !["local", "model"].includes(provider) ||
      typeof consent !== "boolean" ||
      !/^[A-Za-z0-9._:-]{8,160}$/.test(requestId || "")
    )
      throw fault("观察建议参数无效", 400);
    if (provider === "model" && consent !== true)
      throw fault("使用模型选择候选需要明确同意", 400);
    const originalSemantic = semanticEvidenceId({
      packet,
      catalog,
      now: now(),
    });
    if (provider === "local")
      return buildObservationPlan({ packet, catalog, now: now() });
    const candidates = lightingCandidates({ packet, catalog, now: now() });
    if (
      candidates.candidates.filter((candidate) => candidate.action).length <= 1
    )
      return buildObservationPlan({
        packet,
        catalog,
        now: now(),
        provider: {
          kind: "local",
          status: "not-needed",
          reason: "当前已有明确本地建议，无需模型调用",
        },
      });
    if (typeof refreshContext !== "function")
      throw fault("无法复核当前家庭依据", 503);
    const state = actorState(actor.id),
      key = [actor.memberId || "", packet.scope.roomId, originalSemantic].join(
        "|",
      );
    state.touchedAt = now();
    async function current() {
      check();
      const value = await refreshContext();
      check();
      if (
        !value?.packet ||
        !value.catalog ||
        semanticEvidenceId({
          packet: value.packet,
          catalog: value.catalog,
          now: now(),
        }) !== originalSemantic
      )
        throw fault("家庭依据或设备能力已变化，请重新生成", 409);
      return value;
    }
    if (state.cache?.key === key && state.cache.plan.expiresAt > now()) {
      const latest = await current();
      return buildObservationPlan({
        ...latest,
        now: now(),
        selectedIds: state.cache.ids,
        provider: { kind: "model", status: "cached" },
        budget: { modelCalls: 0, inputBytes: 0 },
      });
    }
    if (state.busy || globalBusy)
      throw fault(
        "已有模型候选选择正在进行，请稍后重试",
        429,
        PLAN_LIMITS.cooldownMs,
      );
    if (
      state.lastAttemptAt !== null &&
      now() - state.lastAttemptAt < PLAN_LIMITS.cooldownMs
    )
      throw fault(
        "刚刚已请求过模型，请稍后再试",
        429,
        PLAN_LIMITS.cooldownMs - (now() - state.lastAttemptAt),
      );
    state.busy = true;
    globalBusy = true;
    let attempted = false,
      recorded = false,
      usageResponse = null,
      statusCode = 0,
      inputBytes = 0,
      settings,
      config,
      selection;
    const started = now();
    const record = () => {
      if (attempted && !recorded) {
        recorded = true;
        try {
          recordUsage(
            config?.model || "unknown",
            "household_observation_plan",
            usageResponse,
            {
              endpoint: config?.endpoint,
              deployment: config?.deployment,
              statusCode: statusCode || 599,
              latencyMs: Math.max(0, now() - started),
            },
          );
        } catch {
          throw Object.assign(
            fault("用量记录暂不可用，本次不再请求模型", 503),
            { code: "OBSERVATION_USAGE_UNAVAILABLE" },
          );
        }
      }
    };
    try {
      settings = await readModelSettings();
      check();
      config = resolvePlanModelSettings(settings);
      const bundle = lightingCandidates({ packet, catalog, now: now() }),
        prepared = prepareModelSelection(bundle);
      inputBytes = Buffer.byteLength(JSON.stringify(prepared.input));
      // Guard the actual dispatch. Canceled, failed and invalid responses still consume cooldown.
      state.lastAttemptAt = now();
      attempted = true;
      let result;
      try {
        result = await requestModel({
          settings,
          input: prepared.input,
          signal,
          assertAuthorized: check,
        });
        attempted = result?.attempted !== false;
        usageResponse = result?.usageResponse || null;
        statusCode = result?.statusCode || 200;
        inputBytes = result?.inputBytes ?? inputBytes;
        record();
        check();
        selection = validateModelSelection(result?.selection, prepared.aliases);
      } catch (error) {
        attempted = error.attempted === false ? false : attempted;
        usageResponse = error.usageResponse || usageResponse;
        statusCode = error.statusCode || statusCode || 599;
        if (finiteNumber(error.inputBytes)) inputBytes = error.inputBytes;
        record();
        if (
          error.status === 403 ||
          error.status === 409 ||
          error.code === "OBSERVATION_USAGE_UNAVAILABLE" ||
          signal?.aborted
        )
          throw error;
        selection = null;
      }
      const latest = await current();
      const plan = buildObservationPlan({
        ...latest,
        now: now(),
        selectedIds: selection || undefined,
        provider: {
          kind: "model",
          status: selection ? "selected" : "fallback",
          ...(!selection
            ? { reason: "模型未返回有效候选，已保留本地建议" }
            : {}),
        },
        budget: { modelCalls: attempted ? 1 : 0, inputBytes },
      });
      if (attempted)
        state.cache = { key, ids: plan.steps.map((step) => step.id), plan };
      return plan;
    } catch (error) {
      record();
      if (
        error.status === 403 ||
        error.status === 409 ||
        error.code === "OBSERVATION_USAGE_UNAVAILABLE" ||
        signal?.aborted
      )
        throw error;
      const latest = await current();
      return buildObservationPlan({
        ...latest,
        now: now(),
        provider: {
          kind: "model",
          status: "fallback",
          reason: attempted
            ? "模型候选选择暂不可用，已保留本地建议"
            : "模型服务尚未就绪，已保留本地建议",
        },
        budget: { modelCalls: attempted ? 1 : 0, inputBytes },
      });
    } finally {
      state.busy = false;
      globalBusy = false;
      state.touchedAt = now();
    }
  }
  return { preview };
}
const finiteNumber = (value) =>
  typeof value === "number" && Number.isFinite(value);
module.exports = { createHouseholdObservationPlan };
