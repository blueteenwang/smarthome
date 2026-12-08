const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createHouseholdCare } = require('../lib/services/household-care');
const { verifyLightTarget } = require('../lib/light-verification');
const { projectSession } = require('../lib/automation-session-result');

function fixture(t, { failure = false, gated = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-session-value-'));
  const at = new Date(2026, 0, 1, 20).getTime(), user = { id: 'synthetic-user', memberId: 'synthetic-user', role: 'admin' };
  const fact = value => ({ value, updatedAt: at, since: at - 20000, confidence: 0.95 });
  const state = { revision: 1, spaces: { room: { id: 'room', occupancy: fact('occupied'), environment: { illuminance: fact(20) } } },
    devices: { 'light.synthetic': { entityId: 'light.synthetic', domain: 'light', spaceId: 'room', available: true,
      state: fact('off'), attributes: { supported_color_modes: ['brightness'] } } } };
  const memory = { id: 'synthetic-preference', kind: 'preference', status: 'active', predicate: 'preference.approved',
    scopeId: user.memberId, value: 45, metadata: { context: { spaceId: 'room', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' } } };
  let care, runtime, db, calls = 0, release, entered;
  const dispatched = new Promise(resolve => { entered = resolve; });
  const gate = gated ? new Promise(resolve => { release = resolve; }) : Promise.resolve();
  let physical = { entity_id: 'light.synthetic', state: 'off', attributes: { supported_color_modes: ['brightness'] } };
  const args = { dataDir: dir, now: () => at, getUsers: () => [user], snapshot: () => structuredClone(state),
    resolveSpace: device => device.spaceId, readMemories: async () => [memory], isPerceptionEnabled: () => false,
    biometrics: { status: () => ({}), count: () => 0 }, getEntity: async () => structuredClone(physical),
    executeServiceSafe: async action => {
      calls++; entered(action.params.brightness_pct); await gate;
      if (failure) throw Error('synthetic-dispatch-uncertain');
      physical = { ...physical, state: 'on', attributes: { ...physical.attributes, brightness: Math.round(action.params.brightness_pct * 255 / 100) } };
      state.devices['light.synthetic'].state.value = 'on'; state.devices['light.synthetic'].attributes.brightness = physical.attributes.brightness;
      return [{ ok: true, verified: verifyLightTarget(physical, action) }];
    } };
  function open() {
    db = new DatabaseSync(path.join(dir, 'runs.sqlite'));
    const journal = createAutomationRunStore({ db, now: () => at });
    runtime = createAutomationRuntime({ journal, now: () => at });
    care = createHouseholdCare({ ...args, runtime }); runtime.start(); care.start();
  }
  open(); care.configure(user, { spaceId: 'room', entityId: 'light.synthetic', mode: 'execute', minBrightness: 20, maxBrightness: 80, authorize: true });
  care.confirm(user, 'room');
  t.after(() => { care.stop(); runtime.stop(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { user, memory, state, dir, dispatched, release: () => release(), calls: () => calls,
    get care() { return care; }, get runtime() { return runtime; }, physical: () => physical,
    reopen() { care.stop(); runtime.stop(); db.close(); open(); } };
}

test('verifying is not completed early and the verified command target survives canonical projection and process-store reopening', async t => {
  const f = fixture(t, { gated: true }), executing = f.care.tick();
  assert.equal(await f.dispatched, 45);
  const pending = f.care.list(f.user).sessions[0], run = f.runtime.records().get(pending.runId);
  assert.equal(run.status, 'running'); assert.equal(run.completedAt, undefined);
  assert.equal(run.result, undefined); assert.equal(pending.verified, false);
  f.release(); await executing;
  const session = f.care.session(f.user, run.id), completed = f.runtime.records().get(run.id);
  assert.equal(completed.status, 'succeeded'); assert.equal(completed.result.brightness, 45); assert.equal(completed.result.verified, true);
  assert.equal(session.brightness, 45); assert.equal(session.verified, true); assert.equal(f.calls(), 1);
  assert.equal(f.physical().attributes.brightness, 115, 'raw HA readback remains distinct from target percentage');
  const reference = JSON.parse(fs.readFileSync(path.join(f.dir, 'household-care.json'), 'utf8')).sessions[0];
  assert.equal(reference.brightness, undefined); assert.equal(reference.verified, undefined);
  f.memory.value = 75; f.state.devices['light.synthetic'].attributes.brightness = 200;
  f.reopen();
  const restored = f.care.session(f.user, run.id);
  assert.equal(restored.brightness, 45); assert.equal(restored.verified, true);
  await f.care.tick(); assert.equal(f.calls(), 1, 'reading/restarting history does not dispatch again');
});

test('uncertain execution may retain its intended target but cannot gain a verified result through projection or restart', async t => {
  const f = fixture(t, { failure: true }); await f.care.tick();
  const session = f.care.list(f.user).sessions[0], run = f.runtime.records().get(session.runId);
  assert.equal(run.status, 'uncertain'); assert.equal(run.result.brightness, 45); assert.equal(run.result.verified, false);
  assert.equal(session.brightness, 45); assert.equal(session.verified, false);
  f.reopen(); assert.equal(f.care.session(f.user, run.id).verified, false);
  assert.equal(f.care.session(f.user, run.id).brightness, 45);
});

test('old canonical histories with no target do not borrow a value from a mutable session reference', () => {
  const projected = projectSession({ runId: 'synthetic-old', mode: 'execute', brightness: 75 },
    { id: 'synthetic-old', status: 'succeeded', result: { outcome: 'verified', verified: true } });
  assert.equal(projected.brightness, undefined); assert.equal(projected.verified, true);
});

test('actual experience summary distinguishes verified targets, legacy missing values, proposals and unverified commands', () => {
  const source = fs.readFileSync(require.resolve('../household-care.js'), 'utf8');
  const start = source.indexOf('  function sessionTime('), end = source.indexOf('\n  let openedTargetRun', start);
  const context = vm.createContext({ experienceSpaceNames: new Map([['room', '示例书房']]) });
  vm.runInContext(source.slice(start, end) + ';globalThis.summary=sessionSummary;', context);
  assert.match(context.summary({ spaceId: 'room', mode: 'execute', brightness: 45, verified: true }), /目标亮度45% · 已验证/);
  assert.match(context.summary({ mode: 'execute', verified: true }), /已验证，未记录当时亮度/);
  assert.match(context.summary({ mode: 'observe', brightness: 45, verified: false }), /建议亮度（未执行） 45%/);
  for (const outcome of ['failed', 'uncertain', 'verifying']) {
    const text = context.summary({ mode: 'execute', brightness: 45, outcome, verified: false });
    assert.match(text, /目标亮度.*45%.*尚未验证/); assert.doesNotMatch(text, /已验证/);
  }
});
