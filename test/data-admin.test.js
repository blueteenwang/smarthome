const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
test('offline backup verifies integrity, restores and migrates without overwriting', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'homesense-backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'old'); fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'config.json'), '{"server":{"port":8090}}');
  fs.writeFileSync(path.join(source, 'accounts.json.sessions.json'), '{"synthetic":true}');
  fs.writeFileSync(path.join(source, 'memory.json'), '{"feedback":[]}');
  fs.writeFileSync(path.join(source, '.env'), 'HOMESENSE_ACCESS_TOKEN=test-only');
  fs.writeFileSync(path.join(source, 'model-usage.sqlite'), 'synthetic-billing-fixture');
  fs.mkdirSync(path.join(source,'home3d-data'));fs.writeFileSync(path.join(source,'home3d-data/layout.json'),'{"synthetic":true}');
  fs.writeFileSync(path.join(source,'household-care.json'),'{"version":1,"synthetic":true}');
  fs.mkdirSync(path.join(source,'member-features'));fs.writeFileSync(path.join(source,'member-features/synthetic.json'),'{"synthetic":true}');
  const run = (action, from, to) => spawnSync(process.execPath, [path.resolve('scripts/data-admin.js'), action, from, to, '--service-stopped']);
  const backup = path.join(root, 'backup'), restored = path.join(root, 'restored'), staged = path.join(root, 'staged');
  assert.equal(run('backup', source, backup).status, 0);
  assert.equal(run('restore', backup, restored).status, 0);
  assert.equal(fs.readFileSync(path.join(restored, 'accounts.json.sessions.json'),'utf8'),'{"synthetic":true}');
  assert.equal(fs.readFileSync(path.join(restored, 'memory.json'), 'utf8'), '{"feedback":[]}');
  assert.equal(fs.readFileSync(path.join(restored, 'model-usage.sqlite'), 'utf8'), 'synthetic-billing-fixture');
  assert.equal(run('restore', backup, restored).status, 1);
  assert.equal(run('migrate', restored, staged).status, 0);
  assert.equal(fs.readFileSync(path.join(staged, 'runtime/accounts.json.sessions.json'),'utf8'),'{"synthetic":true}');
  assert.ok(fs.existsSync(path.join(staged, 'config/config.json')));
  assert.ok(fs.existsSync(path.join(staged, 'runtime/memory.json')));
  assert.equal(fs.readFileSync(path.join(staged,'runtime/home3d-data/layout.json'),'utf8'),'{"synthetic":true}');
  assert.equal(fs.readFileSync(path.join(staged, 'runtime/model-usage.sqlite'), 'utf8'), 'synthetic-billing-fixture');
  assert.equal(fs.readFileSync(path.join(staged, '.env'), 'utf8'), 'HOMESENSE_ACCESS_TOKEN=test-only');
  assert.ok(fs.existsSync(path.join(staged,'runtime/household-care.json')));
  assert.ok(fs.existsSync(path.join(staged,'runtime/member-features/synthetic.json')));
  fs.writeFileSync(path.join(backup, 'memory.json'), 'tampered');
  assert.equal(run('restore', backup, path.join(root, 'bad')).status, 1);
});

