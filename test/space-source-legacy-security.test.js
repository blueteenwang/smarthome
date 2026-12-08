const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemberIdentity } = require('../lib/services/member-identity');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createVision } = require('../lib/services/vision');
const http = require('node:http');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const { createSpaceRegistryConfig } = require('../lib/services/space-registry-config');
const { writeJsonAtomic } = require('../lib/atomic-json');
const { Readable } = require('node:stream');
const { createSpaceSourceRoutes } = require('../lib/routes/space-sources');
const { createHouseholdRoutes } = require('../lib/routes/household');
const { invalidateSpatialContext } = require('../lib/lifecycle/spatial-context');

function writerFixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-legacy-space-'));
  const configPath = path.join(dir, 'config.json');
  const config = { rooms: [{ id: 'canonical-a', name: 'Synthetic A' }, { id: 'canonical-b', name: 'Synthetic B' }], spaceRegistry: { revision: 0, managedAreas: true, areaBindings: { 'source-a': 'canonical-a', 'source-b': 'canonical-b' }, bindings: {}, environmentSources: {} }, unrelated: 'synthetic-preserved' };
  const registry = new SpaceRegistry({ rooms: config.rooms, ...config.spaceRegistry });
  registry.syncHaRegistry({ areas: [{ area_id: 'source-a', name: 'Synthetic source A' }, { area_id: 'source-b', name: 'Synthetic source B' }], devices: [], entities: [{ entity_id: 'sensor.synthetic_a', area_id: 'source-a' }, { entity_id: 'sensor.synthetic_b', area_id: 'source-b' }, { entity_id: 'light.synthetic_a', area_id: 'source-a' }] });
  const devices = { 'sensor.synthetic_a': { entityId: 'sensor.synthetic_a', attributes: { device_class: 'temperature' } }, 'sensor.synthetic_b': { entityId: 'sensor.synthetic_b', attributes: { device_class: 'temperature' } }, 'light.synthetic_a': { entityId: 'light.synthetic_a', attributes: { device_class: 'temperature' } } };
  writeJsonAtomic(configPath, config);
  let writes = 0, revoked = 0, changed = 0;
  const service = createSpaceRegistryConfig({ config, configPath, registry, readDevice: id => devices[id],
    write: (file, document) => { writes++; return options.write ? options.write(file, document) : writeJsonAtomic(file, document); },
    invalidateGrants: () => { revoked++; return options.invalidate?.(); }, onChanged: () => { changed++; } });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { config, configPath, registry, devices, service, disk: () => JSON.parse(fs.readFileSync(configPath, 'utf8')), counts: () => ({ writes, revoked, changed }) };
}

test('all retired direct writer routes recheck the live session after upload before refreshing or writing', async t => {
  const actor = { id: 'synthetic-admin', role: 'admin' };
  for (const [pathname, input] of [
    ['/api/spaces', { name: 'Synthetic new room' }],
    ['/api/spatial/registry/bind', { entityId: 'sensor.synthetic_a', spaceId: 'canonical-b' }],
    ['/api/spatial/registry/environment', { entityId: 'sensor.synthetic_a', spaceId: 'canonical-a', metric: 'temperature' }],
  ]) {
    const f = writerFixture(t), before = f.disk(), runtime = f.registry.snapshot();
    let active = actor, refreshes = 0, revoked = 0, status;
    const [route] = createSpaceSourceRoutes({ config: f.config, configPath: f.configPath, registry: f.registry, readDevice: id => f.devices[id], accounts: { session: () => active }, invalidateGrants: () => { revoked++; }, refreshDevice: async () => { refreshes++; } });
    const req = Readable.from((async function* () { yield Buffer.from(JSON.stringify(input)); active = { id: 'synthetic-other-admin', role: 'admin' }; })());
    req.method = 'POST'; req.account = actor;
    assert.equal(route.matches(req, pathname), true);
    await route.handle(req, { writeHead(code) { status = code; }, end() {} }, { pathname });
    assert.equal(status, 401); assert.equal(refreshes, 0); assert.equal(revoked, 0);
    assert.deepEqual(f.disk(), before); assert.deepEqual(f.config, before); assert.deepEqual(f.registry.snapshot(), runtime);
  }
});

