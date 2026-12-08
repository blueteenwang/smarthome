/** Spatial identity is short-lived evidence, never an authorization grant. */
function reliableIdentityOccupancy(occupancy, now) {
  return Boolean(
    occupancy && occupancy.value === "occupied" &&
    Number.isFinite(occupancy.updatedAt) && Number.isFinite(occupancy.since) &&
    occupancy.since <= now && occupancy.updatedAt <= now &&
    now - occupancy.updatedAt <= 60000 && !occupancy.conflicts?.length &&
    occupancy.decision?.status !== "conflict" &&
    (occupancy.confidence === undefined ||
      (Number.isFinite(occupancy.confidence) && occupancy.confidence >= 0.7 && occupancy.confidence <= 1)) &&
    (occupancy.expiresAt === undefined || occupancy.expiresAt === null ||
      (Number.isFinite(occupancy.expiresAt) && occupancy.expiresAt > now))
  );
}

class IdentityContext {
  constructor({ now = Date.now, allowed = () => true } = {}) {
    this.now = now;
    this.allowed = allowed;
    this.spaces = new Map();
    this.states = new Map();
    this.sequence = 0;
    this.invalidation = 0;
  }
  state(spaceId, occupancySince) {
    if (!this.states.has(spaceId)) {
      if (this.states.size >= 100) {
        const oldest = this.states.keys().next().value;
        this.states.delete(oldest);
        this.spaces.delete(oldest);
      }
      this.states.set(spaceId, { revision: ++this.sequence, occupancySince, suppressed: new Set() });
    }
    const state = this.states.get(spaceId);
    if (Number.isFinite(occupancySince) && state.occupancySince !== occupancySince) {
      state.occupancySince = occupancySince;
      state.suppressed.clear();
      this.spaces.delete(spaceId);
      state.revision = ++this.sequence;
    }
    return state;
  }
  revision(spaceId) {
    return this.states.get(spaceId)?.revision || 0;
  }
  touch(spaceId) {
    this.state(spaceId).revision = ++this.sequence;
  }
  clear(memberId) {
    this.invalidation++;
    for (const key of new Set([...this.spaces.keys(), ...this.states.keys()])) {
      if (memberId) this.removeMember(key, memberId);
      else this.spaces.delete(key);
      this.touch(key);
    }
  }
  removeMember(spaceId, memberId) {
    const next = [];
    for (const evidence of this.spaces.get(spaceId) || []) {
      if (!evidence.memberIds.includes(memberId)) next.push(evidence);
      else {
        const ids = evidence.memberIds.filter(id => id !== memberId);
        // Removing one person must not erase other people or unknown companions.
        if (ids.length || evidence.ambiguous || evidence.anonymous)
          next.push({ ...evidence, memberIds: ids, ambiguous: true, anonymous: true });
      }
    }
    this.spaces.set(spaceId, next);
  }
  clearSpatialIdentity(spaceId, memberId, occupancySince) {
    this.invalidation++;
    const state = this.state(spaceId, occupancySince);
    this.removeMember(spaceId, memberId);
    state.suppressed.add(memberId);
    this.touch(spaceId);
  }
  confirmMember(spaceId, memberId, occupancySince) {
    this.invalidation++;
    this.spaces.set(spaceId, (this.spaces.get(spaceId) || []).filter(e =>
      e.memberIds.length || e.anonymous || e.ambiguous));
    this.state(spaceId, occupancySince).suppressed.delete(memberId);
    this.touch(spaceId);
  }
  observe({ spaceId, source, memberIds = [], at, ttlMs = 15000,
    verified = false, ambiguous = false, occupancySince }) {
    const now = this.now();
    if (typeof spaceId !== "string" || !spaceId || spaceId.length > 160 ||
      !["manual", "face", "voice"].includes(source) ||
      !Number.isFinite(at) || at > now || now - at > 15000 ||
      !Number.isFinite(occupancySince) || occupancySince > at ||
      !Number.isFinite(ttlMs) || ttlMs <= 0 ||
      !Array.isArray(memberIds) || memberIds.length > 20 ||
      memberIds.some(id => typeof id !== "string" || !id || id.length > 160)) return false;
    const existing = this.states.get(spaceId);
    if (existing && Number.isFinite(existing.occupancySince) &&
      existing.occupancySince > occupancySince) return false;
    const state = this.state(spaceId, occupancySince);
    const current = (this.spaces.get(spaceId) || []).filter(e => e.expiresAt > now);
    const sameSource = e => e.source === source &&
      (source !== "manual" || e.memberIds[0] === memberIds[0]);
    const previous = current.find(sameSource);
    if (source === "manual" && !previous &&
      current.filter(e => e.source === "manual").length >= 20) return false;
    if (previous && previous.at > at) return false;
    let ids = [...new Set(memberIds)].sort();
    if (source !== "manual") ids = ids.filter(id => !state.suppressed.has(id));
    let entry = {
      source, memberIds: ids, at,
      expiresAt: at + Math.max(1000, Math.min(ttlMs, source === "manual" ? 600000 : 20000)),
      verified: verified === true && source !== "voice",
      ambiguous: ambiguous === true || memberIds.length > 1,
      anonymous: memberIds.length === 0,
      occupancySince,
    };
    if (previous && previous.at === at && JSON.stringify(previous.memberIds) !== JSON.stringify(ids)) {
      entry = { ...entry, memberIds: [...new Set([...previous.memberIds, ...ids])].sort(),
        ambiguous: true, anonymous: previous.anonymous || entry.anonymous };
    }
    const next = [...current.filter(e => !sameSource(e)), entry]
      .sort((a, b) => a.source.localeCompare(b.source) ||
        a.memberIds.join("|").localeCompare(b.memberIds.join("|")));
    const meaning = rows => JSON.stringify(rows.map(({ at, expiresAt, ...value }) => value));
    if (current.length !== (this.spaces.get(spaceId) || []).length ||
      meaning(next) !== meaning(this.spaces.get(spaceId) || [])) this.touch(spaceId);
    this.spaces.set(spaceId, next);
    return true;
  }
  resolve(spaceId, occupancy) {
    const now = this.now();
    if (!reliableIdentityOccupancy(occupancy, now)) {
      if (this.spaces.get(spaceId)?.length) {
        this.spaces.delete(spaceId);
        this.touch(spaceId);
      }
      return { status: "unknown", identityKind: "unknown", memberId: null,
        revision: this.revision(spaceId), reason: "没有新鲜可靠的有人证据" };
    }
    this.state(spaceId, occupancy.since);
    const previous = this.spaces.get(spaceId) || [];
    const evidence = previous.filter(e => e.expiresAt > now && e.at <= now &&
      e.occupancySince === occupancy.since).map(e => {
        const ids = e.memberIds.filter(id => this.allowed(id, e.source));
        return ids.length === e.memberIds.length ? e :
          { ...e, memberIds: ids, anonymous: true, verified: false };
      });
    if (JSON.stringify(previous) !== JSON.stringify(evidence)) this.touch(spaceId);
    this.spaces.set(spaceId, evidence);
    const base = { memberId: null, revision: this.revision(spaceId) };
    const ids = [...new Set(evidence.flatMap(e => e.memberIds))];
    if (ids.length > 1 || evidence.some(e => e.ambiguous) ||
      (ids.length && evidence.some(e => e.anonymous)))
      return { ...base, status: "ambiguous", identityKind: "unknown",
        reason: "多人或身份信号冲突，未使用个人偏好" };
    if (ids.length !== 1)
      return { ...base, status: "unknown", identityKind: "anonymous",
        reason: "有人，但尚未确认身份" };
    if (!evidence.some(e => e.source !== "voice" && e.verified && e.memberIds.includes(ids[0])))
      return { ...base, status: "tentative", identityKind: "unknown",
        reason: evidence.some(e => e.source === "face") ? "人脸正在确认，等待连续匹配" :
          "声音仅作辅助，需要更可靠的身份依据" };
    return { ...base, status: "confirmed", identityKind: "member", memberId: ids[0],
      sources: evidence.map(e => e.source),
      expiresAt: Math.min(...evidence.map(e => e.expiresAt)),
      reason: "当前空间使用者已确认；识别不授予设备权限" };
  }
}
module.exports = { IdentityContext, reliableIdentityOccupancy };
