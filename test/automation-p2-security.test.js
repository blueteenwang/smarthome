const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDeviceActions } = require('../lib/services/device-actions');
const { createAutomationEngine } = require('../lib/services/automation-engine');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');

function engineFixture(t, rule, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automation-security-'));
  const configPath = path.join(dir, 'config.json');
  const config = { automation: { enabled: true, rules: [rule] } };
  fs.writeFileSync(configPath, JSON.stringify(config));
  const runtime = createAutomationRuntime();
  runtime.start();
  const engine = createAutomationEngine({
    runtime, config, CONFIG_PATH: configPath,
    ACTIVITY_HISTORY_PATH: path.join(dir, 'activity.json'),
    HomeState: { emit: event => ({ ...event, id: 'synthetic-event' }), snapshot: () => ({}) },
    currentAutomationEvidence: () => ({}),
    speakReply: async () => {},
    tryBroadcastIntent: () => ({ matched: false }),
    naturalizeReply: async () => 'synthetic result',
    ...overrides,
  });
  engine.load();
  t.after(() => {
    engine.stop(); runtime.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { engine, runtime };
}

test('device verification reaches the injected HA reader and succeeds on its first fresh state', async () => {
  let reads = 0, ingested = 0;
  const actions = createDeviceActions({
    config: {},
    haRequest: async (method, route) => {
      assert.equal(method, 'GET'); assert.equal(route, '/api/states/light.synthetic'); reads++;
      return { entity_id: 'light.synthetic', state: 'on', attributes: {} };
    },
    HomeState: { ingestHaStates() { ingested++; } },
  });
  const result = await actions.verifyActionRecord({ ok: true, entity_id: 'light.synthetic',
    domain: 'light', service: 'turn_on', requestedParams: {} });
  assert.equal(result.verified, true);
  assert.equal(result.attempts, 1); assert.equal(reads, 1); assert.equal(ingested, 1);
});

test('accepted but unverified structured actions never claim they were verified', async t => {
  const rule = { id: 'synthetic-unverified', name: '演示动作', enabled: true, dryRun: false,
    policy: { actionTarget: { entityId: 'media_player.synthetic', domain: 'media_player', service: 'volume_set' } } };
  const { engine, runtime } = engineFixture(t, rule, {
    haRequest: async () => ({ entity_id: 'media_player.synthetic', state: 'idle', attributes: {} }),
    executeServiceSafe: async () => [{ ok: true, verified: null }],
  });
  await engine._fireRule(engine.rules[0], 'synthetic');
  const result = runtime.records().list()[0];
  assert.doesNotMatch(result.presentation.reply, /已执行并验证/);
  assert.match(result.presentation.reply, /未验证|已受理/);
  assert.equal(result.actions[0].verified, false);
});

test('a multi-device run cannot report full success when later actions are revoked', async t => {
  const rule = { id: 'synthetic-partial', name: '演示多动作', enabled: true, dryRun: false,
    action: 'synthetic multi-device action' };
  let engine, revoked = false, calls = 0;
  const second = { domain: 'light', service: 'turn_on',
    get target_keyword() {
      if (!revoked) { revoked = true; engine.update(rule.id, { enabled: false }); }
      return 'synthetic-second';
    } };
  const fixture = engineFixture(t, rule, {
    processNLCommand: async () => ({ understood: true, actions: [
      { domain: 'light', service: 'turn_on', target_keyword: 'synthetic-first' }, second,
    ] }),
    haRequest: async () => [
      { entity_id: 'light.synthetic_first', state: 'off', attributes: { friendly_name: 'synthetic-first' } },
      { entity_id: 'light.synthetic_second', state: 'off', attributes: { friendly_name: 'synthetic-second' } },
    ],
    executeServiceSafe: async () => { calls++; return [{ ok: true, verified: true }]; },
  });
  engine = fixture.engine;
  await engine._fireRule(engine.rules[0], 'synthetic').catch(() => {});
  const result = fixture.runtime.records().list()[0];
  assert.equal(calls, 1); assert.equal(revoked, true);
  assert.notEqual(result.status, 'succeeded');
  assert.equal(result.presentation.success, false);
});
