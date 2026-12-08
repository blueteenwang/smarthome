const test = require('node:test');
const assert = require('node:assert/strict');
const { MemoryStore } = require('../vendor/memory-core/lib/memory-store');
const { Preferences } = require('../vendor/memory-core/lib/preferences');
const context = { homeId: 'synthetic-home', memberId: 'synthetic-member', spaceId: 'synthetic-space', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' };
function fixture(t) {
  const store = new MemoryStore(':memory:');
  t.after(() => store.close());
  return { store, prefs: new Preferences(store) };
}
function set(prefs, requestId, value, expectedMemoryId = null, overrides = {}) {
  return prefs.set({ ...context, requestId, value, expectedMemoryId, actorId: 'synthetic-owner', ...overrides });
}
test('P3 request replay is scoped to home/member and rejects changed scope or value', t => {
  const { store, prefs } = fixture(t);
  const first = set(prefs, 'request-one', 40);
  assert.equal(set(prefs, 'request-one', 40).id, first.id);
  for (const changed of [{ value: 50 }, { spaceId: 'another-space' }, { actorId: 'another-actor' }]) {
    assert.throws(() => set(prefs, 'request-one', 40, null, changed), { code: 'request_conflict' });
  }
  const member = set(prefs, 'request-one', 50, null, { memberId: 'another-member' });
  const home = set(prefs, 'request-one', 60, null, { homeId: 'another-home' });
  assert.notEqual(member.id, first.id);
  assert.notEqual(home.id, first.id);
  assert.equal(prefs.resolve(context).memory.id, first.id);
  assert.equal(store.history(first.id).length, 1);
});
test('P3 stale versions cannot overwrite a correction or rollback', t => {
  const { store, prefs } = fixture(t);
  const first = set(prefs, 'initial', 40);
  const second = set(prefs, 'edit', 60, first.id);
  assert.throws(() => set(prefs, 'stale', 70, first.id), { code: 'version_conflict' });
  assert.throws(() => set(prefs, 'cross-member', 70, second.id, { memberId: 'another-member' }), { code: 'version_conflict' });
  const restored = prefs.rollback({ homeId: context.homeId, memoryId: second.id, actorId: 'synthetic-owner' });
  assert.equal(restored.value, 40);
  assert.equal(restored.supersedesId, second.id);
  assert.equal(set(prefs, 'edit', 60, first.id).id, second.id);
  assert.equal(prefs.resolve(context).memory.id, restored.id);
  assert.throws(() => set(prefs, 'after-rollback-stale', 80, second.id), { code: 'version_conflict' });
  assert.equal(store.recall({ homeId: context.homeId, namespace: 'preferences', kind: 'preference' }).length, 1);
});
test('P3 audit failure rolls back preference, event, and request receipt together', t => {
  const { store, prefs } = fixture(t);
  const first = set(prefs, 'initial', 40);
  store.db.exec("CREATE TRIGGER synthetic_fail_event BEFORE INSERT ON memory_events BEGIN SELECT RAISE(ABORT, 'synthetic event fault'); END;");
  assert.throws(() => set(prefs, 'retryable', 60, first.id), /synthetic event fault/);
  assert.equal(prefs.resolve(context).memory.id, first.id);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM memories').get().n, 1);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM preference_requests').get().n, 1);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM memory_events').get().n, 1);
  store.db.exec('DROP TRIGGER synthetic_fail_event');
  assert.equal(set(prefs, 'retryable', 60, first.id).value, 60);
});
test('P3 receipt failure restores the old active preference and supports same-request retry', t => {
  const { store, prefs } = fixture(t);
  const first = set(prefs, 'initial', 40);
  store.db.exec("CREATE TRIGGER synthetic_fail_receipt BEFORE INSERT ON preference_requests BEGIN SELECT RAISE(ABORT, 'synthetic receipt fault'); END;");
  assert.throws(() => set(prefs, 'retryable', 60, first.id), /synthetic receipt fault/);
  assert.equal(prefs.resolve(context).memory.id, first.id);
  assert.equal(store.history(first.id).length, 1);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM memories').get().n, 1);
  store.db.exec('DROP TRIGGER synthetic_fail_receipt');
  const second = set(prefs, 'retryable', 60, first.id);
  assert.equal(second.supersedesId, first.id);
});
test('P3 context bounds reject IDs that persistence would truncate', t => {
  const { store, prefs } = fixture(t);
  for (const key of ['homeId', 'memberId', 'spaceId', 'scene', 'attribute']) {
    assert.throws(() => set(prefs, 'bounded-context', 40, null, { [key]: 'x'.repeat(121) }));
  }
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM memories').get().n, 0);
});
test('P3 remote set uses session identity and never falls back to candidate approval', async () => {
  const { personalMemory } = require('../lib/personal-memory');
  const input = { ...context, requestId: 'synthetic-request', value: 40, expectedMemoryId: null,
    memberId: 'impersonated-member', homeId: 'impersonated-home', candidateId: 'unrelated-candidate' };
  for (const status of [200, 409, 404, 500]) {
    const calls = [];
    const result = await personalMemory({ user: { role: 'member', memberId: 'actual-member' },
      action: 'set', input, baseUrl: 'http://synthetic.invalid', token: 'synthetic-token',
      fetchImpl: async (url, options) => {
        calls.push(String(url));
        assert.equal(options.headers['X-Memory-Member'], 'actual-member');
        const sent = JSON.parse(options.body);
        assert.equal(sent.memberId, undefined);
        assert.equal(sent.homeId, undefined);
        assert.equal(sent.candidateId, undefined);
        assert.equal(sent.requestId, input.requestId);
        assert.equal(sent.expectedMemoryId, null);
        return { status, ok: status === 200, json: async () => status === 409
          ? { error: 'version_conflict' } : { result: { id: 'synthetic-memory' } } };
      } });
    assert.deepEqual(calls, ['http://synthetic.invalid/v1/preferences/set']);
    assert.equal(result.code, status === 500 ? 502 : status);
  }
});
test('P3 legacy face loading never rewrites or merges the persisted identity index', t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createFaceIdentity } = require('../lib/services/face-identity');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-p3-faces-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'index.json');
  const raw = JSON.stringify({ version: 1, people: [
    { id: 'synthetic-face-a', name: 'Synthetic Same Name', createdAt: 1 },
    { id: 'synthetic-face-b', name: 'Synthetic Same Name', createdAt: 2 },
  ] });
  fs.writeFileSync(file, raw);
  const faces = createFaceIdentity({ FACE_DATA_DIR: dir, FACE_INDEX_PATH: file });
  faces.load();
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
});
test('P3 disabling an account during enrollment rolls back the newly stored biometric', async () => {
  const { createMemberIdentity } = require('../lib/services/member-identity');
  const user = { id: 'synthetic-member', memberId: 'synthetic-member', role: 'member' };
  let finish, rolledBack = false, saves = 0;
  const pending = new Promise(resolve => { finish = resolve; });
  const identity = createMemberIdentity({ dataDir: '/unused-synthetic-path', getUsers: () => [user],
    snapshot: () => ({ spaces: {} }), getFrame: () => null, profiles: () => ({}),
    saveProfiles: () => { saves++; }, storageHealthy: () => true,
    biometrics: { enroll: async () => { await pending; return { rollback: () => { rolledBack = true; } }; } } });
  const enrollment = identity.enroll(user, { kind: 'face', consent: true, bytes: Buffer.from('synthetic') });
  user.disabled = true;
  finish();
  await assert.rejects(enrollment);
  assert.equal(saves, 0);
  assert.equal(rolledBack, true);
});
test('P3 legacy enrollment endpoints retire before reading uploads or accessing recognition services', async () => {
  const { createFacesRoutes } = require('../lib/routes/faces');
  const routes = createFacesRoutes({ FaceIdentity: new Proxy({}, { get() { throw Error('retired service accessed'); } }) });
  for (const action of ['enroll', 'enroll-camera', 'recognize']) {
    const req = { method: 'POST', resume() {} };
    const path = '/api/faces/' + action;
    const route = routes.find(item => item.matches(req, path));
    assert.ok(route);
    let code, payload;
    await route.handle(req, { writeHead(status) { code = status; }, end(body) { payload = JSON.parse(body); } }, new URL(path, 'http://synthetic.invalid'));
    assert.equal(code, 410);
    assert.equal(payload.registrationUrl, '/account');
    assert.equal(payload.identityEligible, false);
  }
});
function careEvidenceFixture(t, { age = 1000, sessionsPerRun = 1, sameOccupancy = false, statuses = [], runsCount = 3, feedbackValues = [], initialFeedback = true, failProposalCount = 0, forgedCacheValue } = {}) {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createHouseholdCare } = require('../lib/services/household-care');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-p3-evidence-'));
  const db = new (require('node:sqlite').DatabaseSync)(':memory:');
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const now = new Date(2026, 0, 1, 20).getTime();
  const records = require('../lib/automation-run-store').createAutomationRunStore({ db, now: () => now });
  const user = { id: 'synthetic-member', memberId: 'synthetic-member', role: 'member' };
  const memory = { id: 'synthetic-memory', kind: 'preference', status: 'active',
    predicate: 'preference.approved', scopeId: user.memberId, value: 40,
    metadata: { context: { spaceId: 'synthetic-space', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' } } };
  const sessions = [], runs = new Map(), proposals = [], proposalAttempts = [], proposalResults = new Map();
  for (let i = 0; i < runsCount; i++) {
    const context = { spaceId: 'synthetic-space', entityId: 'light.synthetic', memoryId: memory.id,
      occupancySince: now - age - (sameOccupancy ? 10000 : (i + 1) * 10000), planVersion: 1 };
    const runId = 'synthetic-run-' + i;
    runs.set(runId, { id: runId, kind: 'lighting', memberId: user.memberId, definitionId: 'synthetic-plan',
      context, mode: 'auto', status: statuses[i] || 'succeeded', startedAt: now - age - 1000,
      completedAt: now - age, result: { verified: true, brightness: 40 },
      actions: [{ entityId: 'light.synthetic', status: 'completed', verified: true }] });
    const run = runs.get(runId);
    db.prepare('INSERT INTO automation_runs VALUES(?,?,?,?,?,?,?)').run(runId, runId, run.startedAt, run.kind, run.memberId, run.status, JSON.stringify(run));
    if (initialFeedback && run.status === 'succeeded' && age <= 30 * 86400000) {
      records.recordFeedback(runId, user.memberId, { verdict: 'adjust', value: feedbackValues[i] || 60, basis: 'verified-execution' });
      runs.set(runId, records.get(runId));
    }
    for (let j = 0; j < (Array.isArray(sessionsPerRun) ? sessionsPerRun[i] : sessionsPerRun); j++) sessions.push({ id: `synthetic-session-${i}-${j}`, runId,
      ...context, memberId: user.memberId, planId: 'synthetic-plan', mode: 'execute',
      startedAt: now - age - 1000, endedAt: now - 10, verified: true,
      ...((initialFeedback || forgedCacheValue !== undefined) ? { feedback: { verdict: 'adjust', value: forgedCacheValue ?? feedbackValues[i] ?? 60, at: now - 5, runId } } : {}) });
  }
  fs.writeFileSync(path.join(dir, 'household-care.json'), JSON.stringify({ version: 1, profiles: {}, plans: [], sessions }));
  const care = createHouseholdCare({ dataDir: dir, runtime: { durable: true, records: () => records },
    getUsers: () => [user], snapshot: () => ({ spaces: {}, devices: {} }), now: () => now,
    readMemories: async () => [memory], proposePreference: async (_user, input) => {
      proposalAttempts.push(input);
      if (proposalAttempts.length <= failProposalCount) throw Error('synthetic memory unavailable');
      if (!proposalResults.has(input.requestId)) {
        proposals.push(input);
        proposalResults.set(input.requestId, { id: 'synthetic-candidate-' + proposals.length, status: 'active' });
      }
      return { result: { ...proposalResults.get(input.requestId) } };
    }, biometrics: {} });
  return { care, user, runs, sessions, proposals, proposalAttempts, proposalResults, records, db, dir, now };
}
test('P3 care feedback rejects mismatched run/session references and terminal uncertain evidence', async t => {
  const f = careEvidenceFixture(t, { statuses: ['uncertain', 'succeeded', 'succeeded'] });
  await assert.rejects(f.care.feedback(f.user, { sessionId: f.sessions[0].id, runId: f.sessions[1].runId, verdict: 'temporary' }));
  await assert.rejects(f.care.feedback(f.user, { runId: f.sessions[0].runId, verdict: 'adjust', value: 60 }));
  await assert.rejects(f.care.candidate(f.user, { spaceId: 'synthetic-space' }));
  assert.equal(f.proposals.length, 0);
});
test('P3 copied run references and repeated occupancy cannot inflate candidate evidence', async t => {
  const f = careEvidenceFixture(t, { sessionsPerRun: 4, sameOccupancy: true });
  await assert.rejects(f.care.candidate(f.user, { spaceId: 'synthetic-space' }));
  assert.equal(f.proposals.length, 0);
});
test('P3 candidate age comes from the canonical run completion, not a refreshed session reference', async t => {
  const f = careEvidenceFixture(t, { age: 40 * 86400000 });
  await assert.rejects(f.care.candidate(f.user, { spaceId: 'synthetic-space' }));
  assert.equal(f.proposals.length, 0);
});
test('P3 canonical execution evidence must verify the bound entity and completed action status', async t => {
  const { feedbackSession } = require('../lib/preference-evidence');
  const f = careEvidenceFixture(t);
  const session = f.sessions[0], run = f.runs.get(session.runId);
  for (const action of [
    { entityId: 'light.unrelated', status: 'completed', verified: true },
    { entityId: 'light.synthetic', status: 'uncertain', verified: true },
  ]) {
    run.actions = [action];
    assert.equal(feedbackSession(session, { records: { get: () => run }, memberId: f.user.memberId, now: f.now }), null);
  }
});
test('P3 valid independent evidence is not hidden by a larger duplicated feedback group', async t => {
  const f = careEvidenceFixture(t, { runsCount: 4, sessionsPerRun: [4, 1, 1, 1], feedbackValues: [50, 60, 60, 60] });
  const candidate = await f.care.candidate(f.user, { spaceId: 'synthetic-space' });
  assert.ok(candidate.result.id);
  assert.equal(f.proposals.length, 1);
  assert.equal(f.proposals[0].value, 60);
  assert.deepEqual(f.proposals[0].evidence, [1, 2, 3].map(i => ({ runId: 'synthetic-run-' + i, feedbackId: f.records.latestFeedback('synthetic-run-' + i, f.user.memberId).id })));
});
test('P3 cached session ownership and context cannot replace canonical run facts', t => {
  const { feedbackSession } = require('../lib/preference-evidence');
  const f = careEvidenceFixture(t), original = f.sessions[0], run = f.runs.get(original.runId);
  const check = (session, canonical = run) => feedbackSession(session, {
    records: { get: () => canonical }, memberId: f.user.memberId, now: f.now,
  });
  assert.ok(check(original));
  for (const [key, value] of Object.entries({ spaceId: 'unrelated-space', entityId: 'light.unrelated',
    memoryId: 'unrelated-memory', occupancySince: original.occupancySince + 1, planVersion: 2,
    planId: 'unrelated-plan', memberId: 'unrelated-member', mode: 'observe' })) {
    assert.equal(check({ ...original, [key]: value }), null, key);
  }
  for (const key of ['spaceId', 'entityId', 'memoryId', 'occupancySince', 'planVersion']) {
    const context = { ...run.context }, session = { ...original };
    delete context[key]; delete session[key];
    assert.equal(check(session, { ...run, context }), null, 'missing ' + key);
  }
  assert.equal(check(original, { ...run, status: 'uncertain', result: { verified: true } }), null);
  assert.equal(check(original, { ...run, completedAt: f.now + 1 }), null);
  assert.equal(check(original, { ...run, memberId: 'unrelated-member' }), null);
});
test('P3 temporary run feedback does not learn a preference or contribute to a candidate', async t => {
  const f = careEvidenceFixture(t);
  const feedback = await f.care.feedback(f.user, { runId: f.sessions[0].runId, verdict: 'temporary' });
  assert.equal(feedback.preferenceChanged, false);
  assert.equal(f.proposals.length, 0);
  await assert.rejects(f.care.candidate(f.user, { spaceId: 'synthetic-space' }));
  assert.equal(f.proposals.length, 0);
});
test('P3 public proposal cannot manufacture trusted run evidence or an execution permission', async () => {
  const { personalMemory } = require('../lib/personal-memory');
  let sent;
  const result = await personalMemory({ user: { role: 'member', memberId: 'synthetic-member' }, action: 'propose',
    input: { scene: 'evening-lighting', attribute: 'brightness', spaceId: 'synthetic-space', value: 60,
      evidence: ['a'.repeat(64)], reason: '三个独立已验证运行', trustedEvidence: ['b'.repeat(64)],
      mode: 'auto', grant: { entityId: 'light.unrelated' } },
    baseUrl: 'http://synthetic.invalid', token: 'synthetic-token',
    fetchImpl: async (_url, options) => { sent = JSON.parse(options.body); return { ok: true, status: 200,
      json: async () => ({ result: { id: 'synthetic-candidate' } }) }; } });
  assert.equal(result.code, 200);
  assert.deepEqual(sent.evidence, []);
  assert.notEqual(sent.reason, '三个独立已验证运行');
  assert.equal(sent.mode, undefined);
  assert.equal(sent.grant, undefined);
});
test('P3 trusted candidate replay cannot revive a rejection or overwrite an intervening explicit preference', t => {
  const { prefs, store } = fixture(t);
  const first = set(prefs, 'initial', 40);
  const input = { ...context, value: 60, requestId: 'candidate-once', baseMemoryId: first.id,
    evidence: [{ runId: 'synthetic-run-1' }, { runId: 'synthetic-run-2' }, { runId: 'synthetic-run-3' }] };
  const candidate = prefs.proposeOnce(input);
  assert.equal(prefs.resolve(context).memory.id, first.id);
  assert.equal(prefs.proposeOnce(input).id, candidate.id);
  assert.throws(() => prefs.proposeOnce({ ...input, evidence: [{ runId: 'unrelated-run' }] }), { code: 'request_conflict' });
  const changed = set(prefs, 'explicit-edit', 80, first.id);
  assert.throws(() => prefs.approve(candidate.id, 'synthetic-owner', context.homeId), { code: 'version_conflict' });
  assert.equal(prefs.resolve(context).memory.id, changed.id);
  assert.ok(store.get(candidate.id));
  store.forget(candidate.id);
  assert.equal(prefs.proposeOnce(input).status, 'forgotten');
  assert.equal(store.get(candidate.id), null);
  assert.equal(prefs.resolve(context).memory.id, changed.id);
});
test('P3 candidate receipt failure is atomic and cannot consume a set request identity', t => {
  const { prefs, store } = fixture(t);
  const input = { ...context, value: 60, requestId: 'candidate-once', baseMemoryId: null,
    evidence: ['synthetic-run-1', 'synthetic-run-2', 'synthetic-run-3'] };
  store.db.exec("CREATE TRIGGER synthetic_fail_receipt BEFORE INSERT ON preference_requests BEGIN SELECT RAISE(ABORT, 'synthetic candidate fault'); END;");
  assert.throws(() => prefs.proposeOnce(input), /synthetic candidate fault/);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM memories').get().n, 0);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM memory_events').get().n, 0);
  store.db.exec('DROP TRIGGER synthetic_fail_receipt');
  const candidate = prefs.proposeOnce(input);
  assert.equal(store.history(candidate.id).length, 1);
  assert.throws(() => set(prefs, input.requestId, 60), { code: 'request_conflict' });
  assert.equal(prefs.resolve(context).memory, null);
});
test('P3 third independent correction automatically creates exactly one inert candidate', async t => {
  const f = careEvidenceFixture(t, { initialFeedback: false });
  for (let i = 0; i < 3; i++) {
    const result = await f.care.feedback(f.user, { runId: f.sessions[i].runId, verdict: 'adjust', value: 60 });
    assert.equal(result.preferenceChanged, false);
    assert.equal(result.candidateState, i < 2 ? 'collecting' : 'pending');
    assert.equal(f.proposals.length, i < 2 ? 0 : 1);
  }
  await f.care.feedback(f.user, { runId: f.sessions[2].runId, verdict: 'adjust', value: 60 });
  assert.equal(f.proposals.length, 1);
  assert.equal(f.proposals[0].baseMemoryId, 'synthetic-memory');
  assert.deepEqual(f.proposals[0].evidence, [0, 1, 2].map(i => ({ runId: 'synthetic-run-' + i, feedbackId: f.records.latestFeedback('synthetic-run-' + i, f.user.memberId).id })));
});
test('P3 candidate service failure preserves feedback and retries the identical request safely', async t => {
  const f = careEvidenceFixture(t, { initialFeedback: false, failProposalCount: 1 });
  for (let i = 0; i < 2; i++) await f.care.feedback(f.user, { runId: f.sessions[i].runId, verdict: 'adjust', value: 60 });
  const result = await f.care.feedback(f.user, { runId: f.sessions[2].runId, verdict: 'adjust', value: 60 });
  assert.equal(result.ok, true);
  assert.equal(result.preferenceChanged, false);
  assert.equal(result.candidateState, 'unavailable');
  assert.equal(f.care.list(f.user).sessions.find(s => s.runId === f.sessions[2].runId).feedback.value, 60);
  const retried = await f.care.feedback(f.user, { runId: f.sessions[2].runId, verdict: 'adjust', value: 60 });
  assert.equal(retried.candidateState, 'pending');
  assert.equal(f.proposals.length, 1);
  assert.equal(f.proposalAttempts.length, 2);
  assert.equal(f.proposalAttempts[0].requestId, f.proposalAttempts[1].requestId);
});
test('P3 editing the same independent feedback to a new value never reuses an obsolete candidate', async t => {
  const f = careEvidenceFixture(t, { initialFeedback: false });
  for (const value of [60, 70]) {
    for (let i = 0; i < 3; i++) await f.care.feedback(f.user, { runId: f.sessions[i].runId, verdict: 'adjust', value });
  }
  assert.equal(f.proposals.length, 2);
  assert.equal(f.proposals[1].value, 70);
  assert.notEqual(f.proposals[0].requestId, f.proposals[1].requestId);
});
test('P3 old remote core without propose-once support cannot trigger a non-idempotent fallback', async () => {
  const { personalMemory } = require('../lib/personal-memory');
  const calls = [];
  const result = await personalMemory({ user: { role: 'member', memberId: 'synthetic-member' }, action: 'propose',
    input: { scene: 'evening-lighting', attribute: 'brightness', spaceId: 'synthetic-space', value: 60,
      requestId: 'synthetic-request', baseMemoryId: 'synthetic-memory' },
    trustedEvidence: ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)],
    baseUrl: 'http://synthetic.invalid', token: 'synthetic-token',
    fetchImpl: async (url, options) => { calls.push(String(url));
      assert.equal(JSON.parse(options.body).baseMemoryId, 'synthetic-memory');
      return { status: 404, ok: false }; } });
  assert.equal(result.code, 404);
  assert.deepEqual(calls, ['http://synthetic.invalid/v1/preferences/propose-once']);
});
test('P3 session feedback cache cannot replace canonical feedback or invent evidence', async t => {
  const f = careEvidenceFixture(t, { forgedCacheValue: 99 });
  await f.care.candidate(f.user, { spaceId: 'synthetic-space' });
  assert.equal(f.proposals[0].value, 60);
  assert.equal(f.care.list(f.user).sessions[0].feedback.value, 60);
  for (const evidence of f.proposals[0].evidence) {
    assert.equal(evidence.feedbackId, f.records.latestFeedback(evidence.runId, f.user.memberId).id);
  }
  const missing = careEvidenceFixture(t, { initialFeedback: false, forgedCacheValue: 99 });
  await assert.rejects(missing.care.candidate(missing.user, { spaceId: 'synthetic-space' }));
  assert.equal(missing.proposals.length, 0);
});
test('P3 rejecting a candidate reports handled on the same immutable feedback replay', async t => {
  const f = careEvidenceFixture(t, { initialFeedback: false });
  for (const session of f.sessions) await f.care.feedback(f.user, { runId: session.runId, verdict: 'adjust', value: 60 });
  const request = f.proposals[0].requestId;
  f.proposalResults.get(request).status = 'forgotten';
  const before = f.records.latestFeedback(f.sessions[2].runId, f.user.memberId);
  const result = await f.care.feedback(f.user, { runId: f.sessions[2].runId, verdict: 'adjust', value: 60 });
  assert.equal(result.candidateState, 'handled');
  assert.equal(result.preferenceChanged, false);
  assert.equal(f.proposals.length, 1);
  assert.equal(f.records.latestFeedback(f.sessions[2].runId, f.user.memberId).id, before.id);
  assert.equal(f.records.feedbackHistory(f.sessions[2].runId, f.user.memberId).length, 1);
});
test('P3 new feedback exists only in canonical append-only storage and is scoped to its member', async t => {
  const fs = require('node:fs'), path = require('node:path');
  const f = careEvidenceFixture(t, { initialFeedback: false });
  const id = f.sessions[0].runId;
  await f.care.feedback(f.user, { runId: id, verdict: 'adjust', value: 60 });
  const first = f.records.latestFeedback(id, f.user.memberId);
  await f.care.feedback(f.user, { runId: id, verdict: 'temporary' });
  const history = f.records.feedbackHistory(id, f.user.memberId);
  assert.equal(history.length, 2);
  assert.equal(history[0].id, first.id);
  assert.equal(history[0].value, 60);
  assert.equal(history[1].verdict, 'temporary');
  assert.equal(f.records.latestFeedback(id, 'unrelated-member'), null);
  assert.deepEqual(f.records.feedbackHistory(id, 'unrelated-member'), []);
  assert.throws(() => f.db.prepare('UPDATE automation_feedback SET value=90 WHERE id=?').run(first.id), /immutable/);
  assert.throws(() => f.db.prepare('DELETE FROM automation_feedback WHERE id=?').run(first.id), /immutable/);
  const references = JSON.parse(fs.readFileSync(path.join(f.dir, 'household-care.json'), 'utf8')).sessions;
  assert.equal(references.some(s => Object.hasOwn(s, 'feedback')), false);
  const body = JSON.parse(f.db.prepare('SELECT body FROM automation_runs WHERE id=?').get(id).body);
  assert.equal(Object.hasOwn(body, 'feedback'), false);
});
test('P3 withdraw isolates scope, rejects superseded versions, and never restores an older preference', t => {
  const { prefs, store } = fixture(t);
  const first = set(prefs, 'withdraw-initial', 40);
  const second = set(prefs, 'withdraw-edit', 60, first.id);
  const withdraw = (memoryId, changes = {}) => prefs.withdraw({ memoryId, homeId: context.homeId,
    memberId: context.memberId, actorId: 'synthetic-owner', ...changes });
  assert.throws(() => withdraw(second.id, { memberId: 'unrelated-member' }), { statusCode: 404 });
  assert.throws(() => withdraw(second.id, { homeId: 'unrelated-home' }), { statusCode: 404 });
  assert.throws(() => withdraw(first.id), { code: 'version_conflict' });
  assert.equal(prefs.resolve(context).memory.id, second.id);
  const removed = withdraw(second.id);
  assert.equal(removed.status, 'forgotten');
  assert.equal(prefs.resolve(context).memory, null);
  assert.equal(store.get(first.id, { includeInactive: true }).status, 'superseded');
  const events = store.history(second.id).length;
  assert.equal(withdraw(second.id).id, second.id);
  assert.equal(store.history(second.id).length, events);
  assert.equal(set(prefs, 'withdraw-edit', 60, first.id).status, 'forgotten');
  assert.equal(prefs.resolve(context).memory, null);
  const replacement = set(prefs, 'withdraw-replacement', 80);
  assert.equal(withdraw(second.id).status, 'forgotten');
  assert.equal(prefs.resolve(context).memory.id, replacement.id);
});
test('P3 failed withdrawal rolls back the forgotten status and audit, then retries once', t => {
  const { prefs, store } = fixture(t);
  const current = set(prefs, 'withdraw-initial', 40);
  const input = { memoryId: current.id, homeId: context.homeId, memberId: context.memberId };
  const before = store.history(current.id).length;
  store.db.exec("CREATE TRIGGER synthetic_fail_withdraw BEFORE INSERT ON memory_events WHEN NEW.event_type='forgotten' BEGIN SELECT RAISE(ABORT, 'synthetic withdraw fault'); END;");
  assert.throws(() => prefs.withdraw(input), /synthetic withdraw fault/);
  assert.equal(prefs.resolve(context).memory.id, current.id);
  assert.equal(store.get(current.id).status, 'active');
  assert.equal(store.history(current.id).length, before);
  store.db.exec('DROP TRIGGER synthetic_fail_withdraw');
  assert.equal(prefs.withdraw(input).status, 'forgotten');
  assert.equal(store.history(current.id).length, before + 1);
  assert.equal(prefs.withdraw(input).status, 'forgotten');
  assert.equal(store.history(current.id).length, before + 1);
});
test('P3 remote withdrawal strips forged scope and sends only the requested memory identity', async () => {
  const { personalMemory } = require('../lib/personal-memory');
  const calls = [];
  const result = await personalMemory({ user: { role: 'member', memberId: 'actual-member' }, action: 'withdraw',
    input: { memoryId: 'synthetic-memory', candidateId: 'unrelated-candidate', memberId: 'forged-member',
      homeId: 'forged-home', actorId: 'forged-actor' }, baseUrl: 'http://synthetic.invalid', token: 'synthetic-token',
    fetchImpl: async (url, options) => { calls.push(String(url));
      assert.equal(options.headers['X-Memory-Member'], 'actual-member');
      assert.deepEqual(JSON.parse(options.body), { memoryId: 'synthetic-memory' });
      return { status: 200, ok: true, json: async () => ({ result: { id: 'synthetic-memory', status: 'forgotten' } }) }; } });
  assert.equal(result.code, 200);
  assert.deepEqual(calls, ['http://synthetic.invalid/v1/preferences/withdraw']);
});
test('P3 independent core HTTP withdrawal fixes scope and preserves a later replacement on retry', async t => {
  const fs = require('node:fs'), path = require('node:path');
  const coreServer = path.resolve(__dirname, '../../memory-core/server.js');
  if (!fs.existsSync(coreServer)) { t.skip('Independent memory-core source checkout is not attached'); return; }
  const { MemoryStore: IndependentStore } = require(path.resolve(__dirname, '../../memory-core/lib/memory-store.js'));
  const { createMemoryServer } = require(coreServer);
  const store = new IndependentStore(':memory:');
  const token = 'synthetic-application-token-12345';
  const server = createMemoryServer({ store, token: 'synthetic-owner-token-12345678', appToken: token, homeId: 'synthetic-home' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); store.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = (member, action, input) => fetch(base + '/v1/preferences/' + action, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'X-Memory-Member': member, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const input = { ...context, expectedMemoryId: null, requestId: 'http-withdraw-first', value: 40 };
  const first = (await (await call('member-a', 'set', input)).json()).result;
  const second = (await (await call('member-a', 'set', { ...input, expectedMemoryId: first.id, requestId: 'http-withdraw-edit', value: 60 })).json()).result;
  assert.equal((await call('member-b', 'withdraw', { memoryId: second.id, memberId: 'member-a' })).status, 404);
  assert.equal((await call('member-a', 'withdraw', { memoryId: first.id })).status, 409);
  const withdrawn = await call('member-a', 'withdraw', { memoryId: second.id, homeId: 'forged-home', memberId: 'forged-member' });
  assert.equal(withdrawn.status, 200);
  assert.equal((await withdrawn.json()).result.status, 'forgotten');
  const replacement = (await (await call('member-a', 'set', { ...input, requestId: 'http-withdraw-replacement', value: 80 })).json()).result;
  assert.equal((await call('member-a', 'withdraw', { memoryId: second.id })).status, 200);
  const replay = await call('member-a', 'set', { ...input, expectedMemoryId: first.id, requestId: 'http-withdraw-edit', value: 60 });
  assert.equal((await replay.json()).result.status, 'forgotten');
  assert.equal(store.get(replacement.id).value, 80);
  assert.equal(store.recall({ homeId: 'synthetic-home', namespace: 'preferences', kind: 'preference', scopeId: 'member-a' }).length, 1);
});