test('a session revoked during the trusted device refresh cannot finish a legacy binding', async t => {
  const f = writerFixture(t), before = f.disk(), runtime = f.registry.snapshot();
  const actor = { id: 'synthetic-admin', role: 'admin' }; let active = actor, release, entered, status, revoked = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const [route] = createSpaceSourceRoutes({ config: f.config, configPath: f.configPath, registry: f.registry, readDevice: id => f.devices[id], accounts: { session: () => active }, invalidateGrants: () => { revoked++; }, refreshDevice: () => { entered(); return new Promise(resolve => { release = resolve; }); } });
  const req = Readable.from([Buffer.from(JSON.stringify({ entityId: 'sensor.synthetic_a', spaceId: 'canonical-b' }))]);
  req.account = actor; req.method = 'POST';
  const pending = route.handle(req, { writeHead(code) { status = code; }, end() {} }, { pathname: '/api/spatial/registry/bind' });
  await started; assert.equal(status, undefined); active = { ...actor, role: 'member' }; release(); await pending;
  assert.equal(status, 401); assert.equal(revoked, 0);
  assert.deepEqual(f.disk(), before); assert.deepEqual(f.config, before); assert.deepEqual(f.registry.snapshot(), runtime);
});

test('production household wiring only reads the exact HA entity and rejects a mismatched refresh before config changes', async t => {
  const f = writerFixture(t), actor = { id: 'synthetic-admin', role: 'admin' }, calls = [], before = f.disk();
  let ingested = 0, revoked = 0, status;
  const routes = createHouseholdRoutes({ CONFIG_PATH: f.configPath, config: f.config, SpatialRegistry: f.registry,
    accounts: { session: () => actor }, invalidateGrants: () => { revoked++; },
    HomeState: { snapshot: () => ({ devices: f.devices }), ingestHaStates() { ingested++; } },
    haRequest: async (...args) => { calls.push(args); return { entity_id: 'sensor.synthetic_b' }; } });
  const pathname = '/api/spatial/registry/environment';
  const req = Readable.from([Buffer.from(JSON.stringify({ entityId: 'sensor.synthetic_a', spaceId: 'canonical-a', metric: 'temperature' }))]);
  req.method = 'POST'; req.account = actor;
  await routes.find(route => route.matches(req, pathname)).handle(req, { writeHead(code) { status = code; }, end() {} }, { pathname });
  assert.deepEqual(calls, [['GET', '/api/states/sensor.synthetic_a']]);
  assert.equal(status, 409); assert.equal(ingested, 0); assert.equal(revoked, 0); assert.deepEqual(f.disk(), before); assert.deepEqual(f.config, before);
});

test('new empty spaces do not invalidate grants, and a failed add never changes runtime or disk', t => {
  const good = writerFixture(t);
  const result = good.service.addSpace({ name: 'Synthetic empty room' });
  assert.equal(result.saved, true); assert.equal(result.revision, 1);
  assert.deepEqual(good.counts(), { writes: 1, revoked: 0, changed: 0 });
  assert.equal(good.registry.allRooms().some(room => room.name === 'Synthetic empty room'), true);
  const bad = writerFixture(t, { write() { throw Object.assign(Error('synthetic disk failure'), { code: 'EIO' }); } });
  const before = bad.disk(), runtime = bad.registry.snapshot();
  assert.throws(() => bad.service.addSpace({ name: 'Synthetic failed room' }), error => error.status === 503);
  assert.deepEqual(bad.config, before); assert.deepEqual(bad.disk(), before); assert.deepEqual(bad.registry.snapshot(), runtime);
  assert.deepEqual(bad.counts(), { writes: 1, revoked: 0, changed: 0 });
});

test('spatial invalidation fences identity and vision before a projection persistence failure', () => {
  const order = [];
  assert.throws(() => invalidateSpatialContext({
    HouseholdCare: { invalidateSpatialContext() { order.push('care'); } }, Vision: { invalidateSpatialContext() { order.push('vision'); } },
    SpatialEngine: { contexts: { clear() { order.push('contexts'); } }, sourceHealth: { clear() { order.push('health'); } } },
    HomeState: { invalidateSpatialProjection() { order.push('projection'); throw Error('synthetic storage failure'); } },
  }));
  assert.deepEqual(order, ['care', 'vision', 'contexts', 'health', 'projection']);
});

