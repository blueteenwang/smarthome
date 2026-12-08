const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { careIdentityFixture, deferred } = require('./helpers/household-care-identity-fixture');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { MemoryStore } = require('../vendor/memory-core/lib/memory-store');
const { Preferences } = require('../vendor/memory-core/lib/preferences');

function fixture(t) {
  const store = new MemoryStore(':memory:');
  const preferences = new Preferences(store);
  const memberId = 'synthetic_owner';
  const input = {
    homeId: 'home', memberId, actorId: memberId, spaceId: 'room',
    scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening',
    value: 40, expectedMemoryId: null, requestId: 'synthetic-preference-first',
  };
  const memory = preferences.set(input);
  const clock = () => new Date(2026, 0, 1, 20).getTime();
  const db = new DatabaseSync(':memory:');
  const runtime = createAutomationRuntime({
    now: clock, journal: createAutomationRunStore({ db, now: clock }),
  });
  let revision = 'source-a:0', reader, currentReader;
  const f = careIdentityFixture(t, {
    runtime,
    readMemories: async user => {
      const rows = store.recall({ homeId: 'home', namespace: 'preferences', scopeId: user.memberId, limit: 200 });
      return reader ? reader(user, rows) : rows;
    },
    readCurrentPreference: (user, id) => {
      const row = store.get(id);
      const own = row?.scopeId === user.memberId ? row : null;
      return currentReader ? currentReader(user, id, own) : own;
    },
    getPreferenceRevision: () => revision,
  });
  runtime.start();
  f.care.start();
  f.care.configure(f.user, f.plan);
  f.care.confirm(f.user, 'room');
  t.after(() => { runtime.stop(); db.close(); store.close(); });
  return {
    ...f, runtime, store, preferences, input, memory,
    setRevision: value => { revision = value; },
    setReader: fn => { reader = fn; },
    setCurrentReader: fn => { currentReader = fn; },
  };
}

async function queuedDispatch(t, f) {
  const entered = deferred(), release = deferred(), execute = f.runtime.execute;
  t.after(() => release.resolve());
  f.runtime.execute = async (...args) => {
    entered.resolve();
    await release.promise;
    return execute(...args);
  };
  const task = f.care.tick();
  await entered.promise;
  return { task, release: release.resolve };
}

test('actual embedded withdrawal while a final dispatch waits blocks the old command', async t => {
  const f = fixture(t), gate = await queuedDispatch(t, f);
  const forgotten = f.preferences.withdraw({ homeId: 'home', memberId: f.user.memberId, memoryId: f.memory.id });
  assert.equal(forgotten.status, 'forgotten');
  assert.equal(f.store.recall({ homeId: 'home', namespace: 'preferences', scopeId: f.user.memberId }).length, 0);
  gate.release();
  await gate.task;
  assert.equal(f.calls(), 0);
  assert.ok(f.care.list(f.user).sessions.every(session => session.verified !== true));
});

test('a same-brightness new approved version cannot reuse a queued old preference', async t => {
  const f = fixture(t), gate = await queuedDispatch(t, f);
  const updated = f.preferences.set({ ...f.input, expectedMemoryId: f.memory.id, requestId: 'synthetic-preference-second' });
  assert.notEqual(updated.id, f.memory.id);
  gate.release();
  await gate.task;
  assert.equal(f.calls(), 0);
});

test('pending mutations reject evaluation until a new stable preference revision is read', async t => {
  const f = fixture(t);
  f.setRevision(null);
  await f.care.tick();
  assert.equal(f.calls(), 0);
  assert.equal(f.care.list(f.user).sessions.length, 0);
  f.setRevision('source-a:2');
  await f.care.tick();
  assert.equal(f.calls(), 1);
  assert.equal(f.care.list(f.user).sessions[0].verified, true);
});

test('a source or mutation generation change discards an old read without revoking later evaluation', async t => {
  const f = fixture(t), entered = deferred(), release = deferred();
  t.after(() => release.resolve());
  f.setReader(async (_user, rows) => { entered.resolve(); await release.promise; return rows; });
  const task = f.care.tick();
  await entered.promise;
  f.setRevision(null);
  f.setRevision('source-b:2');
  release.resolve();
  await task;
  assert.equal(f.calls(), 0);
  assert.equal(f.care.list(f.user).sessions.length, 0);
  f.setReader(null);
  await f.care.tick();
  assert.equal(f.calls(), 1);
});

test('a preference withdrawn before an observation runner settles cannot produce a stale suggestion', async t => {
  const f = fixture(t);
  const plan = f.care.list(f.user).plans[0];
  f.care.configure(f.user, { ...f.plan, id: plan.id, mode: 'observe', authorize: false });
  let scheduled = false;
  f.setCurrentReader((_user, _id, row) => {
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(() => f.preferences.withdraw({ homeId: 'home', memberId: f.user.memberId, memoryId: f.memory.id }));
    }
    return row;
  });
  await f.care.tick();
  assert.equal(f.store.get(f.memory.id), null);
  assert.equal(f.calls(), 0);
  assert.ok(f.care.list(f.user).sessions.every(session => session.observedProposal !== true));
});
