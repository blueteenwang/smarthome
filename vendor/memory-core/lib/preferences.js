const { createHash } = require('node:crypto');

// Explicitly approved contextual preferences. Candidates never affect recall.
class Preferences {
  constructor(store) { this.store = store; }
  context(input) {
    const result = {};
    for (const key of ['homeId', 'memberId', 'spaceId', 'scene', 'attribute']) {
      if (typeof input[key] !== 'string' || !input[key].trim() || input[key].trim().length > 120) throw new Error('Required: ' + key);
      result[key] = input[key].trim();
    }
    if (input.timeWindow !== undefined && (typeof input.timeWindow !== 'string' || !input.timeWindow.trim())) throw new Error('Invalid timeWindow');
    result.timeWindow = input.timeWindow === undefined ? 'default' : input.timeWindow.trim();
    return result;
  }
  key(context) { return createHash('sha256').update(JSON.stringify(context)).digest('hex'); }
  items(context, kind) {
    return this.store.recall({ homeId: context.homeId, namespace: 'preferences', subject: this.key(context), scope: 'member', scopeId: context.memberId, kind, limit: 200 });
  }
  // Context and version checks occur under the same write lock as all persistence.
  set(input) {
    const context = this.context(input);
    if (input.value === undefined) throw new Error('value required');
    if (!Object.hasOwn(input, 'expectedMemoryId') || (input.expectedMemoryId !== null && (typeof input.expectedMemoryId !== 'string' || !input.expectedMemoryId))) throw new Error('expectedMemoryId required');
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/.test(input.requestId)) throw new Error('requestId required');
    const canonical = value => {
      if (Array.isArray(value)) return value.map(canonical);
      if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
      return value;
    };
    const serialized = JSON.stringify(input.value);
    if (serialized === undefined) throw new Error('JSON value required');
    const value = JSON.parse(serialized);
    const actorId = input.actorId || 'owner';
    const payloadHash = this.key(canonical({ context, value, expectedMemoryId: input.expectedMemoryId, actorId }));
    const conflict = code => { const error = new Error(code); error.code = code; error.statusCode = 409; throw error; };
    return this.store.transaction(() => {
      const request = this.store.db.prepare('SELECT * FROM preference_requests WHERE home_id=? AND member_id=? AND request_id=?').get(context.homeId, context.memberId, input.requestId);
      if (request) {
        if (request.payload_hash !== payloadHash) conflict('request_conflict');
        return this.store.get(request.memory_id, { includeInactive: true });
      }
      const current = this.items(context, 'preference')[0];
      if ((current?.id || null) !== input.expectedMemoryId) conflict('version_conflict');
      const fields = { homeId: context.homeId, namespace: 'preferences', scope: 'member', scopeId: context.memberId,
        kind: 'preference', subject: this.key(context), predicate: 'preference.approved', value, content: 'Approved preference',
        sourceType: 'user', sourceId: actorId, metadata: { context, approvedBy: actorId, explicit: true, requestId: input.requestId } };
      const actor = { type: 'user', id: actorId };
      const memory = current ? this.store.correct(current.id, fields, actor) : this.store.remember(fields, actor);
      this.store.db.prepare('INSERT INTO preference_requests (home_id,member_id,request_id,payload_hash,memory_id) VALUES (?,?,?,?,?)').run(context.homeId, context.memberId, input.requestId, payloadHash, memory.id);
      return memory;
    });
  }
  conflict(code) {
    throw Object.assign(new Error(code), { code, statusCode: 409 });
  }
  proposeOnce(input) {
    const context = this.context(input);
    if (input.value === undefined) throw new Error('value required');
    if (!Object.hasOwn(input, 'baseMemoryId') || (input.baseMemoryId !== null && (typeof input.baseMemoryId !== 'string' || !input.baseMemoryId))) throw new Error('baseMemoryId required');
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/.test(input.requestId)) throw new Error('requestId required');
    if (!Array.isArray(input.evidence) || !input.evidence.length || input.evidence.some(item => typeof item === 'string' ? !item.trim() : !item || typeof item.runId !== 'string' || !item.runId.trim())) throw new Error('run evidence required');
    const canonical = value => {
      if (Array.isArray(value)) return value.map(canonical);
      if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
      return value;
    };
    const payload = JSON.parse(JSON.stringify({ action: 'propose-once', context, value: input.value, baseMemoryId: input.baseMemoryId, evidence: input.evidence, reason: input.reason || 'verified feedback', actorId: input.actorId || 'owner' }));
    const hash = this.key(canonical(payload));
    return this.store.transaction(() => {
      const request = this.store.db.prepare('SELECT * FROM preference_requests WHERE home_id=? AND member_id=? AND request_id=?').get(context.homeId, context.memberId, input.requestId);
      if (request) {
        if (request.payload_hash !== hash) this.conflict('request_conflict');
        return this.store.get(request.memory_id, { includeInactive: true });
      }
      const current = this.items(context, 'preference')[0];
      if ((current?.id || null) !== input.baseMemoryId) this.conflict('version_conflict');
      const candidate = this.propose({ ...input, value: payload.value, evidence: payload.evidence, reason: payload.reason });
      this.store.db.prepare('INSERT INTO preference_requests (home_id,member_id,request_id,payload_hash,memory_id) VALUES (?,?,?,?,?)').run(context.homeId, context.memberId, input.requestId, hash, candidate.id);
      return candidate;
    });
  }
  propose(input) {
    return this.store.transaction(() => {
      const context = this.context(input);
      if (input.value === undefined) throw new Error('value required');
      return this.store.remember({ homeId: context.homeId, namespace: 'preferences', scope: 'member', scopeId: context.memberId,
        kind: 'fact', subject: this.key(context), predicate: 'preference.candidate', content: 'Pending preference',
        value: input.value, sourceType: 'user', sourceId: input.actorId || 'owner',
        metadata: { context, state: 'pending', baseMemoryId: this.items(context, 'preference')[0]?.id || null, versionProtected: true, ...(input.requestId ? { requestId: input.requestId } : {}), evidence: input.evidence || [], reason: input.reason || 'explicit request' } });
    });
  }
  approve(id, actorId = 'owner', homeId) {
    return this.store.transaction(() => {
      const candidate = this.store.get(id);
      if (!homeId || candidate?.homeId !== homeId || candidate?.predicate !== 'preference.candidate') throw new Error('candidate not found');
      if (!Object.hasOwn(candidate.metadata, 'baseMemoryId')) this.conflict('legacy_candidate_review_required');
      const context = this.context(candidate.metadata.context);
      if (context.homeId !== homeId || context.memberId !== candidate.scopeId || candidate.scope !== 'member' || candidate.subject !== this.key(context)) throw new Error('candidate context mismatch');
      const current = this.items(context, 'preference')[0];
      if ((current?.id || null) !== candidate.metadata.baseMemoryId) this.conflict('version_conflict');
      const input = { homeId, namespace: 'preferences', scope: 'member', scopeId: context.memberId, kind: 'preference',
        subject: this.key(context), predicate: 'preference.approved', value: candidate.value, content: 'Approved preference',
        sourceType: 'user', sourceId: actorId, metadata: { context, candidateId: id, approvedBy: actorId } };
      const approved = current ? this.store.correct(current.id, input, { type: 'user', id: actorId }) : this.store.remember(input, { type: 'user', id: actorId });
      this.store.forget(id, { type: 'user', id: actorId });
      return approved;
    });
  }
  resolve(input) {
    const context = this.context(input);
    const personal = this.items(context, 'preference')[0];
    if (personal) return { memory: personal, fallback: false };
    const family = this.items({ ...context, memberId: 'household' }, 'preference')[0];
    return { memory: family || null, fallback: Boolean(family) };
  }
  outcome(input) {
    const memory = this.store.get(input.memoryId, { includeInactive: true });
    if (!memory || memory.homeId !== input.homeId || memory.predicate !== 'preference.approved') throw new Error('preference not found');
    if (!['suitable', 'unsuitable', 'temporary', 'execution_failed'].includes(input.result)) throw new Error('invalid result');
    if (!input.sessionId) throw new Error('sessionId required');
    return this.store.remember({ homeId: input.homeId, namespace: 'preference-outcomes', kind: 'episode',
      subject: memory.id, content: 'Preference outcome', value: { sessionId: input.sessionId, result: input.result },
      metadata: { memoryId: memory.id }, sourceType: 'user' });
  }
  withdraw(input) {
    return this.store.transaction(() => {
      const missing = () => { throw Object.assign(new Error('preference not found'), { code: 'not_found', statusCode: 404 }); };
      if (typeof input.homeId !== 'string' || !input.homeId || typeof input.memberId !== 'string' || !input.memberId || typeof input.memoryId !== 'string' || !input.memoryId) missing();
      const memory = this.store.get(input.memoryId, { includeInactive: true });
      if (!memory || memory.homeId !== input.homeId || memory.namespace !== 'preferences' || memory.scope !== 'member' ||
          memory.scopeId !== input.memberId || memory.kind !== 'preference' || memory.predicate !== 'preference.approved') missing();
      let context;
      try { context = this.context(memory.metadata.context); } catch { missing(); }
      if (context.homeId !== input.homeId || context.memberId !== input.memberId || memory.subject !== this.key(context)) missing();
      if (memory.status === 'forgotten') return memory;
      if (memory.status !== 'active' || this.items(context, 'preference')[0]?.id !== memory.id) this.conflict('version_conflict');
      this.store.forget(memory.id, { type: 'user', id: input.actorId || input.memberId });
      return this.store.get(memory.id, { includeInactive: true });
    });
  }
  rollback(input) {
    return this.store.transaction(() => {
      const current = this.store.get(input.memoryId);
      if (!current || current.homeId !== input.homeId || current.predicate !== 'preference.approved') throw new Error('preference not found');
      const previous = this.store.get(current.supersedesId || '', { includeInactive: true });
      if (!previous || previous.homeId !== current.homeId || previous.subject !== current.subject || previous.status !== 'superseded') throw new Error('previous version unavailable');
      return this.store.correct(current.id, { value: previous.value, metadata: { ...previous.metadata, restoredFrom: previous.id } }, { type: 'user', id: input.actorId || 'owner' });
    });
  }
}
module.exports = { Preferences };
