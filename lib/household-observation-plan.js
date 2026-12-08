const { createHash } = require("node:crypto");
const DeviceModel = require("../device-model");
const { LIGHTING_POLICY, isPrimaryLight } = require("./lighting-context");
// Deterministic proposals only. Neither a plan nor its action descriptions confer authority.
const OBSERVATION_SKILLS = Object.freeze(
  [{ id: "contextual-lighting", version: 1, mode: "observe" }].map(
    Object.freeze,
  ),
);
const PLAN_LIMITS = Object.freeze({
  inputBytes: 8192,
  responseBytes: 8192,
  outputTokens: 512,
  timeoutMs: 8000,
  cooldownMs: 30000,
  maxSteps: 8,
  maxPlanBytes: 16384,
});
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const text = (value, max = 120) =>
  typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max)
    : "";
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
const fresh = (at, now) =>
  finite(at) && at > 0 && at <= now && now - at <= LIGHTING_POLICY.maxAgeMs;
const error = (message, status = 400) =>
  Object.assign(Error(message), { status });
function validatePacket(packet, now) {
  if (
    packet?.schemaVersion !== 1 ||
    packet.mode !== "observe" ||
    packet.executable !== false ||
    !packet.scope?.roomId ||
    !fresh(packet.generatedAt, now) ||
    !finite(packet.expiresAt) ||
    packet.expiresAt <= now
  )
    throw error("理解依据已过期，请重新读取", 409);
}
function lightingCandidates({ packet, catalog, now = Date.now() }) {
  validatePacket(packet, now);
  const blockers = [],
    candidates = [],
    facts = packet.facts || {};
  const add = (code, label) => blockers.push({ code, label });
  const requiredKnowledge = [
    "observe-only",
    "unknown-is-not-fact",
    "own-approved-memory",
  ];
  const knownConstraints = (packet.knowledge?.constraints || []).map(
    (item) => item.code,
  );
  const knowledgeSupported =
    packet.knowledge?.version === "household-context-v1" &&
    requiredKnowledge.every((code) => knownConstraints.includes(code));
  if (!knowledgeSupported)
    add("knowledge-unsupported", "本地约束版本尚未核对，先保持设备状态");
  const status = packet.system?.connection;
  if (status !== "online" || packet.readiness?.status === "unavailable")
    add("source-unavailable", "家庭状态来源不可用，暂不提出设备调整");
  if (!packet.scope.spaceId)
    add("space-unbound", "请先将此房间关联到明确的家庭空间");
  const occupancy = facts.occupancy;
  const occupancyConfidence = finite(occupancy?.confidence)
    ? occupancy.confidence
    : 0;
  if (
    occupancy?.value !== "occupied" ||
    !fresh(occupancy.observedAt, now) ||
    occupancyConfidence < 0.7
  )
    add(
      "occupancy-uncertain",
      occupancy?.value === "vacant"
        ? "当前没有可靠的有人证据，不建议开灯"
        : "人员在场证据不足，先保持设备状态",
    );
  const lux = (facts.environment || []).find(
    (item) => item.metric === "illuminance",
  );
  const validLux =
    lux?.certainty === "observed" &&
    finite(lux.value) &&
    lux.value >= 0 &&
    fresh(lux.observedAt, now) &&
    ["lx", "lux"].includes(String(lux.unit || "").toLowerCase());
  if (!validLux) add("illuminance-unknown", "缺少新鲜的实测照度，先确认光线");
  else if (lux.value >= LIGHTING_POLICY.luxThreshold)
    add(
      "illuminance-sufficient",
      `实测照度不低于 ${LIGHTING_POLICY.luxThreshold} lx，暂不建议补光`,
    );
  const directory = new Map(
    (catalog?.devices || []).map((device) => [device?.entity_id, device]),
  );
  const targets = (facts.devices || []).filter((device) => {
    const configured = directory.get(device.entityId);
    return (
      device.domain === "light" &&
      configured &&
      isPrimaryLight({
        domain: "light",
        entityId: device.entityId,
        name: configured.attributes?.friendly_name,
        attributes: configured.attributes,
      })
    );
  });
  if ((packet.budget?.omitted?.devices || 0) > 0)
    add(
      "lighting-coverage-incomplete",
      "设备依据未完整纳入，暂不能确定唯一主灯",
    );
  if (targets.length !== 1)
    add(
      targets.length ? "lighting-target-ambiguous" : "lighting-target-missing",
      targets.length
        ? "空间内有多盏主灯，请先明确要照顾的灯具"
        : "尚未找到此空间唯一的可控主灯",
    );
  const target = targets.length === 1 ? targets[0] : null,
    configured = target && directory.get(target.entityId);
  const capability =
    configured &&
    DeviceModel.describe({
      ...configured,
      state: target.state,
      available: target.certainty === "observed",
    });
  if (
    target &&
    (!["on", "off"].includes(target.state) ||
      target.certainty !== "observed" ||
      !fresh(target.observedAt, now) ||
      !capability?.available ||
      !capability.actions.some(
        (action) =>
          ["power", "force_on"].includes(action.key) &&
          action.service === "turn_on",
      ))
  )
    add("lighting-state-unknown", "主灯状态或开灯能力尚未确认");
  // History is room-scoped. Unattributed changes must not be treated as permission to interfere.
  const recentIntervention = (packet.history || []).some(
    (event) =>
      ["device.state.changed", "device.action.verified"].includes(event.type) &&
      event.actor !== "system" &&
      (!event.entityId || event.entityId === target?.entityId) &&
      fresh(event.occurredAt, now),
  );
  if (recentIntervention)
    add(
      "recent-device-change",
      "近期存在手动或来源未确认的设备变更，先保持现有状态",
    );
  const inEvening =
    new Date(now).getHours() >= 18 && new Date(now).getHours() < 24;
  const preference =
    packet.identity?.isCurrentUser === true &&
    packet.identity?.status === "confirmed-self" &&
    packet.memory?.status === "available" &&
    inEvening
      ? (packet.memory.items || []).find(
          (item) =>
            item.kind === "approved-preference" &&
            item.scene === "evening-lighting" &&
            item.attribute === "brightness" &&
            item.spaceId === packet.scope.spaceId &&
            finite(item.value) &&
            item.value >= LIGHTING_POLICY.minBrightness &&
            item.value <= LIGHTING_POLICY.maxBrightness &&
            finite(item.updatedAt) &&
            item.updatedAt <= now &&
            (!item.expiresAt || item.expiresAt > now),
        )
      : null;
  if (!blockers.length) {
    const brightnessSupported = capability.ranges.some(
      (range) => range.key === "brightness",
    );
    const currentBrightness = finite(target.attributes?.brightness)
      ? Math.round((target.attributes.brightness / 255) * 100)
      : null;
    const usePreference = preference && brightnessSupported;
    const identityNote = packet.identity?.isCurrentUser
      ? ""
      : packet.identity?.status === "ambiguous"
        ? "多人信息不一致，未使用个人偏好。"
        : "未确认当前成员为本人，未使用个人偏好。";
    if (
      usePreference &&
      (target.state === "off" ||
        (currentBrightness !== null && preference.value > currentBrightness))
    ) {
      candidates.push({
        id: "lighting-brightness",
        title: `建议将主灯设为 ${preference.value}%`,
        reason: `当前有人，实测照度 ${lux.value} lx；此时段有本人确认的照明偏好。`,
        evidenceRefs: [
          "fact:occupancy",
          "fact:illuminance",
          "device:primary-light",
          "memory:approved-brightness",
        ],
        expectedResult: `主灯回读为开启，亮度接近 ${preference.value}%；此建议不会自动执行。`,
        action: {
          type: "lighting.brightness",
          targetEntityId: target.entityId,
          brightness: preference.value,
        },
        executable: false,
      });
    } else if (target.state === "off") {
      candidates.push({
        id: "lighting-on",
        title: "建议开启此空间主灯",
        reason: `当前有人，实测照度 ${lux.value} lx，主灯处于关闭状态。${identityNote}`,
        evidenceRefs: [
          "fact:occupancy",
          "fact:illuminance",
          "device:primary-light",
        ],
        expectedResult:
          "如由用户手动开灯，应以设备状态回读确认；本建议不会执行设备。",
        action: { type: "lighting.on", targetEntityId: target.entityId },
        executable: false,
      });
    } else
      candidates.push({
        id: "keep-current-lighting",
        title: "先保持当前灯光",
        reason: "主灯已经开启，没有充分依据继续调整或重复开灯。" + identityNote,
        evidenceRefs: ["fact:occupancy", "device:primary-light"],
        expectedResult: "保留现有设备状态，等待新的光线或用户反馈。",
        executable: false,
      });
  } else
    candidates.push({
      id: "wait-for-evidence",
      title: "先保持设备状态",
      reason: blockers[0].label,
      evidenceRefs: ["knowledge:unknown-is-not-fact"],
      expectedResult: "补齐或重新核对依据后，再生成建议；当前不改变任何设备。",
      executable: false,
    });
  return {
    candidates,
    blockers,
    knowledge: { version: packet.knowledge?.version, refs: requiredKnowledge },
    gaps: (packet.readiness?.gaps || []).slice(0, 24).map((gap) => ({
      code: text(gap.code, 48),
      label: text(gap.label, 160),
    })),
    lux: validLux ? lux.value : null,
    occupancy: occupancy?.value || "unknown",
    recentIntervention,
    preferenceUsed: candidates.some(
      (candidate) => candidate.id === "lighting-brightness",
    ),
  };
}
function semanticEvidenceId({ packet, catalog, now = Date.now() }) {
  const bundle = lightingCandidates({ packet, catalog, now });
  const capabilities = (catalog?.devices || [])
    .filter((d) =>
      (packet.facts?.devices || []).some(
        (item) => item.entityId === d.entity_id,
      ),
    )
    .sort((a, b) => String(a.entity_id).localeCompare(String(b.entity_id)))
    .map((d) => {
      const m = DeviceModel.describe(d);
      return {
        id: d.entity_id,
        primary: isPrimaryLight({
          domain: m.domain,
          entityId: d.entity_id,
          name: d.attributes?.friendly_name,
          attributes: d.attributes,
        }),
        actions: m.actions.map((a) => ({ key: a.key, service: a.service })),
        ranges: m.ranges.map((r) => ({
          key: r.key,
          min: r.min,
          max: r.max,
          step: r.step,
        })),
      };
    });
  return hash({
    scope: packet.scope,
    system: packet.system,
    identity: {
      status: packet.identity?.status,
      isCurrentUser: packet.identity?.isCurrentUser,
      canonicalSpaceId: packet.identity?.canonicalSpaceId,
      revision: packet.identity?.revision,
    },
    memory: packet.memory,
    facts: {
      geometry: packet.facts?.geometry,
      furnishings: packet.facts?.furnishings,
      occupancy: {
        value: packet.facts?.occupancy?.value,
        kind: packet.facts?.occupancy?.kind,
        confidence: packet.facts?.occupancy?.confidence,
      },
      devices: (packet.facts?.devices || []).map((d) => ({
        id: d.entityId,
        state: d.state,
        certainty: d.certainty,
        attributes: d.attributes,
        position: d.position,
      })),
      environment: (packet.facts?.environment || []).map((e) => ({
        metric: e.metric,
        value: e.value,
        unit: e.unit,
        certainty: e.certainty,
      })),
      activities: (packet.facts?.activities || []).map((a) => ({
        label: a.label,
        certainty: a.certainty,
      })),
    },
    history: (packet.history || []).map((event) => ({
      id: event.id,
      type: event.type,
      actor: event.actor,
      occurredAt: event.occurredAt,
    })),
    capabilities,
    candidates: bundle.candidates,
    blockers: bundle.blockers,
  });
}
function prepareModelSelection(bundle) {
  const aliases = {},
    candidates = bundle.candidates.map((candidate, index) => {
      const id = "c" + (index + 1);
      aliases[id] = candidate.id;
      return {
        id,
        kind: candidate.action?.type || "hold",
        evidenceRefs: candidate.evidenceRefs.map((_, i) => "e" + (i + 1)),
      };
    });
  const input = {
    schemaVersion: 1,
    task: "select-existing-candidates",
    facts: {
      occupancy: bundle.occupancy,
      illuminance: bundle.lux,
      recentUnattributedChange: bundle.recentIntervention,
      approvedBrightnessUsed: bundle.preferenceUsed,
    },
    candidates,
    knowledge: bundle.knowledge,
  };
  if (Buffer.byteLength(JSON.stringify(input)) > PLAN_LIMITS.inputBytes)
    throw error("匿名依据超过大小限制");
  return { input, aliases };
}
function validateModelSelection(output, aliases) {
  if (
    !output ||
    typeof output !== "object" ||
    Array.isArray(output) ||
    Object.keys(output).length !== 1 ||
    !Object.hasOwn(output, "candidateIds") ||
    !Array.isArray(output.candidateIds) ||
    output.candidateIds.length > PLAN_LIMITS.maxSteps
  )
    throw error("模型未返回有效候选选择");
  const ids = output.candidateIds;
  if (
    ids.some((id) => typeof id !== "string" || !Object.hasOwn(aliases, id)) ||
    new Set(ids).size !== ids.length
  )
    throw error("模型选择包含未知或重复候选");
  return ids.map((id) => aliases[id]);
}
function buildObservationPlan({
  packet,
  catalog,
  now = Date.now(),
  selectedIds,
  provider = { kind: "local", status: "local" },
  budget = { modelCalls: 0, inputBytes: 0 },
}) {
  const bundle = lightingCandidates({ packet, catalog, now });
  const ids = selectedIds || bundle.candidates.map((candidate) => candidate.id);
  if (
    !Array.isArray(ids) ||
    new Set(ids).size !== ids.length ||
    ids.some(
      (id) => !bundle.candidates.some((candidate) => candidate.id === id),
    )
  )
    throw error("候选方案已变化，请重新生成", 409);
  const steps = ids.map((id) =>
    structuredClone(bundle.candidates.find((candidate) => candidate.id === id)),
  );
  const plan = {
    schemaVersion: 1,
    skill: OBSERVATION_SKILLS[0],
    mode: "observe",
    executable: false,
    scope: { ...packet.scope },
    contextId: packet.contextId,
    planId: hash([packet.contextId, provider.kind, ids]),
    generatedAt: now,
    expiresAt: Math.min(packet.expiresAt, now + LIGHTING_POLICY.maxAgeMs),
    provider: {
      ...provider,
      modelEligible:
        bundle.candidates.filter((candidate) => candidate.action).length > 1,
    },
    knowledge: bundle.knowledge,
    steps,
    blockers: bundle.blockers,
    gaps: bundle.gaps,
    budget: {
      modelCalls: budget.modelCalls,
      inputBytes: budget.inputBytes,
      maxInputBytes: PLAN_LIMITS.inputBytes,
      maxOutputTokens: PLAN_LIMITS.outputTokens,
    },
  };
  if (Buffer.byteLength(JSON.stringify(plan)) > PLAN_LIMITS.maxPlanBytes)
    throw error("观察建议超过大小限制");
  return plan;
}
module.exports = {
  PLAN_LIMITS,
  OBSERVATION_SKILLS,
  lightingCandidates,
  semanticEvidenceId,
  prepareModelSelection,
  validateModelSelection,
  buildObservationPlan,
};
