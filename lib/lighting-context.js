/** Shared observation contract: readiness and decisions must use the same evidence rules. */
const { displayRole } = require('../home-layout-model');
function isPrimaryLight(device) {
  return device?.domain === 'light' && displayRole({
    entity_id: device.entityId || device.domain,
    attributes: { ...device.attributes, friendly_name: device.name || device.attributes?.friendly_name },
  }) === 'primary';
}
const LIGHTING_POLICY = Object.freeze({
  mode: "observe",
  maxAgeMs: 60000,
  enterDelayMs: 10000,
  leaveDelayMs: 60000,
  luxThreshold: 80,
  minBrightness: 1,
  maxBrightness: 100,
  authorizedOn: true,
  authorizedOff: false,
});
function selectLightingPreference(memories, memberId, spaceId, now) {
  return (
    memories
      .filter(
        (item) =>
          item.kind === "preference" &&
          item.status === "active" &&
          item.predicate === "preference.approved" &&
          item.scopeId === memberId &&
          (!item.expiresAt || item.expiresAt > now) &&
          Number.isFinite(item.value) &&
          item.value >= 1 &&
          item.value <= 100 &&
          item.metadata?.context?.spaceId === spaceId &&
          item.metadata?.context?.scene === "evening-lighting" &&
          item.metadata?.context?.attribute === "brightness" &&
          item.metadata?.context?.timeWindow === "evening",
      )
      .sort(
        (a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0),
      )[0] || null
  );
}
function supportsBrightness(device) {
  return (
    device?.domain === "light" &&
    [
      "brightness",
      "color_temp",
      "hs",
      "xy",
      "rgb",
      "rgbw",
      "rgbww",
      "white",
    ].some((mode) =>
      (device.attributes?.supported_color_modes || []).includes(mode),
    )
  );
}
function assessLightingContext({
  snapshot,
  spaceId,
  entityId,
  memberId,
  memories = [],
  memoryAvailable = true,
  useMyPreference = false,
  resolveSpace = (device) => device.spaceId,
  now = Date.now(),
}) {
  const space = snapshot.spaces?.[spaceId],
    device = snapshot.devices?.[entityId];
  const validLight = Boolean(
    space && isPrimaryLight(device) && resolveSpace(device) === spaceId,
  );
  const memory = selectLightingPreference(memories, memberId, spaceId, now);
  const occupancy = space?.occupancy,
    lux = space?.environment?.illuminance,
    light = validLight ? device.state : null;
  const fresh = (value) =>
    Boolean(
      value &&
        Number.isFinite(value.updatedAt) &&
        value.updatedAt <= now &&
        now - value.updatedAt <= LIGHTING_POLICY.maxAgeMs &&
        (!value.expiresAt || value.expiresAt > now),
    );
  const check = (key, label, status, detail, action) => ({
    key,
    label,
    status,
    detail,
    ...(action ? { action } : {}),
  });
  function evidenceStatus(value, valid = true) {
    if (!value) return "missing";
    if (value.conflicts?.length) return "conflict";
    if (!Number.isFinite(value.updatedAt) || value.updatedAt > now)
      return "invalid-time";
    if (!fresh(value)) return "stale";
    if (!valid) return "unknown";
    return "ready";
  }
  const dimmable = validLight && supportsBrightness(device);
  const occupancyStatus = evidenceStatus(
    occupancy,
    ["occupied", "vacant"].includes(occupancy?.value) &&
      (occupancy.confidence ?? 1) >= 0.65,
  );
  const luxStatus = evidenceStatus(
    lux,
    Number.isFinite(lux?.value) && lux.value >= 0,
  );
  const lightStatus = evidenceStatus(
    light,
    ["on", "off"].includes(light?.value),
  );
  const checks = [
    check(
      "space",
      "家庭空间",
      space ? "ready" : "missing",
      space ? "已选择空间" : "请先选择配置的空间",
      { label: "管理空间", href: "/spaces" },
    ),
    check(
      "light",
      "照明设备",
      !validLight
        ? "missing"
        : device.available === false
          ? "unavailable"
          : "ready",
      !validLight
        ? "需要一个绑定到此空间的灯具"
        : device.available === false
          ? "灯具当前不可用"
          : "灯具已绑定到此空间",
      { label: "检查家庭连接", href: "/#settings/connect" },
    ),
    check(
      "dimming",
      "调光能力",
      dimmable ? "ready" : "missing",
      dimmable ? "灯具已明确报告调光能力" : "个人亮度偏好需要设备明确支持调光",
      { label: "检查设备能力", href: "/#home/devices" },
    ),
    check(
      "occupancy",
      "空间占用",
      occupancyStatus,
      occupancyStatus === "ready"
        ? occupancy.value === "occupied"
          ? "已确认有人"
          : "已确认无人"
        : "需要可靠、无冲突且60秒内更新的占用状态",
      { label: "查看感知状态", href: "/#perception/state" },
    ),
    check(
      "illuminance",
      "环境光照",
      luxStatus,
      luxStatus === "ready"
        ? "当前光照 " + lux.value + " lx"
        : "需要有效且60秒内更新的光照数据",
      { label: "查看感知状态", href: "/#perception/state" },
    ),
    check(
      "light-state",
      "灯具状态",
      lightStatus,
      lightStatus === "ready"
        ? light.value === "on"
          ? "灯具当前已开启"
          : "灯具当前已关闭"
        : "需要有效且60秒内更新的开关状态",
      { label: "查看设备状态", href: "/#home/devices" },
    ),
    check(
      "memory",
      "我的已确认偏好",
      !memoryAvailable ? "unavailable" : memory ? "ready" : "missing",
      !memoryAvailable
        ? "个人记忆暂不可用，本次不会生成个性化动作"
        : memory
          ? "已确认亮度 " + memory.value + "%"
          : "尚无此空间的已确认晚间亮度偏好",
      {
        label: memoryAvailable ? "设置并确认偏好" : "检查记忆状态",
        href: "/preferences?spaceId=" + encodeURIComponent(spaceId || ""),
      },
    ),
    check(
      "identity",
      "本次偏好主体",
      useMyPreference ? "ready" : "missing",
      useMyPreference
        ? "本次观察按当前账号的偏好进行，不代表识别了房间内人员"
        : "请明确选择是否按自己的偏好观察",
    ),
  ];
  const complete = checks
    .filter((c) =>
      ["light", "dimming", "occupancy", "illuminance", "light-state"].includes(
        c.key,
      ),
    )
    .every((c) => c.status === "ready");
  const hour = new Date(now).getHours(),
    inTimeWindow = hour >= 18 && hour < 24;
  const blockers = checks.filter((c) => c.status !== "ready");
  return {
    mode: "observe",
    executionEnabled: false,
    deviceAction: false,
    checkedAt: now,
    checks,
    blockers: blockers.map((c) => c.key),
    ready: !blockers.length,
    summary: blockers.length
      ? "还有 " + blockers.length + " 项需要处理"
      : inTimeWindow
        ? "观察条件已齐备"
        : "条件已齐备，当前不在晚间时间窗",
    complete,
    inTimeWindow,
    memoryAvailable,
    memory: memory
      ? {
          id: memory.id,
          brightness: memory.value,
          updatedAt: memory.updatedAt || null,
        }
      : null,
    values: {
      occupancy: complete ? occupancy.value : "unknown",
      lux: Number.isFinite(lux?.value) ? lux.value : null,
      lightOn:
        light?.value === "on" ? true : light?.value === "off" ? false : null,
      observedAt: complete
        ? Math.min(occupancy.updatedAt, lux.updatedAt, light.updatedAt)
        : 0,
      occupiedSince: occupancy?.since,
    },
    note: "预检通过只表示可进行个性化观察，不代表会开灯，也不会授予设备执行权限。",
  };
}
function isLightingTargetReserved(plans,entityId,unified) {
  return plans.some(plan => (unified || !plan.archived) &&
    plan.entityId === entityId && (plan.reserved || plan.mode === 'execute'));
}
module.exports = {
  isLightingTargetReserved,
  LIGHTING_POLICY,
  isPrimaryLight,
  supportsBrightness,
  selectLightingPreference,
  assessLightingContext,
};
