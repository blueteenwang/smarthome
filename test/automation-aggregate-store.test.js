const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
const { createAutomationAggregateStore } = require('../lib/automation-aggregate-store');
const actor = { role: 'admin', memberId: 'member-a' };
const draft = () => ({ name: 'Synthetic lighting', scope: { spaceIds: ['space-a'], memberIds: ['member-a'] }, policy: { type: 'lighting', config: {} }, actions: [
 { entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 20, max: 60 } } },
], preferenceUse: { scene: 'evening-lighting', attribute: 'brightness' }, constraints: { reserved: true, cooldownSec: 300 } });
function setup(t, checkpoint = () => {}) {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aggregate-synthetic-')), configPath = path.join(dir, 'config.json');
 const rule = { id: 'same-id', name: 'Synthetic rule', enabled: true, dryRun: false, condition: 'Synthetic condition', action: 'Synthetic legacy action', unknownLegacy: { retained: true } };
 const plan = { id: 'same-id', ownerId: 'member-a', allowedMemberIds: ['member-a'], spaceId: 'space-a', entityId: 'light.synthetic', mode: 'execute', version: 3, authorizedAt: 1, reserved: true, minBrightness: 20, maxBrightness: 60 };
 fs.writeFileSync(configPath, JSON.stringify({ automation: { enabled: false, rules: [rule], extension: { retained: true } } }));
 fs.writeFileSync(path.join(dir, 'household-care.json'), JSON.stringify({ version: 1, plans: [plan], profiles: {}, sessions: [] }));
 const owners = [];
 function open() { const owner = createAutomationDefinitionStore({ dataDir: dir, configPath, checkpoint }); owner.open(); owners.push(owner); const store = owner.aggregateStore(); const service = createAutomationDefinitionService({ store, validateScope() {}, validateAuthority() {} }); return { owner, store, service }; }
 t.after(() => { for (const owner of owners) owner.close(); fs.rmSync(dir, { recursive: true, force: true }); });
 return { dir, configPath, rule, plan, open };
}
test('V2 migration preserves checkpoint and aliases, respects rule-only global gate and retires every legacy definition writer', t => {
 const f = setup(t), { owner, store, service } = f.open();
 const rule = store.findOrigin('rule', 'same-id'), plan = store.findOrigin('lighting', 'same-id');
 assert.notEqual(rule.id, plan.id); assert.equal(rule.mode, 'off'); assert.equal(plan.mode, 'suggest');
 assert.equal(rule.policy.type, 'legacy-text'); assert.equal(plan.authorization.status, 'none');
 assert.equal(plan.constraints.reserved, true); assert.deepEqual(plan.scope.memberIds, ['member-a']);
 assert.equal(store.meta().migration.imported, 2); assert.equal(store.meta().migration.demoted, 1);
 assert.deepEqual(store.exportSnapshot().sourceCheckpoint.records.find(r => r.kind === 'rule').payload, f.rule);
 assert.deepEqual(store.exportSnapshot().sourceCheckpoint.records.find(r => r.kind === 'lighting').payload, f.plan);
 assert.throws(() => owner.replace('rule', { items: [], settings: {} }, 1), { code: 'AUTOMATION_LEGACY_WRITER_RETIRED' });
 assert.throws(() => owner.read('lighting'), { code: 'AUTOMATION_LEGACY_WRITER_RETIRED' });
 assert.throws(() => owner.rollback(owner.summary().revision), { code: 'AUTOMATION_AGGREGATE_ROLLBACK_REQUIRES_EXPORT' });
 assert.equal(service.project('lighting').items[0].id, 'same-id'); assert.equal(service.project('lighting').items[0].automationId, plan.id);
 assert.equal(owner.executionStore().list().length, 0);
 const generation = store.meta().generation; owner.close();
 const reopened = f.open(); assert.equal(reopened.store.meta().generation, generation); assert.equal(reopened.store.findOrigin('lighting', 'same-id').id, plan.id);
 assert.equal(reopened.service.exportLegacy().settings.enabled, false);
});
test('create/update use durable idempotency and CAS; safety changes revoke atomically while names retain equivalent grant', t => {
 const { service, store } = setup(t).open(); let notified = 0;
 service.subscribe(() => { notified++; throw Error('synthetic listener failure'); });
 const input = { requestId: 'create-1', draft: draft(), mode: 'auto', authorization: { confirmed: true } };
 const first = service.create(actor, input); assert.equal(first.mode, 'auto'); assert.equal(first.authorization.status, 'valid');
 assert.equal(service.create(actor, input).id, first.id); assert.equal(notified, 1);
 assert.throws(() => service.create(actor, { ...input, draft: { ...draft(), name: 'changed' } }), { code: 'AUTOMATION_REQUEST_CONFLICT' });
 const rename = service.update(actor, first.id, { expectedRevision: first.revision, requestId: 'rename-1', patch: { name: 'New name' } });
 assert.equal(rename.mode, 'auto'); assert.equal(rename.authorization.revision, first.authorization.revision);
 assert.equal(rename.authorization.boundDefinitionRevision, rename.revision);
 assert.throws(() => service.update(actor, first.id, { expectedRevision: first.revision, requestId: 'stale-1', patch: { name: 'stale' } }), { code: 'AUTOMATION_VERSION_CONFLICT' });
 const changed = service.update(actor, first.id, { expectedRevision: rename.revision, requestId: 'scope-1', patch: { scope: { spaceIds: ['space-a'], memberIds: ['member-a', 'member-b'] } } });
 assert.equal(changed.mode, 'suggest'); assert.equal(changed.authorization.status, 'revoked');
 assert.equal(changed.authorization.revision, rename.authorization.revision + 1);
 assert.deepEqual(store.get(first.id).scope.memberIds, ['member-a', 'member-b']);
 const archived = service.archive(actor, first.id, { expectedRevision: changed.revision, requestId: 'archive-1' });
 assert.equal(archived.mode, 'off'); assert.equal(archived.constraints.reserved, true); assert.ok(archived.archivedAt); assert.equal(service.list().some(def => def.id === first.id), false);
 assert.equal(service.archive(actor, first.id, { expectedRevision: changed.revision, requestId: 'archive-1' }).id, first.id);
});
test('effect guard binds exact action parameters, versions and current approval authority without widening members', t => {
 const { store } = setup(t).open(); let allowed = true;
 const service = createAutomationDefinitionService({ store, validateScope() { if (!allowed) throw Error('synthetic revoked scope'); }, validateAuthority() { if (!allowed) throw Error('synthetic disabled owner'); } });
 const first = service.create(actor, { requestId: 'create-1', draft: draft(), mode: 'auto', authorization: { confirmed: true } });
 const versions = { generation: store.meta().generation, revision: first.revision, authorizationRevision: first.authorization.revision };
 const action = { entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: { brightness_pct: 40 } };
 assert.equal(service.assertExecutable(first.id, versions, action), true);
 for (const changed of [{ entityId: 'light.other' }, { service: 'toggle' }, { params: { brightness_pct: 61 } }, { params: { brightness_pct: 40, effect: 'unknown' } }]) assert.throws(() => service.assertExecutable(first.id, versions, { ...action, ...changed }), { code: 'AUTOMATION_ACTION_OUTSIDE_GRANT' });
 assert.throws(() => service.assertExecutable(first.id, { ...versions, generation: 'old' }, action), { code: 'AUTOMATION_GRANT_STALE' });
 allowed = false; assert.throws(() => service.assertExecutable(first.id, versions, action)); allowed = true;
 const changed = service.invalidateLightingGrants('process-restart');
 assert.equal(changed.length, 1); assert.equal(changed[0].mode, 'suggest'); assert.equal(changed[0].constraints.reserved, true);
 assert.equal(service.invalidateLightingGrants('process-restart').length, 0);
 assert.throws(() => service.assertExecutable(first.id, versions, action), { code: 'AUTOMATION_GRANT_STALE' });
});
test('automatic grants reject legacy text, unsupported lighting actions and incompatible policy; suggestion remains available', t => {
 const { service } = setup(t).open();
 const missing = draft(); delete missing.actions[0].parameterConstraints;
 assert.throws(() => service.create(actor, { requestId: 'missing', draft: missing, mode: 'auto', authorization: { confirmed: true } }), { code: 'AUTOMATION_POLICY_NOT_EXECUTABLE' });
 assert.equal(service.create(actor, { requestId: 'missing-suggest', draft: missing }).mode, 'suggest');
 const off = draft(); off.actions[0].service = 'turn_off'; delete off.actions[0].parameterConstraints;
 assert.throws(() => service.create(actor, { requestId: 'off', draft: off, mode: 'auto', authorization: { confirmed: true } }), { code: 'AUTOMATION_LIGHTING_INVALID' });
 const routed = draft(); routed.actions[0].params.entity_id = 'light.unauthorized';
 assert.throws(() => service.create(actor, { requestId: 'routed', draft: routed }), { code: 'AUTOMATION_ACTION_TARGET_OVERRIDE' });
 const legacy = { ...draft(), scope: { spaceIds: ['space-a'], memberIds: [] }, preferenceUse: undefined, policy: { type: 'legacy-text', config: { condition: 'Synthetic text' } }, actions: [] };
 delete legacy.preferenceUse;
 assert.throws(() => service.create(actor, { requestId: 'legacy', draft: legacy, mode: 'auto', authorization: { confirmed: true } }), { code: 'AUTOMATION_POLICY_NOT_EXECUTABLE' });
 const bad = { ...draft(), scope: { spaceIds: ['space-a'], memberIds: [] }, preferenceUse: undefined, policy: { type: 'structured', config: { schemaVersion: 1, conditions: [{ kind: 'environment', space: 'space-a', metric: 'illuminance', operator: 'lt', value: 'dark' }], logic: 'all', durationSec: 2, confidenceThreshold: 0.6 } }, actions: [{ entityId: 'switch.synthetic', domain: 'switch', service: 'turn_on', params: {} }] };
 delete bad.preferenceUse;
 assert.throws(() => service.create(actor, { requestId: 'bad', draft: bad, mode: 'auto', authorization: { confirmed: true } }), { code: 'AUTOMATION_POLICY_NOT_EXECUTABLE' });
 assert.equal(service.create(actor, { requestId: 'bad-suggest', draft: bad }).mode, 'suggest');
 assert.throws(() => service.create({ ...actor, role: 'member' }, { requestId: 'member', draft: draft() }), { code: 'AUTOMATION_ADMIN_REQUIRED' });
});
test('write receipt and migration failures roll back all V2 state and cannot publish a partial authority', t => {
 const db = new DatabaseSync(':memory:'); t.after(() => db.close());
 const source = { schemaVersion: 1, migration: { phase: 'active' }, records: [], settings: {} };
 assert.throws(() => createAutomationAggregateStore({ db, readLegacy: () => source, checkpoint(point) { if (point === 'aggregate-before-commit') throw Error('synthetic migration failure'); } }), { code: 'AUTOMATION_AGGREGATE_WRITE_FAILED' });
 assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='automation_aggregate_meta'").get().n, 0);
 const store = createAutomationAggregateStore({ db, readLegacy: () => source });
 const service = createAutomationDefinitionService({ store, validateScope() {}, validateAuthority() {} });
 const revision = store.meta().revision;
 db.exec("CREATE TRIGGER synthetic_receipt_failure BEFORE INSERT ON automation_aggregate_requests BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
 assert.throws(() => service.create(actor, { requestId: 'create-1', draft: draft() }), { code: 'AUTOMATION_AGGREGATE_WRITE_FAILED' });
 assert.equal(db.prepare('SELECT count(*) AS n FROM automation_aggregates').get().n, 0);
 assert.equal(JSON.parse(db.prepare('SELECT body FROM automation_aggregate_meta').get().body).revision, revision);
 assert.throws(() => store.list(), { code: 'AUTOMATION_AGGREGATE_UNAVAILABLE' });
});

test('offline V2 rollback exports latest edits safely and preserves complete V2 history through remigration', t => {
 const f = setup(t), { owner, service, store } = f.open();
 const legacy = service.findOrigin('rule', 'same-id');
 service.update(actor, legacy.id, { requestId: 'legacy-edit', expectedRevision: legacy.revision, patch: { name: 'Latest retained name' } });
 const created = service.create(actor, { requestId: 'new-lighting', draft: { ...draft(), name: 'New P4 definition' }, mode: 'auto', authorization: { confirmed: true } });
 const revision = service.meta().revision, generation = service.meta().generation;
 assert.throws(() => owner.rollbackAggregate(revision - 1), { code: 'AUTOMATION_VERSION_CONFLICT' });
 const result = owner.rollbackAggregate(revision);
 assert.equal(result.phase, 'rolled-back');
 const config = JSON.parse(fs.readFileSync(f.configPath, 'utf8'));
 const care = JSON.parse(fs.readFileSync(path.join(f.dir, 'household-care.json'), 'utf8'));
 assert.equal(config.automation.enabled, false);
 assert.equal(config.automation.rules.find(rule => rule.id === 'same-id').name, 'Latest retained name');
 assert.equal(care.plans.find(plan => plan.id === created.id).mode, 'observe');
 assert.equal(care.plans.find(plan => plan.id === created.id).reserved, true);
 assert.throws(() => store.get(created.id));
 assert.equal(owner.rollbackAggregate(revision).phase, 'rolled-back');
 owner.remigrate(owner.summary().revision);
 const fresh = owner.aggregateStore();
 assert.equal(fresh.findOrigin('lighting', created.id).id, created.id);
 assert.equal(fresh.findOrigin('lighting', created.id).mode, 'suggest');
 assert.ok(fresh.meta().generation > generation);
 const archiveDb = owner.executionStore(); assert.equal(archiveDb.list().length, 0);
 owner.close();
 const db = new DatabaseSync(path.join(f.dir, 'automation-store.sqlite'), { readOnly: true }); t.after(() => db.close());
 const checkpoint = db.prepare('SELECT body FROM automation_aggregate_checkpoints WHERE id=?').get('v2-rollback:' + generation);
 const archived = JSON.parse(checkpoint.body);
 assert.equal(archived.definitions.find(def => def.id === created.id).authorization.status, 'valid');
 assert.equal(archived.sourceCheckpoint.records.find(item => item.kind === 'rule').payload.unknownLegacy.retained, true);
});
for (const failAt of ['aggregate-rollback-before-commit', 'aggregate-rollback-prepared', 'rollback-care-written']) test('V2 rollback is atomic and resumable at ' + failAt, t => {
 let fail = true;
 const f = setup(t, point => { if (point === failAt && fail) { fail = false; throw Error('synthetic interruption'); } });
 const { owner, service } = f.open();
 const created = service.create(actor, { requestId: 'new-lighting', draft: draft() });
 const revision = service.meta().revision;
 assert.throws(() => owner.rollbackAggregate(revision));
 if (failAt === 'aggregate-rollback-before-commit') { assert.equal(service.get(created.id).mode, 'suggest'); assert.equal(service.meta().status, 'active'); }
 owner.close();
 const reopened = createAutomationDefinitionStore({ dataDir: f.dir, configPath: f.configPath });
 t.after(() => reopened.close()); reopened.open({ migrate: false });
 assert.equal(reopened.rollbackAggregate(revision).phase, 'rolled-back');
 const care = JSON.parse(fs.readFileSync(path.join(f.dir, 'household-care.json'), 'utf8'));
 assert.ok(care.plans.some(plan => plan.id === created.id));
});

test('unknown V2 metadata and corrupt definitions fail closed instead of being adopted as an older schema', t => {
 const db = new DatabaseSync(':memory:'); t.after(() => db.close());
 const source = { schemaVersion: 1, migration: { phase: 'active', id: 'synthetic-source' }, records: [], settings: {} };
 const store = createAutomationAggregateStore({ db, readLegacy: () => source });
 const meta = store.meta();
 db.prepare('UPDATE automation_aggregate_meta SET body=?').run(JSON.stringify({ ...meta, schemaVersion: 3 }));
 assert.throws(() => store.meta(), { code: 'AUTOMATION_AGGREGATE_INVALID' });
 assert.throws(() => createAutomationAggregateStore({ db, readLegacy: () => source }), { code: 'AUTOMATION_AGGREGATE_INVALID' });
 db.prepare('UPDATE automation_aggregate_meta SET body=?').run(JSON.stringify(meta));
 const healthy = createAutomationAggregateStore({ db, readLegacy: () => source });
 db.prepare('INSERT INTO automation_aggregates VALUES(?,?)').run('corrupt', JSON.stringify({ id: 'corrupt', revision: -1 }));
 assert.throws(() => healthy.list(), { code: 'AUTOMATION_AGGREGATE_INVALID' });
});

test('pure disable and archive remain possible when targets disappear but disabled administrators cannot replay writes', t => {
 const { store } = setup(t).open(); let scopeAllowed = true, liveAdmin = true;
 const service = createAutomationDefinitionService({ store, validateScope() { if (!scopeAllowed) throw Error('synthetic missing target'); }, validateAuthority() { return liveAdmin; } });
 const first = service.create(actor, { requestId: 'create-pure-off', draft: draft(), mode: 'auto', authorization: { confirmed: true } });
 scopeAllowed = false;
 const offInput = { requestId: 'pure-off', expectedRevision: first.revision, mode: 'off' };
 const disabled = service.update(actor, first.id, offInput);
 assert.equal(disabled.mode, 'off'); assert.equal(disabled.authorization.status, 'revoked');
 const archived = service.archive(actor, first.id, { requestId: 'archive-off', expectedRevision: disabled.revision });
 assert.equal(archived.constraints.reserved, true);
 liveAdmin = false;
 assert.throws(() => service.update(actor, first.id, offInput), { code: 'AUTOMATION_AUTHORITY_REVOKED' });
});
