const path = require("node:path");
const { IdentityContext, reliableIdentityOccupancy } = require("../identity-context");
const { createLocalBiometrics } = require("./local-biometrics");

/** Owns member consent, local features and ephemeral identity evidence. */
function createMemberIdentity({
  dataDir,
  getUsers,
  snapshot,
  getFrame,
  profiles,
  saveProfiles,
  storageHealthy,
  biometrics,
  now = Date.now,
  isPerceptionEnabled = () => true,
  recordIdentityObservation = () => {},
}) {
  let running = false,
    generation = 0;
  const enrollment = new Set();
  const bio =
    biometrics ||
    createLocalBiometrics({
      dataDir,
      modelDir:
        process.env.HOMESENSE_IDENTITY_MODELS ||
        path.join(dataDir, "identity-models"),
      python:
        process.env.HOMESENSE_IDENTITY_PYTHON ||
        path.join(
          dataDir,
          "identity-env",
          ...(process.platform === "win32"
            ? ["Scripts", "python.exe"]
            : ["bin", "python"]),
        ),
    });
  const activeUser = (id) =>
    getUsers().find(
      (u) =>
        (u.memberId || u.id) === id &&
        !u.disabled &&
        ["admin", "member"].includes(u.role),
    );
  const identity = new IdentityContext({
    now,
    allowed: (id, source) =>
      Boolean(
        activeUser(id) &&
          (source === "manual" || profiles()[id]?.[source]?.enabled),
      ),
  });
  function owner(user) {
    if (
      !user?.memberId ||
      !["admin", "member"].includes(user.role) ||
      !activeUser(user.memberId)
    )
      throw Error("请使用有效成员账号");
    return user.memberId;
  }
  function profile(user) {
    const memberId = owner(user),
      current = profiles()[memberId] || {};
    return {
      memberId,
      displayName:
        current.displayName || activeUser(memberId)?.username || "家庭成员",
      localOnly: true,
      features: Object.fromEntries(
        ["face", "voice"].map((kind) => [
          kind,
          {
            enabled: Boolean(current[kind]?.enabled),
            samples: bio.count(memberId, kind),
            consentedAt: current[kind]?.consentedAt || null,
          },
        ]),
      ),
      providers: bio.status(),
      storageError: !storageHealthy(),
    };
  }
  function rename(user, displayName) {
    const memberId = owner(user);
    if (
      typeof displayName !== "string" ||
      !displayName.trim() ||
      displayName.trim().length > 40 ||
      /[\x00-\x1f]/.test(displayName)
    )
      throw Error("请填写1–40字的成员称呼");
    const next = structuredClone(profiles());
    next[memberId] ||= {};
    next[memberId].displayName = displayName.trim();
    saveProfiles(next);
    return profile(user);
  }
  function members(user) {
    owner(user);
    if (user.role !== "admin") throw Error("仅管理员可查看家庭成员登记状态");
    return {
      members: getUsers().map((u) => {
        const id = u.memberId || u.id,
          p = profiles()[id] || {};
        return {
          memberId: id,
          displayName: p.displayName || u.username,
          faceEnabled: !!p.face?.enabled,
          faceSamples: bio.count(id, "face"),
          voiceSamples: bio.count(id, "voice"),
          voiceEnabled: !!p.voice?.enabled,
        };
      }),
    };
  }
  function context(user) {
    owner(user);
    if (user.role !== "admin") throw Error("仅管理员可查看家庭身份状态");
    return {
      spaces: Object.values(snapshot().spaces || {}).map((space) => {
        const result = identity.resolve(space.id, space.occupancy);
        return {
          spaceId: space.id,
          spaceName: space.name || space.id,
          ...result,
          ...(result.memberId
            ? {
                memberName:
                  profiles()[result.memberId]?.displayName ||
                  activeUser(result.memberId)?.username ||
                  "家庭成员",
              }
            : {}),
        };
      }),
    };
  }
  async function enroll(user, { kind, consent, bytes, assertAuthorized=()=>{} }) {
    assertAuthorized();
    const memberId = owner(user),
      key = memberId + ":" + kind;
    if (!["face", "voice"].includes(kind) || consent !== true)
      throw Error("请明确同意仅在本机登记本人样本");
    if (enrollment.has(key)) throw Error("样本正在保存");
    enrollment.add(key);
    try {
      const result = await bio.enroll(memberId, kind, bytes, {assertAuthorized});
      try {
        assertAuthorized();
        owner(user);
        const next = structuredClone(profiles());
        next[memberId] ||= {};
        next[memberId][kind] = { enabled: true, consentedAt: now() };
        assertAuthorized();
        saveProfiles(next);
      } catch (error) {
        result.rollback?.();
        throw error;
      }
      generation++;
      identity.clear(memberId);
      const { rollback, ...safe } = result;
      return safe;
    } finally {
      enrollment.delete(key);
    }
  }
  function disableIdentity(user, kind, erase = false) {
    const memberId = owner(user);
    if (
      !["face", "voice"].includes(kind) ||
      enrollment.has(memberId + ":" + kind)
    )
      throw Error("请等待登记完成或选择有效类型");
    const next = structuredClone(profiles());
    next[memberId] ||= {};
    next[memberId][kind] = { enabled: false };
    saveProfiles(next);
    generation++;
    identity.clear(memberId);
    if (erase) bio.clear(memberId, kind);
    return profile(user);
  }
  function confirm(user, spaceId) {
    const memberId = owner(user),
      s = snapshot().spaces?.[spaceId],
      o = s?.occupancy;
    if (!reliableIdentityOccupancy(o, now()))
      throw Error("该空间没有新鲜可靠的有人证据");
    recordIdentityObservation({spaceId,memberId,method:'manual',at:now(),occupancySince:o.since,ttlMs:600000});
    generation++;
    identity.confirmMember(spaceId, memberId, o.since);
    identity.observe({
      spaceId,
      source: "manual",
      memberIds: [memberId],
      at: now(),
      ttlMs: 600000,
      verified: true,
      occupancySince: o.since,
    });
    return identity.resolve(spaceId, o);
  }
  function selfContext(user, spaceId) {
    const memberId = owner(user);
    const space = typeof spaceId === "string" && snapshot().spaces?.[spaceId];
    if (!space || space.id !== spaceId) throw Error("请选择有效空间");
    const result = identity.resolve(spaceId, space.occupancy);
    return {
      status: result.status,
      isCurrentUser: result.status === "confirmed" && result.memberId === memberId,
      expiresAt: result.expiresAt || null,
      reason: result.reason,
      identityKind: result.identityKind,
      revision: result.revision,
    };
  }
  function clearSpatialIdentity(user, spaceId) {
    const memberId = owner(user);
    const space = typeof spaceId === "string" && snapshot().spaces?.[spaceId];
    if (!space || space.id !== spaceId || !Number.isFinite(space.occupancy?.since))
      throw Error("请选择有效空间");
    recordIdentityObservation({spaceId,memberId,method:'manual',at:now(),occupancySince:space.occupancy.since,retracted:true});
    generation++;
    identity.clearSpatialIdentity(spaceId, memberId, space.occupancy.since);
    return identity.resolve(spaceId, space.occupancy);
  }
  async function recognize(kind, bytes, spaceId, frameAt = now(), sourceToken) {
    if (!running || isPerceptionEnabled() !== true || !["face", "voice"].includes(kind)) return;
    const startGeneration = generation,
      s = snapshot().spaces?.[spaceId],
      o = s?.occupancy;
    if (
      !reliableIdentityOccupancy(o, now()) ||
      !Number.isFinite(frameAt) ||
      frameAt < o.since ||
      now() - frameAt > 5000 ||
      frameAt > now()
    )
      return;
    const identityInvalidation = identity.invalidation;
    const members = Object.keys(profiles()).filter(
      (id) => activeUser(id) && profiles()[id]?.[kind]?.enabled,
    );
    const result = await bio.recognize(kind, bytes, members, JSON.stringify([spaceId, startGeneration]));
    if (
      !running || isPerceptionEnabled() !== true || startGeneration !== generation ||
      (sourceToken && getFrame()?.sourceToken !== sourceToken) ||
      !result || identity.invalidation !== identityInvalidation ||
      !reliableIdentityOccupancy(snapshot().spaces?.[spaceId]?.occupancy, now()) ||
      snapshot().spaces?.[spaceId]?.occupancy?.since !== o.since ||
      now() - frameAt > 15000
    )
      return;
    const accepted = identity.observe({
      spaceId,
      source: kind,
      memberIds: result.memberIds,
      verified: result.verified,
      ambiguous: result.ambiguous,
      at: frameAt,
      occupancySince: o.since,
    });
    const confirmed = identity.resolve(spaceId, o);
    if (accepted === true && kind === 'face' && result.verified === true && result.ambiguous !== true &&
        result.memberIds?.length === 1 && result.memberIds[0] === confirmed.memberId &&
        confirmed.status === 'confirmed' && confirmed.memberId &&
        profiles()[confirmed.memberId]?.face?.enabled === true &&
        profiles()[confirmed.memberId]?.face?.consentedAt > 0)
      recordIdentityObservation({spaceId,memberId:confirmed.memberId,method:'face',at:frameAt,occupancySince:o.since,ttlMs:20000});
  }
  // Camera labels are transient display hints, never identity/control evidence.
  const cameraCandidates = new Map();
  async function recognizeCameraTarget(bytes, { scopeKey, frameAt, assertCurrent, signal } = {}) {
    const current = () => { try { return !signal?.aborted && assertCurrent?.() === true; } catch { return false; } };
    const fresh = () => Number.isFinite(frameAt) && frameAt <= now() && now() - frameAt < 5000;
    if (!running || !current() || !fresh() || typeof scopeKey !== "string" || !scopeKey || scopeKey.length > 160 || !Buffer.isBuffer(bytes) || bytes.length < 1000 || bytes.length > 8 * 1024 * 1024) return null;
    const startGeneration = generation;
    const permitted = id => {
      const face = profiles()[id]?.face;
      return Boolean(activeUser(id) && face?.enabled === true && Number.isFinite(face.consentedAt) && face.consentedAt > 0 && face.consentedAt <= now() && bio.count(id, "face") > 0);
    };
    const members = Object.keys(profiles()).filter(permitted).sort();
    const fence = () => JSON.stringify(members.map(id => [id, activeUser(id)?.id, activeUser(id)?.role, profiles()[id]?.face]));
    if (!members.length) { cameraCandidates.delete(scopeKey); return null; }
    const consentFence = fence(), key = JSON.stringify(["camera-label", scopeKey, startGeneration, consentFence]);
    let result;
    try { result = await bio.recognize("face", bytes, members, key); } catch { cameraCandidates.delete(scopeKey); return null; }
    if (!running || generation !== startGeneration || !current() || !fresh() || fence() !== consentFence || JSON.stringify(Object.keys(profiles()).filter(permitted).sort()) !== JSON.stringify(members) || members.some(id => !permitted(id))) { cameraCandidates.delete(scopeKey); return null; }
    if (!result || result.ambiguous || !Array.isArray(result.memberIds) || result.memberIds.length !== 1 || !members.includes(result.memberIds[0])) { cameraCandidates.delete(scopeKey); return null; }
    const memberId = result.memberIds[0], previous = cameraCandidates.get(scopeKey);
    const stable = previous?.memberId === memberId && previous.key === key && frameAt > previous.frameAt && frameAt - previous.frameAt >= 1500 && frameAt - previous.frameAt < 20000;
    if (!previous || previous.key !== key || previous.memberId !== memberId || frameAt - previous.frameAt >= 1500) cameraCandidates.set(scopeKey, { memberId, frameAt, key });
    if (cameraCandidates.size > 64) cameraCandidates.delete(cameraCandidates.keys().next().value);
    if (!stable || result.verified !== true || !current() || !permitted(memberId)) return null;
    return { memberId, displayName: profiles()[memberId]?.displayName || activeUser(memberId)?.username || "家庭成员", expiresAt: frameAt + 5000, identityRevision: generation, status: "confirmed" };
  }
  function cameraIdentityAvailable() {
    try {
      if (!running || bio.status?.().face === false) return false;
      return Object.keys(profiles()).some(id => { const face=profiles()[id]?.face; return activeUser(id) && face?.enabled === true && Number.isFinite(face.consentedAt) && face.consentedAt > 0 && face.consentedAt <= now() && bio.count(id, "face") > 0; });
    } catch { return false; }
  }
  function isCameraIdentityCurrent(value) {
    try {
      const face = profiles()[value?.memberId]?.face;
      return Boolean(running && value?.identityRevision === generation && Number.isFinite(value.expiresAt) && value.expiresAt > now() && value.expiresAt <= now() + 5000 && activeUser(value.memberId) && face?.enabled === true && Number.isFinite(face.consentedAt) && face.consentedAt > 0 && face.consentedAt <= now() && bio.count(value.memberId, "face") > 0);
    } catch { return false; }
  }
  function resolveHistoryMember(memberId,{method}={}) {
    const member=activeUser(memberId),face=profiles()[memberId]?.face;
    if(!member||method==='face'&&!(face?.enabled===true&&face.consentedAt>0))return null;
    return {name:profiles()[memberId]?.displayName||member.username||'家庭成员',consentGranted:true};
  }
  return {
    resolveHistoryMember,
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
    recognizeCameraTarget,
    isCameraIdentityCurrent,
    cameraIdentityAvailable,
    cameraIdentity: { recognize: recognizeCameraTarget, isCurrent: isCameraIdentityCurrent, available: cameraIdentityAvailable },
    identity,
    activeUser,
    owner,
    invalidatePending() { generation++; },
    invalidateSpatialContext() {
      generation++;
      identity.clear();
    },
    start() {
      running = true;
      generation++;
    },
    stop() {
      running = false;
      generation++;
      identity.clear();
    },
  };
}
module.exports = { createMemberIdentity };
