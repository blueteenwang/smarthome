/** Conservative occupancy policy. Motion is an impulse, presence is a level. */
const PRESENCE_POLICY = Object.freeze({
  motionFreshMs: 30000,
  motionHoldMs: 90000,
  absenceDelayMs: 30000,
  receiptTtlMs: 90000,
  heldMotionConfidence: 0.65,
});

const SCOPE_LIMIT = 32;
const scopedText = value => typeof value === 'string' && value.length > 0 && value.length <= 160 && !/[\u0000-\u001f]/.test(value);
function scopePolicy(item) {
  if (!Object.hasOwn(item, 'spatialScope')) return { legacy: true, positive: true, negative: true, code: 'legacy-unscoped' };
  const scope = item.spatialScope;
  const valid = scope && typeof scope === 'object' && !Array.isArray(scope) && scope.version === 1 &&
    ['local', 'room', 'unknown'].includes(scope.kind) &&
    ['embedded-controller', 'presence', 'motion', 'camera', 'unknown'].includes(scope.sensorClass) &&
    ['explicit', 'inferred', 'unplaced'].includes(scope.placementProvenance) &&
    typeof scope.canSupportRoomPositive === 'boolean' && typeof scope.wholeRoomNegative === 'boolean' &&
    scope.canLocatePerson === false && scope.canInferCount === false &&
    (scope.roomId === undefined || scopedText(scope.roomId)) && (scope.spaceId === undefined || scopedText(scope.spaceId));
  if (!valid) return { positive: false, negative: false, code: 'invalid-spatial-scope' };
  const negative = scope.kind === 'room' && scopedText(scope.roomId) && scope.placementProvenance === 'explicit' &&
    ['presence', 'camera'].includes(scope.sensorClass) && scope.wholeRoomNegative === true && scope.coverageVerified === true &&
    scopedText(scope.geometrySignature) && scope.position?.frame === 'room-local' &&
    ['x', 'y', 'z', 'rotation'].every(key => Number.isFinite(scope.position[key])) && scope.position.y >= 0;
  return { positive: scope.canSupportRoomPositive, negative: Boolean(negative),
    code: scope.kind === 'local' ? 'local-nearfield-only' : !scope.canSupportRoomPositive ? 'room-binding-unverified' : 'whole-room-coverage-unverified' };
}
function scopeStamp(scope) {
  if (scope === undefined) return 'legacy-unscoped';
  if (!scope || typeof scope !== 'object') return 'invalid';
  const keys = ['version','kind','roomId','spaceId','sensorClass','placementProvenance','canSupportRoomPositive','wholeRoomNegative','coverageVerified','geometrySignature','spatialSignature','position'];
  return JSON.stringify(keys.map(key => scope[key] ?? null));
}
function scopeReason(code, negative) {
  if (code === 'local-nearfield-only') return negative ? '附近未检测到存在，不能据此判断整个空间无人' : '该来源仅提供附近区域信息';
  if (code === 'invalid-spatial-scope' || code === 'room-binding-unverified') return '空间归属或覆盖范围尚未确认，不参与空间占用判断';
  return '附近未检测到存在；尚未验证覆盖整个空间，不能据此判断整个空间无人';
}
function scopedEvidence(item, now) {
  const effective = effectiveEvidence(item, now);
  if (!effective) return null;
  const policy = scopePolicy(item), negative = item.signalKind === 'presence' && item.active === false || effective.value === 'vacant';
  const suppressed = negative && !policy.negative || effective.value === 'occupied' && !policy.positive;
  const pendingUntil = item.signalKind === 'presence' && item.active === false && Number.isFinite(item.lastPresenceAt)
    ? Math.min(item.absenceSince + PRESENCE_POLICY.absenceDelayMs, item.lastPresenceAt + PRESENCE_POLICY.receiptTtlMs) : 0;
  // A recent positive may support a bounded transition, never a new positive or room-negative vote.
  const pending = negative && policy.positive && now < pendingUntil;
  return suppressed ? { ...effective, value: 'unknown', phase: pending ? 'absence-pending' : 'scope-limited', expiresAt: pending ? pendingUntil : item.expiresAt,
    scopeSuppressed: true, suppressedValue: negative ? 'vacant' : 'occupied', scopeReasonCode: policy.code,
    scopeReason: scopeReason(policy.code, negative) } : { ...effective, scopePolicy: policy.legacy ? 'legacy-unscoped' : 'scoped' };
}

