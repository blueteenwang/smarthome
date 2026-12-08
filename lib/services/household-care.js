const {createLightingPreferenceFence,readEmbeddedPreference,reuseLightingRunner}=require('./lighting-preference-fence');
const {createLightingIdentityFence}=require('./lighting-identity-fence');
const {createLightingAuthorizedRecheck}=require('./lighting-authorized-recheck');
const { createLightingSessionLifecycle } = require('./lighting-session-lifecycle');
const { createEventScopeGate, planAffected, scopeForEvent } = require('../automation-event-scope');
const { feedbackSession, independentEvidence } = require("../preference-evidence");
const { sessionResult, sessionReference, projectSession } = require("../automation-session-result");
const { createAutomationRuntime } = require("../lifecycle/automation-runtime");
const { automationMode } = require("../automation-mode");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { writeJsonAtomic } = require("../atomic-json");
const { createMemberIdentity } = require("./member-identity");
const {
  assessLightingContext,
  isLightingTargetReserved,
  LIGHTING_POLICY,
} = require("../lighting-context");
const { LightingRunner } = require("../lighting-runner");
const { createLightingExecutor } = require("../lighting-executor");
const { verifyLightTarget } = require("../light-verification");
const { personalMemory } = require("../personal-memory");
function createHouseholdCare({
  dataDir,
  definitionStore,
  definitionService,
  runtime,
  getUsers,
  snapshot,
  resolveSpace,
  getEntity,
  executeServiceSafe,
  getFrame = () => null,
  readMemories,
  readCurrentPreference = readMemories ? undefined : readEmbeddedPreference,
  getPreferenceRevision,
  proposePreference,
  biometrics,
  now = Date.now,
  isPerceptionEnabled = () => true,
  recordIdentityObservation,
}) {
  const ownsRuntime = !runtime;
  const unifiedRuns = Boolean(definitionStore || runtime?.durable);
  runtime ||= createAutomationRuntime({ now, journal: definitionStore?.executionStore() });
  const mode = plan => automationMode("lighting", plan, {
    blocked: storageError || !running || !runtime.active || paused.has(plan?.id),
  });
  const file = path.join(dataDir, "household-care.json");
  let data = { version: 1, profiles: {}, plans: [], sessions: [] },
    storageError = false,
    running = false,
    busy = false,
    generation = 0;
  let unsubscribePause;
  const eventScope = createEventScopeGate(), activatedPlans = new Map(), pendingPlans = new Set();
  if (fs.existsSync(file)) {
    try {
      data = JSON.parse(fs.readFileSync(file));
      if (
        data.version !== 1 ||
        !data.profiles ||
        !Array.isArray(data.plans) ||
        !Array.isArray(data.sessions)
      )
        throw Error();
    } catch {
      storageError = true;
      data = { version: 1, profiles: {}, plans: [], sessions: [] };
    }
  }
  if(data.definitionStorage&&!definitionStore)throw Error("自动化定义已迁移，必须使用统一存储");
  let definitionVersion;
  if(definitionStore){
    const stored=definitionService ? definitionService.project('lighting') : definitionStore.read('lighting');
    data.plans=stored.items;definitionVersion=stored.version;
  }
  if (unifiedRuns) {
    try { data.sessions = data.sessions.map(s => projectSession(s, s.runId && runtime.records().get(s.runId))); }
    catch { storageError = true; }
  }
  const paused = new Set(
    data.plans.filter((p) => p.mode === "execute").map((p) => p.id),
  );
  const runnerContinuity = new WeakMap(),
    runners = new Map(),
    states = new Map(),
    proposalsInFlight = new Set();
  function save(next = data) {
    if (storageError)
      throw Error("照顾数据无法读取，已停止执行；请恢复有效备份");
    if(definitionStore){
      definitionStore.assertHealthy();
      const changed=JSON.stringify(next.plans)!==JSON.stringify(data.plans);
      if(changed && definitionService) throw Object.assign(Error("请在统一自动化中编辑"), {statusCode:410});
      // Ancillary identity/session state stays private and separate. Definitions
      // are never copied back into this compatibility document.
      writeJsonAtomic(file,{...next,plans:[],sessions:next.sessions.map(sessionReference),definitionStorage:data.definitionStorage});
      if(changed){
        try{definitionVersion=definitionStore.replace('lighting',{items:next.plans},definitionVersion).version;}
        catch(e){storageError=true;throw e;}
      }
    }else{
      if(fs.existsSync(file)&&JSON.parse(fs.readFileSync(file,'utf8')).definitionStorage){
        storageError=true;throw Error("自动化定义已迁移，必须使用统一存储");
      }
      writeJsonAtomic(file, unifiedRuns ? { ...next, sessions: next.sessions.map(sessionReference) } : next);
    }
    data = next;
  }
  const MemberIdentity = createMemberIdentity({
    isPerceptionEnabled,
    recordIdentityObservation,
    dataDir,
    getUsers,
    snapshot,
    getFrame,
    biometrics,
    now,
    profiles: () => data.profiles,
    saveProfiles: (profiles) => save({ ...data, profiles }),
    storageHealthy: () => !storageError,
  });
  const {
    profile,
    rename,
    members,
    context,
    enroll,
    disableIdentity,
    confirm,
    clearSpatialIdentity,
    selfContext,
    recognize,
    identity,
    activeUser,
    owner,
  } = MemberIdentity;
  function refreshDefinitions() {
    if (!definitionService) return;
    const stored = definitionService.project("lighting");
    if (stored.version === definitionVersion) return;
    generation++;
    for (const runner of runners.values()) runner.controller?.abort();
    runners.clear();
    for (const plan of stored.items) {
      const previous = data.plans.find(p => p.id === plan.id);
      if (plan.mode === "execute" && plan.authorizationRevision !== previous?.authorizationRevision) paused.delete(plan.id);
    }
    data.plans = stored.items; definitionVersion = stored.version;
  }
  function list(user) {
    refreshDefinitions();
    owner(user);
    return {
      plans: data.plans
        .filter(() => user.role === "admin")
        .map((p) => ({
          ...p,
          paused: paused.has(p.id),
          runtimeMode: mode(p),
          state: states.get(p.id) || {
            reason: paused.has(p.id) ? "重启后需要恢复授权" : "等待新鲜观察",
          },
        })),
      sessions: data.sessions
        .map(s => unifiedRuns ? projectSession(s, s.runId && runtime.records().get(s.runId)) : s)
        .filter((s) => s.memberId === user.memberId)
        .slice(-30)
        .reverse(),
      storageError,
    };
  }
  function session(user, runId) {
    try { owner(user); }
    catch { throw Object.assign(Error("请使用有效成员账号"), { statusCode: 403, code: "CARE_MEMBER_REQUIRED" }); }
    if (typeof runId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(runId))
      throw Object.assign(Error("请提供有效运行编号"), { statusCode: 400, code: "CARE_RUN_ID_INVALID" });
    if (storageError) throw Object.assign(Error("照顾资料暂时无法读取，请稍后重试"), { statusCode: 503, code: "CARE_STORAGE_UNAVAILABLE" });
    const missing = () => { throw Object.assign(Error("本人照顾记录不存在或已不在保留范围"), { statusCode: 404, code: "CARE_SESSION_NOT_FOUND" }); };
    const reference = data.sessions.find(item => item.runId === runId && item.memberId === user.memberId);
    if (!reference || !unifiedRuns) return missing();
    let run;
    try { run = runtime.records().get(runId); }
    catch { throw Object.assign(Error("照顾运行记录暂时无法读取，请稍后重试"), { statusCode: 503, code: "CARE_STORAGE_UNAVAILABLE" }); }
    if (!run || run.memberId !== user.memberId || run.kind !== "lighting" || run.definitionId !== (reference.automationId || reference.planId)) return missing();
    if (run.context && ["spaceId", "entityId", "memoryId"].some(key => run.context[key] !== reference[key])) return missing();
    return projectSession(reference, run);
  }
  function feedbackLink(user, runId) {
    try {
      const ownSession = session(user, runId);
      return feedbackSession(ownSession, { records: runtime.records(), memberId: user.memberId, now: now() })
        ? "/account?runId=" + encodeURIComponent(runId) + "#care-experience" : null;
    } catch (error) {
      if ([400, 403, 404].includes(error.statusCode)) return null;
      if (error.statusCode === 503) throw error;
      throw Object.assign(Error("照顾体验记录暂时无法读取，请稍后重试"), { statusCode: 503, code: "CARE_STORAGE_UNAVAILABLE" });
    }
  }
  function configure(user, input) {
    if (definitionService) throw Object.assign(Error("请在统一自动化中管理"), {statusCode:410});
    owner(user);
    if (user.role !== "admin") throw Error("仅管理员可管理设备照顾");
    definitionStore?.assertHealthy();
    const old = input.id && data.plans.find((p) => p.id === input.id);
    if (input.id && !old) throw Error("照顾计划不存在");
    if (!["observe", "execute"].includes(input.mode)) throw Error("模式无效");
    const state = snapshot();
    const readiness = assessLightingContext({
      snapshot: state,
      spaceId: input.spaceId,
      entityId: input.entityId,
      memberId: user.memberId,
      resolveSpace,
      now: now(),
    });
    if (
      readiness.checks.some(
        (c) =>
          ["space", "light", "dimming"].includes(c.key) && c.status !== "ready",
      )
    )
      throw Error("请选择可用、支持调光且属于该空间的灯具");
    if (
      data.plans.some(
        (p) => p.id !== old?.id && !p.archived && p.entityId === input.entityId,
      )
    )
      throw Error("该灯具已有照顾计划，请编辑现有计划");
    const min = Number(input.minBrightness),
      max = Number(input.maxBrightness);
    if (
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      min < 1 ||
      max > 100 ||
      min > max
    )
      throw Error("亮度授权范围需在1–100%");
    if (input.mode === "execute" && input.authorize !== true)
      throw Error("需要明确授权此灯具与亮度范围");
    const plan = {
      id: old?.id || randomUUID(),
      allowedMemberIds: getUsers()
        .filter((u) => !u.disabled && ["admin", "member"].includes(u.role))
        .map((u) => u.memberId || u.id),
      ownerId: user.memberId,
      archived: false,
      spaceId: input.spaceId,
      entityId: input.entityId,
      mode: input.mode,
      reserved: input.mode === "execute" || old?.reserved === true,
      minBrightness: min,
      maxBrightness: max,
      version: (old?.version || 0) + 1,
      authorizedAt: input.mode === "execute" ? now() : null,
    };
    const next = structuredClone(data);
    next.plans = next.plans.filter((p) => p.id !== plan.id).concat(plan);
    save(next);
    runners.get(plan.id)?.controller?.abort();
    runners.delete(plan.id);
    paused.delete(plan.id);
    states.delete(plan.id);
    return plan;
  }
  function pause(user, id, resume = false) {
    if (definitionService) throw Object.assign(Error("请在统一自动化中管理"), {statusCode:410});
    owner(user);
    if (user.role !== "admin") throw Error("仅管理员可管理照顾计划");
    const p = data.plans.find((p) => p.id === id);
    if (!p) throw Error("计划不存在");
    // Pausing is durable: resume always requires a new explicit grant.
    if (resume) throw Error("请编辑计划并重新确认授权范围");
    const next = structuredClone(data);
    const item = next.plans.find((p) => p.id === id);
    item.mode = "observe";
    item.version++;
    save(next);
    runners.get(id)?.controller?.abort();
    runners.delete(id);
    paused.delete(id);
    states.set(id, { reason: "已暂停执行，后台继续观察" });
    return { ok: true };
  }
  function archive(user, id) {
    if (definitionService) throw Object.assign(Error("请在统一自动化中管理"), {statusCode:410});
    owner(user);
    if (user.role !== "admin") throw Error("仅管理员可管理照顾计划");
    const next = structuredClone(data);
    const plan = next.plans.find((p) => p.id === id);
    if (!plan) throw Error("计划不存在");
    plan.mode = "observe";
    plan.reserved = false;
    plan.archived = true;
    plan.version++;
    save(next);
    runners.get(id)?.controller?.abort();
    runners.delete(id);
    identity.clear(user.memberId);
    states.set(id, {
      reason: "计划已停用，会话保留；原有启用规则可能恢复控制",
    });
    return { ok: true };
  }
  const memories =
    readMemories ||
    (async (user) => {
      const r = await personalMemory({
        user,
        action: "list",
        baseUrl: process.env.HOMESENSE_MEMORY_URL,
        token: process.env.HOMESENSE_MEMORY_APP_TOKEN,
      });
      if (r.code !== 200) throw Error("memory_unavailable");
      return r.data.memories || [];
    });
  const propose =
    proposePreference ||
    (async (user, input) => {
      const r = await personalMemory({
        user,
        action: "propose",
        input,
        trustedEvidence: input.evidence,
        baseUrl: process.env.HOMESENSE_MEMORY_URL,
        token: process.env.HOMESENSE_MEMORY_APP_TOKEN,
      });
      if (r.code !== 200) throw Error("个人记忆暂不可用");
      return r.data;
    });
  function persistSession(session) {
    if (unifiedRuns && session.runId) {
      if (!["observing", "verifying"].includes(session.outcome)) {
        const status = session.observedProposal ? "suggested" : session.verified ? "succeeded" : "failed";
        runtime.records().finish(session.runId, status, { result: sessionResult(session) });
      }
      session = projectSession(session, runtime.records().get(session.runId));
    }
    const next = structuredClone(data);
    const i = next.sessions.findIndex((s) => s.id === session.id);
    if (i >= 0) next.sessions[i] = session;
    else next.sessions.push(session);
    if (next.sessions.length > 1000)
      next.sessions = next.sessions.filter(
        (s, i) => !s.endedAt || i >= next.sessions.length - 1000,
      );
    save(next);
  }
  const openSession = planId => data.sessions.find(s => s.planId === planId && !s.endedAt);
  const { closeIfReliablyVacant } = createLightingSessionLifecycle({
    openSession, persistSession, runners, states, identity, snapshot, now,
  });
  async function evaluate(plan, currentRuntime = runtime.fence(), triggerEventId) {
    const user = activeUser(plan.ownerId);
    if (!user || user.role !== "admin") {
      paused.add(plan.id);
      runners.get(plan.id)?.controller?.abort();
      return;
    }
    const snap = snapshot(),
      occupancy = snap.spaces?.[plan.spaceId]?.occupancy;
    const who = identity.resolve(plan.spaceId, occupancy);
    const active = openSession(plan.id);
    if (closeIfReliablyVacant(plan, snap)) return;
    if (
      who.status !== "confirmed" ||
      !(plan.allowedMemberIds || [plan.ownerId]).includes(who.memberId)
    ) {
      runners.get(plan.id)?.controller?.abort();
      states.set(plan.id, {
        reason:
          who.status === "confirmed"
            ? "当前成员不在此计划授权范围，请重新审核授权"
            : who.reason,
        identity: who,
      });
      return;
    }
    const memberId = who.memberId,
      preferenceUser = activeUser(memberId);
    const identityCurrent = createLightingIdentityFence({identity, snapshot, spaceId:plan.spaceId, memberId, revision:who.revision});
    const preferenceFence = createLightingPreferenceFence({user:preferenceUser,spaceId:plan.spaceId,identityCurrent,readCurrentPreference,getPreferenceRevision,now});
    let approved;
    try {
      approved = await preferenceFence.read(()=>authorizedRecheck.readForPlan(plan.id,()=>memories({ ...preferenceUser, memberId })));
    } catch {
      if (!currentRuntime()) return;
      states.set(plan.id, {
        reason: "个人记忆不可用，保持现状",
        identity: who,
      });
      return;
    }
    if (!currentRuntime()) return;
    const latestSnapshot = snapshot(),
      latestPlan = data.plans.find((p) => p.id === plan.id);
    if (
      !running || !currentRuntime() ||
      latestPlan?.version !== plan.version ||
      latestPlan.archived ||
      !activeUser(memberId) ||
      activeUser(plan.ownerId)?.role !== "admin" ||
      !preferenceFence.current() ||
      latestSnapshot.spaces?.[plan.spaceId]?.occupancy?.since !==
        occupancy.since
    ) {
      states.set(plan.id, { reason: "上下文已变化，等待重新观察" });
      return;
    }
    const context = assessLightingContext({
      snapshot: latestSnapshot,
      spaceId: plan.spaceId,
      entityId: plan.entityId,
      memberId,
      memories: approved,
      useMyPreference: true,
      resolveSpace,
      now: now(),
    });
    const status = {
      reason: context.summary,
      identity: who,
      readiness: context,
    };
    states.set(plan.id, status);
    if (!context.ready || !Number.isFinite(occupancy?.since) || !preferenceFence.bind(context.memory)) return;
    const sessionId = createHash("sha256")
      .update(JSON.stringify([plan.id, occupancy.since, memberId]))
      .digest("hex");
    if (active && active.id !== sessionId) {
      runners.get(plan.id)?.controller?.abort();
      states.set(plan.id, { ...status, reason: "等待可靠无人后开启新会话" });
      return;
    }
    let session = data.sessions.find((s) => s.id === sessionId);
    if (!session) {
      session = {
        id: sessionId,
        planId: plan.id,
        ...(definitionService ? { automationId: plan.automationId } : {}),
        planVersion: plan.version,
        ...(typeof triggerEventId === 'string' ? {triggerEventId} : {}),
        memberId,
        spaceId: plan.spaceId,
        entityId: plan.entityId,
        startedAt: now(),
        occupancySince: occupancy.since,
        memoryId: context.memory.id,
        mode: plan.mode,
        outcome: "observing",
      };
      persistSession(session);
    }
    if (
      session.planVersion !== undefined &&
      session.planVersion !== plan.version
    ) {
      states.set(plan.id, {
        ...status,
        reason: "计划已变更，下次独立会话重新判断",
      });
      return;
    }
    if (session.memoryId !== context.memory.id) {
      states.set(plan.id, {
        ...status,
        reason: "偏好版本已变化，下次独立会话再采用",
      });
      return;
    }
    if (
      session.claimedAt ||
      session.observedProposal ||
      session.manual ||
      session.endedAt
    ) {
      states.set(plan.id, {
        ...status,
        reason: session.outcome,
        sessionId: session.id,
        proposedBrightness: session.observedProposal
          ? session.brightness
          : null,
      });
      return;
    }
    const policy = {
      ...LIGHTING_POLICY,
      mode: plan.mode,
      authorizedOn: mode(plan).canEvaluate,
      minBrightness: plan.minBrightness,
      maxBrightness: plan.maxBrightness,
    };
    let runner = reuseLightingRunner({runners,continuity:runnerContinuity,planId:plan.id,identityRevision:who.revision});
    if (!runner) {
      const definitionsCurrent=()=>definitionService
        ? definitionService.project("lighting").version===definitionVersion
        : !definitionStore||definitionStore.read("lighting").version===definitionVersion;
      const authorize = async () => {
        if(!currentRuntime() || !definitionsCurrent())return false;
        const current = data.plans.find((p) => p.id === plan.id);
        const state = snapshot(),
          o = state.spaces?.[plan.spaceId]?.occupancy;
        const member = identity.resolve(plan.spaceId, o);
        if (
          !running ||
          !mode(current).canExecute ||
          current.version !== plan.version ||
          !activeUser(plan.ownerId) ||
          !activeUser(memberId) ||
          member.memberId !== memberId || member.revision !== who.revision ||
          o?.since !== session.occupancySince ||
          session.manual
        )
          return false;
        const currentMemories = await preferenceFence.read(()=>authorizedRecheck.readForPlan(plan.id,()=>memories({
          ...preferenceUser,
          memberId,
        })));
        const ready = assessLightingContext({
          snapshot: snapshot(),
          spaceId: plan.spaceId,
          entityId: plan.entityId,
          memberId,
          memories: currentMemories,
          useMyPreference: true,
          resolveSpace,
          now: now(),
        });
        const latestPlan = data.plans.find((p) => p.id === plan.id),
          latestIdentity = identity.resolve(
            plan.spaceId,
            snapshot().spaces?.[plan.spaceId]?.occupancy,
          );
        return (
          currentRuntime() && definitionsCurrent() &&
          running &&
          mode(latestPlan).canExecute &&
          latestPlan?.version === plan.version &&
          activeUser(plan.ownerId)?.role === "admin" &&
          Boolean(activeUser(memberId)) &&
          latestIdentity.memberId === memberId && latestIdentity.revision === who.revision &&
          ready.ready &&
          ready.memory?.id === session.memoryId &&
          authorizedRecheck.matches(plan.id,ready) &&
          ready.inTimeWindow &&
          ready.values.lux < LIGHTING_POLICY.luxThreshold
        );
      };
      let commandSignal;
      const executor = createLightingExecutor({
        entityId: plan.entityId,
        getEntity,
        executeServiceSafe: (action, entity) => {
          if (definitionService) action = { ...action, source: "automation", automationId: plan.automationId,
            definitionRevision: plan.aggregateRevision, authorizationRevision: plan.authorizationRevision, generation: plan.generation };
          const assertGrant = () => definitionService?.assertExecutable(plan.automationId, { generation: plan.generation, revision: plan.aggregateRevision, authorizationRevision: plan.authorizationRevision }, { ...action, entityId: entity.entity_id });
          assertGrant();
          if (!preferenceFence.current()) throw Error("身份或个人偏好已变化，未派发设备动作");
          const previousGuard = action.evidenceGuard;
          action = { ...action, evidenceGuard: (...args) => {
            if (!preferenceFence.current()) throw Error("身份或个人偏好已变化，未派发设备动作");
            return previousGuard?.(...args);
          } };
          return unifiedRuns
          ? runtime.execute(session.runId, action, entity, executeServiceSafe,
              () => {
                assertGrant();
                const current = data.plans.find(p => p.id === plan.id);
                return currentRuntime() && !commandSignal?.aborted && definitionsCurrent() &&
                  mode(current).canExecute && current.version === plan.version &&
                  activeUser(plan.ownerId)?.role === "admin" && Boolean(activeUser(memberId)) &&
                  (current.allowedMemberIds || [current.ownerId]).includes(memberId) && !session.manual &&
                  preferenceFence.current();
              })
          : executeServiceSafe(action, entity);
        },
        authorize,
      });
      runner = new LightingRunner({
        policy,
        now,
        execute: async (effect) => {
          // The command target is not a measured brightness or a later preference.
          const targetBrightness = effect.brightness;
          const evidenceGuard=authorizedRecheck.capture(plan.id,effect);
          if(evidenceGuard)effect={...effect,evidenceGuard};
          commandSignal = effect.signal;
          if (unifiedRuns) {
            const begun = runtime.records().begin({ id: effect.commandId, episode: `lighting:${session.id}`,
              kind: "lighting", definitionId: plan.automationId || plan.id, memberId, mode: "auto",
              context: { spaceId: plan.spaceId, entityId: plan.entityId, memoryId: session.memoryId,
                occupancySince: session.occupancySince, planVersion: plan.version,
                ...(evidenceGuard?.provenance ? {harnessPlanId:evidenceGuard.provenance.planId,
                  harnessContextId:evidenceGuard.provenance.contextId} : {}),
              ...(session.triggerEventId ? {homeEventId:session.triggerEventId} : {}),
                ...(definitionService ? { definitionRevision: plan.aggregateRevision, authorizationRevision: plan.authorizationRevision, generation: plan.generation } : {}) } });
            if (!begun.created) throw Error("本次照顾已有运行记录，不重复执行");
            session = { ...session, runId: begun.run.id };
          }
          session = {
            ...session,
            mode: plan.mode,
            grantVersion: plan.version,
            claimedAt: now(),
            outcome: "verifying",
            brightness: targetBrightness,
          };
          persistSession(session);
          let result;
          try { result = await executor(effect); }
          catch (error) {
            if (unifiedRuns) runtime.records().finish(session.runId,
              error.code === "target-conflict" ? "conflict" : "failed",
              { result: { outcome: error.code || "failed", verified: false, brightness: targetBrightness } });
            throw error;
          }
          if (!currentRuntime()) return { ...result, verified: false };
          const latest =
            data.sessions.find((s) => s.id === session.id) || session;
          const verified =
            result.verified === true &&
            !effect.signal?.aborted &&
            !latest.manual && preferenceFence.current();
          session = {
            ...latest,
            brightness: targetBrightness,
            outcome: latest.manual
              ? "human-takeover"
              : verified
                ? "verified"
                : "failed",
            verified,
          };
          persistSession(session);
          return { ...result, verified };
        },
        onTransition: (result) => {
          if (!currentRuntime()) return;
          states.set(plan.id, {
            ...status,
            reason: result.reason,
            phase: result.state.phase,
          });
          if (["failed", "manual"].includes(result.state.phase)) {
            const stored = data.sessions.find((s) => s.id === session.id);
            if (stored)
              persistSession({
                ...stored,
                outcome: result.reason,
                manual: result.state.phase === "manual",
                verified:
                  result.state.phase === "manual" && stored.verified === true,
              });
          }
        },
      });
      runnerContinuity.set(runner, {identity:who.revision,preference:preferenceFence});
      runners.set(plan.id, runner);
    }
    const { values, memory } = context;
    const decision = await runner.handle({
      type: "observation",
      id: String(snap.revision) + ":" + context.inTimeWindow + ":" + memory.id,
      at: now(),
      observedAt: values.observedAt,
      occupancy: values.occupancy,
      occupiedSince: values.occupiedSince,
      vacantSince: values.occupiedSince,
      lux: values.lux,
      lightOn: values.lightOn,
      inTimeWindow: context.inTimeWindow,
      memberId,
      preference: {
        id: memory.id,
        memberId,
        approved: true,
        brightness: memory.brightness,
      },
    });
    if (!currentRuntime() || !preferenceFence.current()) return;
    if (plan.mode === "observe" && runner.state.phase === "verifying") {
      runner.state.phase = "idle";
      const effect = decision.effects.find((e) => e.type === "propose-on");
      if (effect) {
        if (unifiedRuns) {
          const begun = runtime.records().begin({ episode: `lighting:${session.id}`,
            kind: "lighting", definitionId: plan.automationId || plan.id, memberId, mode: "suggest",
            context: { spaceId: plan.spaceId, entityId: plan.entityId, memoryId: session.memoryId,
              occupancySince: session.occupancySince, planVersion: plan.version,
              ...(session.triggerEventId ? {homeEventId:session.triggerEventId} : {}),
                ...(definitionService ? { definitionRevision: plan.aggregateRevision, authorizationRevision: plan.authorizationRevision, generation: plan.generation } : {}) } });
          if (!begun.created) return;
          session = { ...session, runId: begun.run.id };
        }
        session = {
          ...session,
          observedProposal: true,
          brightness: effect.brightness,
          proposedAt: now(),
          outcome: "observed-proposal",
          verified: false,
        };
        persistSession(session);
        states.set(plan.id, {
          ...status,
          reason: "observed-proposal",
          proposedBrightness: effect.brightness,
          sessionId: session.id,
        });
      }
    }
  }
  function onEvent(event) {
    if (!event || typeof event.type !== 'string') return;
    const entity = event.payload;
    const snap = snapshot(), scope = eventScope.accept(event, snap, now());
    if (event.observationKind === 'snapshot') {
      const cancellationScope = scopeForEvent(event,snap,{allowSnapshot:true});
      for(const plan of data.plans)if(planAffected(plan,cancellationScope,snap)&&snap.spaces?.[plan.spaceId]?.occupancy?.value!=='occupied'){
        activatedPlans.delete(plan.id);pendingPlans.delete(plan.id);
      }
    }
    if (running && runtime.active && scope) {
      for (const plan of data.plans.filter(p => !p.archived && planAffected(p, scope, snapshot()))) {
        if(snap.spaces?.[plan.spaceId]?.occupancy?.value==='occupied')activatedPlans.set(plan.id,event.id||null);
        else activatedPlans.delete(plan.id);
        if(activatedPlans.has(plan.id)||runners.has(plan.id)||openSession(plan.id))pendingPlans.add(plan.id);
      }
      if (pendingPlans.size) runtime.sustain('lighting:events', true, 75, async () => {
        const ids = new Set(pendingPlans);pendingPlans.clear();runtime.cancel('lighting:events');
        await tick({planIds:ids, source:'event'});
      });
    }
    const snapshotDevice = event.type === 'device.state.observed';
    if (!snapshotDevice && (event.observationKind === 'snapshot' || (event.type !== 'command.requested' && !scope))) return;
    for (const plan of data.plans.filter((p) => !p.archived)) {
      const runner = runners.get(plan.id),
        session = data.sessions.find((s) => s.planId === plan.id && !s.endedAt);
      if (!runner || !session) continue;
      if (
        event.type === "command.requested" &&
        entity?.entityId === plan.entityId &&
        event.correlationId !== runner.state.pendingCommand?.id
      ) {
        runner.handle({ type: "external-change", at: now() });
        continue;
      }
      if (
        (!snapshotDevice && event.type !== "device.state.changed") ||
        (snapshotDevice && runner.state.phase !== 'active') ||
        entity?.entity_id !== plan.entityId
      )
        continue;
      const target = {
        service: "turn_on",
        params: { brightness_pct: session.brightness },
      };
      if (
        ["verifying", "active"].includes(runner.state.phase) &&
        verifyLightTarget(entity, target)
      )
        continue;
      if (runner.state.phase !== "idle")
        runner.handle({
          type: "device-change",
          at: now(),
          actor: "unknown",
        });
    }
  }
  const preferenceWrites = new Set();
  async function preferenceWrite(user, work) {
    owner(user);
    if (preferenceWrites.has(user.memberId)) throw Object.assign(Error("偏好反馈正在更新，请稍后重试"), {statusCode:409});
    preferenceWrites.add(user.memberId);
    try { return await work(); } finally { preferenceWrites.delete(user.memberId); }
  }
  async function reviewPreference(user, input, approve, {assertAuthorized=()=>{}} = {}) {
    return preferenceWrite(user, async () => {
      assertAuthorized();
      let items;
      try { items = await memories(user); } catch { throw Object.assign(Error("偏好依据暂不可核验"),{statusCode:409}); }
      assertAuthorized(); owner(user);
      const candidate = items.find(m => m.id === input.candidateId);
      if (!candidate) throw Object.assign(Error("记忆不存在或无权访问"), {statusCode:404});
      require('../preference-review').assertPreferenceEvidence({candidate,user,sessions:data.sessions,records:unifiedRuns ? runtime.records() : null,now:now()});
      const result = await approve();
      assertAuthorized();
      return result;
    });
  }
  function feedback(user, input, options) { return preferenceWrite(user, () => writeFeedback(user,input,options)); }
  async function writeFeedback(user, { sessionId, runId, verdict, value }, {assertAuthorized=()=>{}} = {}) {
    assertAuthorized();
    owner(user);
    const referenced = data.sessions.find(s => s.memberId === user.memberId &&
      (runId ? s.runId === runId : s.id === sessionId) && (!sessionId || s.id === sessionId));
    const session = unifiedRuns ? feedbackSession(referenced, {
      records: runtime.records(), memberId: user.memberId, now: now(),
    }) : referenced;
    if (
      !session ||
      !session.endedAt ||
      !(
        (session.mode === "observe" &&
          session.observedProposal &&
          !session.claimedAt) ||
        (session.mode === "execute" && session.verified)
      )
    )
      throw Error("需已结束、建议依据完整或执行已验证的本人会话");
    if (
      !["suitable", "temporary", "adjust"].includes(verdict) ||
      (verdict === "adjust" &&
        (!Number.isFinite(value) || value < 1 || value > 100))
    )
      throw Error("反馈或亮度无效");
    const basis = session.mode === "observe" ? "observation" : "verified-execution";
    assertAuthorized();
    const recorded = unifiedRuns ? runtime.records().recordFeedback(session.runId, user.memberId, {
      verdict, basis, ...(verdict === "adjust" ? { value } : {}),
    }) : { verdict, basis, ...(verdict === "adjust" ? { value } : {}), at: now() };
    assertAuthorized();
    persistSession({ ...session, feedback: recorded });
    let candidateState = "not-requested", candidateId;
    if (verdict === "adjust") {
      try {
        const proposal = await candidate(user, { spaceId: session.spaceId }, {assertAuthorized});
        candidateId = proposal.result?.id;
        candidateState = ["forgotten", "superseded"].includes(proposal.result?.status) ? "handled" :
          candidateId ? "pending" : "unavailable";
      } catch (error) {
        if(error.statusCode===403||error.status===403)throw error;
        candidateState = /^至少需要/.test(error.message) ? "collecting" : "unavailable";
      }
    }
    return { ok: true, runId: session.runId || null, preferenceChanged: false, candidateState,
      ...(candidateId ? { candidateId } : {}) };
  }
  async function candidate(user, { spaceId }, {assertAuthorized=()=>{}} = {}) {
    assertAuthorized();
    owner(user);
    const lock = user.memberId + ":" + spaceId;
    if (proposalsInFlight.has(lock)) throw Error("个人偏好候选正在整理");
    proposalsInFlight.add(lock);
    try {
      const currentMemories = await memories(user);
      assertAuthorized();
      owner(user);
      const current = assessLightingContext({
        snapshot: snapshot(),
        spaceId,
        memberId: user.memberId,
        memories: currentMemories,
        now: now(),
      }).memory;
      if (!current) throw Error("请先设置该空间的已确认偏好");
      const eligible = data.sessions
        .map(s => unifiedRuns ? feedbackSession(s, { records: runtime.records(), memberId: user.memberId, now: now() }) : s)
        .filter(Boolean).filter(
        (s) =>
          s.memberId === user.memberId &&
          s.spaceId === spaceId &&
          s.memoryId === current.id &&
          Number.isFinite(s.endedAt) &&
          s.endedAt >= s.startedAt &&
          s.endedAt <= now() &&
          ((s.mode === "observe" && s.observedProposal && !s.claimedAt) ||
            (s.mode === "execute" && s.verified)) &&
          s.feedback?.verdict === "adjust" &&
          now() - (s.evidenceAt ?? s.endedAt) < 30 * 86400000,
      );
      const grouped = new Map();
      for (const s of eligible) {
        const key = s.mode + ":" + s.feedback.value;
        const g = grouped.get(key) || [];
        g.push(s);
        grouped.set(key, g);
      }
      const group = [...grouped.values()].map(independentEvidence)
        .sort((a, b) => b.length - a.length)[0] || [];
      if (group.length < 3)
        throw Error(
          "至少需要三个同类独立会话明确反馈同一亮度；观察与执行样本分开统计",
        );
      const evidence = group
        .map(s => unifiedRuns ? { runId: s.runId, feedbackId: s.feedback.id } : s.id)
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      const key = createHash("sha256")
        .update(JSON.stringify([user.memberId, spaceId, current.id, group[0].mode, group[0].feedback.value, evidence]))
        .digest("hex");
      const old = currentMemories.find(
        (m) =>
          m.predicate === "preference.candidate" &&
          m.metadata?.context?.spaceId === spaceId && m.value === group[0].feedback.value &&
          JSON.stringify(m.metadata.evidence) === JSON.stringify(evidence),
      );
      if (old) return { result: old, existing: true };
      if (data.proposals?.[key]?.id && !unifiedRuns)
        return { result: { id: data.proposals[key].id }, existing: true };
      if (data.proposals?.[key] && !unifiedRuns)
        throw Error("个人记忆请求结果未确认，请先核对待确认偏好，避免重复生成");
      const pending = structuredClone(data);
      pending.proposals ||= {};
      pending.proposals[key] = { state: "creating", at: now() };
      assertAuthorized();
      save(pending);
      owner(user);
      assertAuthorized();
      const result = await propose(user, {
        spaceId,
        baseMemoryId: current.id,
        requestId: "care-" + key,
        scene: "evening-lighting",
        attribute: "brightness",
        value: group[0].feedback.value,
        evidence,
        reason:
          group[0].mode === "observe"
            ? "三个独立观察建议会话的本人明确纠正（未执行设备）"
            : "三个独立已验证照顾会话的本人明确纠正",
      }, {assertAuthorized});
      assertAuthorized();
      const saved = structuredClone(data);
      saved.proposals[key] = {
        state: "created",
        id: result.result?.id || result.memory?.id,
        at: now(),
      };
      assertAuthorized();
      save(saved);
      return { ...result, preferenceChanged: false, deviceAction: false };
    } finally {
      proposalsInFlight.delete(lock);
    }
  }
  const authorizedRecheck = createLightingAuthorizedRecheck({
    definitions: definitionService,
    now,
    mode,
    activeUser,
    snapshot,
    identity,
    readMemories: memories,
    resolveSpace,
    readPlan: (id) => {
      refreshDefinitions();
      return data.plans.find((plan) => plan.automationId === id);
    },
    claim: () => {
      if (busy || !running || !runtime.active || storageError || !unifiedRuns)
        return null;
      busy = true;
      const epoch = generation,
        current = runtime.fence();
      return { current: () => running && epoch === generation && current() };
    },
    release: () => {
      busy = false;
    },
    evaluate,
    hasPendingTarget: (id) =>
      runtime
        .records()
        .targets()
        .some((target) => target.entityId === id),
    readSessions: (id) =>
      data.sessions.filter((session) => session.planId === id),
    readRun: (id) => runtime.records().get(id),
  });
  async function tick({planIds, source = "manual"} = {}) {
    refreshDefinitions();
    if (!running || !runtime.active || busy) return;
    busy = true;
    const epoch = generation, runtimeCurrent = runtime.fence();
    const currentRuntime = () => running && epoch === generation && runtimeCurrent();
    try {
      const frame = isPerceptionEnabled() ? getFrame() : null;
      if (source !== 'event' && frame?.healthy && frame.spaceId && now() - frame.at < 5000)
        await recognize(
          "face",
          frame.jpeg,
          frame.spaceId,
          frame.at,
          frame.sourceToken,
        ).catch(() => {});
      if (epoch !== generation || !currentRuntime()) return;
      for (const plan of data.plans.filter(p => !p.archived &&
        (planIds ? planIds.has(p.id) : source !== 'reconcile' || activatedPlans.has(p.id) || runners.has(p.id) || openSession(p.id)))) {
        if (epoch !== generation || !currentRuntime()) break;
        try {
          // Existing sessions still need vacancy cleanup after definition edits
          // clear runners. Scheduling cleanup grants no new evaluation trigger.
          if ((source === 'reconcile' || (source === 'event' && planIds)) &&
            !activatedPlans.has(plan.id) && !runners.has(plan.id) && openSession(plan.id)) {
            closeIfReliablyVacant(plan);
            continue;
          }
          await evaluate(plan, currentRuntime, activatedPlans.get(plan.id));
        } catch {
          if (!currentRuntime()) break;
          paused.add(plan.id);
          runners.get(plan.id)?.controller?.abort();
          states.set(plan.id, {
            reason: "照顾检查失败，已暂停执行，请检查连接与存储",
          });
        }
      }
    } finally {
      busy = false;
    }
  }
  function pausePerception() {
    MemberIdentity.invalidatePending();
    activatedPlans.clear();pendingPlans.clear();runtime.cancel('lighting:events');
  }
  function invalidateSpatialContext() {
    generation++;activatedPlans.clear();pendingPlans.clear();runtime.cancel('lighting:events');
    MemberIdentity.invalidateSpatialContext();
    for (const runner of runners.values()) runner.controller?.abort();
    runners.clear();
    states.clear();
    for (const plan of data.plans) {
      states.set(plan.id, { reason: "空间归属已变化，等待新鲜观察" });
    }
  }
  function start() {
    if (running) return;
    running = true;
    generation++;
    if (ownsRuntime) runtime.start();
    MemberIdentity.start();
    unsubscribePause = runtime.onPause(() => {
      activatedPlans.clear();pendingPlans.clear();runtime.cancel('lighting:events');
      for (const plan of data.plans) if (plan.mode === "execute") {
        paused.add(plan.id);
        states.set(plan.id, { reason: "共同暂停后需要重新确认授权" });
      }
      for (const runner of runners.values()) runner.controller?.abort();
      runners.clear();
    });
    runtime.every("lighting:reconcile", 5000, () => tick({source:"reconcile"}));
  }
  function stop() {
    running = false;
    generation++;
    unsubscribePause?.();
    unsubscribePause = null;
    runtime.cancel("lighting:reconcile");
    runtime.cancel('lighting:events');activatedPlans.clear();pendingPlans.clear();
    if (ownsRuntime) runtime.stop();
    MemberIdentity.stop();
    for (const runner of runners.values()) runner.controller?.abort();
    runners.clear();
    for (const p of data.plans) if (p.mode === "execute") paused.add(p.id);
  }
  return {
    requestAuthorizedRecheck:authorizedRecheck.request,
    pausePerception,
    invalidateSpatialContext,
    refreshDefinitions,
    profile,
    rename,
    members,
    context,
    enroll,
    disableIdentity,
    confirm,
    clearSpatialIdentity,
    selfContext,
    list,
    session,
    feedbackLink,
    configure,
    pause,
    archive,
    feedback,
    reviewPreference,
    candidate,
    onEvent,
    recognize,
    cameraIdentity: MemberIdentity.cameraIdentity,
    resolveHistoryMember: MemberIdentity.resolveHistoryMember,
    start,
    stop,
    tick,
    identity,
    reserved: (id) => {
      refreshDefinitions();
      return isLightingTargetReserved(data.plans,id,Boolean(definitionService));
    },
  };
}
module.exports = { createHouseholdCare };
