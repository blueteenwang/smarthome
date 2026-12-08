const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {createAutomationDefinitionStore, openAutomationDefinitionStore} = require('../lib/automation-definition-store');
const {createAutomationDefinitionService} = require('../lib/automation-definition-service');
const {markRestoredDirectory} = require('../lib/automation-restore-review');
const admin = {memberId: 'synthetic-admin', role: 'admin'};
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const service = owner => createAutomationDefinitionService({store: owner.aggregateStore(), validateScope() {}, validateAuthority() {}});
function fixture(t, modern = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-restore-review-'));
  const dataDir = modern ? path.join(root, 'runtime') : root;
  const configPath = path.join(root, modern ? 'config/config.json' : 'config.json');
  fs.mkdirSync(dataDir, {recursive: true}); fs.mkdirSync(path.dirname(configPath), {recursive: true});
  fs.writeFileSync(configPath, JSON.stringify({automation: {enabled: false, rules: []}}));
  fs.writeFileSync(path.join(dataDir, 'household-care.json'), JSON.stringify({version: 1, profiles: {synthetic: {preserved: true}}, plans: [], sessions: []}));
  fs.writeFileSync(path.join(dataDir, 'memory.json'), '{"synthetic":"preserved"}');
  const stores = [];
  function open(checkpoint) {const owner = createAutomationDefinitionStore({dataDir, configPath, checkpoint}); stores.push(owner); owner.open(); return owner;}
  function startup() {const owner = openAutomationDefinitionStore({dataDir, configPath, config: json(configPath)}); stores.push(owner); return owner;}
  t.after(() => {for (const owner of stores) owner.close(); fs.rmSync(root, {recursive: true, force: true});});
  return {root, dataDir, configPath, open, startup};
}
function authorize(owner, type = 'structured', requestId = 'synthetic-create') {
  return service(owner).create(admin, {requestId, mode: 'auto', authorization: {confirmed: true}, draft: {
    name: 'Synthetic ' + type, scope: {spaceIds: ['synthetic-room'], memberIds: type === 'lighting' ? [admin.memberId] : []},
    policy: {type, config: type === 'lighting' ? {} : {schemaVersion: 1, conditions: [{kind: 'environment', space: 'synthetic-room', metric: 'illuminance', operator: 'lt', value: 50}], logic: 'all', durationSec: 2, confidenceThreshold: .6}},
    actions: [{entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {}, ...(type === 'lighting' ? {parameterConstraints: {brightness: {min: 20, max: 60}}} : {})}],
  }});
}
function reauthorize(owner, id, requestId) {
  const current = owner.aggregateStore().get(id);
  return service(owner).update(admin, id, {expectedRevision: current.revision, mode: 'auto', authorization: {confirmed: true}, requestId});
}

test('restored structured and lighting grants are revoked before startup returns; pause and household data remain intact', t => {
  const f = fixture(t), initial = f.open();
  const structured = authorize(initial), lighting = authorize(initial, 'lighting', 'synthetic-lighting');
  const control = initial.executionStore(); control.setPaused(true, control.control().revision); const beforePause = control.control();
  initial.close(); const memoryBefore = fs.readFileSync(path.join(f.dataDir, 'memory.json'), 'utf8');
  markRestoredDirectory(f.root);
  const restored = f.startup();
  for (const original of [structured, lighting]) {
    const current = restored.aggregateStore().get(original.id);
    assert.equal(current.mode, 'suggest'); assert.equal(current.authorization.status, 'revoked'); assert.equal(current.authorization.reason, 'backup-restored');
    assert.equal(current.authorization.revision, original.authorization.revision + 1);
  }
  assert.deepEqual(restored.executionStore().control(), beforePause);
  assert.equal(json(path.join(f.root, 'restore-review.json')).status, 'applied');
  assert.equal(fs.statSync(path.join(f.root, 'restore-review.json')).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(f.dataDir, 'memory.json'), 'utf8'), memoryBefore);
  assert.deepEqual(json(path.join(f.dataDir, 'household-care.json')).profiles, {synthetic: {preserved: true}});
});

