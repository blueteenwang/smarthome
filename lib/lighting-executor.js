/** Bridges the scenario to HomeSense's existing audited executor. */
function createLightingExecutor({
  entityId,
  getEntity,
  executeServiceSafe,
  authorize,
}) {
  if (typeof entityId !== "string" || !entityId.startsWith("light."))
    throw Error("A bound light is required");
  return async (effect) => {
    const guard = (phase = "check") => {
      effect.evidenceGuard?.({ phase });
      if (effect.signal?.aborted) throw Error("Operation cancelled");
    };
    guard();
    if (effect.signal?.aborted) return { verified: false };
    const on = effect.type === "propose-on";
    if (!on && effect.type !== "propose-off") throw Error("Unsupported effect");
    if (!(await authorize({ entityId, service: on ? "turn_on" : "turn_off" })))
      throw Error("Not authorized");
    guard();
    const entity = await getEntity(entityId);
    guard();
    if (effect.signal?.aborted) return { verified: false };
    if (entity?.entity_id !== entityId || !["on", "off"].includes(entity.state))
      throw Error("Target unavailable");
    // Never override a light that changed between observation and dispatch.
    if (on && entity.state !== "off") return { verified: false };
    if (
      on &&
      (!Number.isFinite(effect.brightness) ||
        effect.brightness < 1 ||
        effect.brightness > 100)
    )
      throw Error("Invalid brightness");
    // Recheck after the asynchronous state lookup.
    if (
      !(await authorize({ entityId, service: on ? "turn_on" : "turn_off" })) ||
      effect.signal?.aborted
    )
      throw Error("Authorization revoked");
    guard();
    const records = await executeServiceSafe(
      {
        domain: "light",
        service: on ? "turn_on" : "turn_off",
        params: on ? { brightness_pct: effect.brightness } : {},
        correlationId: effect.commandId,
        ...(effect.evidenceGuard
          ? { evidenceGuard: () => effect.evidenceGuard({ phase: "dispatch" }) }
          : {}),
      },
      entity,
    );
    guard("after");
    return {
      verified:
        records.length > 0 &&
        records.every((record) => record.ok && record.verified === true),
      records,
    };
  };
}
module.exports = { createLightingExecutor };
