const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createAutomationEngine } = require('../lib/services/automation-engine');

function fixture(t, { durationSec = 0, auto = false, twoRules = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-event-cause-'));
  const config = { automation: { enabled: true, rules: [] } }, configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify(config));
  let at = Date.now(), timerId = 0, logId = 0, calls = 0, releaseLookup;
  const timers = new Map(), errors = [], logs = [], actions = [], occupied = { 'synthetic-a': true, 'synthetic-b': true };
  const store = createAutomationDefinitionStore({ dataDir: dir, configPath, now: () => at }); store.open();
  const service = createAutomationDefinitionService({ store: store.aggregateStore(), validateScope: () => true,
    validateAuthority: () => true, now: () => at });
  const user = { role: 'admin', memberId: 'synthetic-owner' };
  const definitions = (twoRules ? ['synthetic-a', 'synthetic-b'] : ['synthetic-a']).map(space => service.create(user, {
    requestId: 'synthetic-create-' + space, mode: auto ? 'auto' : 'suggest', ...(auto ? { authorization: { confirmed: true } } : {}),
    draft: { name: 'Synthetic rule ' + space, scope: { spaceIds: [space], memberIds: [] },
      policy: { type: 'structured', config: { schemaVersion: 1, logic: 'all', durationSec,
        confidenceThreshold: 0.8, conditions: [{ kind: 'occupancy', space, operator: 'eq', value: 'occupied' }] } },
      actions: [{ entityId: 'light.' + space.replace('-', '_'), domain: 'light', service: 'turn_on', params: {} }],
      constraints: { cooldownSec: 2, reserved: false } },
  }));
  const runtime = createAutomationRuntime({ journal: store.executionStore(), now: () => at,
    setTimer(fn, delay) { const id = ++timerId; timers.set(id, { fn, at: at + delay }); return id; },
    clearTimer: id => timers.delete(id), onError: error => errors.push(error) });
  runtime.start();
  const engine = createAutomationEngine({ config, CONFIG_PATH: configPath, ACTIVITY_HISTORY_PATH: path.join(dir, 'activity.json'),
    definitionStore: store, definitionService: service, runtime, currentAutomationEvidence: () => ({}),
    HomeState: { emit(event) { const record = { ...event, id: 'synthetic-log-' + (++logId) }; logs.push(record); return record; },
      snapshot: () => ({ spaces: Object.fromEntries(Object.entries(occupied).map(([id, value]) => [id,
        { id, name: id, occupancy: { value: value ? 'occupied' : 'vacant', confidence: 1, updatedAt: Date.now() } }])) }) },
    haRequest: async (method, uri) => { if (releaseLookup) await releaseLookup.promise;
      return { entity_id: decodeURIComponent(uri.split('/').pop()), state: 'off', attributes: {} }; },
    executeServiceSafe: async action => { calls++; actions.push(action); return [{ ok: true, verified: true }]; },
    speakReply: async () => ({ ok: false, reason: 'disabled' }),
  });
  engine.load(); const unsubscribe = service.subscribe(() => engine.refreshDefinitions());
  t.after(() => { unsubscribe(); engine.stop(); runtime.stop(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { engine, runtime, definitions, service, user, logs, actions, errors, calls: () => calls,
    runs: () => runtime.records().list(), occupied,
    event(id, spaceId = 'synthetic-a', extra = {}) { const event = { id, type: 'space.occupancy.observed', spaceId,
      occurredAt: at, observationKind: 'change', payload: { value: occupied[spaceId] ? 'occupied' : 'vacant' }, ...extra };
      engine.handleStateEvent(event); return event; },
    holdLookup() { let resolve; const promise = new Promise(r => { resolve = r; }); releaseLookup = { promise }; return resolve; },
    async advance(ms) { at += ms; for (const [id, timer] of [...timers]) if (timer.at <= at && timers.delete(id)) timer.fn();
      for (let count = 0; count < 100; count++) await Promise.resolve(); },
  };
}

test('an immediate real structured event persists the original cause while retaining the matched/triggered audit chain', async t => {
  const f = fixture(t, { auto: true }); f.event('synthetic-home-origin'); await f.advance(0);
  const run = f.runs()[0], matched = f.logs.find(event => event.type === 'rule.matched'), triggered = f.logs.find(event => event.type === 'rule.triggered');
  assert.equal(run.context.homeEventId, 'synthetic-home-origin');
  assert.equal(matched.causationId, run.context.homeEventId); assert.equal(triggered.causationId, matched.id);
  assert.equal(triggered.correlationId, run.id); assert.notEqual(run.context.homeEventId, matched.id);
  assert.equal(run.status, 'succeeded'); assert.equal(f.calls(), 1);
  assert.equal(run.context.definitionRevision, f.definitions[0].revision);
  assert.equal(run.context.authorizationRevision, f.definitions[0].authorization.revision);
  assert.equal(Object.hasOwn(f.actions[0], 'homeEventId'), false, 'provenance adds no device-action parameters');
});

test('a sustained coalesced condition retains its initiating immutable event, not a later observation or another rule cause', async t => {
  const f = fixture(t, { durationSec: 1, twoRules: true });
  const original = f.event('synthetic-first-a'); original.id = 'synthetic-mutated-after-delivery';
  await f.advance(500); f.event('synthetic-later-a'); f.event('synthetic-first-b', 'synthetic-b');
  await f.advance(500);
  const a = f.runs().find(run => run.definitionId === f.definitions[0].id);
  assert.equal(a.context.homeEventId, 'synthetic-first-a'); assert.equal(f.runs().length, 1);
  await f.advance(500);
  const b = f.runs().find(run => run.definitionId === f.definitions[1].id);
  assert.equal(b.context.homeEventId, 'synthetic-first-b'); assert.equal(f.runs().length, 2);
  f.event('synthetic-repeated-a'); await f.advance(2000); assert.equal(f.runs().length, 2);
  assert.equal(f.calls(), 0);
});

test('snapshot cancellation resets duration and the subsequent real episode receives only its own cause', async t => {
  const f = fixture(t, { durationSec: 1 }); f.event('synthetic-abandoned'); await f.advance(500);
  f.occupied['synthetic-a'] = false; f.event('synthetic-snapshot-stop', 'synthetic-a', { observationKind: 'snapshot' });
  await f.advance(1000); assert.equal(f.runs().length, 0);
  f.occupied['synthetic-a'] = true; f.event('synthetic-new-episode'); await f.advance(1000);
  assert.equal(f.runs()[0].context.homeEventId, 'synthetic-new-episode');
});

test('a cooldown match cannot rewrite an earlier run cause or become the cause of a later fresh episode', async t => {
  const f = fixture(t); f.event('synthetic-first-run'); await f.advance(0);
  f.occupied['synthetic-a'] = false; f.event('synthetic-exit-first');
  f.occupied['synthetic-a'] = true; f.event('synthetic-cooldown-match'); await f.advance(0);
  assert.equal(f.runs().length, 1); assert.equal(f.runs()[0].context.homeEventId, 'synthetic-first-run');
  const cooled = f.logs.find(event => event.type === 'rule.cooldown');
  assert.ok(cooled); assert.equal(f.logs.find(event => event.id === cooled.causationId).causationId, 'synthetic-cooldown-match');
  await f.advance(2100); f.occupied['synthetic-a'] = false; f.event('synthetic-reset-condition');
  f.occupied['synthetic-a'] = true; f.event('synthetic-after-cooldown'); await f.advance(0);
  assert.equal(f.runs().length, 2);
  assert.equal(f.runs().find(run => run.context.homeEventId !== 'synthetic-first-run').context.homeEventId, 'synthetic-after-cooldown');
});

test('an already created event run retains its original cause while pause fences an asynchronous target lookup', async t => {
  const f = fixture(t, { auto: true }), release = f.holdLookup();
  f.event('synthetic-before-async-lookup'); await f.advance(0);
  const run = f.runs()[0]; assert.equal(run.status, 'running');
  assert.equal(run.context.homeEventId, 'synthetic-before-async-lookup');
  f.runtime.setPaused(true, f.runtime.records().control().revision); release(); await f.advance(0);
  const stopped = f.runtime.records().get(run.id);
  assert.notEqual(stopped.status, 'succeeded'); assert.equal(stopped.context.homeEventId, 'synthetic-before-async-lookup');
  assert.equal(f.calls(), 0); assert.deepEqual(stopped.actions, []);
});

test('manual and definition-save suggestion runs do not borrow a previously seen home event', async t => {
  const f = fixture(t); f.event('synthetic-prior-observation'); await f.advance(0);
  const manual = await f.engine.trigger(f.definitions[0].id);
  assert.equal(Object.hasOwn(manual.context, 'homeEventId'), false);
  f.runtime.cancelPrefix('rule:');
  f.engine.handleStateEvent({ type: 'automation.definition.saved', suggestionsOnly: true, id: 'synthetic-not-home-event' });
  await f.advance(0);
  const saved = f.runs().find(run => run.id !== manual.id && run.context.homeEventId !== 'synthetic-prior-observation');
  assert.ok(saved); assert.equal(Object.hasOwn(saved.context, 'homeEventId'), false);
  assert.equal(f.calls(), 0);
});

test('invalid or absent source IDs are not invented or truncated, and startup/snapshot alone creates no run', async t => {
  for (const id of [undefined, '', 7, {}, 'x'.repeat(257)]) {
    const f = fixture(t); assert.equal(f.runs().length, 0);
    f.event('synthetic-snapshot', 'synthetic-a', { observationKind: 'snapshot' }); await f.advance(0);
    assert.equal(f.runs().length, 0);
    f.event(id); await f.advance(0);
    assert.equal(f.runs().length, 1); assert.equal(Object.hasOwn(f.runs()[0].context, 'homeEventId'), false);
  }
});

test('pause/restart and definition replacement fence scheduled old causes without replaying them', async t => {
  for (const action of ['pause', 'restart', 'definition']) {
    const f = fixture(t, { durationSec: 1 }); f.event('synthetic-cancelled-' + action); await f.advance(500);
    if (action === 'pause') { f.runtime.setPaused(true, f.runtime.records().control().revision); f.runtime.setPaused(false, f.runtime.records().control().revision); }
    else if (action === 'restart') { f.runtime.stop(); f.runtime.start(); }
    else f.service.update(f.user, f.definitions[0].id, { requestId: 'synthetic-edit', expectedRevision: f.definitions[0].revision,
      patch: { name: 'Synthetic renamed rule' } });
    await f.advance(1000); assert.equal(f.runs().length, 0);
    f.event('synthetic-current-' + action); await f.advance(1000);
    assert.equal(f.runs().length, 1); assert.equal(f.runs()[0].context.homeEventId, 'synthetic-current-' + action);
    assert.equal(f.calls(), 0); assert.deepEqual(f.errors, []);
  }
});