test('modern duplicate root/runtime markers are both consumed once, without revoking later explicit grants on restart', t => {
  const f = fixture(t, true), initial = f.open(), original = authorize(initial); initial.close();
  const marker = markRestoredDirectory(f.root); const first = f.startup();
  const approved = reauthorize(first, original.id, 'synthetic-new-grant'); first.close();
  for (const directory of [f.root, f.dataDir]) {const state = json(path.join(directory, 'restore-review.json')); assert.equal(state.restoreId, marker.restoreId); assert.equal(state.status, 'applied');}
  const reopened = f.startup(); assert.deepEqual(reopened.aggregateStore().get(original.id), approved); reopened.close();
  const next = markRestoredDirectory(f.root); assert.notEqual(next.restoreId, marker.restoreId);
  assert.equal(f.startup().aggregateStore().get(original.id).mode, 'suggest');
});

test('a receipt committed before a marker-write crash prevents retry from revoking a later grant', t => {
  const f = fixture(t, true), initial = f.open(), original = authorize(initial); initial.close(); markRestoredDirectory(f.root);
  const interrupted = f.open(stage => {if (stage === 'restore-receipt-saved') throw Error('synthetic crash after receipt');});
  assert.throws(() => interrupted.reviewRestore(), {code: 'AUTOMATION_RESTORE_REVIEW_UNAVAILABLE'});
  assert.equal(json(path.join(f.root, 'restore-review.json')).status, 'pending');
  const approved = reauthorize(interrupted, original.id, 'synthetic-later-grant'); interrupted.close();
  const recovered = f.startup(); assert.deepEqual(recovered.aggregateStore().get(original.id), approved);
  assert.equal(json(path.join(f.root, 'restore-review.json')).status, 'applied'); assert.equal(json(path.join(f.dataDir, 'restore-review.json')).status, 'applied');
});

test('receipt failure fails closed and a retry safely completes the already-demoted review', t => {
  const f = fixture(t), initial = f.open(), original = authorize(initial); initial.close(); markRestoredDirectory(f.root);
  const interrupted = f.open(stage => {if (stage === 'restore-before-receipt') throw Error('synthetic receipt fault');});
  assert.throws(() => interrupted.reviewRestore(), {code: 'AUTOMATION_RESTORE_REVIEW_UNAVAILABLE'});
  const demoted = interrupted.aggregateStore().get(original.id); interrupted.close();
  const recovered = f.startup(); assert.deepEqual(recovered.aggregateStore().get(original.id), demoted);
  assert.equal(json(path.join(f.root, 'restore-review.json')).status, 'applied');
});

test('corrupt, unsupported, symlinked and unreadable-shaped markers fail startup without leaking the database lock', t => {
  const f = fixture(t), initial = f.open(); authorize(initial); initial.close();
  const file = path.join(f.root, 'restore-review.json');
  for (const value of ['{broken', JSON.stringify({schemaVersion: 9, restoreId: 'bad', status: 'pending'}), JSON.stringify({schemaVersion: 1, restoreId: '../not-a-uuid', status: 'pending', createdAt: new Date().toISOString()})]) {
    fs.writeFileSync(file, value); assert.throws(() => f.startup(), error => error.code.startsWith('AUTOMATION_RESTORE_')); fs.unlinkSync(file);
  }
  const target = path.join(f.root, 'synthetic-target.json'); fs.writeFileSync(target, '{"preserved":true}'); fs.symlinkSync(target, file);
  assert.throws(() => f.startup(), {code: 'AUTOMATION_RESTORE_REVIEW_UNAVAILABLE'}); assert.deepEqual(json(target), {preserved: true}); fs.unlinkSync(file);
  fs.mkdirSync(file); assert.throws(() => f.startup(), {code: 'AUTOMATION_RESTORE_REVIEW_UNAVAILABLE'}); fs.rmdirSync(file);
  markRestoredDirectory(f.root); assert.equal(f.startup().aggregateStore().list()[0].mode, 'suggest');
});