function evidenceFor(event, previous) {
  const payload = event.payload;
  const kind = payload.signalKind;
  const base = {
    eventId: event.id, adapter: event.source.adapter, sourceId: event.source.sourceId,
    sourceLabel: payload.sourceLabel || (event.source.adapter === 'camera' ? '摄像头' : '人体传感器'),
    value: payload.active ? 'occupied' : 'vacant', confidence: event.confidence,
    observedAt: event.occurredAt,
    targetKind: event.source.adapter === 'camera' && ['person', 'cat', 'dog'].includes(payload.targetKind)
      ? payload.targetKind : 'unknown-object',
    expiresAt: event.occurredAt + (payload.ttlMs || PRESENCE_POLICY.receiptTtlMs),
    ...(payload.physicalSource ? { physicalSource: payload.physicalSource } : {}),
    ...(Object.hasOwn(payload, 'spatialScope') ? { spatialScope: structuredClone(payload.spatialScope) } : {}),
  };
  if (!['motion', 'presence'].includes(kind)) return base;
  base.signalKind = kind;
  base.active = payload.active === true;
  if (kind === 'presence') {
    base.observedAt = event.receivedAt;
    base.expiresAt = event.receivedAt + PRESENCE_POLICY.receiptTtlMs;
    const sameScope = scopeStamp(previous?.spatialScope) === scopeStamp(payload.spatialScope);
    if (base.active) base.lastPresenceAt = event.receivedAt;
    else if (sameScope && previous?.signalKind === kind && previous.expiresAt > event.receivedAt &&
      Number.isFinite(previous.lastPresenceAt) && previous.lastPresenceAt + PRESENCE_POLICY.receiptTtlMs > event.receivedAt)
      base.lastPresenceAt = previous.lastPresenceAt;
    if (!base.active) base.absenceSince = previous?.signalKind === kind && previous.active === false &&
      previous.expiresAt > event.receivedAt && scopeStamp(previous.spatialScope) === scopeStamp(payload.spatialScope)
      ? previous.absenceSince : event.receivedAt;
    return base;
  }
  const signalAt = Number.isFinite(payload.signalAt) ? payload.signalAt : event.receivedAt;
  // Keep the watermark after expiry: a repeated REST ON must not become a new impulse.
  const validSignal = signalAt > 0 && signalAt <= event.receivedAt;
  const sameScope = scopeStamp(previous?.spatialScope) === scopeStamp(payload.spatialScope);
  const previousSignal = previous?.signalKind === kind ? previous.signalAt : previous?.observedAt;
  const watermark = Number.isFinite(previousSignal) && previousSignal <= event.receivedAt ? previousSignal : 0;
  const newImpulse = validSignal && base.active && (!previous || signalAt > watermark);
  base.signalAt = Math.max(watermark, signalAt > 0 ? signalAt : 0);
  // A placement/coverage change invalidates the old impulse, but not its
  // watermark: a cached ON cannot be relabelled as motion in the new scope.
  base.lastMotionAt = newImpulse ? signalAt : sameScope && previous?.signalKind === kind ? previous.lastMotionAt : undefined;
  base.observedAt = base.lastMotionAt || event.receivedAt;
  base.expiresAt = Number.isFinite(base.lastMotionAt)
    ? base.lastMotionAt + PRESENCE_POLICY.motionHoldMs : event.receivedAt;
  return base;
}

