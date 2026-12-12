const {sanitizeSensorSpatialEvidence}=require('./sensor-spatial-context');
const { createHash } = require("node:crypto");
const Appearance = require("../home-appearance-model");
const {publicKnowledge} = require("./household-knowledge");
const furnitureModel=item=>{try{return Appearance.furnitureModel(item)}catch{return null}};
const { selectLightingPreference } = require("./lighting-context");
// A bounded, read-only evidence packet. This module has no IO or execution capability.
const MAX_BYTES = 16384,
  MAX_AGE_MS = 60000;
const labels = {
  scope: "尚未关联唯一家庭空间",
  source: "家庭状态来源不可用",
  context: "家庭上下文已过期",
  geometry: "空间几何待校准",
  furnishings_partial:
    "目前仅纳入明确保存的家具位置，预设或照片布置尚未完整纳入",
  devices: "部分设备状态未知或过期",
  occupancy: "人员在场状态待确认",
  identity: "当前空间使用者尚未可靠确认",
  identity_other: "当前使用者不是本人，未读取个人偏好",
  identity_unavailable: "成员识别状态暂不可读",
  identity_changed: "读取期间成员状态已变化",
  memory_unavailable: "本人偏好暂不可读",
  memory_invalid: "偏好证据时间或内容无效",
  memory_conflict: "本人偏好存在冲突",
  memory_missing: "暂无此空间已确认的本人偏好",
  system: "系统状态暂不可读",
  truncated: "部分依据已按大小限制省略",
  knowledge_unavailable: "本地结构化依据暂不可用",
};
const text = (v, n = 96) =>
  typeof v === "string"
    ? v.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n)
    : "";
const identifier = (v) =>
  typeof v === "string" && /^[A-Za-z0-9_.:-]{1,120}$/.test(v) ? v : null;
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const fresh = (at, now) =>
  finite(at) && at > 0 && at <= now && now - at <= MAX_AGE_MS;
const scalar = (v) =>
  finite(v)
    ? v
    : typeof v === "boolean"
      ? v
      : typeof v === "string"
        ? text(v, 60)
        : null;