test('legacy environment selection rejects foreign scope, fake sensors, wrong metrics and unknown entities before any write', t => {
  const f = writerFixture(t), before = f.disk(), runtime = f.registry.snapshot();
  for (const input of [
    { entityId: 'sensor.synthetic_b', metric: 'temperature' },
    { entityId: 'light.synthetic_a', metric: 'temperature' },
    { entityId: 'sensor.synthetic_a', metric: 'humidity' },
    { entityId: 'sensor.synthetic_unknown', metric: 'temperature' },
  ]) assert.throws(() => f.service.bindEnvironment({ ...input, spaceId: 'canonical-a' }));
  assert.deepEqual(f.counts(), { writes: 0, revoked: 0, changed: 0 });
  assert.deepEqual(f.config, before); assert.deepEqual(f.disk(), before); assert.deepEqual(f.registry.snapshot(), runtime);
});

test('environment selection cannot promote an unregistered area name into authoritative sensor scope', t => {
  const f = writerFixture(t);
  f.devices['sensor.synthetic_named'] = { entityId: 'sensor.synthetic_named', attributes: { device_class: 'temperature', area_name: 'Synthetic A' } };
  assert.throws(() => f.service.bindEnvironment({ entityId: 'sensor.synthetic_named', metric: 'temperature', spaceId: 'canonical-a' }));
  assert.deepEqual(f.counts(), { writes: 0, revoked: 0, changed: 0 });
});

test('legacy binding write failure revokes safely but never half-installs mapping or unrelated config', t => {
  const f = writerFixture(t, { write() { throw Object.assign(Error('synthetic disk failure'), { code: 'EIO' }); } });
  const before = f.disk(), runtime = f.registry.snapshot();
  assert.throws(() => f.service.bindEntity({ entityId: 'sensor.synthetic_a', spaceId: 'canonical-b' }), error => error.status === 503 && error.grantsInvalidated === true);
  assert.deepEqual(f.counts(), { writes: 1, revoked: 1, changed: 0 });
  assert.deepEqual(f.config, before); assert.deepEqual(f.disk(), before); assert.deepEqual(f.registry.snapshot(), runtime);
});

test('exact repeated legacy bindings and environment choices are validated no-ops', t => {
  const f = writerFixture(t);
  f.service.bindEntity({ entityId: 'sensor.synthetic_a', spaceId: 'canonical-a' });
  f.service.bindEnvironment({ entityId: 'sensor.synthetic_a', spaceId: 'canonical-a', metric: 'temperature' });
  const counts = f.counts(), before = f.disk(), runtime = f.registry.snapshot();
  for (const call of [() => f.service.bindEntity({ entityId: 'sensor.synthetic_a', spaceId: 'canonical-a' }), () => f.service.bindEnvironment({ entityId: 'sensor.synthetic_a', spaceId: 'canonical-a', metric: 'temperature' })]) {
    const result = call(); assert.equal(result.unchanged, true); assert.equal(result.grantsInvalidated, false);
  }
  assert.deepEqual(f.counts(), counts); assert.deepEqual(f.config, before); assert.deepEqual(f.registry.snapshot(), runtime);
});

test('spatial invalidation fences pending biometric work across stop/start without deleting enrollment', async () => {
  const user = { id: 'synthetic-account', memberId: 'synthetic-member', role: 'admin' };
  const profiles = { 'synthetic-member': { displayName: 'Synthetic member', face: { enabled: true, consentedAt: 1 } } };
  const original = structuredClone(profiles);
  const occupancy = { value: 'occupied', since: 90000, updatedAt: 100000, confidence: 1 };
  let complete, writes = 0, deletes = 0;
  const service = createMemberIdentity({
    dataDir: '/unused-synthetic-directory', getUsers: () => [user], now: () => 100000,
    snapshot: () => ({ spaces: { 'synthetic-space': { occupancy } } }),
    getFrame: () => ({ sourceToken: 'synthetic-source' }), profiles: () => profiles,
    saveProfiles() { writes++; }, storageHealthy: () => true,
    biometrics: { count: () => 2, status: () => ({}), remove() { deletes++; },
      recognize: () => new Promise(resolve => { complete = resolve; }) },
  });
  service.start();
  service.confirm(user, 'synthetic-space');
  assert.equal(service.identity.resolve('synthetic-space', occupancy).status, 'confirmed');
  const pending = service.recognize('face', Buffer.from('synthetic'), 'synthetic-space', 100000, 'synthetic-source');
  service.invalidateSpatialContext();
  service.stop();
  service.start();
  complete({ memberIds: ['synthetic-member'], verified: true });
  await pending;
  assert.equal(service.identity.resolve('synthetic-space', occupancy).status, 'unknown');
  assert.deepEqual(profiles, original);
  assert.equal(writes, 0);
  assert.equal(deletes, 0);
  assert.equal(service.profile(user).features.face.samples, 2);
  service.confirm(user, 'synthetic-space');
  assert.equal(service.identity.resolve('synthetic-space', occupancy).status, 'confirmed');
  service.stop();
});

