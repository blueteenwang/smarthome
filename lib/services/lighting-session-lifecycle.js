/** Session closure only; this module never evaluates or dispatches device actions. */
function createLightingSessionLifecycle({ openSession, persistSession, runners, states, identity, snapshot, now }) {
  function closeIfReliablyVacant(plan, snap = snapshot()) {
    const active = openSession(plan.id), spaceId = active?.spaceId || plan.spaceId;
    const occupancy = snap.spaces?.[spaceId]?.occupancy;
    if (
      occupancy?.value === "vacant" &&
      (occupancy.confidence ?? 1) >= 0.7 &&
      Number.isFinite(occupancy.since) &&
      (!occupancy.expiresAt || occupancy.expiresAt > now()) &&
      now() - occupancy.updatedAt <= 60000 &&
      occupancy.updatedAt <= now() &&
      now() - occupancy.since >= 60000 &&
      !occupancy.conflicts?.length &&
      occupancy.decision?.status !== "conflict"
    ) {
      if (active) persistSession({ ...active, endedAt: now() });
      runners.get(plan.id)?.controller?.abort();
      runners.delete(plan.id);
      states.set(plan.id, {
        reason: "空间已无人，结束本次照顾",
        identity: identity.resolve(spaceId, occupancy),
      });
      return true;
    }
    return false;
  }
  return { closeIfReliablyVacant };
}
module.exports = { createLightingSessionLifecycle };
