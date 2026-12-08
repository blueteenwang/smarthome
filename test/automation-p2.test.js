const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createAutomationControlRoutes } = require('../lib/routes/automation-control');
const { buildAutomationTimeline } = require('../lib/automation-timeline');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automation-p2-'));
  let db, runtime, journal, at = 100000;
  function open() {
    db = new DatabaseSync(path.join(dir, 'synthetic.sqlite'));
    journal = createAutomationRunStore({ db, now: () => at });
    runtime = createAutomationRuntime({ journal, now: () => at }); runtime.start();
  }
  open();
  t.after(() => { runtime.stop(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { get r() { return runtime; }, get j() { return journal; },
    advance(ms) { at += ms; },
    reopen() { runtime.stop(); db.close(); open(); },
    begin(episode, kind = 'rule', memberId) {
      return journal.begin({ episode, kind, memberId, definitionId: 'synthetic-definition', mode: 'auto' }).run;
    } };
}
const entity = { entity_id: 'light.synthetic' };
const action = { domain: 'light', service: 'turn_on' };
const success = async () => [{ ok: true, verified: true }];

test('one durable run per episode; pagination and member filtering survive reopen', t => {
  const f = fixture(t);
  const a = f.begin('occupancy:a', 'lighting', 'member-a');
  const duplicate = f.j.begin({ episode: 'occupancy:a' });
  assert.equal(duplicate.created, false); assert.equal(duplicate.run.id, a.id);
  f.j.finish(a.id, 'suggested');
  for (let i = 0; i < 123; i++) { f.advance(1); const r = f.begin('sample:' + i, 'rule', 'member-b'); f.j.finish(r.id, 'succeeded'); }
  f.reopen();
  const first = f.j.list({ limit: 100 }), second = f.j.list({ limit: 100, before: first.at(-1).id });
  assert.equal(first.length, 100); assert.equal(second.length, 24);
  assert.equal(new Set([...first, ...second].map(r => r.id)).size, 124);
  assert.deepEqual(f.j.list({ memberId: 'member-a' }).map(r => r.id), [a.id]);
});

test('cross-kind target conflict is rejected without queueing or replay', async t => {
  const f = fixture(t), a = f.begin('a'), b = f.begin('b', 'lighting');
  let release, calls = 0;
  const pending = f.r.execute(a.id, action, entity, async () => {
    calls++; await new Promise(resolve => { release = resolve; }); return success();
  });
  await Promise.resolve();
  await assert.rejects(f.r.execute(b.id, { ...action, service: 'turn_off' }, entity, success), { code: 'target-conflict' });
  f.j.finish(b.id, 'conflict'); assert.equal(calls, 1);
  release(); await pending; f.j.finish(a.id, 'succeeded');
  assert.equal(f.j.get(b.id).status, 'conflict');
  const c = f.begin('c'); // settling window prevents immediate opposite commands, too
  await assert.rejects(f.r.execute(c.id, action, entity, success), { code: 'target-conflict' });
  f.advance(5001); await f.r.execute(c.id, action, entity, success);
});

test('common pause is persistent, invalidates old requests and does not rewrite grants', async t => {
  const f = fixture(t), a = f.begin('pause'); let release;
  const old = f.r.fence();
  const pending = f.r.execute(a.id, action, entity, async () => {
    await new Promise(resolve => { release = resolve; }); return success();
  }); await Promise.resolve();
  const control = f.j.control(); f.r.setPaused(true, control.revision);
  assert.equal(f.r.active, false); assert.equal(old(), false);
  assert.equal(f.j.get(a.id).status, 'uncertain');
  f.r.setPaused(false, f.j.control().revision); assert.equal(old(), false);
  release(); await assert.rejects(pending);
  assert.equal(f.j.targets().length, 1); assert.equal(f.j.get(a.id).status, 'uncertain');
  f.r.setPaused(true, f.j.control().revision); f.reopen(); assert.equal(f.r.active, false);
  assert.throws(() => f.r.setPaused(false, control.revision)); assert.equal(f.r.active, false);
});

test('timeout retains quarantine until pending request settles and explicit state acknowledgement', async t => {
  const f = fixture(t), a = f.begin('timeout'); let release;
  await assert.rejects(f.r.execute(a.id, action, entity, async () => {
    await new Promise(resolve => { release = resolve; }); return success();
  }, () => true, 5), { code: 'result-uncertain' });
  f.j.finish(a.id, 'failed'); assert.equal(f.j.get(a.id).status, 'uncertain');
  await assert.rejects(f.r.acknowledge(entity.entity_id, a.id, async () => ({ ...entity, state: 'on' })), { code: 'request-still-pending' });
  release(); for (let i = 0; i < 8; i++) await Promise.resolve();
  await assert.rejects(f.r.acknowledge(entity.entity_id, a.id, async () => ({ ...entity, state: 'unavailable' })));
  assert.equal(f.j.targets().length, 1);
  await f.r.acknowledge(entity.entity_id, a.id, async () => ({ ...entity, state: 'on' }));
  assert.equal(f.j.targets().length, 0); assert.equal(f.j.get(a.id).status, 'uncertain');
});

test('manual control fences the remaining steps of an automatic action', async t => {
  const f = fixture(t), a = f.begin('manual'); let release, calls = 0;
  const pending = f.r.execute(a.id, action, entity, async guarded => {
    guarded.automationGuard(); calls++;
    await new Promise(resolve => { release = resolve; });
    guarded.automationGuard(); calls++;
    return success();
  }); await Promise.resolve();
  f.r.observe({ type: 'command.requested', correlationId: 'manual-user-command', payload: { entityId: entity.entity_id } });
  release(); await assert.rejects(pending);
  assert.equal(calls, 1); assert.equal(f.j.get(a.id).status, 'uncertain'); assert.equal(f.j.targets().length, 1);
});

test('restart quarantines unfinished dispatches and never retries them', t => {
  const f = fixture(t), a = f.begin('orphan');
  assert.equal(f.j.acquire(a.id, entity.entity_id), true);
  f.reopen();
  assert.equal(f.j.get(a.id).status, 'uncertain'); assert.equal(f.j.targets()[0].uncertain, 1);
  assert.equal(f.j.acquire(f.begin('new').id, entity.entity_id), false);
});

test('canonical uncertain results override success events and appear once in history', () => {
  const result = buildAutomationTimeline({
    events: [{ id: 'evt', type: 'rule.completed', occurredAt: 1, correlationId: 'run', payload: {} }],
    activities: [{ id: 'run', source: 'automation', success: true }],
    runs: [{ id: 'run', startedAt: 1, kind: 'lighting', status: 'uncertain' }],
  });
  assert.equal(result.length, 1); assert.equal(result[0].status, 'uncertain');
});

test('administrative routes reject members, invalid revisions and oversize pages', async t => {
  const f = fixture(t);
  const route = createAutomationControlRoutes({ AutomationRuntime: f.r })[0];
  async function call(role, method, pathname, body, query = {}) {
    let code, data;
    const req = { account: { role }, method,
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body || {})); } };
    await route.handle(req, { writeHead(value) { code = value; }, end(value) { data = JSON.parse(value); } }, { pathname, query });
    return { code, data };
  }
  assert.equal((await call('member', 'GET', '/api/automation/runs')).code, 403);
  assert.equal((await call('guest', 'POST', '/api/automation/control', { paused: false, revision: 1 })).code, 403);
  assert.equal((await call('admin', 'GET', '/api/automation/runs', {}, { limit: '101' })).code, 400);
  assert.equal((await call('admin', 'POST', '/api/automation/control', { paused: true, revision: 0 })).code, 409);
  assert.equal((await call('admin', 'POST', '/api/automation/control', { paused: true, revision: 1 })).code, 200);
  assert.equal(f.r.active, false);
});

