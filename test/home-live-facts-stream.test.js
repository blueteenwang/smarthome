const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createHome3dRoutes } = require('../lib/routes/home3d');

function response({ blockedAt = Infinity } = {}) {
  const res = new EventEmitter(); res.packets = []; res.ends = 0;
  res.writeHead = code => { res.status = code; }; res.flushHeaders = () => {};
  res.write = bytes => { res.packets.push(JSON.parse(bytes.slice(6))); return res.packets.length !== blockedAt; };
  res.end = () => { res.ends++; };
  return res;
}
function clock() {
  let at = 100000, id = 0;
  const timers = new Map(), heartbeats = new Map();
  return { timers, heartbeats, now: () => at,
    setTimer(fn, delay) { const key = ++id; timers.set(key, { fn, at: at + delay }); return key; },
    clearTimer: key => timers.delete(key),
    setHeartbeat(fn) { const key = ++id; heartbeats.set(key, fn); return key; },
    clearHeartbeat: key => heartbeats.delete(key),
    advance(ms) { at += ms; for (const [key, timer] of [...timers]) if (timer.at <= at && timers.delete(key)) timer.fn(); },
  };
}
function fixture(t, options = {}) {
  const { createHomeFactsStream } = require('../lib/services/home-facts-stream');
  const time = clock(), req = new EventEmitter(), res = response(options), listeners = new Set();
  let client = { status: { authenticated: true, eventsReady: false } }, trusted = true, authorized = true, streamAllowed = true;
  let reads = 0, unsubscriptions = 0, revision = 1, registryStamp = 'synthetic-registry-1';
  let snapshot = { revision, spaces: [{ id: 'synthetic-room', name: '示例空间', occupancy: 'occupied',
    occupancyEvidence: { value: 'occupied', updatedAt: 100, expiresAt: 200 },
    environment: { temperature: { value: 21, unit: '°C', updatedAt: 100, entityId: 'sensor.synthetic' } } }] };
  const original = client;
  const stream = createHomeFactsStream({ req, res, ...time,
    subscribe(fn) { listeners.add(fn); options.duringSubscribe?.(); return () => { unsubscriptions++; listeners.delete(fn); }; },
    readSnapshot() { assert.equal(listeners.size, 1, 'subscription precedes the first snapshot'); reads++; options.duringSnapshot?.(); return snapshot; },
    projectSpaces(value, { sourceReady }) { return value.spaces.map(room => sourceReady ? room : { ...room, occupancy: 'unknown', occupancyEvidence: null, environment: null }); },
    getSourceClient: () => client, getSourceRevision: () => client === original ? 'synthetic-source-a' : 'synthetic-source-b',
    getRegistryStamp: () => registryStamp, sourceReady: () => trusted, isLive: () => client.status.eventsReady === true,
    assertAuthorized() { if (!authorized) throw Error('synthetic-private-auth'); }, canStream: () => streamAllowed,
    projectDevice: payload => ({ entity_id: payload.entity_id, state: payload.state }), readRevision: () => revision,
  });
  t.after(() => stream.close());
  return { stream, req, res, time, listeners, reads: () => reads, unsubscriptions: () => unsubscriptions,
    emit(type = 'environment.observed', payload = {}) { for (const listener of [...listeners]) listener({ type, payload }); },
    setSnapshot(value) { snapshot = value; revision = value.revision; }, setTrusted(value) { trusted = value; },
    revoke() { authorized = false; }, denyStream() { streamAllowed = false; },
    swap() { client = { status: { authenticated: true, eventsReady: true } }; },
    registry(value) { registryStamp = value; },
  };
}

test('stream creation is inert; start subscribes before baseline and preserves evidence clocks with REST-only trust', t => {
  const f = fixture(t); assert.equal(f.listeners.size, 0); assert.equal(f.reads(), 0);
  f.stream.start(); assert.equal(f.res.packets[0].type, 'connected');
  const facts = f.res.packets.find(packet => packet.type === 'facts');
  assert.ok(facts); assert.equal(facts.sourceReady, true); assert.equal(facts.live, false);
  assert.equal(facts.householdRevision, 1); assert.equal(facts.sourceRevision, 'synthetic-source-a');
  assert.equal(facts.spaces[0].occupancyEvidence.updatedAt, 100); assert.equal(facts.spaces[0].environment.temperature.updatedAt, 100);
  assert.equal(f.reads(), 1);
});

