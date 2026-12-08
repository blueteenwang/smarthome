const test = require('node:test');
const assert = require('node:assert/strict');
const { createAutomationDefinitionRoutes } = require('../lib/routes/automation-definitions');
const { createAutomationScope } = require('../lib/services/automation-scope');
const admin = { id: 'synthetic-admin', memberId: 'synthetic-admin', role: 'admin' };
function response() {
  return { status: null, body: null, writeHead(status) { this.status = status; }, end(value) { this.body = JSON.parse(value); } };
}
function request(method, input, beforeChunk = () => {}, account = admin) {
  return { method, account, async *[Symbol.asyncIterator]() { beforeChunk(); yield Buffer.from(JSON.stringify(input)); } };
}
test('P4 authoring rejects role or member revocation after the upload before touching the writer', async () => {
  let calls = 0;
  const route = createAutomationDefinitionRoutes({ service: { create() { calls++; } },
    accounts: { session: req => req.afterUpload }, getOptions() {}, refresh() {} })[0];
  for (const identity of [null, { ...admin, role: 'member' }, { ...admin, memberId: 'another-admin' }]) {
    const req = request('POST', { draft: {}, mode: 'auto', authorization: { confirmed: true } });
    req.afterUpload = identity;
    const res = response();
    await route.handle(req, res, { pathname: '/api/automations' });
    assert.equal(res.status, 401);
  }
  assert.equal(calls, 0);
});
test('P4 authoring uses the current session actor and does not forward top-level grant or identity forgery', async () => {
  let received, refreshed = 0;
  const route = createAutomationDefinitionRoutes({ service: { create(actor, input) { received = { actor, input }; return { id: 'synthetic-definition' }; } },
    accounts: { session: () => admin }, getOptions() {}, refresh() { refreshed++; } })[0];
  const draft = { kind: 'structured', scope: { memberIds: ['synthetic-member'], spaceIds: ['synthetic-space'] } };
  const req = request('POST', { draft, mode: 'suggest', requestId: 'synthetic-request',
    memberId: 'forged-member', actor: { role: 'admin', memberId: 'forged-member' },
    grant: { active: true, entityIds: ['light.unrelated'] }, generation: 999 });
  const res = response();
  await route.handle(req, res, { pathname: '/api/automations' });
  assert.equal(res.status, 200);
  assert.equal(res.body.deviceAction, false);
  assert.equal(received.actor.memberId, admin.memberId);
  assert.deepEqual(received.input, { draft, mode: 'suggest', requestId: 'synthetic-request', authorization: undefined });
  assert.equal(refreshed, 1);
});
test('P4 authoring requires admin before all reads and rejects oversized mutation before dispatch', async () => {
  const service = new Proxy({}, { get() { throw Error('writer or private reader accessed'); } });
  const route = createAutomationDefinitionRoutes({ service, accounts: { session: () => admin }, getOptions() { throw Error('private options accessed'); }, refresh() {} })[0];
  for (const pathname of ['/api/automations', '/api/automations/options', '/api/automations/synthetic-definition']) {
    const res = response();
    await route.handle(request('GET', {}, () => {}, { memberId: 'synthetic-member', role: 'member' }), res, { pathname });
    assert.equal(res.status, 403);
  }
  const res = response();
  await route.handle(request('POST', { text: 'x'.repeat(65537) }), res, { pathname: '/api/automations' });
  assert.equal(res.status, 413);
});
test('P4 legacy rule mutation routes retire before parsing bodies or mutating engine caches', async () => {
  const { createAutomationRoutes } = require('../lib/routes/automation');
  const routes = createAutomationRoutes({ definitionService: {}, AutomationEngine: new Proxy({}, { get() { throw Error('legacy engine accessed'); } }) });
  for (const [method, pathname] of [['POST', '/api/rules'], ['PUT', '/api/rules/synthetic-id'],
    ['DELETE', '/api/rules/synthetic-id'], ['POST', '/api/automation/toggle']]) {
    const req = { method }, res = response();
    const route = routes.find(item => item.matches(req, pathname));
    assert.ok(route);
    await route.handle(req, res, { pathname });
    assert.equal(res.status, 410);
    assert.equal(res.body.deviceAction, false);
  }
});
test('P4 direct legacy engine writers reject without changing cached rule definitions', () => {
  const { createAutomationEngine } = require('../lib/services/automation-engine');
  const engine = createAutomationEngine({ definitionService: {}, config: {} });
  engine.rules = [{ id: 'synthetic-rule', enabled: true, dryRun: true }];
  engine.enabled = false;
  const before = structuredClone(engine.rules);
  for (const operation of [() => engine.add({ id: 'forged-rule' }), () => engine.update('synthetic-rule', { dryRun: false }),
    () => engine.remove('synthetic-rule'), () => engine.save()]) assert.throws(operation, { statusCode: 410 });
  assert.deepEqual(engine.rules, before);
  assert.equal(engine.enabled, false);
});
test('P4 effect scope validates live authority, explicit member selection, target space and availability', () => {
  const users = [{ ...admin }, { memberId: 'synthetic-member', role: 'member' }, { memberId: 'another-member', role: 'member' }];
  const state = { spaces: { room: { id: 'synthetic-space' }, other: { id: 'other-space' } },
    devices: { light: { entityId: 'light.synthetic', domain: 'light', spaceId: 'synthetic-space', available: true } } };
  const scope = createAutomationScope({ users: () => users, snapshot: () => state, resolveSpace: d => d.spaceId });
  const definition = { scope: { memberIds: ['synthetic-member'], spaceIds: ['synthetic-space'] }, policy: { type: 'lighting' },
    actions: [{ entityId: 'light.synthetic', domain: 'light', service: 'turn_on' }] };
  const before = structuredClone(definition);
  assert.equal(scope.validateScope(definition, admin), true);
  assert.deepEqual(definition, before);
  users[0].disabled = true;
  assert.throws(() => scope.validateScope(definition, admin), { code: 'AUTOMATION_AUTHORITY_REVOKED' });
  users[0].disabled = false; users[0].role = 'member';
  assert.throws(() => scope.validateScope(definition, admin), { code: 'AUTOMATION_AUTHORITY_REVOKED' });
  users[0].role = 'admin'; users[1].disabled = true;
  assert.throws(() => scope.validateScope(definition, admin), { code: 'AUTOMATION_SCOPE_INVALID' });
  users[1].disabled = false; state.devices.light.spaceId = 'other-space';
  assert.throws(() => scope.validateScope(definition, admin), { code: 'AUTOMATION_TARGET_INVALID' });
  state.devices.light.spaceId = 'synthetic-space'; state.devices.light.available = false;
  assert.throws(() => scope.validateScope(definition, admin), { code: 'AUTOMATION_TARGET_INVALID' });
});
function aggregateFixture(t, legacy = { schemaVersion: 1, migration: { phase: 'active' }, records: [], settings: {} }) {
  const db = new (require('node:sqlite').DatabaseSync)(':memory:');
  t.after(() => db.close());
  const store = require('../lib/automation-aggregate-store').createAutomationAggregateStore({ db, readLegacy: () => legacy });
  const users = [{ ...admin }, { memberId: 'synthetic-member', role: 'member' }, { memberId: 'another-member', role: 'member' }];
  const scope = createAutomationScope({ users: () => users,
    snapshot: () => ({ spaces: { room: { id: 'synthetic-space' } }, devices: {
      target: { entityId: 'light.synthetic', domain: 'light', spaceId: 'synthetic-space', available: true },
    } }), resolveSpace: device => device.spaceId });
  const service = require('../lib/automation-definition-service').createAutomationDefinitionService({ store,
    validateScope: scope.validateScope, validateAuthority: id => users.some(user => user.memberId === id && user.role === 'admin' && !user.disabled) });
  const draft = { name: 'Synthetic automation', scope: { spaceIds: ['synthetic-space'], memberIds: [] },
    policy: { type: 'structured', config: { schemaVersion: 1, logic: 'all', durationSec: 10, confidenceThreshold: 0.65,
      conditions: [{ kind: 'occupancy', space: 'synthetic-space', operator: 'eq', value: 'occupied' }] } },
    actions: [{ entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {} }], constraints: { cooldownSec: 300, reserved: false } };
  return { db, store, service, users, draft };
}
function grantVersions(store, definition) {
  return { generation: store.meta().generation, revision: definition.revision, authorizationRevision: definition.authorization.revision };
}
test('P4 scope binding rejects action parameters that can overwrite the authorized HA target', t => {
  const f = aggregateFixture(t);
  for (const key of ['entity_id', 'device_id', 'area_id', 'floor_id', 'label_id', 'target', 'entityId', 'domain', 'service']) {
    const draft = structuredClone(f.draft);
    draft.actions[0].params[key] = 'light.unrelated';
    assert.throws(() => f.service.create(admin, { draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'override-' + key }),
      { code: 'AUTOMATION_ACTION_TARGET_OVERRIDE' });
  }
  assert.equal(f.service.list().length, 0);
});
test('P4 auto alone cannot authorize, and changing bound behavior revokes the old grant', t => {
  const f = aggregateFixture(t);
  assert.throws(() => f.service.create(admin, { draft: f.draft, mode: 'auto', requestId: 'missing-grant' }),
    { code: 'AUTOMATION_AUTHORIZATION_REQUIRED' });
  const first = f.service.create(admin, { draft: f.draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'explicit-grant' });
  const action = { ...f.draft.actions[0] }, versions = grantVersions(f.store, first);
  assert.equal(f.service.assertExecutable(first.id, versions, action), true);
  assert.throws(() => f.service.assertExecutable(first.id, { ...versions, generation: 'unrelated-generation' }, action), { code: 'AUTOMATION_GRANT_STALE' });
  const next = f.service.update(admin, first.id, { expectedRevision: first.revision, requestId: 'changed-behavior',
    patch: { constraints: { cooldownSec: 600, reserved: false } } });
  assert.equal(next.mode, 'suggest');
  assert.equal(next.authorization.status, 'revoked');
  assert.throws(() => f.service.assertExecutable(first.id, versions, action), { code: 'AUTOMATION_GRANT_STALE' });
  assert.throws(() => f.service.update(admin, first.id, { expectedRevision: first.revision, requestId: 'stale-write', patch: { name: 'Stale mutation' } }), { code: 'AUTOMATION_VERSION_CONFLICT' });
});
test('P4 each effect rejects live approval revocation and actions outside the saved grant', t => {
  const f = aggregateFixture(t);
  const definition = f.service.create(admin, { draft: f.draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'explicit-grant' });
  const versions = grantVersions(f.store, definition), action = f.draft.actions[0];
  for (const mutation of [{ entityId: 'light.unrelated' }, { service: 'turn_off' }, { params: { brightness_pct: 90 } }]) {
    assert.throws(() => f.service.assertExecutable(definition.id, versions, { ...action, ...mutation }), { code: 'AUTOMATION_ACTION_OUTSIDE_GRANT' });
  }
  f.users[0].disabled = true;
  assert.throws(() => f.service.assertExecutable(definition.id, versions, action), { code: 'AUTOMATION_AUTHORITY_REVOKED' });
});
test('P4 migration separates colliding legacy IDs and never promotes the old global rule switch into care authority', t => {
  const legacy = { schemaVersion: 1, migration: { phase: 'active' }, settings: { enabled: false }, records: [
    { kind: 'rule', payload: { id: 'synthetic-collision', name: 'Synthetic rule', enabled: true, dryRun: false,
      condition: 'Synthetic freeform', action: 'Synthetic unknown target' } },
    { kind: 'lighting', payload: { id: 'synthetic-collision', ownerId: admin.memberId, allowedMemberIds: ['synthetic-member'],
      mode: 'execute', version: 4, authorizedAt: 1000, spaceId: 'synthetic-space', entityId: 'light.synthetic', minBrightness: 10, maxBrightness: 80 } },
  ] };
  const f = aggregateFixture(t, legacy);
  const rule = f.service.findOrigin('rule', 'synthetic-collision'), care = f.service.findOrigin('lighting', 'synthetic-collision');
  assert.notEqual(rule.id, care.id);
  assert.equal(rule.mode, 'off');
  assert.equal(care.mode, 'suggest');
  assert.equal(rule.authorization.status, 'none');
  assert.equal(care.authorization.status, 'none');
  assert.deepEqual(care.scope.memberIds, ['synthetic-member']);
  assert.equal(rule.policy.type, 'legacy-text');
  assert.throws(() => f.service.update(admin, rule.id, { expectedRevision: rule.revision, requestId: 'unsafe-legacy-auto',
    mode: 'auto', authorization: { confirmed: true } }));
  assert.equal(f.service.get(care.id).revision, care.revision);
});
test('P4 compile remains a pure draft and manual triggering cannot bypass execution guards', async () => {
  const { EventEmitter } = require('node:events');
  const { createAutomationRoutes } = require('../lib/routes/automation');
  const engine = { rules: [{ id: 'synthetic-rule' }], mode: () => ({ canEvaluate: false }),
    trigger() { throw Error('blocked trigger dispatched'); }, add() { throw Error('compile wrote definition'); } };
  const routes = createAutomationRoutes({ definitionService: {}, AutomationEngine: engine, HomeState: { snapshot: () => ({ devices: {} }) } });
  const compileReq = new EventEmitter(); compileReq.method = 'POST';
  const compile = routes.find(item => item.matches(compileReq, '/api/rules/compile'));
  assert.ok(compile);
  const compiled = response();
  await compile.handle(compileReq, compiled, { pathname: '/api/rules/compile' });
  compileReq.emit('data', Buffer.from(JSON.stringify({ intent: '书房有人时打开演示灯' })));
  compileReq.emit('end');
  assert.equal(compiled.status, 200);
  assert.equal(compiled.body.saved, false);
  assert.equal(compiled.body.deviceAction, false);
  assert.equal(compiled.body.draft.dryRun, true);
  const req = { method: 'POST' }, res = response(), pathname = '/api/rules/synthetic-rule/trigger';
  const trigger = routes.find(item => item.matches(req, pathname));
  await trigger.handle(req, res, { pathname });
  assert.equal(res.status, 409);
});
test('P4 structured family-fact definitions cannot promise an unenforced personal-member or preference scope', t => {
  const f = aggregateFixture(t);
  for (const patch of [{ scope: { ...f.draft.scope, memberIds: ['synthetic-member'] } },
    { preferenceUse: { scene: 'evening-lighting', attribute: 'brightness' } }]) {
    assert.throws(() => f.service.create(admin, { draft: { ...f.draft, ...patch }, mode: 'suggest', requestId: 'invalid-personal-' + Object.keys(patch)[0] }));
  }
  assert.equal(f.service.list().length, 0);
});
test('P4 an in-flight accepted task cannot send its later effect after live approval revocation', async t => {
  const f = aggregateFixture(t);
  const definition = f.service.create(admin, { draft: f.draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'explicit-grant' });
  const journal = require('../lib/automation-run-store').createAutomationRunStore({ db: f.db });
  const runtime = require('../lib/lifecycle/automation-runtime').createAutomationRuntime({ journal });
  runtime.start(); t.after(() => runtime.stop());
  const run = journal.begin({ kind: 'rule', definitionId: definition.id, mode: 'auto', episode: 'synthetic-inflight' }).run;
  let resume, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const held = new Promise(resolve => { resume = resolve; });
  let posts = 0;
  const versions = grantVersions(f.store, definition), action = f.draft.actions[0];
  const operation = runtime.execute(run.id, action, { entity_id: action.entityId }, async guarded => {
    entered(); await held; guarded.automationGuard(); posts++;
    return [{ ok: true, verified: true }];
  }, () => f.service.assertExecutable(definition.id, versions, action));
  await ready;
  f.users[0].disabled = true;
  resume();
  await assert.rejects(operation, { code: 'AUTOMATION_AUTHORITY_REVOKED' });
  assert.equal(posts, 0);
});
test('P4 rollback retires the old writer and fences old generation through safe remigration', t => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
  const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-p4-switch-'));
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ automation: { enabled: false, rules: [] } }));
  fs.writeFileSync(path.join(dir, 'household-care.json'), JSON.stringify({ version: 1, profiles: {}, plans: [], sessions: [] }));
  const owner = createAutomationDefinitionStore({ dataDir: dir, configPath });
  t.after(() => { owner.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  owner.open();
  const store = owner.aggregateStore(), service = createAutomationDefinitionService({ store, validateScope() {}, validateAuthority() {} });
  const draft = { name: 'Synthetic retained definition', scope: { spaceIds: ['synthetic-space'], memberIds: [] },
    policy: { type: 'structured', config: { schemaVersion: 1, logic: 'all', durationSec: 10, confidenceThreshold: .65,
      conditions: [{ kind: 'occupancy', space: 'synthetic-space', operator: 'eq', value: 'occupied' }] } },
    actions: [{ entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {} }] };
  const definition = service.create(admin, { draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'synthetic-create' });
  const versions = grantVersions(store, definition);
  assert.equal(service.assertExecutable(definition.id, versions, draft.actions[0]), true);
  assert.throws(() => owner.replace('rule', { items: [], settings: {} }, 1), { code: 'AUTOMATION_LEGACY_WRITER_RETIRED' });
  assert.throws(() => owner.read('lighting'), { code: 'AUTOMATION_LEGACY_WRITER_RETIRED' });
  owner.rollbackAggregate(store.meta().revision);
  assert.throws(() => service.assertExecutable(definition.id, versions, draft.actions[0]));
  const exported = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(exported.automation.enabled, false);
  assert.equal(exported.automation.rules.find(rule => rule.id === definition.id).dryRun, true);
  owner.remigrate(owner.summary().revision);
  const freshStore = owner.aggregateStore(), fresh = createAutomationDefinitionService({ store: freshStore });
  const migrated = fresh.findOrigin('rule', definition.id);
  assert.equal(migrated.id, definition.id);
  assert.equal(migrated.mode, 'off'); // The safe rollback exported the old rule gate as disabled.
  assert.notEqual(freshStore.meta().generation, versions.generation);
  assert.throws(() => fresh.assertExecutable(definition.id, versions, draft.actions[0]), { code: 'AUTOMATION_GRANT_STALE' });
});
test('P4 an unknown aggregate schema cannot be read or used to mutate definitions', t => {
  const f = aggregateFixture(t);
  const meta = f.store.meta();
  f.db.prepare('UPDATE automation_aggregate_meta SET body=? WHERE id=1').run(JSON.stringify({ ...meta, schemaVersion: 999 }));
  assert.throws(() => f.service.list(), { code: 'AUTOMATION_AGGREGATE_INVALID' });
  assert.throws(() => f.service.create(admin, { draft: f.draft, requestId: 'future-schema-write' }), { code: 'AUTOMATION_AGGREGATE_UNAVAILABLE' });
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM automation_aggregates').get().n, 0);
});
test('P4 retired care plan writers return 410 and leave the private legacy file unchanged', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-p4-retired-care-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'household-care.json');
  const raw = JSON.stringify({ version: 1, profiles: {}, plans: [], sessions: [] });
  fs.writeFileSync(file, raw);
  const care = require('../lib/services/household-care').createHouseholdCare({ dataDir: dir,
    definitionService: { project: () => ({ items: [], version: 1 }) }, getUsers: () => [admin], biometrics: {}, snapshot: () => ({ spaces: {}, devices: {} }) });
  const route = require('../lib/routes/care').createCareRoutes({ Care: care })[0];
  for (const pathname of ['/api/care/plans', '/api/care/pause', '/api/care/archive']) {
    const res = response();
    await route.handle(request('POST', { id: 'synthetic-plan', mode: 'execute', authorize: true }), res, { pathname });
    assert.equal(res.status, 410);
    assert.equal(res.body.deviceAction, false);
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
  }
});
test('P4 a canonical ID without an owned matching automatic run cannot bypass the final boundary', async t => {
  const { createAutomationDispatchAuthority } = require('../lib/automation-dispatch-authority');
  for (const scenario of ['no-lease', 'missing-guard', 'wrong-definition', 'preview', 'wrong-run-version']) {
    await t.test(scenario, sub => {
      const f = aggregateFixture(sub);
      const definition = f.service.create(admin, { draft: f.draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'explicit-grant' });
      const journal = require('../lib/automation-run-store').createAutomationRunStore({ db: f.db });
      const versions = grantVersions(f.store, definition);
      const context = { definitionRevision: definition.revision, authorizationRevision: definition.authorization.revision, generation: versions.generation };
      const run = journal.begin({ episode: 'synthetic-boundary', definitionId: scenario === 'wrong-definition' ? 'unrelated-definition' : definition.id,
        kind: scenario === 'preview' ? 'preview' : 'rule', mode: scenario === 'preview' ? 'suggest' : 'auto',
        context: scenario === 'wrong-run-version' ? { ...context, definitionRevision: definition.revision + 1 } : context }).run;
      if (scenario !== 'no-lease') assert.equal(journal.acquire(run.id, 'light.synthetic'), true);
      const action = { ...f.draft.actions[0], source: 'automation', automationId: definition.id, correlationId: run.id,
        ...context, automationGuard() {} };
      if (scenario === 'missing-guard') delete action.automationGuard;
      const authority = createAutomationDispatchAuthority({ definitions: f.service, records: () => journal });
      assert.throws(() => authority(action, { entity_id: 'light.synthetic' }));
    });
  }
});
test('P4 a newly authorized fixed action can use a reserved lamp through real ownership and grant checks', async t => {
  const f = aggregateFixture(t);
  const definition = f.service.create(admin, { draft: f.draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'explicit-grant' });
  const journal = require('../lib/automation-run-store').createAutomationRunStore({ db: f.db });
  const runtime = require('../lib/lifecycle/automation-runtime').createAutomationRuntime({ journal });
  runtime.start(); t.after(() => runtime.stop());
  const metadata = { definitionRevision: definition.revision, authorizationRevision: definition.authorization.revision, generation: f.store.meta().generation };
  const run = journal.begin({ episode: 'synthetic-reserved-target', definitionId: definition.id, kind: 'rule', mode: 'auto', context: metadata }).run;
  const authority = require('../lib/automation-dispatch-authority').createAutomationDispatchAuthority({ definitions: f.service, records: () => journal });
  let posts = 0;
  const actions = require('../lib/services/device-actions').createDeviceActions({ config: {},
    assertAutomationWritable: authority, isCareReserved: (_id, action) => !action.automationId,
    HomeState: { emit: event => ({ ...event, id: 'synthetic-event' }), ingestHaStates() {} },
    haRequest: async (method, _path, input) => {
      if (method === 'POST') { posts++; assert.equal(input.entity_id, 'light.synthetic'); return {}; }
      return { entity_id: 'light.synthetic', state: 'on', attributes: {} };
    } });
  const action = { ...f.draft.actions[0], ...metadata, source: 'automation', automationId: definition.id, correlationId: run.id };
  const result = await runtime.execute(run.id, action, { entity_id: 'light.synthetic', state: 'off', attributes: {} }, actions.executeServiceSafe,
    () => f.service.assertExecutable(definition.id, grantVersions(f.store, definition), f.draft.actions[0]));
  assert.equal(posts, 1);
  assert.equal(result[0].verified, true);
});
test('P4 common resume preserves lighting revocation, while a new explicit grant can actually resume it', t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const f = aggregateFixture(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-p4-regrant-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const draft = { name: 'Synthetic lighting', scope: { spaceIds: ['synthetic-space'], memberIds: ['synthetic-member'] },
    policy: { type: 'lighting', config: {} }, actions: [{ entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 20, max: 80 } } }],
    preferenceUse: { scene: 'evening-lighting', attribute: 'brightness' }, constraints: { cooldownSec: 300, reserved: true } };
  const initial = f.service.create(admin, { draft, requestId: 'initial-suggestion' });
  const journal = require('../lib/automation-run-store').createAutomationRunStore({ db: f.db });
  const runtime = require('../lib/lifecycle/automation-runtime').createAutomationRuntime({ journal });
  const care = require('../lib/services/household-care').createHouseholdCare({ dataDir: dir, runtime,
    definitionStore: { assertHealthy() {} }, definitionService: f.service, getUsers: () => f.users,
    biometrics: {}, snapshot: () => ({ spaces: {}, devices: {} }) });
  f.service.subscribe(() => care.refreshDefinitions());
  runtime.start(); care.start();
  const unsubscribe = runtime.onPause(() => f.service.invalidateLightingGrants('common-pause'));
  t.after(() => { unsubscribe(); care.stop(); runtime.stop(); });
  const first = f.service.update(admin, initial.id, { requestId: 'initial-grant', expectedRevision: initial.revision, mode: 'auto', authorization: { confirmed: true } });
  assert.equal(care.list(admin).plans[0].runtimeMode.canExecute, true);
  runtime.setPaused(true, journal.control().revision);
  runtime.setPaused(false, journal.control().revision);
  const revoked = f.service.get(first.id);
  assert.equal(revoked.mode, 'suggest');
  assert.equal(care.list(admin).plans[0].runtimeMode.canExecute, false);
  f.service.update(admin, first.id, { requestId: 'new-explicit-grant', expectedRevision: revoked.revision, mode: 'auto', authorization: { confirmed: true } });
  assert.equal(care.list(admin).plans[0].runtimeMode.canExecute, true);
});
test('P4 all supported policy evidence uses fresh updatedAt rather than a stable state age', () => {
  const { evaluateAutomationPolicy } = require('../lib/automation-policy-evidence');
  const now = 1000000;
  const conditions = [
    { kind: 'occupancy', space: 'room', operator: 'eq', value: 'occupied' },
    { kind: 'environment', space: 'room', metric: 'illuminance', operator: 'lt', value: 80 },
    { kind: 'device', entityId: 'light.synthetic', operator: 'eq', value: 'off' },
    { kind: 'activity', space: 'room', operator: 'contains', value: 'reading' },
  ];
  for (const condition of conditions) {
    const evidence = { value: condition.kind === 'occupancy' ? 'occupied' : condition.kind === 'environment' ? 20 : condition.kind === 'device' ? 'off' : 'reading', confidence: 1, since: 1, updatedAt: now };
    const state = { spaces: { room: { id: 'room', occupancy: evidence, environment: { illuminance: evidence } } },
      devices: { 'light.synthetic': { state: evidence } }, activities: { activity: { spaceId: 'room', label: evidence } } };
    const policy = { logic: 'all', confidenceThreshold: .65, conditions: [condition] };
    assert.equal(evaluateAutomationPolicy(policy, state, { now }).matched, true, condition.kind);
    evidence.updatedAt = now - 60000;
    assert.equal(evaluateAutomationPolicy(policy, state, { now }).matched, true, condition.kind + ' boundary');
    for (const bad of [undefined, NaN, now + 1, now - 60001]) {
      evidence.updatedAt = bad;
      assert.equal(evaluateAutomationPolicy(policy, state, { now }).matched, false, condition.kind);
    }
    evidence.updatedAt = now; evidence.expiresAt = now;
    assert.equal(evaluateAutomationPolicy(policy, state, { now }).matched, false, condition.kind + ' expired');
  }
});
test('P4 each physical step rechecks evidence and stops later climate POSTs after it becomes stale', async () => {
  const { evaluateAutomationPolicy } = require('../lib/automation-policy-evidence');
  const now = 1000000, evidence = { value: 'occupied', confidence: 1, updatedAt: now };
  const state = { spaces: { room: { id: 'room', occupancy: evidence } } };
  const policy = { logic: 'all', confidenceThreshold: .65, conditions: [{ kind: 'occupancy', space: 'room', operator: 'eq', value: 'occupied' }] };
  const posts = [];
  const actions = require('../lib/services/device-actions').createDeviceActions({ config: {},
    HomeState: { emit: event => ({ ...event, id: 'synthetic-event' }), ingestHaStates() {} },
    haRequest: async (method, route) => {
      if (method === 'POST') { posts.push(route); evidence.updatedAt = now - 60001; return {}; }
      return { entity_id: 'climate.synthetic', state: 'cool', attributes: { temperature: 20, fan_mode: 'low' } };
    } });
  const result = await actions.executeServiceSafe({ domain: 'climate', service: 'turn_on',
    params: { hvac_mode: 'cool', temperature: 24, fan_mode: 'high' }, automationGuard() {},
    evidenceGuard() { if (!evaluateAutomationPolicy(policy, state, { now }).matched) throw Error('synthetic stale evidence'); },
  }, { entity_id: 'climate.synthetic', state: 'off', attributes: {} });
  assert.deepEqual(posts, ['/api/services/climate/set_hvac_mode']);
  assert.equal(result.some(record => record.service === 'set_temperature' && record.ok), false);
  assert.equal(result.some(record => record.service === 'set_fan_mode' && record.ok), false);
});
test('P4 consuming a device-off precondition by a verified action does not make completion uncertain', async t => {
  const { createAutomationEngine } = require('../lib/services/automation-engine');
  const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
  const f = aggregateFixture(t), draft = structuredClone(f.draft);
  draft.policy.config.durationSec = 0;
  draft.policy.config.conditions = [{ kind: 'device', entityId: 'light.synthetic', operator: 'eq', value: 'off' }];
  const definition = f.service.create(admin, { draft, mode: 'auto', authorization: { confirmed: true }, requestId: 'consuming-precondition' });
  const journal = require('../lib/automation-run-store').createAutomationRunStore({ db: f.db });
  const runtime = createAutomationRuntime({ journal }); runtime.start();
  const evidence = { value: 'off', updatedAt: Date.now(), since: 1 };
  const home = { snapshot: () => ({ spaces: {}, devices: { 'light.synthetic': { state: { ...evidence } } } }),
    emit: event => ({ ...event, id: 'synthetic-event' }), ingestHaStates() {} };
  let posts = 0;
  const haRequest = async method => {
    if (method === 'POST') { posts++; evidence.value = 'on'; evidence.updatedAt = Date.now(); return {}; }
    return { entity_id: 'light.synthetic', state: evidence.value, attributes: {} };
  };
  const authority = require('../lib/automation-dispatch-authority').createAutomationDispatchAuthority({ definitions: f.service, records: () => journal });
  const actions = require('../lib/services/device-actions').createDeviceActions({ config: {}, HomeState: home, haRequest, assertAutomationWritable: authority });
  const engine = createAutomationEngine({ runtime, definitionService: f.service, config: {},
    ACTIVITY_HISTORY_PATH: require('node:path').join(require('node:os').tmpdir(), 'synthetic-unwritten-' + require('node:crypto').randomUUID() + '.json'),
    HomeState: home, haRequest, currentAutomationEvidence: () => ({}), executeServiceSafe: actions.executeServiceSafe,
    tryBroadcastIntent: () => ({ matched: false }), speakReply: async () => {}, naturalizeReply: async () => 'Synthetic completed action' });
  engine.load(); t.after(() => { engine.stop(); runtime.stop(); });
  const run = await engine.trigger(definition.id);
  assert.equal(posts, 1);
  assert.equal(evidence.value, 'on');
  assert.equal(run.status, 'succeeded');
  assert.equal(run.actions[0].verified, true);
  assert.deepEqual(journal.targets(), []);
});