test('run storage write failure blocks dispatch and cannot be bypassed by resume', async t => {
  const db = new DatabaseSync(':memory:');
  const journal = createAutomationRunStore({ db });
  const r = createAutomationRuntime({ journal }); r.start();
  t.after(() => { r.stop(); db.close(); });
  const run = journal.begin({ episode: 'storage-failure', kind: 'rule', mode: 'auto' }).run;
  db.exec("CREATE TRIGGER synthetic_failure BEFORE INSERT ON automation_targets BEGIN SELECT RAISE(ABORT, 'synthetic'); END");
  let calls = 0;
  await assert.rejects(r.execute(run.id, action, entity, async () => { calls++; return success(); }));
  assert.equal(calls, 0); assert.equal(r.active, false);
  assert.throws(() => r.setPaused(false, 1)); assert.equal(r.active, false);
});

test('common pause blocks each subsequent HA POST in a multi-step climate adapter', async t => {
  const f = fixture(t), run = f.begin('multi-step'); let posts = 0;
  const { executeServiceSafeRaw } = require('../lib/services/device-actions').createDeviceActions({
    config: {}, haRequest: async method => {
      if (method === 'POST') { posts++; f.r.setPaused(true, f.j.control().revision); }
      return [];
    },
  });
  await assert.rejects(f.r.execute(run.id,
    { domain: 'climate', service: 'turn_on', params: { hvac_mode: 'cool', temperature: 24 } },
    { entity_id: 'climate.synthetic', state: 'off', attributes: {} }, executeServiceSafeRaw));
  assert.equal(posts, 1); assert.equal(f.j.get(run.id).status, 'uncertain');
});

test('quality reads canonical results without writing duplicate decisions', t => {
  const f = fixture(t), run = f.begin('quality'); let writes = 0, corrections = 0;
  const { DecisionQualityStore } = require('../lib/decision-quality');
  const quality = new DecisionQualityStore(path.join(os.tmpdir(), 'synthetic-no-quality-file'), { ledger: {
    loadDecisionRuns: () => [], loadCorrections: () => [],
    saveDecisionRun: () => writes++, saveCorrection: () => corrections++,
  } });
  quality.connectAutomationRuns(f.j);
  quality.observe({ type: 'rule.triggered', correlationId: run.id, occurredAt: 1, payload: {} });
  f.j.finish(run.id, 'uncertain');
  quality.observe({ type: 'rule.completed', correlationId: run.id, occurredAt: 2, payload: {} });
  assert.equal(writes, 0); assert.equal(quality.summary().metrics.success, 0);
  assert.equal(quality.summary().metrics.uncertain, 1);
  quality.recordCorrection({ correlationId: run.id });
  assert.equal(writes, 0); assert.equal(corrections, 1);
  assert.equal(quality.summary().metrics.corrected, 1);
});