test('bursts merge at a fixed first-event deadline and make only one additional snapshot while legacy events stay compatible', t => {
  const f = fixture(t); f.stream.start(); f.emit(); f.time.advance(150); f.emit(); f.time.advance(49);
  assert.equal(f.reads(), 1); f.time.advance(1); assert.equal(f.reads(), 2);
  assert.equal(f.res.packets.filter(packet => packet.type === 'facts').length, 2);
  assert.equal(f.res.packets.filter(packet => packet.type === 'context').length, 2);
  f.emit('device.state.changed', { entity_id: 'cover.synthetic', state: 'opening' });
  assert.equal(f.res.packets.at(-1).type, 'device'); assert.equal(f.res.packets.at(-1).device.entity_id, 'cover.synthetic');
  f.time.advance(200); assert.equal(f.reads(), 3);
});

test('authority loss and recovery at the same revision clears and restores evidence without a websocket-readiness assumption', t => {
  const f = fixture(t); f.stream.start(); f.setTrusted(false); f.emit(); f.time.advance(200);
  const unavailable = f.res.packets.at(-1);
  assert.equal(unavailable.type, 'facts'); assert.equal(unavailable.sourceReady, false);
  assert.equal(unavailable.spaces[0].occupancyEvidence, null); assert.equal(unavailable.spaces[0].environment, null);
  assert.equal(unavailable.spaces[0].id, 'synthetic-room');
  f.setTrusted(true); f.emit(); f.time.advance(200);
  const recovered = f.res.packets.at(-1);
  assert.equal(recovered.householdRevision, unavailable.householdRevision); assert.equal(recovered.sourceReady, true);
  assert.equal(recovered.spaces[0].environment.temperature.value, 21); assert.equal(recovered.live, false);
});

test('existing heartbeats only schedule facts when authority or registry changes, without renewing idle evidence', t => {
  const f = fixture(t); f.stream.start();
  const beat = () => { for (const fn of [...f.time.heartbeats.values()]) fn(); };
  beat(); f.time.advance(200); assert.equal(f.reads(), 1);
  f.setTrusted(false); beat(); assert.equal(f.reads(), 1); f.time.advance(200);
  assert.equal(f.res.packets.at(-1).sourceReady, false); assert.equal(f.reads(), 2);
  f.setTrusted(true); beat(); f.time.advance(200);
  assert.equal(f.res.packets.at(-1).sourceReady, true); assert.equal(f.res.packets.at(-1).householdRevision, 1);
  assert.equal(f.res.packets.at(-1).spaces[0].environment.temperature.updatedAt, 100);
  beat(); f.time.advance(200); assert.equal(f.reads(), 3);
  f.registry('synthetic-registry-after-heartbeat'); beat(); f.time.advance(200); assert.equal(f.reads(), 4);
});

test('every write boundary enforces authorization and source replacement clears pending callbacks without a late packet', t => {
  for (const action of ['revoke', 'denyStream', 'swap']) {
    const f = fixture(t); f.stream.start(); f.emit(); const before = f.res.packets.length;
    const late = [...f.time.timers.values()][0].fn; f[action](); f.time.advance(200); late();
    assert.equal(f.res.ends, 1); assert.equal(f.res.packets.length, before);
    assert.equal(f.listeners.size, 0); assert.equal(f.time.timers.size, 0); assert.equal(f.time.heartbeats.size, 0);
    assert.equal(f.unsubscriptions(), 1);
  }
});

test('backpressure on the first or later frame ends immediately and cleanup does not depend on a future close event', t => {
  for (const blockedAt of [1, 2, 3]) {
    const f = fixture(t, { blockedAt }); f.stream.start(); if (blockedAt === 3) f.emit();
    assert.equal(f.res.ends, 1); assert.equal(f.listeners.size, 0); assert.equal(f.time.heartbeats.size, 0);
    assert.equal(f.time.timers.size, 0); assert.equal(f.unsubscriptions(), 1);
    f.stream.close(); assert.equal(f.res.ends, 1);
  }
});

test('abort, response close and response error release every resource and suppress captured late work', t => {
  for (const event of ['aborted', 'close', 'error']) {
    const f = fixture(t); f.stream.start(); f.emit(); const before = f.res.packets.length;
    const late = [...f.time.timers.values()][0].fn;
    if (event === 'aborted') f.req.emit(event); else f.res.emit(event, ...(event === 'error' ? [Error('synthetic')] : []));
    late(); f.time.advance(200);
    assert.equal(f.res.packets.length, before); assert.equal(f.listeners.size, 0);
    assert.equal(f.time.heartbeats.size, 0); assert.equal(f.time.timers.size, 0); assert.equal(f.unsubscriptions(), 1);
  }
});

