const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { LightingObserver } = require('../lib/lighting-observer');
const { LightingJournal } = require('../lib/lighting-journal');
const { RuntimeLedger } = require('../lib/runtime-ledger');
const { createLightingRoutes } = require('../lib/routes/lighting');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-preview-'));
  let db, ledger;
  t.after(() => { db?.close(); ledger?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let now = new Date().setHours(20, 0, 0, 0);
  const value = v => ({ value: v, updatedAt: now, since: now - 20000 });
  const input = { user: { role: 'admin', memberId: 'fixture-member' }, spaceId: 'fixture-room',
    entityId: 'light.fixture', useMyPreference: true,
    snapshot: { revision: 1, spaces: { 'fixture-room': { occupancy: value('occupied'), environment: { illuminance: value(20) } } },
      devices: { 'light.fixture': { domain: 'light', spaceId: 'fixture-room', state: value('off'), attributes: { supported_color_modes: ['brightness'] } } } } };
  function open() {
    db = new DatabaseSync(path.join(dir, 'runs.sqlite'));
    const records = createAutomationRunStore({ db, now: () => now });
    const automationRuntime = createAutomationRuntime({ journal: records });
    // There is intentionally no device/model adapter. A preview can only record proposals.
    automationRuntime.execute = () => { throw Error('preview_must_not_dispatch'); };
    ledger = new RuntimeLedger(path.join(dir, 'events.sqlite'));
    const journal = new LightingJournal(ledger, { automationRuntime, now: () => now });
    const observer = new LightingObserver({ automationRuntime, now: () => now,
      readMemories: async user => [{ id: 'fixture-preference', kind: 'preference', status: 'active', predicate: 'preference.approved',
        scopeId: user.memberId, value: 40, metadata: { context: { spaceId: 'fixture-room', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' } } }] });
    return { records, automationRuntime, ledger, journal, observer };
  }
  return { input, open, restart() { db.close(); ledger.close(); return open(); }, setNow: value => now = value, get now() { return now; } };
}

test('manual preview persists only in shared runs, is idempotent and survives restart and common pause', async t => {
  const f = fixture(t); let x = f.open();
  await x.observer.inspect(f.input);
  assert.equal(x.records.list().length, 0);
  const [first, repeated] = await Promise.all([x.observer.observe(f.input), x.observer.observe(f.input)]);
  assert.deepEqual(first, repeated);
  assert.equal(first.runId, first.observationId);
  assert.equal(first.kind, 'preview'); assert.equal(first.learningEligible, false);
  assert.equal(first.effects[0].brightness, 40); assert.equal(first.deviceAction, false);
  assert.equal(x.records.list().length, 1); assert.equal(x.ledger.eventCount(), 0);
  assert.deepEqual(x.records.get(first.runId).actions, []); assert.deepEqual(x.records.targets(), []);
  assert.throws(() => x.journal.record({}), /common_run/);
  x.journal.feedback({ memberId: f.input.user.memberId, observationId: first.runId, verdict: 'incorrect' });
  x = f.restart();
  assert.deepEqual(await x.observer.observe(f.input), first);
  assert.equal(x.journal.history(f.input.user.memberId)[0].feedback, 'incorrect');
  x.automationRuntime.setPaused(true, x.records.control().revision);
  f.input.snapshot.revision++;
  const pausedPreview = await x.observer.observe(f.input);
  assert.notEqual(pausedPreview.runId, first.runId); assert.equal(pausedPreview.deviceAction, false);
  f.setNow(f.now + 61000);
  const stale = await x.observer.observe(f.input);
  assert.equal(stale.reason, 'unknown-evidence'); assert.equal(stale.effects.length, 0);
  assert.notEqual(stale.runId, pausedPreview.runId);
});

test('preview feedback cannot cross members or automatic care/rule runs and never creates learning evidence', async t => {
  const f = fixture(t), x = f.open(), memberId = f.input.user.memberId;
  const result = await x.observer.observe(f.input);
  for (const kind of ['care', 'rule']) {
    const run = x.records.begin({ episode: 'fixture-' + kind, kind, memberId, mode: 'suggest' }).run;
    x.records.finish(run.id, 'suggested');
    assert.throws(() => x.journal.feedback({ memberId, observationId: run.id, verdict: 'correct' }), /not_found/);
  }
  assert.equal(x.journal.history('other-fixture-member').length, 0);
  assert.throws(() => x.journal.feedback({ memberId: 'other-fixture-member', observationId: result.runId, verdict: 'correct' }));
  x.journal.feedback({ memberId, observationId: result.runId, verdict: 'incorrect' });
  const count = x.ledger.eventCount();
  assert.equal(x.journal.feedback({ memberId, observationId: result.runId, verdict: 'incorrect' }).unchanged, true);
  assert.equal(x.ledger.eventCount(), count);
  const event = x.ledger.recentEvents({ type: 'lighting.feedback' })[0];
  assert.equal(event.payload.source, 'manual-preview'); assert.equal(event.payload.learningEligible, false);
  assert.equal(event.payload.deviceAction, false); assert.equal(x.journal.review(memberId).sampleSize, 1);
});

test('review traverses full shared pagination, merges legacy read-only history and fails closed on broken shared storage', async t => {
  const f = fixture(t), x = f.open(), memberId = f.input.user.memberId;
  const legacy = new LightingJournal(x.ledger, { now: () => f.now });
  const legacyId = legacy.record({ memberId, spaceId: f.input.spaceId, entityId: f.input.entityId, observation: { reason: 'no-action-needed' } });
  for (let i = 0; i < 205; i++) { f.input.snapshot.revision++; await x.observer.observe(f.input); }
  for (let i = 0; i < 110; i++) x.records.begin({ episode: 'fixture-rule-' + i, kind: 'rule', memberId, mode: 'suggest' });
  assert.equal(x.journal.review(memberId).sampleSize, 206);
  assert.equal(x.journal.history(memberId).length, 50);
  x.journal.feedback({ memberId, observationId: legacyId, verdict: 'unsure' });
  assert.equal(x.journal.review(memberId).unsure, 1);
  const broken = new LightingJournal(x.ledger, { automationRuntime: { durable: true, records() { throw Error('synthetic-storage-failure'); } } });
  assert.throws(() => broken.history(memberId), /synthetic-storage-failure/);
  assert.throws(() => broken.feedback({ memberId, observationId: legacyId, verdict: 'correct' }), { code: 'LIGHTING_PREVIEW_STORE_UNAVAILABLE' });
});

test('missing shared storage never falls back to an independent session or result store', async t => {
  const f = fixture(t), x = f.open();
  const observer = new LightingObserver({ now: () => f.now, readMemories: x.observer.readMemories });
  await assert.rejects(observer.observe(f.input), /store_unavailable/);
  assert.equal(observer.sessions, undefined);
  assert.equal(x.ledger.eventCount(), 0); assert.equal(x.records.list().length, 0);
});

test('observe route writes no second observation and history/review failures return an actionable error', async () => {
  const routes = createLightingRoutes({ HomeState: { snapshot: () => ({}) },
    LightingObservation: { observe: async () => ({ runId: 'fixture-run', observationId: 'fixture-run', deviceAction: false }) },
    LightingRecords: { record: () => { throw Error('second_result_write'); }, history: () => { throw Error('synthetic'); }, review: () => { throw Error('synthetic'); } } });
  async function call(name) {
    const req = Object.assign((async function* () { yield Buffer.from('{"spaceId":"fixture-room","entityId":"light.fixture"}'); })(), { account: { role: 'admin', memberId: 'fixture-member' }, method: name.split(' ')[0] });
    let status, body;
    await routes.find(r => r.name === name).handle(req, { writeHead(code) { status = code; }, end(value) { body = JSON.parse(value); } }, { query: {} });
    return { status, body };
  }
  assert.equal((await call('POST /api/lighting/observe')).body.observationId, 'fixture-run');
  assert.equal((await call('GET /api/lighting/history')).status, 503);
  assert.equal((await call('GET /api/lighting/review')).status, 503);
});


test('observe and feedback distinguish storage failures from invalid input without exposing storage details', async t => {
  const f = fixture(t), x = f.open(), memberId = f.input.user.memberId;
  const result = await x.observer.observe(f.input);
  const unavailable = { durable: true, records() { throw Error('synthetic-private-db-location'); } };
  for (const method of ['begin', 'finish']) {
    const failingRecords = {
      begin: () => ({ created: true, run: { id: 'synthetic-failed-run' } }),
      finish: () => { throw Error('synthetic-private-write'); },
    };
    failingRecords[method] = () => { throw Error('synthetic-private-write'); };
    const failedObserver = new LightingObserver({
      automationRuntime: { durable: true, records: () => failingRecords },
      now: () => f.now, readMemories: x.observer.readMemories,
    });
    await assert.rejects(failedObserver.observe(f.input), { code: 'LIGHTING_PREVIEW_STORE_UNAVAILABLE' });
  }
  const brokenObserver = new LightingObserver({ automationRuntime: unavailable, now: () => f.now, readMemories: x.observer.readMemories });
  const brokenJournal = new LightingJournal(x.ledger, { automationRuntime: unavailable });
  const routes = createLightingRoutes({ HomeState: { snapshot: () => f.input.snapshot }, LightingObservation: brokenObserver, LightingRecords: brokenJournal });
  async function call(pathname, input, account = f.input.user) {
    const req = Object.assign((async function* () { yield Buffer.from(JSON.stringify(input)); })(), { account });
    let status, body;
    await routes.find(r => r.name === 'POST ' + pathname).handle(req, { writeHead(code) { status = code; }, end(value) { body = JSON.parse(value); } }, { query: {} });
    return { status, body };
  }
  for (const response of [await call('/api/lighting/observe', f.input), await call('/api/lighting/feedback', { observationId: result.runId, verdict: 'correct' })]) {
    assert.equal(response.status, 503);
    assert.match(response.body.error, /暂不可用/);
    assert.doesNotMatch(response.body.error, /synthetic-private|绑定|偏好/);
  }
  assert.equal((await call('/api/lighting/observe', { ...f.input, spaceId: 'missing-fixture' })).status, 400);
  assert.equal((await call('/api/lighting/observe', f.input, { role: 'admin' })).status, 403);
  assert.equal((await call('/api/lighting/feedback', { observationId: result.runId, verdict: 'invalid-fixture' })).status, 400);
  assert.equal((await call('/api/lighting/feedback', { observationId: {}, verdict: 'correct' })).status, 400);
  const nondurable = new LightingJournal(x.ledger, { automationRuntime: { durable: false, records() { assert.fail('must not open fallback'); } } });
  assert.throws(() => nondurable.feedback({ memberId, observationId: result.runId, verdict: 'correct' }), { code: 'LIGHTING_PREVIEW_STORE_UNAVAILABLE' });
  const failingWrite = new LightingJournal({
    latestLightingFeedback: () => null,
    appendEvents() { throw Error('synthetic-private-ledger'); },
  }, { automationRuntime: x.automationRuntime });
  assert.throws(() => failingWrite.feedback({ memberId, observationId: result.runId, verdict: 'correct' }), { code: 'LIGHTING_PREVIEW_STORE_UNAVAILABLE' });
});
