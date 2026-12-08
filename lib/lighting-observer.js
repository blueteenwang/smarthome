const { initialLightingSession, lightingTransition } = require("./lighting-session");
const { saveLightingPreview } = require("./lighting-preview");
const {
  LIGHTING_POLICY,
  assessLightingContext,
} = require("./lighting-context");
class LightingObserver {
  constructor({
    readMemories,
    automationRuntime,
    resolveSpace = (device) => device.spaceId,
    now = Date.now,
  }) {
    this.readMemories = readMemories;
    this.resolveSpace = resolveSpace;
    this.now = now;
    this.automationRuntime = automationRuntime;
  }
  async inspect({
    snapshot,
    user,
    spaceId,
    entityId,
    useMyPreference = false,
  }) {
    if (!user?.memberId || user.role !== "admin")
      throw Error("admin_member_required");
    let memories = [],
      memoryAvailable = true;
    try {
      memories = await this.readMemories(user);
      if (!Array.isArray(memories)) throw Error("invalid_memory_response");
    } catch {
      memoryAvailable = false;
      memories = [];
    }
    return assessLightingContext({
      snapshot,
      user,
      spaceId,
      entityId,
      memberId: user.memberId,
      memories,
      memoryAvailable,
      useMyPreference: useMyPreference === true,
      resolveSpace: this.resolveSpace,
      now: this.now(),
    });
  }
  async observe(input) {
    const { snapshot, user, spaceId, entityId } = input;
    if (!user?.memberId || user.role !== "admin")
      throw Error("admin_member_required");
    const device = snapshot.devices?.[entityId];
    if (
      !snapshot.spaces?.[spaceId] ||
      !device ||
      device.domain !== "light" ||
      this.resolveSpace(device) !== spaceId
    )
      throw Error("invalid_space_or_light");
    const readiness = await this.inspect(input),
      at = this.now(),
      { values, memory, complete, inTimeWindow } = readiness;
    const confirmed = input.useMyPreference === true;
    const stabilityReached =
      Number.isFinite(values.occupiedSince) &&
      at - values.occupiedSince >= LIGHTING_POLICY.enterDelayMs;
    const event = {
      type: "observation",
      at,
      id: JSON.stringify([
        snapshot.revision,
        user.memberId,
        memory?.id || null,
        complete,
        inTimeWindow,
        stabilityReached,
        confirmed,
        readiness.memoryAvailable,
      ]),
      observedAt: values.observedAt,
      occupancy: values.occupancy,
      conflict: !complete,
      occupiedSince: values.occupiedSince,
      vacantSince: values.occupiedSince,
      lux: values.lux ?? NaN,
      lightOn: values.lightOn,
      memberId: confirmed ? user.memberId : null,
      inTimeWindow,
      preference:
        confirmed && readiness.memoryAvailable && memory
          ? {
              id: memory.id,
              memberId: user.memberId,
              approved: true,
              brightness: memory.brightness,
            }
          : null,
    };
    // A manual request is a one-shot proposal, never an occupancy session.
    const result = lightingTransition(initialLightingSession(), event, LIGHTING_POLICY);
    const observation = {
      mode: "observe",
      kind: "preview",
      source: "manual-preview",
      learningEligible: false,
      deviceAction: false,
      reason: result.reason,
      effects: result.effects,
      phase: "idle",
      readiness,
      evidence: {
        revision: snapshot.revision,
        complete,
        occupancy: event.occupancy,
        lux: values.lux,
        lightOn: event.lightOn,
        inTimeWindow,
        memoryId: confirmed ? memory?.id || null : null,
      },
      identity: confirmed ? "explicit-current-account" : "unconfirmed",
      note: "本次偏好主体由你明确选择，不代表自动识别了空间内人员。",
    };
    return saveLightingPreview({
      automationRuntime: this.automationRuntime,
      memberId: user.memberId, spaceId, entityId, observation,
      // Include the assessed outcome so stale evidence or elapsed stability
      // cannot reuse a formerly ready preview on an unchanged snapshot.
      evidenceKey: [snapshot.revision, event.id, event.observedAt,
        event.occupancy, event.occupiedSince, event.lux, event.lightOn,
        event.preference, readiness.memory, result.reason, readiness.checks.map(c => [c.key, c.status])],
    });
  }
}
module.exports = { LightingObserver };