test('a complete synthetic household restores into a new directory and starts the same version without silently reviving execution', { timeout: 25000 }, async t => {
  const { spawn } = require('node:child_process');
  const http = require('node:http');
  const net = require('node:net');
  const { Accounts } = require('../lib/accounts');
  const { MemoryStore } = require('../vendor/memory-core/lib/memory-store');
  const { Preferences } = require('../vendor/memory-core/lib/preferences');
  const { createTokenUsage } = require('../lib/services/token-usage');
  const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
  const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
  const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
  const { createRoomExperience } = require('../lib/services/room-experience');
  const { createRoomPhotos } = require('../lib/services/room-photos');
  const Layout = require('../home-layout-model');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-complete-restore-'));
  const source = path.join(root, 'source'), app = path.join(root, 'app');
  fs.mkdirSync(source); fs.mkdirSync(app);
  let child;
  const networkWrites = [];
  const states = () => [{ entity_id: 'light.synthetic_restore', state: 'off', last_updated: new Date().toISOString(), attributes: { friendly_name: 'Synthetic restore light', supported_color_modes: ['brightness'] } }];
  const fakeHa = http.createServer((req, res) => {
    if (req.method !== 'GET') networkWrites.push(req.method + ' ' + req.url);
    const value = req.url === '/api/states' ? states() : req.url === '/api/states/light.synthetic_restore' ? states()[0] : null;
    req.resume(); res.writeHead(value ? 200 : 404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value || {}));
  });
  await new Promise(resolve => fakeHa.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    if (child && child.exitCode === null) { const exited = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM'); await exited; }
    fakeHa.closeAllConnections(); await new Promise(resolve => fakeHa.close(resolve)); fs.rmSync(root, { recursive: true, force: true });
  });
  const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  const config = JSON.parse(fs.readFileSync(path.resolve('config.json.example'), 'utf8'));
  config.server = { host: '127.0.0.1', port };
  config.rooms = [{ id: 'synthetic-restore-room', name: 'Synthetic restore room' }];
  config.spaceRegistry = { revision: 7, managedAreas: true, areaBindings: { 'synthetic-source': 'synthetic-restore-room' }, bindings: { 'light.synthetic_restore': 'synthetic-restore-room' }, environmentSources: {} };
  config.homeAssistant = { url: 'http://127.0.0.1:' + fakeHa.address().port, token: 'synthetic-restore-token' };
  config.camera = { ...config.camera, rtspUrl: '' }; config.cameras = [];
  config.audio = { ...config.audio, enabled: false }; config.voiceControl = { ...config.voiceControl, enabled: false };
  config.ai = { ...config.ai, apiKey: '', baseUrl: config.homeAssistant.url + '/synthetic-model' };
  config.automation = { enabled: false, rules: [] };
  config.llmPricing = { 'synthetic-model': { in: 0.01, out: 0.02 } };
  const configPath = path.join(source, 'config.json'); fs.writeFileSync(configPath, JSON.stringify(config));
  const { SpaceRegistry } = require('../lib/spatial-intelligence');
  const { createHaSpaceReconciliation } = require('../lib/services/ha-space-reconciliation');
  const registry = new SpaceRegistry({ rooms: config.rooms, ...config.spaceRegistry });
  createHaSpaceReconciliation({ registry, dataDir: source, invalidateGrants() {}, onChanged() {},
    getSourceIdentity: () => JSON.stringify([config.homeAssistant.url, config.homeAssistant.token]) }).accept({
      areas: [{ area_id: 'synthetic-source', name: 'Synthetic source' }], devices: [], entities: [{ entity_id: 'light.synthetic_restore', area_id: 'synthetic-source' }],
    });
  const accounts = new Accounts(path.join(source, 'accounts.json'));
  const user = await accounts.add({ username: 'synthetic_restore', password: 'synthetic-password-123', role: 'admin' });
  const token = await accounts.login('synthetic_restore', 'synthetic-password-123', 'synthetic-local');
  const memory = new MemoryStore(path.join(source, 'personal-memory.sqlite'));
  const preference = new Preferences(memory).set({ homeId: 'home', memberId: user.memberId, spaceId: 'synthetic-restore-room', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening', value: 41, expectedMemoryId: null, requestId: 'synthetic-restore-pref' });
  memory.close();
  const usage = createTokenUsage({ config, filePath: path.join(source, 'model-usage.sqlite') }); usage.load();
  usage.record('synthetic-model', 'synthetic-restore', 120, 30, { deployment: 'remote' }); const bill = usage.summary(); usage.close();
  const layout = createHomeLayoutStore({ dataDir: source }); layout.load(); layout.save(Layout.schematic(config.rooms), 0);
  const roomId = layout.get().rooms[0].id;
  const photoDir = path.join(source, 'home3d-data', 'room-photos'); fs.mkdirSync(photoDir, { recursive: true });
  fs.writeFileSync(path.join(photoDir, 'index.json'), JSON.stringify([{ id: 'synthetic-restore-photo', roomId, createdAt: 1 }]));
  const photos = createRoomPhotos({ dataDir: source, store: layout });
  const experience = createRoomExperience({ dataDir: source, store: layout, photos, config });
  const catalog = { devices: [{ ...states()[0], space: { id: 'Synthetic restore room', registryId: 'synthetic-restore-room', provenance: 'user-binding' } }] };
  const beforeView = experience.get(roomId, catalog);
  const marked = experience.anchor(roomId, { photoId: 'synthetic-restore-photo', entityId: 'light.synthetic_restore', x: 0.31, y: 0.62, contextToken: beforeView.contextToken, markerRevision: beforeView.markerRevision }, catalog);
  assert.equal(marked.manualAnchorCount, 1);
  const owner = createAutomationDefinitionStore({ dataDir: source, configPath }); owner.open();
  const service = createAutomationDefinitionService({ store: owner.aggregateStore(), validateScope() {}, validateAuthority() {} });
  const approved = service.create(user, { requestId: 'synthetic-restore-grant', mode: 'auto', authorization: { confirmed: true }, draft: {
    name: 'Synthetic restored lighting', scope: { spaceIds: ['Synthetic restore room'], memberIds: [user.memberId] }, policy: { type: 'lighting', config: {} },
    preferenceUse: { scene: 'evening-lighting', attribute: 'brightness' }, constraints: { reserved: true, cooldownSec: 300 },
    actions: [{ entityId: 'light.synthetic_restore', domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 20, max: 60 } } }],
  } });
  assert.equal(approved.mode, 'auto');
  const structured = service.create(user, { requestId: 'synthetic-restore-structured', mode: 'auto', authorization: { confirmed: true }, draft: {
    name: 'Synthetic restored structured task', scope: { spaceIds: ['Synthetic restore room'], memberIds: [] },
    policy: { type: 'structured', config: { schemaVersion: 1, conditions: [{ kind: 'environment', space: 'Synthetic restore room', metric: 'illuminance', operator: 'lt', value: 50 }], logic: 'all', durationSec: 2, confidenceThreshold: 0.6 } },
    constraints: { cooldownSec: 300 }, actions: [{ entityId: 'light.synthetic_restore', domain: 'light', service: 'turn_on', params: {} }],
  } });
  const liveBackup = path.join(root, 'forbidden-live-backup');
  assert.equal(spawnSync(process.execPath, [path.resolve('scripts/data-admin.js'), 'backup', source, liveBackup, '--service-stopped']).status, 1);
  assert.equal(fs.existsSync(liveBackup), false, 'an offline flag cannot bypass an active canonical store lock');
  owner.close();
  const run = (operation, from, to) => spawnSync(process.execPath, [path.resolve('scripts/data-admin.js'), operation, from, to, '--service-stopped'], { encoding: 'utf8' });
  const backup = path.join(root, 'backup'), restored = path.join(root, 'restored');
  const copied = run('backup', source, backup); assert.equal(copied.status, 0, copied.stderr);
  const currentOwner = createAutomationDefinitionStore({ dataDir: source, configPath }); currentOwner.open();
  const currentService = createAutomationDefinitionService({ store: currentOwner.aggregateStore(), validateScope() {}, validateAuthority() {} });
  assert.equal(currentService.update(user, structured.id, { requestId: 'synthetic-disable-after-backup', expectedRevision: structured.revision, mode: 'off' }).mode, 'off');
  currentOwner.close();
  const recovered = run('restore', backup, restored); assert.equal(recovered.status, 0, recovered.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
  for (const file of ['accounts.json', 'accounts.json.sessions.json', 'personal-memory.sqlite', 'model-usage.sqlite', 'automation-store.sqlite', 'home3d-data/layout.json', 'ha-space-source.json']) assert.ok(manifest.files.some(entry => entry.path === file), file);
  assert.deepEqual(fs.readFileSync(path.join(restored, 'ha-space-source.json')), fs.readFileSync(path.join(source, 'ha-space-source.json')));
  const staged = path.join(root, 'staged');
  const migrated = run('migrate', restored, staged); assert.equal(migrated.status, 0, migrated.stderr);
  assert.deepEqual(fs.readFileSync(path.join(staged, 'runtime', 'ha-space-source.json')), fs.readFileSync(path.join(source, 'ha-space-source.json')));
  const marker = JSON.parse(fs.readFileSync(path.join(restored, 'restore-review.json'), 'utf8'));
  assert.equal(marker.status, 'pending');
  assert.equal(JSON.parse(fs.readFileSync(path.join(staged, 'runtime', 'restore-review.json'), 'utf8')).restoreId, marker.restoreId);
  const stagedConfigPath = path.join(staged, 'config', 'config.json');
  const stagedOwner = require('../lib/automation-definition-store').openAutomationDefinitionStore({ dataDir: path.join(staged, 'runtime'), configPath: stagedConfigPath, config: JSON.parse(fs.readFileSync(stagedConfigPath, 'utf8')) });
  assert.equal(stagedOwner.aggregateStore().get(structured.id).authorization.reason, 'backup-restored'); stagedOwner.close();
  for (const file of [path.join(staged, 'restore-review.json'), path.join(staged, 'runtime', 'restore-review.json')]) assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).status, 'applied');
  assert.equal(new Accounts(path.join(restored, 'accounts.json')).session({ headers: { cookie: 'homesense_session=' + token } }).memberId, user.memberId);
  for (const name of ['server.js', 'package.json', 'lib', 'vendor', 'home3d', 'home-layout-model.js','home-appearance-model.js','home-device-identity.js', 'device-model.js', 'index-world.html', 'index.html', 'login.html', 'account.html', 'preferences.html', 'spaces.html']) fs.cpSync(path.resolve(name), path.join(app, name), { recursive: true });
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(HOMESENSE|HAVENMIND|NOVA)_/.test(key)) delete env[key];
  Object.assign(env, { HOMESENSE_CONFIG_PATH: path.join(restored, 'config.json'), HOMESENSE_DATA_DIR: restored, HOMESENSE_HOST: '127.0.0.1' });
  let diagnostics = '';
  child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', data => { diagnostics = (diagnostics + data).slice(-2000); }); child.stderr.on('data', data => { diagnostics = (diagnostics + data).slice(-2000); });
  const base = 'http://127.0.0.1:' + port;
  let ready = false;
  for (let tries = 0; tries < 100; tries++) {
    if (child.exitCode !== null) assert.fail('Synthetic restored server exited: ' + diagnostics);
    try { if ((await fetch(base + '/healthz')).status === 200) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, 'Synthetic restored server readiness: ' + diagnostics);
  const get = async endpoint => { const response = await fetch(base + endpoint, { headers: { cookie: 'homesense_session=' + token } }); assert.equal(response.status, 200, endpoint); return response.json(); };
  assert.equal((await get('/api/auth/me')).memberId, user.memberId);
  const spaces = await get('/api/spaces/sources'); assert.equal(spaces.revision, 7); assert.deepEqual(spaces.areaBindings, config.spaceRegistry.areaBindings); assert.deepEqual(spaces.bindings, config.spaceRegistry.bindings);
  const memories = await get('/api/personal-memory/list'); assert.ok(memories.memories.some(item => item.id === preference.id && item.value === 41));
  const restoredBill = await get('/api/usage'); assert.equal(restoredBill.totalCalls, bill.totalCalls); assert.equal(restoredBill.estimatedCostCNY, bill.estimatedCostCNY); assert.equal(restoredBill.totalTokens, 150);
  const view = await get('/api/home3d/rooms/' + encodeURIComponent(roomId) + '/experience');
  assert.equal(view.manualAnchorCount, 1); assert.equal(view.views[0].anchors[0].manual, true); assert.equal(view.views[0].anchors[0].x, 0.31);
  const definitions = await get('/api/automations'); const current = definitions.definitions.find(item => item.id === approved.id);
  assert.equal(current.mode, 'suggest'); assert.equal(current.authorization.status, 'revoked');
  const restoredStructured = definitions.definitions.find(item => item.id === structured.id);
  assert.equal(restoredStructured.mode, 'suggest', 'restoring a backup must not silently reactivate a previous structured execution grant');
  assert.equal(restoredStructured.authorization.status, 'revoked');
  assert.equal(restoredStructured.authorization.reason, 'backup-restored');
  assert.deepEqual(networkWrites, [], 'backup/startup must never issue HA or model POSTs');
  for (const entry of manifest.files) assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(backup, entry.path))).digest('hex'), entry.sha256,
    'restore and startup must preserve the original backup bytes');
});