const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 24);
function scopedRoom(context, layout, roomId) {
  const rows = (context?.rooms || []).filter((r) => r?.id === roomId),
    saved = (layout?.rooms || []).filter((r) => r?.id === roomId);
  if (rows.length !== 1 || saved.length !== 1)
    throw Object.assign(Error("请选择一个已保存的空间"), { status: 404 });
  return { room: rows[0], saved: saved[0] };
}
function resolveIdentityScope({
  spaceRef,
  context,
  layout,
  roomId,
  user,
  identity,
  now = Date.now(),
}) {
  const { room, saved } = scopedRoom(context, layout, roomId),
    spaceId = identifier(room.spaceId);
  const canonicalKey =
    spaceRef === undefined
      ? spaceId
      : spaceRef?.registryId === spaceId &&
          typeof spaceRef.canonicalId === "string" &&
          spaceRef.canonicalId.length > 0 &&
          spaceRef.canonicalId.length <= 120 &&
          !/[\u0000-\u001f\u007f]/.test(spaceRef.canonicalId)
        ? spaceRef.canonicalId
        : null;
  const canonical =
    spaceId &&
    canonicalKey &&
    saved.spaceId === spaceId &&
    (layout.rooms || []).filter((r) => r.spaceId === spaceId).length === 1;
  const occupied =
    room.occupancy?.value === "occupied" &&
    room.occupancy?.freshness === "fresh" &&
    Number.isFinite(room.occupancy?.confidence) && room.occupancy.confidence >= 0.7 &&
    room.occupancy?.phase !== "motion-held" &&
    fresh(room.occupancy?.observedAt, now) &&
    room.occupancy?.reason !== "conflict";
  const rows = (Array.isArray(identity?.spaces) ? identity.spaces : []).filter(
    (r) => r?.spaceId === canonicalKey,
  );
  const row = rows.length === 1 ? rows[0] : null,
    sources = [
      ...new Set(
        (Array.isArray(row?.sources) ? row.sources : []).filter((v) =>
          ["manual", "face", "voice"].includes(v),
        ),
      ),
    ];
  const confirmed =
    canonical &&
    occupied &&
    fresh(context.generatedAt, now) &&
    context.connection?.state === "online" &&
    row?.status === "confirmed" &&
    identifier(row.memberId) &&
    finite(row.expiresAt) &&
    row.expiresAt > now &&
    row.expiresAt <= now + 600000 &&
    sources.length > 0;
  const own =
    confirmed && identifier(user?.memberId) && row.memberId === user.memberId;
  return {
    spaceId: canonical ? spaceId : null,
    canonicalSpaceId: canonical ? canonicalKey : null,
    status: confirmed
      ? own
        ? "confirmed-self"
        : "confirmed-other"
      : row?.status === "ambiguous"
        ? "ambiguous"
        : "unknown",
    isCurrentUser: Boolean(own),
    identityKind: confirmed ? "member" : row?.identityKind === "anonymous" ? "anonymous" : "unknown",
    revision: Number.isSafeInteger(row?.revision) ? row.revision : null,
    sources: confirmed ? sources : [],
    expiresAt: confirmed ? row.expiresAt : null,
  };
}
function compileHouseholdAgentContext({
  spaceRef,
  context,
  layout,
  roomId,
  user,
  identity,
  memories = [],
  system = {},
  issues = [],
  localKnowledge,
  now = Date.now(),
} = {}) {
  if (!finite(now) || now <= 0) throw Error("上下文时间无效");
  const { room, saved } = scopedRoom(context, layout, roomId),
    who = resolveIdentityScope({
      spaceRef,
      context,
      layout,
      roomId,
      user,
      identity,
      now,
    });
  const gaps = new Set(issues.filter((code) => Object.hasOwn(labels, code))),
    omitted = {
      devices: 0,
      sensorEvidence: 0,
      furnishings: 0,
      history: 0,
      activities: 0,
      geometry: 0,
    };
  const current = fresh(context.generatedAt, now),
    online = context.connection?.state === "online";
  if (!who.spaceId) gaps.add("scope");
  if (!online) gaps.add("source");
  if (!current) gaps.add("context");
  const goodEvidence = (input) =>
    current &&
    online &&
    input?.freshness === "fresh" &&
    fresh(input.observedAt, now) &&
    (input.expiresAt===undefined||input.expiresAt===null||finite(input.expiresAt)&&input.expiresAt>now) &&
    input.reason !== "conflict";
  const sensorEvidence = current && online ? sanitizeSensorSpatialEvidence(room.sensorEvidence,{room:saved,layout,now}) : [];
  const occupancy =
    goodEvidence(room.occupancy) &&
    ["occupied", "vacant"].includes(room.occupancy.value)
      ? {
          value: room.occupancy.value,
          observedAt: room.occupancy.observedAt,
          kind: room.occupancy.kind === "fact" ? "fact" : "inference",
          confidence: finite(room.occupancy.confidence)
            ? Math.max(0, Math.min(1, room.occupancy.confidence))
            : 0,
          ...(finite(room.occupancy.expiresAt)?{expiresAt:room.occupancy.expiresAt}:{}),
          sources:(Array.isArray(room.occupancy.sources)?room.occupancy.sources:[]).slice(0,8).flatMap(source=>
            typeof source?.eventId==='string'&&source.eventId.length>0&&source.eventId.length<=160&&!/[\u0000-\u001f\u007f]/.test(source.eventId)&&['ha','camera','presence','motion','manual','system'].includes(source.adapter)
              ?[{eventId:source.eventId,adapter:source.adapter,...(source.contributing===false?{contributing:false}:{})}]:[]),
        }
      : { value: "unknown", observedAt: null, kind: "unknown", confidence: 0 };
  if (occupancy.value === "unknown") gaps.add("occupancy");
  if (!who.isCurrentUser)
    gaps.add(who.status === "confirmed-other" ? "identity_other" : "identity");
  const geometry =
    saved.points?.length >= 3 &&
    saved.points.length <= 32 &&
    saved.points.every((p) => finite(p?.x) && finite(p?.z))
      ? {
          certainty: "estimated",
          source: "saved-layout",
          points: saved.points.map((p) => ({ x: p.x, z: p.z })),
          x: finite(saved.x) ? saved.x : 0,
          z: finite(saved.z) ? saved.z : 0,
          rotation: finite(saved.rotation) ? saved.rotation : 0,
          height: finite(saved.height) ? saved.height : null,
        }
      : null;
  if (!geometry) gaps.add("geometry");
  const allDevices = (Array.isArray(room.devices) ? room.devices : [])
    .filter((d) => d?.roomId === roomId && identifier(d.entityId))
    .sort((a, b) => a.entityId.localeCompare(b.entityId));
  const devices = allDevices.slice(0, 24).map((d) => {
    const known =
      current &&
      online &&
      d.available === true &&
      d.freshness === "fresh" &&
      fresh(d.observedAt, now) &&
      !["unknown", "unavailable", ""].includes(d.state);
    const out = {
      entityId: d.entityId,
      name: text(d.name, 64),
      domain: text(d.domain, 24),
      state: known ? text(d.state, 40) : "unknown",
      observedAt: known ? d.observedAt : null,
      certainty: known ? "observed" : "unknown",
    };
    if (d.position && finite(d.position.x) && finite(d.position.z))
      out.position = {
        x: d.position.x,
        z: d.position.z,
        certainty: "estimated",
      };
    out.attributes = {};
    if (known)
      for (const key of [
        "brightness",
        "current_position",
        "percentage",
        "temperature",
        "current_temperature",
        "color_temp_kelvin",
      ])
        if (finite(d.attributes?.[key]))
          out.attributes[key] = d.attributes[key];
    return out;
  });
  omitted.devices = allDevices.length - devices.length;
  if (
    allDevices.some(
      (d) =>
        !d.available || d.freshness !== "fresh" || !fresh(d.observedAt, now),
    )
  )
    gaps.add("devices");
  const environment = Object.entries(room.environment || {})
    .filter(([key]) =>
      [
        "temperature",
        "humidity",
        "illuminance",
        "co2",
        "pm25",
        "noise",
      ].includes(key),
    )
    .map(([metric, value]) => ({
      metric,
      value: goodEvidence(value) ? scalar(value.value) : null,
      unit: text(value.unit, 16),
      observedAt: goodEvidence(value) ? value.observedAt : null,
      ...(goodEvidence(value)&&finite(value.expiresAt)?{expiresAt:value.expiresAt}:{}),
      certainty: goodEvidence(value)
        ? value.kind === "fact"
          ? "observed"
          : "inference"
        : "unknown",
    }));
  const allActivities = (room.activities || [])
      .filter((a) => current && online && fresh(a?.observedAt, now))
      .sort((a, b) => b.observedAt - a.observedAt),
    activities = allActivities.slice(0, 4).map((a) => ({
      label: text(a.label, 80),
      observedAt: a.observedAt,
      certainty: "inference",
    }));
  omitted.activities = allActivities.length - activities.length;
  const allFurnishings = (saved.decor?.items || [])
      .filter((item) => furnitureModel(item) && !item.hidden)
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
    furnishings = allFurnishings.slice(0, 20).map((item) => ({
      id: text(item.id, 60),
      model: text(furnitureModel(item), 40),
      appearance: Appearance.normalizeFurniture(item),
      name: text(item.name, 60),
      x: finite(item.x) ? item.x : null,
      z: finite(item.z) ? item.z : null,
      rotation: finite(item.rotation) ? item.rotation : 0,
      certainty: "estimated",
    }));
  const furnishingsCoverage = {
    source: "explicit-saved-only",
    explicitSaved: allFurnishings.length,
    included: furnishings.length,
    presetNotExpanded: (saved.decor?.kind || "auto") !== "none",
    unexpandedPhotoItems: (saved.decor?.reconstruction?.items || []).filter(
      (item, index) => {
        const override = (saved.decor?.items || []).find(
          (row) => row.id === "observed_" + index,
        );
        return !override?.hidden && !furnitureModel(override);
      },
    ).length,
  };
  if (
    furnishingsCoverage.presetNotExpanded ||
    furnishingsCoverage.unexpandedPhotoItems
  )
    gaps.add("furnishings_partial");
  omitted.furnishings = allFurnishings.length - furnishings.length;
  const allHistory = (room.recentChanges || [])
      .filter(
        (e) =>
          e?.roomId === roomId &&
          fresh(e.receivedAt, now) &&
          fresh(e.occurredAt, now),
      )
      .sort(
        (a, b) =>
          b.occurredAt - a.occurredAt ||
          String(a.id).localeCompare(String(b.id)),
      ),
    history = allHistory.slice(0, 8).map((e) => ({
      id: text(e.id, 80),
      type: text(e.type, 48),
      occurredAt: e.occurredAt,
      label: text(e.label, 120),
      actor: ["system", "unknown"].includes(e.actor) ? e.actor : "unknown",
      ...(identifier(e.entityId) ? { entityId: e.entityId } : {}),
    }));
  omitted.history = allHistory.length - history.length;
  let memory = {
    status: who.isCurrentUser ? "missing" : "not-applicable",
    items: [],
  };
  if (
    who.isCurrentUser &&
    !gaps.has("identity_changed") &&
    !gaps.has("identity_unavailable")
  ) {
    const candidates = (Array.isArray(memories) ? memories : []).filter(
      (m) =>
        m?.kind === "preference" &&
        m.status === "active" &&
        m.predicate === "preference.approved" &&
        m.scopeId === user.memberId &&
        m.metadata?.context?.spaceId === who.canonicalSpaceId &&
        m.metadata?.context?.scene === "evening-lighting" &&
        m.metadata?.context?.attribute === "brightness" &&
        m.metadata?.context?.timeWindow === "evening",
    );
    const invalid = candidates.some(
      (m) =>
        !finite(m.updatedAt) ||
        m.updatedAt <= 0 ||
        m.updatedAt > now ||
        (m.expiresAt !== undefined &&
          m.expiresAt !== null &&
          (!finite(m.expiresAt) || m.expiresAt <= 0)),
    );
    if (invalid) gaps.add("memory_invalid");
    else {
      const active = candidates.filter(
          (m) => !m.expiresAt || m.expiresAt > now,
        ),
        chosen = selectLightingPreference(
          active,
          user.memberId,
          who.canonicalSpaceId,
          now,
        );
      const conflict =
        chosen &&
        active.some(
          (m) => m.updatedAt === chosen.updatedAt && m.value !== chosen.value,
        );
      if (conflict) gaps.add("memory_conflict");
      else if (chosen)
        memory = {
          status: "available",
          items: [
            {
              kind: "approved-preference",
              scene: "evening-lighting",
              attribute: "brightness",
              value: chosen.value,
              unit: "%",
              spaceId: who.spaceId,
              updatedAt: chosen.updatedAt,
              ...(finite(chosen.expiresAt)
                ? { expiresAt: chosen.expiresAt }
                : {}),
            },
          ],
        };
    }
    if (
      memory.status !== "available" &&
      !gaps.has("memory_invalid") &&
      !gaps.has("memory_conflict") &&
      !gaps.has("memory_unavailable")
    )
      gaps.add("memory_missing");
  }
  if (
    gaps.has("memory_invalid") ||
    gaps.has("memory_conflict") ||
    gaps.has("memory_unavailable")
  )
    memory = { status: "unavailable", items: [] };
  const deadlines = [
    now + MAX_AGE_MS,
    current ? context.generatedAt + MAX_AGE_MS : now,
    who.expiresAt || Infinity,
  ];
  for (const fact of [occupancy, ...devices, ...environment, ...activities, ...sensorEvidence]) {
    if (finite(fact.observedAt)) deadlines.push(fact.observedAt + MAX_AGE_MS);
    if (finite(fact.expiresAt)) deadlines.push(fact.expiresAt);
  }
  for (const sensor of sensorEvidence) deadlines.push(sensor.expiresAt);
  for (const item of memory.items)
    if (finite(item.expiresAt)) deadlines.push(item.expiresAt);
  const expiresAt = Math.min(...deadlines);
  if (typeof system.perceptionEnabled !== "boolean") gaps.add("system");
  const packet = {
    schemaVersion: 1,
    mode: "observe",
    executable: false,
    scope: { roomId, spaceId: identifier(saved.spaceId) },
    contextId: digest([
      context.revision,
      layout.revision,
      roomId,
      user?.id,
      who,
      memory,
      {
        connection: context.connection?.state,
        perceptionEnabled: system.perceptionEnabled,
      },
    ]),
    generatedAt: now,
    expiresAt: Math.max(now, expiresAt),
    facts: {
      geometry,
      furnishings,
      furnishingsCoverage,
      occupancy,
      devices,
      sensorEvidence,
      environment,
      activities,
    },
    identity: who,
    memory,
    history,
    knowledge: {
      version: "household-context-v1",
      constraints: [
        {code:'sensor-installation-only',label:'传感器位置仅是设备安装位置，不是人或宠物的位置，也不能推断人数'},
        {code:'sensor-coverage-unverified',label:'默认或推断安装位置不代表已验证覆盖；附近未检测到存在不等于整个空间无人'},
        { code: "observe-only", label: "上下文完整不代表获得规划或执行授权" },
        {
          code: "unknown-is-not-fact",
          label: "未知、过期或冲突证据不能当作已确认事实",
        },
        {
          code: "layout-estimated",
          label: "空间和家具位置是可编辑示意，并非实测定位",
        },
        {
          code: "own-approved-memory",
          label: "仅当前已确认成员在明确空间的已批准偏好可被引用",
        },
      ],
    },
    system: {
      connection: online
        ? "online"
        : context.connection?.state === "offline"
          ? "offline"
          : "unknown",
      transport: ["events", "snapshot"].includes(context.connection?.transport)
        ? context.connection.transport
        : "unknown",
      perceptionEnabled:
        typeof system.perceptionEnabled === "boolean"
          ? system.perceptionEnabled
          : null,
    },
    budget: { maxBytes: MAX_BYTES, bytes: 0, truncated: false, omitted },
    readiness: { status: "incomplete", gaps: [] },
    summary: { headline: "理解依据待补齐", lines: [] },
  };
  if (localKnowledge !== undefined) {
    packet.localKnowledge = publicKnowledge(localKnowledge, packet.scope, now, new Set(devices.map(device=>device.entityId)));
    omitted.localKnowledge = 0;
    if (packet.localKnowledge.state === "unavailable") gaps.add("knowledge_unavailable");
  }
  const refresh = () => {
    furnishingsCoverage.included = furnishings.length;
    if (Object.values(omitted).some((n) => n > 0)) gaps.add("truncated");
    packet.budget.truncated = gaps.has("truncated");
    packet.readiness = {
      status:
        !current || !online
          ? "unavailable"
          : gaps.size
            ? "incomplete"
            : "ready",
      gaps: [...gaps].sort().map((code) => ({ code, label: labels[code] })),
    };
    packet.summary = {
      headline:
        packet.readiness.status === "unavailable"
          ? "当前依据暂不可用"
          : packet.readiness.status === "ready"
            ? "当前空间依据已汇总"
            : "空间依据仍有缺口",
      lines: [
        `${text(room.name, 40) || "当前空间"} · 纳入 ${devices.length}/${allDevices.length} 项设备状态`,
        occupancy.value === "occupied"
          ? room.occupancy?.peopleConfirmed === true ? "有新鲜的有人证据" : "有新鲜的活动／存在证据，尚不能确认是人"
          : occupancy.value === "vacant"
            ? "有新鲜的无人证据"
            : "尚无可靠在场结论",
        ...(sensorEvidence.length ? [`已纳入 ${sensorEvidence.length} 处传感器安装依据；默认位置不代表已验证覆盖，附近未检测到不等于整个空间无人`] : []),
        who.isCurrentUser
          ? "当前使用者已确认是本人"
          : who.status === "confirmed-other"
            ? "当前空间使用者不是本人"
            : "当前使用者身份待确认",
        memory.status === "available"
          ? "已纳入此空间本人确认的照明偏好"
          : "本次未纳入个人偏好",
      ],
    };
    packet.budget.bytes = Buffer.byteLength(JSON.stringify(packet));
  };
  refresh();
  while (packet.budget.bytes > MAX_BYTES) {
    if (packet.localKnowledge && (packet.localKnowledge.history.length || packet.localKnowledge.tasks.length || packet.localKnowledge.situations.length)) {
      const key = packet.localKnowledge.history.length ? "history" : packet.localKnowledge.tasks.length ? "tasks" : "situations";
      packet.localKnowledge[key].pop();
      packet.localKnowledge.omitted[key]++;
      packet.localKnowledge.state = packet.localKnowledge.state === "unavailable" ? "unavailable" : "incomplete";
      omitted.localKnowledge++;
    } else if (history.length) {
      history.pop();
      omitted.history++;
    } else if (furnishings.length) {
      furnishings.pop();
      omitted.furnishings++;
    } else if (devices.length) {
      devices.pop();
      omitted.devices++;
    } else if (activities.length) {
      activities.pop();
      omitted.activities++;
    } else if (sensorEvidence.length) {
      sensorEvidence.pop();
      omitted.sensorEvidence++;
    } else if (packet.facts.geometry) {
      packet.facts.geometry = null;
      omitted.geometry++;
    } else throw Error("上下文超过大小限制");
    refresh();
  }
  for (let i = 0; i < 3; i++)
    packet.budget.bytes = Buffer.byteLength(JSON.stringify(packet));
  if (packet.budget.bytes > MAX_BYTES) throw Error("上下文超过大小限制");
  return packet;
}
module.exports = {
  compileHouseholdAgentContext,
  resolveIdentityScope,
  MAX_BYTES,
  MAX_AGE_MS,
};
