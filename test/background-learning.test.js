const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationLearningBackground } = require('../lib/services/automation-learning-background');
const { RESERVATION } = require('../lib/automation-learning-budget');
const AT = Date.UTC(2026, 10, 10, 0);
const user = { id: 'fixture-account', memberId: 'fixture-member', role: 'admin' };
const scope = { sourceKey: 'fixture-source', modelRevision: 2, spaceIds: ['fixture-room'] };
function samples(at = AT, prefix = 'initial') {
  return [at - 86400000, at - 3600000, at - 1000].map((time, i) => ({ runId: prefix + i, sourceKey: scope.sourceKey, spaceId: scope.spaceIds[0], modelRevision: 2, entityId: 'light.fixture', domain: 'light', service: 'turn_on', params: {}, verified: true, origin: 'manual', manual: true, at: time, contextAt: time - 100, confidence: .9, occupancy: 'occupied', illuminance: 20 }));
}
function fixture(t, overrides = {}) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let at = AT, rows = samples(), calls = 0;
  const deps = { db, now: () => at, getScope: () => scope, getAccounts: () => [user], readSamples: async () => rows,
    readModelSettings: () => ({ baseUrl: 'https://model.example.invalid/v1', model: 'fixture-model', apiKey: 'synthetic-key' }),
    readPricing: () => ({ 'fixture-model': { in: .001, out: .002 } }),
    analyze: async (_u, check, options) => { check(); assert.equal(options.provider, 'model'); calls++; return { model: { status: 'completed' } }; }, ...overrides };
  const service = createAutomationLearningBackground(deps);
  return { db, deps, service, calls: () => calls, time: value => { at = value; }, rows: value => { rows = value; } };
}
function enable(service) { return service.configure(user, { enabled: true, expectedRevision: service.status(user).revision, consent: true }); }
test('default off, explicit consent and current session required', async t => {
  const f = fixture(t); await f.service.tick(); assert.equal(f.calls(), 0);
  assert.throws(() => f.service.configure(user, { enabled: true, expectedRevision: 0 }));
  assert.throws(() => f.service.configure(user, { enabled: true, expectedRevision: 0, consent: true }, () => { throw Error('session changed'); }));
  enable(f.service); await f.service.tick(); assert.equal(f.calls(), 1);
  assert.equal(f.service.status(user).budget.tokens, RESERVATION.tokens);
});
test('durable reservation and consumed evidence survive restart, deletion and failed attempt', async t => {
  const f = fixture(t, { analyze: async () => { throw Error('synthetic failure'); } }); enable(f.service);
  await f.service.tick(); assert.equal(f.service.status(user).budget.attempts, 1);
  f.time(AT + 7 * 3600000); f.rows([]); await f.service.tick(); f.rows(samples());
  const restarted = createAutomationLearningBackground(f.deps); await restarted.tick();
  assert.equal(restarted.status(user).budget.attempts, 1);
});
test('new eligible evidence and global daily cap bound requests across policy changes', async t => {
  const f = fixture(t); enable(f.service); await f.service.tick();
  f.time(AT + 7 * 3600000); f.rows([...samples(), ...samples(AT + 7 * 3600000, 'next')]);
  await f.service.tick(); assert.equal(f.calls(), 2);
  const state = f.service.status(user);
  f.service.configure(user, { enabled: false, expectedRevision: state.revision }); enable(f.service);
  f.time(AT + 8 * 3600000); f.rows(samples(AT + 8 * 3600000, 'third'));
  await f.service.tick(); assert.equal(f.calls(), 2);
});
test('unknown remote price is blocked and credentials remain absent from status', t => {
  const f = fixture(t, { readPricing: () => ({}) }); assert.throws(() => enable(f.service), /价格/);
  assert.equal(JSON.stringify(f.service.status(user)).includes('synthetic-key'), false);
});
test('model setting change revokes standing policy permanently', async t => {
  let key = 'synthetic-one'; const f = fixture(t, { readModelSettings: () => ({ baseUrl: 'http://localhost:11434', model: 'fixture-model', apiKey: key }) });
  enable(f.service); key = 'synthetic-two'; await f.service.tick(); assert.equal(f.service.status(user).enabled, false);
  key = 'synthetic-one'; await f.service.tick(); assert.equal(f.calls(), 0); assert.equal(f.service.status(user).enabled, false);
});
test('restart offline and ordinary pause preserve consent until readiness returns', async t => {
  let ready = true, active = true;
  const f = fixture(t, { sourceReady: () => ready, canRun: () => active, getScope: () => { if (!ready) throw Error('not ready'); return scope; } });
  enable(f.service); ready = false;
  const restarted = createAutomationLearningBackground(f.deps);
  await restarted.tick(); assert.equal(restarted.status(user).enabled, true);
  assert.equal(restarted.status(user).reason, 'waiting_for_connection'); assert.equal(f.calls(), 0);
  ready = true; active = false; await restarted.tick();
  assert.equal(restarted.status(user).enabled, true); assert.equal(restarted.status(user).reason, 'paused');
  active = true; await restarted.tick(); assert.equal(f.calls(), 1);
});
test('three new same-day episodes can trigger using existing cross-day context', async t => {
  const f = fixture(t); enable(f.service); await f.service.tick();
  f.time(AT + 7 * 3600000);
  const added = samples().map((row, i) => ({ ...row, runId: 'same-day-' + i, at: AT + (i + 1) * 3600000, contextAt: AT + (i + 1) * 3600000 - 100 }));
  f.rows([...samples(), ...added]); await f.service.tick(); assert.equal(f.calls(), 2);
});
test('next check time includes Beijing day rollover when next reservation exceeds budget', async t => {
  for (const limits of [{ maxAttemptsPerDay: 1 }, { maxTokensPerDay: RESERVATION.tokens }, { maxCostPerDay: .04 }]) {
    const f = fixture(t);
    f.service.configure(user, { enabled: true, expectedRevision: 0, consent: true, limits });
    await f.service.tick(); f.time(AT + 7 * 3600000);
    const state = f.service.status(user);
    assert.equal(state.budget.attempts, 1);
    assert.equal(state.nextEligibleAt, Date.UTC(2026, 10, 10, 16));
  }
});
test('increasing interval immediately extends durable cooldown without resetting daily usage', async t => {
  const f = fixture(t); enable(f.service); await f.service.tick();
  f.service.configure(user, { enabled: true, expectedRevision: f.service.status(user).revision, consent: true, limits: { minIntervalMs: 24 * 3600000 } });
  assert.equal(f.service.status(user).budget.attempts, 1);
  assert.equal(f.service.status(user).nextEligibleAt, AT + 24 * 3600000);
  f.time(AT + 7 * 3600000); f.rows([...samples(), ...samples(AT + 7 * 3600000, 'longer')]);
  const restarted = createAutomationLearningBackground(f.deps); await restarted.tick(); assert.equal(f.calls(), 1);
  f.time(AT + 24 * 3600000); await restarted.tick(); assert.equal(f.calls(), 2);
  // A later shorter policy cannot erase an already committed long cooldown.
  restarted.configure(user, { enabled: true, expectedRevision: restarted.status(user).revision, consent: true });
  assert.equal(restarted.status(user).nextEligibleAt, AT + 48 * 3600000);
});
