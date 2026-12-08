// A bounded presentation hint from confirmed state differences, never an action.
const DOMAINS = new Set(['light', 'switch', 'cover', 'fan', 'climate', 'media_player', 'vacuum']);
const UNKNOWN = new Set(['unknown', 'unavailable', 'none', '']);
export const CHANGE_HINT_MS = 4000;
const QUIET_MS = 1800;

function signature(device, now) {
  if (!device || !DOMAINS.has(device.entity_id?.split('.')[0]) ||
      device.available === false || device.stateObservation?.status !== 'fresh' ||
      !Number.isFinite(device.stateObservation.confirmedAt) ||
      device.stateObservation.confirmedAt > now || now-device.stateObservation.confirmedAt > 60000 ||
      UNKNOWN.has(String(device.state ?? '').toLowerCase())) return null;
  const a = device.attributes || {}, domain = device.entity_id.split('.')[0];
  // Moving covers animate from HA position in the scene. Do not restart a
  // notification on every position sample, brightness slider tick or metric.
  const extra = domain === 'fan' ? [a.preset_mode] :
    domain === 'climate' ? [a.hvac_action, a.temperature, a.preset_mode] : [];
  return JSON.stringify([device.state, ...extra]);
}

export class DeviceChangeFeedback {
  constructor() { this.previous = new Map(); this.hints = new Map(); this.source = null; this.sequence = 0; this.wasActive = false; }
  reset() { this.previous.clear(); this.hints.clear(); this.wasActive = false; }
  update(catalog, {now = Date.now(), active = true} = {}) {
    const source = catalog?.sourceRevision ?? null;
    if (source !== this.source) { this.previous.clear(); this.hints.clear(); this.source = source; }
    if (!Number.isFinite(now)) { this.previous.clear(); this.hints.clear(); return this.hints; }
    if (!active || !this.wasActive) { this.previous.clear(); this.hints.clear(); }
    this.wasActive = active;
    const ids = new Set();
    for (const device of catalog?.devices || []) {
      const id = device.entity_id; if (typeof id !== 'string') continue;
      ids.add(id);
      const next = signature(device, now), prior = this.previous.get(id);
      if (next === null) { this.previous.delete(id); this.hints.delete(id); continue; }
      if (active && prior && prior.signature !== next && now-prior.changedAt >= QUIET_MS) {
        this.hints.set(id, {token: ++this.sequence, expiresAt: now+CHANGE_HINT_MS});
        this.previous.set(id, {signature: next, changedAt: now});
      } else this.previous.set(id, {signature: next, changedAt: prior?.changedAt ?? -Infinity});
    }
    for (const [id, hint] of this.hints) if (!ids.has(id) || now >= hint.expiresAt) this.hints.delete(id);
    for (const id of this.previous.keys()) if (!ids.has(id)) this.previous.delete(id);
    return this.hints;
  }
}