test('the production automation startup wrapper refuses a corrupt restore marker and releases storage for a safe retry', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-corrupt-restore-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const configPath = path.join(root, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ automation: { enabled: false, rules: [] } }));
  fs.writeFileSync(path.join(root, 'restore-review.json'), '{"schemaVersion":1,"restoreId":"synthetic-broken"}');
  const { openAutomationDefinitionStore } = require('../lib/automation-definition-store');
  assert.throws(() => openAutomationDefinitionStore({ dataDir: root, configPath, config: JSON.parse(fs.readFileSync(configPath, 'utf8')) }), error => error.code.startsWith('AUTOMATION_RESTORE_'));
  require('../lib/automation-restore-review').markRestoredDirectory(root);
  const recovered = openAutomationDefinitionStore({ dataDir: root, configPath, config: JSON.parse(fs.readFileSync(configPath, 'utf8')) });
  recovered.close();
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'restore-review.json'), 'utf8')).status, 'applied');
});

test('restore publishes only a complete reviewed directory and fails closed under copy, marker, rename and concurrent-target faults', t => {
  const { createAutomationDefinitionStore, openAutomationDefinitionStore } = require('../lib/automation-definition-store');
  const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
  const crypto = require('node:crypto');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-restore-transaction-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source'), backup = path.join(root, 'backup');
  fs.mkdirSync(source);
  const configPath = path.join(source, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ automation: { enabled: false, rules: [] } }));
  fs.writeFileSync(path.join(source, 'memory.json'), '{"synthetic":"preserved"}');
  const owner = createAutomationDefinitionStore({ dataDir: source, configPath }); owner.open();
  const service = createAutomationDefinitionService({ store: owner.aggregateStore(), validateScope() {}, validateAuthority() {} });
  const approved = service.create({ memberId: 'synthetic-admin', role: 'admin' }, { requestId: 'synthetic-restore-failure', mode: 'auto', authorization: { confirmed: true }, draft: {
    name: 'Synthetic approved lighting', scope: { spaceIds: ['synthetic-room'], memberIds: ['synthetic-admin'] },
    policy: { type: 'lighting', config: {} },
    actions: [{ entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 20, max: 60 } } }],
  } });
  assert.equal(approved.mode, 'auto'); owner.close();
  const inject = path.join(root, 'inject.cjs');
  fs.writeFileSync(inject, `
    const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
    const mode = process.env.SYNTHETIC_RESTORE_FAULT, requested = process.env.SYNTHETIC_RESTORE_TARGET;
    const target = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
    const originalCopy = fs.copyFileSync, originalRename = fs.renameSync, originalMkdir = fs.mkdirSync;
    let copied = 0;
    fs.copyFileSync = function(from, to, flags) {
      const result = originalCopy.call(this, from, to, flags);
      if (mode === 'copy' && ++copied === 2) throw Error('Synthetic mid-copy disk failure');
      return result;
    };
    const load = Module._load;
    Module._load = function(name, ...args) {
      const loaded = load.call(this, name, ...args);
      if (mode === 'marker' && name.endsWith('/automation-restore-review')) return { ...loaded, markRestoredDirectory() { throw Error('Synthetic marker disk failure'); } };
      return loaded;
    };
    fs.renameSync = function(from, to) {
      if (mode === 'rename' && to === target) throw Error('Synthetic publication failure');
      return originalRename.call(this, from, to);
    };
    fs.mkdirSync = function(to, ...args) {
      if (mode === 'concurrent-target' && to === target) {
        originalMkdir.call(this, to, { mode: 0o700 });
        fs.writeFileSync(path.join(to, 'synthetic-other-owner'), 'preserve concurrent target');
      }
      return originalMkdir.call(this, to, ...args);
    };
  `);
  const run = (command, from, to, fault) => spawnSync(process.execPath,
    [...(fault ? ['--require', inject] : []), path.resolve('scripts/data-admin.js'), command, from, to, '--service-stopped'],
    { encoding: 'utf8', env: { ...process.env, SYNTHETIC_RESTORE_FAULT: fault || '', SYNTHETIC_RESTORE_TARGET: to } });
  assert.equal(run('backup', source, backup).status, 0);
  const digest = directory => {
    const walk = (dir, relative = '') => fs.readdirSync(dir).sort().flatMap(name => {
      const full = path.join(dir, name), rel = path.join(relative, name);
      return fs.statSync(full).isDirectory() ? walk(full, rel) : [[rel, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')]];
    });
    return walk(directory);
  };
  const beforeSource = digest(source), beforeBackup = digest(backup);
  for (const fault of ['copy', 'marker', 'rename', 'concurrent-target']) {
    const destination = path.join(root, 'restore-' + fault);
    const result = run('restore', backup, destination, fault);
    assert.equal(result.status, 1, fault);
    if (fault === 'concurrent-target') {
      assert.equal(fs.readFileSync(path.join(destination, 'synthetic-other-owner'), 'utf8'), 'preserve concurrent target');
      assert.deepEqual(fs.readdirSync(destination), ['synthetic-other-owner']);
    } else assert.equal(fs.existsSync(destination), false, 'no partial startup directory after ' + fault);
    assert.deepEqual(digest(source), beforeSource, 'original remains unchanged after ' + fault);
    assert.deepEqual(digest(backup), beforeBackup, 'backup remains unchanged after ' + fault);
    assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith('.homesense-restore-')), [], 'private stage cleaned after ' + fault);
  }
  const symlink = path.join(root, 'dangling-target');
  fs.symlinkSync(path.join(root, 'synthetic-missing'), symlink);
  assert.equal(run('restore', backup, symlink).status, 1);
  assert.equal(fs.lstatSync(symlink).isSymbolicLink(), true, 'never replace dangling targets');
  const destination = path.join(root, 'successful');
  const result = run('restore', backup, destination);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(destination, 'restore-review.json'))).status, 'pending');
  assert.equal(fs.statSync(destination).mode & 0o777, 0o700);
  const restoredConfig = path.join(destination, 'config.json');
  const restored = openAutomationDefinitionStore({ dataDir: destination, configPath: restoredConfig, config: JSON.parse(fs.readFileSync(restoredConfig)) });
  try {
    const definition = restored.aggregateStore().get(approved.id);
    assert.equal(definition.mode, 'suggest');
    assert.equal(definition.authorization.status, 'revoked');
    assert.equal(definition.authorization.reason, 'backup-restored');
  } finally { restored.close(); }
  assert.deepEqual(digest(source), beforeSource);
  assert.deepEqual(digest(backup), beforeBackup);
});