test('a queued old scene cannot resume after spatial invalidation and vision restart', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-spatial-vision-'));
  const snapshot = path.join(dir, 'snapshot.jpg');
  fs.writeFileSync(snapshot, Buffer.from([255, 216, 255, 217]));
  let time = 100000, completeQuality, qualityCalls = 0, projections = 0, prompts = 0;
  fs.utimesSync(snapshot, time / 1000, time / 1000);
  const vision = createVision({
    SNAPSHOT_PATH: snapshot, config: { ai: { baseUrl: 'unsupported:synthetic', model: 'synthetic', apiKey: 'synthetic' } },
    now: () => time, getSourceKey: () => 'synthetic-camera',
    checkFrameQuality: () => { qualityCalls++; return new Promise(resolve => { completeQuality = resolve; }); },
    HomeState: { ingestVision() { projections++; } },
    AutomationEngine: { promptFragment() { prompts++; return ''; }, updateMatches() { projections++; } },
    TokenUsage: { recordFromResponse() {} }, spawn() { throw Error('unexpected subprocess'); },
  });
  t.after(() => { vision.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const pending = vision.analyzeSnapshot();
  time += 1000;
  fs.utimesSync(snapshot, time / 1000, time / 1000);
  vision.analyzeSnapshot('scene-change');
  assert.equal(vision.lastAnalysis.performance.queued, true);
  vision.invalidateSpatialContext();
  vision.stop();
  vision.start();
  completeQuality({ usable: true });
  assert.equal((await pending).discarded, true);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(qualityCalls, 1);
  assert.equal(prompts, 0);
  assert.equal(projections, 0);
  assert.equal(vision.lastAnalysis.timestamp, 0);
  assert.equal(vision.lastAnalysis.status.state, 'idle');
  assert.equal(vision.lastAnalysis.performance.queued, false);
});

test('an already scheduled vision follow-up microtask cannot cross spatial invalidation', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-spatial-queue-'));
  const snapshot = path.join(dir, 'snapshot.jpg');
  fs.writeFileSync(snapshot, Buffer.from([255, 216, 255, 217]));
  let time = 100000, respond, requests = 0;
  fs.utimesSync(snapshot, time / 1000, time / 1000);
  const server = http.createServer((req, res) => { requests++; req.resume(); respond = () => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ scene: 'Synthetic scene', status: [], suggestions: [], image_quality: { usable: true } }) } }] })); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const vision = createVision({ SNAPSHOT_PATH: snapshot, now: () => time,
    config: { ai: { baseUrl: `http://127.0.0.1:${server.address().port}/synthetic`, model: 'synthetic', apiKey: 'synthetic' } },
    checkFrameQuality: async () => ({ usable: true }), HomeState: { ingestVision() {} },
    AutomationEngine: { promptFragment: () => '', updateMatches() {} }, TokenUsage: { recordFromResponse() {} },
  });
  const originalQueue = global.queueMicrotask, queued = [];
  t.after(async () => { global.queueMicrotask = originalQueue; vision.stop(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); });
  const pending = vision.analyzeSnapshot();
  for (let turns = 0; !respond && turns < 1000; turns++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof respond, 'function');
  time += 1000;
  fs.utimesSync(snapshot, time / 1000, time / 1000);
  vision.analyzeSnapshot('scene-change');
  global.queueMicrotask = callback => queued.push(callback);
  respond();
  await pending;
  global.queueMicrotask = originalQueue;
  assert.equal(queued.length, 1);
  vision.invalidateSpatialContext();
  queued[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1);
  assert.equal(vision.busy, false);
  assert.equal(vision.lastAnalysis.timestamp, 0);
});