function updateOccupancyEvidence(space, event) {
  // Reject future observations at ingress rather than letting them become
  // scheduled occupancy when the clock catches up. Do not renew older facts.
  if (!Number.isFinite(event?.occurredAt) || !Number.isFinite(event?.receivedAt) ||
    event.occurredAt <= 0 || event.receivedAt <= 0 || event.occurredAt > event.receivedAt) return;
  space.occupancyEvidence ||= {};
  const key = `${event.source.adapter}:${event.source.sourceId}`;
  let previous = space.occupancyEvidence[key];
  if (event.payload.physicalSource) {
    for (const [otherKey, item] of Object.entries(space.occupancyEvidence)) {
      if (item.adapter === event.source.adapter &&
        (item.physicalSource === event.payload.physicalSource ||
          (!item.physicalSource && String(item.sourceId || '').replace(
            /_(?:occupancy_status|no_one_duration|has_someone_duration)_p_.+$/i, '') === event.payload.physicalSource))) {
        previous ||= item;
        delete space.occupancyEvidence[otherKey];
      }
    }
  }
  space.occupancyEvidence[key] = evidenceFor(event, previous);
}

function effectiveEvidence(item, now) {
  if (!Number.isFinite(now) || !Number.isFinite(item.observedAt) || item.observedAt > now ||
    (item.expiresAt && item.expiresAt <= now)) return null;
  if (item.signalKind === 'motion') {
    if (!Number.isFinite(item.lastMotionAt) || item.lastMotionAt > now) return null;
    const freshUntil = item.lastMotionAt + PRESENCE_POLICY.motionFreshMs;
    const fresh = item.active && now < freshUntil;
    return { ...item, value: 'occupied', phase: fresh ? 'motion-active' : 'motion-held',
      confidence: fresh ? item.confidence : Math.min(item.confidence, PRESENCE_POLICY.heldMotionConfidence),
      expiresAt: fresh ? Math.min(freshUntil, item.expiresAt) : item.expiresAt };
  }
  if (item.signalKind === 'presence' && !item.active) {
    const until = item.absenceSince + PRESENCE_POLICY.absenceDelayMs;
    const pending = !Number.isFinite(until) || now < until;
    return { ...item, value: pending ? 'unknown' : 'vacant',
      phase: pending ? 'absence-pending' : 'vacant',
      expiresAt: pending ? Math.min(until, item.expiresAt) : item.expiresAt };
  }
  return { ...item, phase: item.value === 'occupied' ? 'presence' : 'vacant' };
}

