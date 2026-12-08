const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
const { createAutomationEngine } = require('../lib/services/automation-engine');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-aggregate-runtime-'));
  const config = { automation: { rules: [], enabled: true } }, file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify(config));
  const store = createAutomationDefinitionStore({ dataDir: dir, configPath: file }); store.open();
  const service = createAutomationDefinitionService({ store: store.aggregateStore(), validateScope: () => true, validateAuthority: () => true });
  const user = { role: 'admin', memberId: 'synthetic-admin' };
  const definition = service.create(user, { requestId: 'create', mode: 'auto', authorization: { confirmed: true }, draft: {
    name: '演示固定设备动作', scope: { spaceIds: ['room'], memberIds: [] },
    policy: { type: 'structured', config: { schemaVersion: 1, logic: 'all', durationSec: 0,
      confidenceThreshold: 0.8, conditions: [{ kind: 'occupancy', space: 'room', operator: 'eq', value: 'occupied' }] } },
    actions: [{ entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: { brightness_pct: 45 } }],
  } });
  const runtime = createAutomationRuntime({ journal: store.executionStore() }); runtime.start();
  let release, sent = 0, received, evidenceAge = 0;
  const engine = createAutomationEngine({ definitionStore: store, definitionService: service, runtime,
    config, CONFIG_PATH: file, ACTIVITY_HISTORY_PATH: path.join(dir, 'activity.json'),
    HomeState: { emit: e => ({ id: 'event', ...e }), snapshot: () => ({ spaces: { room: { id: 'room', occupancy: { value: 'occupied', confidence: 1, updatedAt: Date.now() - evidenceAge } } } }) }, currentAutomationEvidence: () => ({}),
    haRequest: async () => { await new Promise(resolve => { release = resolve; }); return { entity_id: 'light.synthetic', state: 'off', attributes: {} }; },
    executeServiceSafe: async action => { sent++; received = action; return [{ ok: true, verified: true }]; },
  });
  engine.load(); service.subscribe(() => engine.refreshDefinitions());
  t.after(() => { engine.stop(); runtime.stop(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { service, user, definition, engine, runtime, release: () => release(), sent: () => sent, received: () => received, age: value => { evidenceAge = value; } };
}
test('a canonical rule dispatches the exact bound parameters and records definition/grant versions', async t => {
  const f = fixture(t), running = f.engine.trigger(f.definition.id); f.release(); await running;
  assert.equal(f.sent(), 1); assert.equal(f.received().params.brightness_pct, 45);
  const run = f.runtime.records().list()[0];
  assert.equal(run.definitionId, f.definition.id); assert.equal(run.context.definitionRevision, f.definition.revision);
  assert.equal(run.context.authorizationRevision, f.definition.authorization.revision);
});
test('editing a rule while target lookup is in flight cancels the old grant before any dispatch', async t => {
  const f = fixture(t), running = f.engine.trigger(f.definition.id);
  const updated = f.service.update(f.user, f.definition.id, { requestId: 'change-target', expectedRevision: f.definition.revision,
    patch: { actions: [{ entityId: 'light.synthetic_other', domain: 'light', service: 'turn_on', params: {} }] } });
  assert.equal(updated.mode, 'suggest'); f.release(); await running;
  assert.equal(f.sent(), 0); assert.notEqual(f.runtime.records().list()[0].status, 'succeeded');
});

test('saving starts a matching suggestion against current facts, while the same hook never runs auto definitions', async t => {
  const f = fixture(t);
  f.engine.evaluateSuggestions(); await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(f.runtime.records().list().length, 0);
  f.service.update(f.user, f.definition.id, { requestId: 'suggest-only', expectedRevision: f.definition.revision, mode: 'suggest' });
  f.engine.evaluateSuggestions(); await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(f.runtime.records().list()[0].status, 'suggested'); assert.equal(f.sent(), 0);
});

test('facts that become stale during the asynchronous target lookup cannot produce a device action', async t => {
  const f = fixture(t), running = f.engine.trigger(f.definition.id);
  f.age(70000); f.release(); await running;
  assert.equal(f.sent(), 0); assert.notEqual(f.runtime.records().list()[0].status, 'succeeded');
});
