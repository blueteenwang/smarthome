const test = require('node:test');
const assert = require('node:assert/strict');
const { createPreferenceContinuity } = require('../lib/services/preference-continuity');
const { MemoryStore } = require('../vendor/memory-core/lib/memory-store');
const { Preferences } = require('../vendor/memory-core/lib/preferences');
const member = { id: 'synthetic-user', memberId: 'synthetic-member', role: 'admin' };
const other = { id: 'synthetic-other-user', memberId: 'synthetic-other', role: 'member' };
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }

test('preference continuity is inert and tracks only approved preference mutation boundaries', async () => {
  let calls = 0;
  const service = createPreferenceContinuity({ readConnection: () => ({}), requestMemory: async () => { calls++; return { code: 200, data: { memories: [] } }; }, readEmbedded: () => null });
  assert.equal(calls, 0);
  const before = service.getPreferenceRevision(member), unrelated = service.getPreferenceRevision(other);
  for (const action of ['list', 'history', 'propose', 'propose-once', 'reject']) await service.requestMemory({ user: member, action });
  assert.equal(service.getPreferenceRevision(member), before);
  for (const action of ['set', 'approve', 'rollback', 'withdraw']) {
    const prior = service.getPreferenceRevision(member);
    await service.requestMemory({ user: member, action });
    assert.notEqual(service.getPreferenceRevision(member), prior);
  }
  assert.equal(service.getPreferenceRevision(other), unrelated);
});

test('overlapping remote writes stay fenced until every request settles, including failures', async () => {
  const a = deferred(), b = deferred(); let calls = 0;
  const service = createPreferenceContinuity({ readConnection: () => ({ baseUrl: 'http://memory.invalid', token: 'synthetic-token' }), requestMemory: () => (++calls === 1 ? a.promise : b.promise) });
  const before = service.getPreferenceRevision(member);
  assert.equal(service.readCurrentPreference(member, 'synthetic-memory'), undefined);
  const first = service.requestMemory({ user: member, action: 'withdraw' });
  const second = service.requestMemory({ user: member, action: 'set' });
  assert.equal(service.getPreferenceRevision(member), null);
  assert.equal(service.readCurrentPreference(member, 'synthetic-memory'), null);
  a.resolve({ code: 503, data: {} }); await first;
  assert.equal(service.getPreferenceRevision(member), null);
  b.resolve({ code: 200, data: {} }); await second;
  assert.notEqual(service.getPreferenceRevision(member), before);
  assert.notEqual(service.getPreferenceRevision(member), null);
});

test('throwing writes release pending state without restoring an old revision', async () => {
  const service = createPreferenceContinuity({ readConnection: () => ({}), requestMemory: async () => { throw Error('synthetic write failed'); } });
  const before = service.getPreferenceRevision(member);
  await assert.rejects(service.requestMemory({ user: member, action: 'withdraw' }));
  assert.notEqual(service.getPreferenceRevision(member), null);
  assert.notEqual(service.getPreferenceRevision(member), before);
});

test('changing a memory source or credential invalidates old continuity without exposing either value', () => {
  let connection = {};
  const service = createPreferenceContinuity({ readConnection: () => connection, readEmbedded: () => null });
  const local = service.getPreferenceRevision(member);
  connection = { baseUrl: 'http://memory.invalid', token: 'synthetic-first-token' };
  const remote = service.getPreferenceRevision(member);
  assert.notEqual(remote, local);
  assert.equal(remote.includes(connection.token), false);
  connection.token = 'synthetic-second-token';
  assert.notEqual(service.getPreferenceRevision(member), remote);
});

test('default-store projection reads actual core withdrawal and refuses foreign member data', async t => {
  const store = new MemoryStore(':memory:'), preferences = new Preferences(store);
  t.after(() => store.close());
  const current = preferences.set({ homeId: 'home', memberId: member.memberId, actorId: member.memberId,
    spaceId: 'synthetic-room', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening', value: 40,
    requestId: 'synthetic-continuity-set', expectedMemoryId: null });
  const service = createPreferenceContinuity({ readConnection: () => ({}), readEmbedded: id => store.get(id, { includeInactive: true }) });
  assert.equal(service.readCurrentPreference(member, current.id).status, 'active');
  assert.equal(service.readCurrentPreference(other, current.id), null);
  preferences.withdraw({ homeId: 'home', memberId: member.memberId, actorId: member.memberId, memoryId: current.id });
  assert.equal(service.readCurrentPreference(member, current.id).status, 'forgotten');
});

test('unavailable memory reads fail instead of treating an empty fallback as a preference', async () => {
  const service = createPreferenceContinuity({ requestMemory: async () => ({ code: 503, data: {} }) });
  await assert.rejects(service.readMemories(member), /memory_unavailable/);
});