test('an empty restored store consumes review; ordinary startup ignores unrelated parent markers', t => {
  const empty = fixture(t); markRestoredDirectory(empty.root); const owner = empty.startup(); assert.deepEqual(owner.aggregateStore().list(), []); assert.equal(json(path.join(empty.root, 'restore-review.json')).status, 'applied');
  const f = fixture(t), normal = f.open(), original = authorize(normal); normal.close();
  const nested = path.join(f.root, 'unrelated'); fs.mkdirSync(nested);
  for (const name of ['config.json', 'household-care.json', 'automation-store.sqlite']) fs.copyFileSync(path.join(f.root, name), path.join(nested, name));
  // The root marker is outside this independent nested data/config pair.
  markRestoredDirectory(f.root);
  const nestedStore = openAutomationDefinitionStore({dataDir: nested, configPath: path.join(nested, 'config.json'), config: json(path.join(nested, 'config.json'))});
  t.after(() => nestedStore.close());
  assert.deepEqual(nestedStore.aggregateStore().get(original.id), original);
  assert.equal(json(path.join(f.root, 'restore-review.json')).status, 'pending');
});

test('backup/restore/migrate keep private markers, use a fresh restore ID and never change source backup bytes', t => {
  const f = fixture(t, true), initial = f.open(); authorize(initial); initial.close();
  const original = markRestoredDirectory(f.root);
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-review-cli-')); t.after(() => fs.rmSync(parent, {recursive: true, force: true}));
  const backup = path.join(parent, 'backup'), restored = path.join(parent, 'restored'), migrated = path.join(parent, 'migrated');
  const run = (action, from, to) => spawnSync(process.execPath, ['scripts/data-admin.js', action, from, to, '--service-stopped'], {encoding: 'utf8'});
  let result = run('backup', f.root, backup); assert.equal(result.status, 0, result.stderr);
  const manifestBefore = fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'), markerBefore = fs.readFileSync(path.join(backup, 'restore-review.json'), 'utf8');
  result = run('restore', backup, restored); assert.equal(result.status, 0, result.stderr);
  const next = json(path.join(restored, 'restore-review.json')); assert.notEqual(next.restoreId, original.restoreId); assert.equal(next.status, 'pending');
  assert.equal(json(path.join(restored, 'runtime', 'restore-review.json')).restoreId, next.restoreId);
  assert.equal(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'), manifestBefore); assert.equal(fs.readFileSync(path.join(backup, 'restore-review.json'), 'utf8'), markerBefore);
  result = run('migrate', restored, migrated); assert.equal(result.status, 0, result.stderr);
  assert.equal(json(path.join(migrated, 'restore-review.json')).restoreId, next.restoreId);
  assert.equal(json(path.join(migrated, 'runtime', 'restore-review.json')).restoreId, next.restoreId);
});


test('marker completion I/O failure closes startup and leaves a durable receipt for safe recovery', t => {
  const f = fixture(t), initial = f.open(), original = authorize(initial); initial.close(); markRestoredDirectory(f.root);
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {if (to === path.join(f.root, 'restore-review.json')) throw Object.assign(Error('synthetic rename fault'), {code: 'EIO'}); return rename(from, to);};
    assert.throws(() => f.startup(), {code: 'AUTOMATION_RESTORE_REVIEW_UNAVAILABLE'});
  } finally {fs.renameSync = rename;}
  assert.equal(json(path.join(f.root, 'restore-review.json')).status, 'pending');
  // Reopen proves the failed startup released the exclusive database lock.
  const recovered = f.startup(); const current = recovered.aggregateStore().get(original.id);
  assert.equal(current.mode, 'suggest'); assert.equal(current.authorization.reason, 'backup-restored');
  assert.equal(current.authorization.revision, original.authorization.revision + 1);
  assert.equal(json(path.join(f.root, 'restore-review.json')).status, 'applied');
});
