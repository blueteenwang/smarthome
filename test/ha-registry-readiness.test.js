const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const { createHaConnection } = require('../lib/lifecycle/ha-connection');

const empty = { areas: [], devices: [], entities: [] };
const directory = { areas: [{ area_id: 'synthetic-area', name: 'Synthetic area' }], devices: [],
  entities: [{ entity_id: 'light.synthetic', area_id: 'synthetic-area' }] };
function fixture(t, { onSpatialChange = () => {}, Client: CustomClient } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-registry-readiness-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const config = { homeAssistant: { url: 'http://synthetic.invalid', token: 'synthetic-private-token' } };
  const registry = new SpaceRegistry({ rooms: [] });
  let starts = 0, invalidations = 0;
  class Client {
    constructor(options) { this.options = options; }
    start() { starts++; this.options.onRegistryPending(); }
    stop() {}
  }
  const connection = createHaConnection({ config, dataDir, registry, Client: CustomClient || Client,
    homeState: {}, onSpatialChange, definitions: { list: () => [], invalidateSpaceGrants() { invalidations++; return []; } } });
  t.after(() => { try { connection.stop(); } catch {} });
  return { connection, config, registry, starts: () => starts, invalidations: () => invalidations };
}

test('construction and waiting before start do not start a transport or grant authority', async t => {
  const f = fixture(t);
  assert.deepEqual(await f.connection.waitForRegistry({ timeoutMs: 10 }), { ready: false, pending: false, reason: 'unavailable' });
  assert.equal(f.starts(), 0); assert.equal(f.invalidations(), 0); assert.equal(f.connection.sourceReady, false);
});

test('a 4ms asynchronous registry acceptance wakes all waiters after reconciliation completes', async t => {
  const f = fixture(t), client = f.connection.start();
  const first = f.connection.waitForRegistry({ timeoutMs: 100 });
  const second = f.connection.waitForRegistry({ timeoutMs: 100 });
  setTimeout(() => client.options.onRegistry(directory), 4);
  assert.deepEqual(await first, { ready: true, pending: false, reason: 'ready' });
  assert.deepEqual(await second, { ready: true, pending: false, reason: 'ready' });
  assert.equal(f.registry.registrySynced, true); assert.equal(f.registry.haRooms.length, 1);
  assert.deepEqual(await f.connection.waitForRegistry({ timeoutMs: 0 }), { ready: true, pending: false, reason: 'ready' });
  assert.equal(f.starts(), 1);
});

test('empty areas and entities are a completed registry, independent of inventory size', async t => {
  const f = fixture(t), client = f.connection.start(), waiting = f.connection.waitForRegistry({ timeoutMs: 100 });
  client.options.onRegistry(empty);
  assert.equal((await waiting).ready, true); assert.equal(f.registry.haRooms.length, 0); assert.equal(f.registry.registrySynced, true);
});

test('a trusted pending baseline never substitutes for a completed registry', async t => {
  const f = fixture(t), client = f.connection.start();
  client.options.onRegistry(directory); client.options.onRegistryPending();
  assert.equal(f.connection.sourceReady, true, 'existing execution fence semantics are preserved');
  assert.equal(f.registry.registrySynced, false);
  const invalidations = f.invalidations();
  assert.deepEqual(await f.connection.waitForRegistry({ timeoutMs: 4 }), { ready: false, pending: true, reason: 'timeout' });
  assert.equal(f.connection.sourceReady, true); assert.equal(f.invalidations(), invalidations);
  client.options.onRegistry(directory); assert.equal((await f.connection.waitForRegistry({ timeoutMs: 0 })).ready, true);
});

test('deadline timeout permits REST fallback, does not stop a source, and a later acceptance still works', async t => {
  const f = fixture(t), client = f.connection.start(), invalidations = f.invalidations();
  assert.deepEqual(await f.connection.waitForRegistry({ timeoutMs: 4 }), { ready: false, pending: true, reason: 'timeout' });
  assert.equal(f.connection.client, client); assert.equal(f.starts(), 1); assert.equal(f.invalidations(), invalidations);
  client.options.onRegistry(empty); assert.equal((await f.connection.waitForRegistry()).ready, true);
});

test('registry errors settle waiters without granting ready and allow a subsequent registry round', async t => {
  const f = fixture(t), client = f.connection.start(), waiting = f.connection.waitForRegistry({ timeoutMs: 100 });
  client.options.onRegistryError();
  assert.deepEqual(await waiting, { ready: false, pending: false, reason: 'failed' });
  assert.equal((await f.connection.waitForRegistry()).reason, 'failed');
  assert.equal(f.connection.sourceReady, false);
  client.options.onRegistryPending(); const retry = f.connection.waitForRegistry({ timeoutMs: 100 });
  client.options.onRegistry(empty); assert.equal((await retry).ready, true);
});

test('a rejected directory and spatial safety failure remain thrown and cannot resolve ready', async t => {
  for (const safetyFailure of [false, true]) {
    let rejectSpatial = false;
    const f = fixture(t, { onSpatialChange() { if (rejectSpatial) throw Error('synthetic-private-spatial'); } });
    const client = f.connection.start(), waiting = f.connection.waitForRegistry({ timeoutMs: 100 });
    rejectSpatial = safetyFailure;
    assert.throws(() => client.options.onRegistry(safetyFailure ? empty : { areas: 'invalid' }));
    assert.deepEqual(await waiting, { ready: false, pending: false, reason: 'failed' });
    assert.equal(f.connection.sourceReady, false); assert.equal(f.registry.registrySynced, false);
  }
});

test('stop immediately invalidates waits and late old callbacks cannot resolve a replacement generation', async t => {
  const f = fixture(t), first = f.connection.start(), old = f.connection.waitForRegistry({ timeoutMs: 1000 });
  f.connection.stop(); assert.deepEqual(await old, { ready: false, pending: false, reason: 'changed' });
  assert.equal((await f.connection.waitForRegistry()).reason, 'unavailable');
  f.config.homeAssistant.token = 'synthetic-new-private';
  const next = f.connection.start(), waiting = f.connection.waitForRegistry({ timeoutMs: 100 });
  first.options.onRegistry(empty); first.options.onRegistryError();
  assert.equal(f.registry.registrySynced, false);
  next.options.onRegistry(directory); assert.equal((await waiting).ready, true);
  assert.equal(f.registry.haRooms.length, 1);
});

test('starting a replacement settles the previous generation and pending waits are bounded to 1000ms', async t => {
  const f = fixture(t); f.connection.start();
  const started = Date.now(), waiting = f.connection.waitForRegistry({ timeoutMs: 60_000 });
  const result = await waiting;
  assert.equal(result.reason, 'timeout'); assert.ok(Date.now() - started < 3000, 'oversized timeout must be capped');
  const old = f.connection.waitForRegistry({ timeoutMs: 1000 }); f.connection.start();
  assert.equal((await old).reason, 'changed');
});