test('ordinary registry updates publish a new snapshot without closing the stream and heartbeat revocation cleans up immediately', t => {
  const f = fixture(t); f.stream.start(); f.registry('synthetic-registry-2');
  f.setSnapshot({ revision: 2, spaces: [{ id: 'synthetic-new-room', name: '示例新空间', occupancyEvidence: null, environment: {} }] });
  f.emit(); f.time.advance(200);
  assert.equal(f.res.ends, 0); assert.equal(f.res.packets.at(-1).spaces[0].id, 'synthetic-new-room');
  const before = f.res.packets.length; f.revoke();
  for (const beat of [...f.time.heartbeats.values()]) beat();
  assert.equal(f.res.ends, 1); assert.equal(f.res.packets.length, before); assert.equal(f.listeners.size, 0);
});

test('a registry changed during projection retries one fresh batch and never sends a mismatched baseline', t => {
  let f, changed = false;
  f = fixture(t, { duringSnapshot() { if (!changed) { changed = true; f.registry('synthetic-registry-2'); } } });
  f.stream.start(); assert.equal(f.res.packets.filter(packet => packet.type === 'facts').length, 0);
  assert.equal(f.res.ends, 0); f.time.advance(200);
  assert.equal(f.res.packets.filter(packet => packet.type === 'facts').length, 1); assert.equal(f.reads(), 2);
});

test('oversized facts close the whole stream rather than publish truncated spaces or partial metadata', t => {
  for (const spaces of [Array.from({ length: 513 }, (_, id) => ({ id: String(id) })),
    [{ id: 'synthetic-room', environment: { temperature: { value: 20, extra: 'x'.repeat(256 * 1024) } } }]]) {
    const f = fixture(t); f.setSnapshot({ revision: 2, spaces }); f.stream.start();
    assert.equal(f.res.packets.some(packet => packet.type === 'facts'), false);
    assert.equal(f.res.ends, 1); assert.equal(f.listeners.size, 0); assert.equal(f.time.heartbeats.size, 0);
  }
});

test('actual route uses the same strict facts projection and source identity for catalog and SSE without extra HA reads', async t => {
  const listeners = new Set(), req = new EventEmitter(), res = response(); req.method = 'GET'; req.account = { id: 'synthetic-admin', role: 'admin' };
  let reads = 0, trusted = false;
  const client = { status: { authenticated: true, eventsReady: false } };
  const rooms = [{ id: 'canonical-id', name: '示例空间' }], occupancy = { value: 'occupied', updatedAt: 100 };
  const environment = { temperature: { value: 21, unit: '°C', updatedAt: 100 } };
  const route = createHome3dRoutes({ store: {}, SpatialRegistry: { rooms, allRooms: () => rooms, resolve: () => null, haBindings: new Map() },
    HomeState: { state: { revision: 3 }, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      snapshot: () => ({ revision: 3, spaces: { 示例空间: { occupancy, environment } } }) },
    getHaRealtime: () => client, sourceReady: () => trusted, haRequest: async () => { reads++; return []; } })[0];
  t.after(() => res.emit('close'));
  await route.handle(req, res, new URL('http://synthetic.invalid/api/home3d/events'));
  const baseline = res.packets.find(packet => packet.type === 'facts'); assert.ok(baseline);
  assert.equal(baseline.sourceReady, false); assert.equal(baseline.spaces[0].occupancyEvidence, null);
  assert.equal(reads, 0, 'opening an SSE connection cannot fetch HA');
  async function catalog() { let body; await route.handle(req, { writeHead() {}, end(bytes) { body = JSON.parse(bytes); } }, new URL('http://synthetic.invalid/api/home3d/catalog')); return body; }
  const first = await catalog(); assert.equal(first.sourceReady, false); assert.equal(first.spaces[0].environment, null);
  assert.equal(first.sourceRevision, baseline.sourceRevision);
  trusted = true; const recovered = await catalog();
  assert.equal(recovered.sourceReady, true); assert.equal(recovered.householdRevision, first.householdRevision);
  assert.deepEqual(recovered.spaces[0].occupancyEvidence, occupancy); assert.deepEqual(recovered.spaces[0].environment, environment);
  trusted = false; const lost = await catalog();
  assert.equal(lost.sourceReady, false); assert.equal(lost.householdRevision, recovered.householdRevision);
  assert.equal(lost.spaces[0].occupancyEvidence, null); assert.equal(lost.spaces[0].environment, null);
  assert.equal(reads, 3, 'authority changes invalidate even a recent catalog cache');
});