function fuseSpaceOccupancy(space, now = Date.now()) {
  const evidence = Object.values(space.occupancyEvidence || {})
    .map(item => scopedEvidence(item, now)).filter(Boolean);
  const suppressed = evidence.filter(item => item.scopeSuppressed);
  const contributing = evidence.filter(item => !item.scopeSuppressed);
  const positive = contributing.filter(item => item.value === 'occupied').sort((a, b) => b.confidence - a.confidence);
  const negative = contributing.filter(item => item.value === 'vacant').sort((a, b) => b.confidence - a.confidence);
  const positiveStrength = positive[0]?.confidence || 0;
  const negativeStrength = negative[0]?.confidence || 0;
  let value = 'unknown', confidence = 0, phase = 'unknown', chosen;
  let status = evidence.length ? 'insufficient' : 'expired';
  let reason = evidence.length ? '现有证据不足以确认空间是否被占用' : '空间证据已经过期';
  if (positiveStrength >= 0.65 && (negativeStrength < 0.5 || positiveStrength - negativeStrength >= 0.2)) {
    value = 'occupied'; confidence = positiveStrength; chosen = positive[0];
    status = 'confirmed'; phase = chosen.phase;
    reason = phase === 'motion-held' ? '最近检测到活动，暂时保留占用判断；无法确认是人、宠物或设备'
      : phase === 'motion-active' ? '检测到活动，无法确认是人、宠物或设备'
      : '检测到持续存在，无法确认是人、宠物或设备';
  } else if (negativeStrength >= 0.7 && positiveStrength < 0.5) {
    value = 'vacant'; confidence = negativeStrength; chosen = negative[0];
    status = 'confirmed'; phase = 'vacant';
    reason = `${chosen.sourceLabel || '存在传感器'}持续未检测到存在`;
  } else if (positiveStrength >= 0.5 && negativeStrength >= 0.5) {
    status = 'conflict'; phase = 'conflict';
    reason = '存在与不存在的证据发生冲突，暂不形成确定判断';
  } else if (evidence.some(item => item.phase === 'absence-pending')) {
    phase = 'absence-pending';
    reason = '暂未检测到存在，等待持续离开确认';
  } else if (suppressed.length) {
    reason = suppressed.some(item => item.suppressedValue === 'vacant') ? '附近未检测到存在；覆盖范围不足以确认整个空间无人' : '空间归属尚未确认，现有证据不足以判断空间占用';
  }
  const personEvidence = positive.find(item => item.adapter === 'camera' && item.targetKind === 'person' && item.confidence >= 0.65);
  const petEvidence = positive.find(item => item.adapter === 'camera' && ['cat','dog'].includes(item.targetKind) && item.confidence >= 0.65);
  const peopleConfirmed = value === 'occupied' && Boolean(personEvidence);
  const targetKind = peopleConfirmed ? 'person' : value === 'occupied' && petEvidence ? petEvidence.targetKind : 'unknown-object';
  if (value === 'occupied' && status === 'confirmed') {
    if (peopleConfirmed) reason = '摄像头检测到人；不代表已识别成员身份';
    else if (petEvidence) { status = 'presence_only'; reason = `摄像头检测到${petEvidence.targetKind === 'cat' ? '猫' : '狗'}；不代表空间有人`; }
    else status = positive.every(item => item.signalKind === 'motion') ? 'activity_only' : 'presence_only';
  }
  const previous = space.occupancy;
  const freshestAt = Math.max(0, ...evidence.map(item => item.observedAt || 0));
  const pendingExpiry = evidence.filter(item => item.phase === 'absence-pending').map(item => item.expiresAt);
  const expiresAt = chosen?.expiresAt || (phase === 'absence-pending' && pendingExpiry.length ? Math.min(...pendingExpiry) : null) || (evidence.length ? Math.min(...evidence.map(item => item.expiresAt || now)) : null);
  space.occupancy = {
    value, kind: 'inference', confidence, phase, peopleConfirmed, targetKind,
    since: previous?.value === value ? previous.since : now,
    updatedAt: chosen?.observedAt || freshestAt,
    ...(expiresAt ? { expiresAt } : {}),
    sources: evidence.map(item => ({ eventId: item.eventId, adapter: item.adapter,
      sourceId: item.sourceId, weight: item.confidence, ...(item.scopeSuppressed ? { contributing: false, scopeReason: item.scopeReason } : {}),
      ...(item.spatialScope ? { spatialScope: structuredClone(item.spatialScope) } : {}) })),
    decision: { status, phase, reason, peopleConfirmed, targetKind, positiveEvidence: positive.length,
      negativeEvidence: negative.length, evidenceCount: evidence.length, freshestAt: freshestAt || null,
      scopeSuppressedEvidence: suppressed.slice(0, SCOPE_LIMIT).map(item => ({ eventId: item.eventId, adapter: item.adapter, sourceId: item.sourceId,
        sourceLabel: String(item.sourceLabel || '传感器').slice(0, 80), value: item.suppressedValue, reasonCode: item.scopeReasonCode, reason: item.scopeReason,
        ...(item.spatialScope ? { spatialScope: structuredClone(item.spatialScope) } : {}) })),
      contributingEvidence: contributing.slice(0, SCOPE_LIMIT).map(item => ({ eventId: item.eventId, adapter: item.adapter, sourceId: item.sourceId,
        sourceLabel: String(item.sourceLabel || '传感器').slice(0, 80), value: item.value, ...(item.spatialScope ? { spatialScope: structuredClone(item.spatialScope) } : {}) })),
      scopeSummary: { policy: 'verified-whole-room-negative', contributing: contributing.length, suppressed: suppressed.length,
        legacyUnscoped: contributing.filter(item => item.scopePolicy === 'legacy-unscoped').length,
        nearbyAbsence: suppressed.some(item => item.suppressedValue === 'vacant'),
        canLocatePerson: false, canInferCount: false } },
  };
  return space.occupancy;
}

module.exports = { PRESENCE_POLICY, updateOccupancyEvidence, fuseSpaceOccupancy };