test('migration stages complete identity and household data before publication; interrupted copies are retryable', async t => {
  const { Accounts } = require('../lib/accounts');
  const { createAutomationDefinitionStore, openAutomationDefinitionStore } = require('../lib/automation-definition-store');
  const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
  const crypto = require('node:crypto');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-migration-transaction-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const source = path.join(root, 'source'); fs.mkdirSync(source);
  const configPath = path.join(source, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({automation: {enabled: false, rules: []}}));
  for (const file of ['personal-memory.sqlite', 'model-usage.sqlite']) fs.writeFileSync(path.join(source, file), 'synthetic-' + file);
  fs.mkdirSync(path.join(source, 'home3d-data'));
  fs.writeFileSync(path.join(source, 'home3d-data', 'layout.json'), '{"synthetic":"layout"}');
  const accounts = new Accounts(path.join(source, 'accounts.json'));
  const user = await accounts.add({username: 'synthetic_migrate', password: 'synthetic-password-123', role: 'admin'});
  const token = await accounts.login('synthetic_migrate', 'synthetic-password-123', 'synthetic-local');
  const owner = createAutomationDefinitionStore({dataDir: source, configPath}); owner.open();
  const service = createAutomationDefinitionService({store: owner.aggregateStore(), validateScope() {}, validateAuthority() {}});
  const approved = service.create(user, {requestId: 'synthetic-migrate-auto', mode: 'auto', authorization: {confirmed: true}, draft: {
    name: 'Synthetic migrate lighting', scope: {spaceIds: ['synthetic-room'], memberIds: [user.memberId]}, policy: {type: 'lighting', config: {}},
    actions: [{entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {}, parameterConstraints: {brightness: {min: 20, max: 60}}}],
  }}); owner.close();
  const inject = path.join(root, 'inject.cjs');
  fs.writeFileSync(inject, `
    const fs = require('node:fs'), path = require('node:path');
    const mode = process.env.SYNTHETIC_MIGRATE_FAULT, requested = process.env.SYNTHETIC_MIGRATE_TARGET;
    const target = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
    const originalCopy = fs.copyFileSync, originalRename = fs.renameSync, originalMkdir = fs.mkdirSync, originalChmod = fs.chmodSync;
    fs.chmodSync = function(to, permissions) {
      const result = originalChmod.call(this, to, permissions);
      if (mode === 'drop' && path.basename(to) === 'accounts.json') fs.unlinkSync(to);
      return result;
    };
    fs.copyFileSync = function(from, to, flags) {
      const result = originalCopy.call(this, from, to, flags);
      if (mode === 'copy' && path.basename(to) === 'personal-memory.sqlite') {
        const stage = path.dirname(path.dirname(to));
        if (!fs.existsSync(path.join(stage, 'config/config.json')) || !fs.existsSync(path.join(stage, 'runtime/automation-store.sqlite'))) throw Error('Synthetic wrong failure boundary');
        throw Error('Synthetic migration disk failure after config and canonical store');
      }
      if (mode === 'corrupt' && path.basename(to) === 'accounts.json') fs.appendFileSync(to, 'synthetic-corruption');
      return result;
    };
    fs.renameSync = function(from, to) {
      if (mode === 'rename' && to === target) throw Error('Synthetic migration publication failure');
      return originalRename.call(this, from, to);
    };
    fs.mkdirSync = function(to, ...args) {
      if (to === target && mode.startsWith('concurrent-')) {
        if (mode === 'concurrent-symlink') fs.symlinkSync(target + '-missing', to);
        else { originalMkdir.call(this, to, {mode: 0o700}); if (mode === 'concurrent-content') fs.writeFileSync(path.join(to, 'synthetic-other-owner'), 'preserved'); }
      }
      return originalMkdir.call(this, to, ...args);
    };
  `);
  const run = (operation, from, to, fault = '') => spawnSync(process.execPath,
    [...(fault ? ['--require', inject] : []), path.resolve('scripts/data-admin.js'), operation, from, to, '--service-stopped'],
    {encoding: 'utf8', env: {...process.env, SYNTHETIC_MIGRATE_FAULT: fault, SYNTHETIC_MIGRATE_TARGET: to}});
  const digest = directory => {
    const walk = (dir, rel = '') => fs.readdirSync(dir).sort().flatMap(name => {
      const full = path.join(dir, name), relative = path.join(rel, name);
      return fs.statSync(full).isDirectory() ? walk(full, relative) : [[relative, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')]];
    }); return walk(directory);
  };
  const backup = path.join(root, 'backup'); assert.equal(run('backup', source, backup).status, 0);
  const beforeSource = digest(source), beforeBackup = digest(backup);
  for (const fault of ['copy', 'drop', 'corrupt', 'rename', 'concurrent-empty', 'concurrent-content', 'concurrent-symlink']) {
    const target = path.join(root, 'migrate-' + fault), result = run('migrate', source, target, fault);
    assert.equal(result.status, 1, fault);
    if (fault === 'copy') assert.match(result.stderr, /disk failure after config and canonical/);
    if (fault === 'drop' || fault === 'corrupt') assert.match(result.stderr, /checksum verification failed/);
    if (fault === 'concurrent-symlink') assert.equal(fs.lstatSync(target).isSymbolicLink(), true);
    else if (fault.startsWith('concurrent-')) assert.deepEqual(fs.readdirSync(target), fault === 'concurrent-content' ? ['synthetic-other-owner'] : []);
    else {
      assert.equal(fs.existsSync(target), false, 'failed migration exposes no startup target: ' + fault);
      assert.equal(run('migrate', source, target).status, 0, 'the same destination can be retried after ' + fault);
    }
    assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith('.homesense-migrate-')), []);
    assert.deepEqual(digest(source), beforeSource); assert.deepEqual(digest(backup), beforeBackup);
  }
  const foreign = path.join(root, 'synthetic-foreign'); fs.mkdirSync(foreign);
  fs.symlinkSync(foreign, path.join(source, 'runtime'));
  assert.equal(run('migrate', source, path.join(root, 'source-symlink')).status, 1);
  assert.equal(fs.existsSync(path.join(root, 'source-symlink')), false);
  fs.unlinkSync(path.join(source, 'runtime'));
  const target = path.join(root, 'success'), successful = run('migrate', source, target);
  assert.equal(successful.status, 0, successful.stderr);
  const runtime = path.join(target, 'runtime');
  for (const file of ['accounts.json', 'accounts.json.sessions.json', 'personal-memory.sqlite', 'model-usage.sqlite', 'automation-store.sqlite', 'home3d-data/layout.json'])
    assert.deepEqual(fs.readFileSync(path.join(runtime, file)), fs.readFileSync(path.join(source, file)));
  assert.equal(new Accounts(path.join(runtime, 'accounts.json')).session({headers: {cookie: 'homesense_session=' + token}}).memberId, user.memberId);
  assert.equal(fs.existsSync(path.join(target, 'restore-review.json')), false, 'ordinary migration does not invent restored-backup semantics');
  const migratedConfig = path.join(target, 'config/config.json');
  const migrated = openAutomationDefinitionStore({dataDir: runtime, configPath: migratedConfig, config: JSON.parse(fs.readFileSync(migratedConfig))});
  try { assert.equal(migrated.aggregateStore().get(approved.id).mode, 'auto', 'ordinary offline migration preserves prior authorization semantics'); }
  finally { migrated.close(); }
  assert.deepEqual(digest(source), beforeSource); assert.deepEqual(digest(backup), beforeBackup);
});
