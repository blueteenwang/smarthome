const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createHomeFactsStream } = require('../lib/services/home-facts-stream');
const { createHomeLiveFacts } = require('../home-live-facts');
const Overview = require('../home-overview-state');

function fixture(t) {
  let stamp = 'registry-a', name = 'Old', ready = true, revision = 10;
  let timer, beat, instance, projection = null;
  const rendered = [], frames = [], sources = [], clientId = {};
  const state = {
    visible: true, view: 'home', sourceEpoch: 0, sourceRevision: 'source-a',
    householdRevision: 9, sourceReady: true,
  };
  const client = createHomeLiveFacts({
    createSource() {
      instance = { close() {} };
      sources.push(instance);
      return instance;
    },
    readState: () => state,
    applyFacts(packet) {
      projection = Overview.select(projection, {
        kind: 'live', spaces: packet.spaces, revision: packet.householdRevision,
        sourceRevision: packet.sourceRevision, sourceReady: packet.sourceReady, epoch: 0,
      });
      rendered.push(projection.spaces[0].name);
      state.householdRevision = packet.householdRevision;
      state.sourceReady = packet.sourceReady;
    },
    reconcile() { throw Error('Same-source mappings need no additional read'); },
  });
  client.sync();
  const req = new EventEmitter(), res = new EventEmitter();
  res.writeHead = () => {};
  res.end = () => {};
  res.write = bytes => {
    const data = bytes.slice(6), packet = JSON.parse(data);
    if (packet.type === 'facts') frames.push(packet);
    instance.onmessage({ data });
    return true;
  };
  const stream = createHomeFactsStream({
    req, res, subscribe: () => () => {}, readSnapshot: () => ({ revision }),
    projectSpaces: () => [{
      id: 'r', name,
      occupancyEvidence: {
        value: 'occupied', observedAt: 123, expiresAt: 456,
        sources: [{ adapter: 'synthetic', sourceId: 'fixture' }],
      },
      environment: {},
    }],
    getSourceClient: () => clientId, getSourceRevision: () => 'source-a',
    getRegistryStamp: () => stamp, sourceReady: () => ready, isLive: () => false,
    assertAuthorized() {}, canStream: () => true, readRevision: () => revision,
    setTimer: fn => (timer = fn, 1), clearTimer() {},
    setHeartbeat: fn => (beat = fn, 2), clearHeartbeat() {},
  });
  t.after(() => { stream.close(); client.dispose(); });
  return {
    client, state, stream, rendered, frames, sources,
    get instance() { return instance; },
    change(next) { name = next; stamp += 'x'; },
    flush() { beat(); timer?.(); },
    emit(packet) { instance.onmessage({ data: JSON.stringify(packet) }); },
    get projection() { return projection; },
    setRevision(value) { revision = value; },
    setReady(value) { ready = value; },
  };
}

test('actual server-to-client registry change at the same household revision updates the downstream overview once', t => {
  const f = fixture(t);
  f.stream.start();
  assert.deepEqual(f.rendered, ['Old']);
  const first = structuredClone(f.frames[0]);
  f.change('New');
  f.flush();
  assert.deepEqual(f.rendered, ['Old', 'New']);
  assert.equal(f.frames[1].householdRevision, first.householdRevision);
  assert.equal(f.frames[1].factsSequence, first.factsSequence + 1);
  assert.equal(f.projection.spaces[0].occupancyEvidence.observedAt, 123);
  assert.equal(f.projection.spaces[0].occupancyEvidence.expiresAt, 456);
  assert.equal(Object.hasOwn(f.frames[1], 'registryStamp'), false);
  f.emit(first);
  assert.deepEqual(f.rendered, ['Old', 'New']);
});

test('identical facts are not reapplied, stale or invalid sequences never bypass the household floor', t => {
  const f = fixture(t);
  f.stream.start();
  const first = f.frames[0];
  f.emit({ ...first, factsSequence: 2 });
  assert.equal(f.rendered.length, 1);
  for (const factsSequence of [2, 1, 0, -1, 1.2, '3', null, Number.MAX_SAFE_INTEGER + 1]) {
    f.emit({ ...first, factsSequence, spaces: [{ id: 'r', name: 'Invalid' }] });
  }
  assert.equal(f.rendered.length, 1);
  f.emit({ ...first, factsSequence: 3, householdRevision: 9, spaces: [{ id: 'r', name: 'Older' }] });
  assert.equal(f.rendered.length, 1);
  f.emit({ ...first, factsSequence: 4, spaces: [{ id: 'r', name: 'Valid' }] });
  assert.deepEqual(f.rendered, ['Old', 'Valid']);
});

test('replacement and native reconnect baselines may reset sequence but cannot replay identical values', t => {
  const f = fixture(t);
  f.stream.start();
  const first = f.frames[0];
  f.emit({ ...first, factsSequence: 20 });
  assert.equal(f.rendered.length, 1);
  f.instance.onopen();
  f.emit({ ...first, factsSequence: 1 });
  assert.equal(f.rendered.length, 1);
  f.instance.onopen();
  f.emit({ ...first, factsSequence: 1, spaces: [{ id: 'r', name: 'DuringReconnect' }] });
  assert.deepEqual(f.rendered, ['Old', 'DuringReconnect']);
  const old = f.instance.onmessage;
  f.client.stop();
  f.client.sync();
  old({ data: JSON.stringify({ ...first, factsSequence: 100, spaces: [{ id: 'r', name: 'OldTransport' }] }) });
  f.emit({ ...first, factsSequence: 1, spaces: [{ id: 'r', name: 'Replacement' }] });
  assert.deepEqual(f.rendered, ['Old', 'DuringReconnect', 'Replacement']);
});

test('sequenced same-revision authority loss and recovery still clear and restore original facts', t => {
  const f = fixture(t);
  f.stream.start();
  f.setReady(false);
  f.flush();
  assert.equal(f.projection.spaces[0].occupancyEvidence, null);
  f.setReady(true);
  f.flush();
  assert.equal(f.projection.spaces[0].occupancyEvidence.value, 'occupied');
  assert.equal(f.projection.spaces[0].occupancyEvidence.observedAt, 123);
});
