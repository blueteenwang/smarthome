const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {SpaceRegistry} = require('../lib/spatial-intelligence');
const {createHaConnection} = require('../lib/lifecycle/ha-connection');
const directory = {areas: [{area_id: 'synthetic-area', name: 'Synthetic HA area'}], devices: [], entities: [{entity_id: 'light.synthetic', area_id: 'synthetic-area'}]};
function fixture(t, overrides = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-ha-lifecycle-'));
  t.after(() => fs.rmSync(dataDir, {recursive: true, force: true}));
  const config = {homeAssistant: {url: 'http://synthetic.invalid', token: 'synthetic-secret'}};
  const registry = new SpaceRegistry({rooms: [{id: 'synthetic-room', name: 'Synthetic room'}], bindings: {'light.synthetic': 'synthetic-room'}});
  const instances = [], statuses = [], states = [], grants = []; let changes = 0;
  class Client {
    constructor(options) {this.options = options; this.stops = 0; instances.push(this);}
    start() {this.options.onRegistryPending();}
    stop() {this.stops++;}
  }
  const connection = createHaConnection({config, registry, dataDir, Client,
    homeState: {ingestHaStates: (...args) => states.push(args)}, onStatus: status => statuses.push(status),
    onSpatialChange: () => changes++, definitions: {invalidateSpaceGrants: (...args) => grants.push(args), list: () => []},
    ...overrides,
  });
  return {connection, config, registry, dataDir, instances, statuses, states, grants, changes: () => changes};
}

test('missing URL, missing token or an absent HA section starts no transport and remains safely stoppable', t => {
  for (const homeAssistant of [undefined, {}, {url: '', token: ''}, {url: ' ', token: 'synthetic'}, {url: 'http://synthetic.invalid', token: ''}, {token: 'synthetic'}]) {
    const f = fixture(t, {config: {homeAssistant}});
    assert.equal(f.instances.length, 0, 'construction must not start transport');
    assert.equal(f.connection.start(), null); assert.equal(f.instances.length, 0);
    assert.equal(f.connection.sourceReady, false); assert.equal(f.registry.registrySynced, false);
    assert.equal(f.statuses.at(-1).code, 'not_configured'); assert.doesNotThrow(() => f.connection.stop());
  }
});

test('invalid URL construction and synchronous start exceptions are safe connection failures, not process exits', t => {
  const invalid = fixture(t, {Client: require('../lib/ha-realtime').HaRealtimeClient, config: {homeAssistant: {url: 'synthetic-invalid-private-url', token: 'synthetic-secret'}}});
  assert.equal(invalid.connection.start(), null); assert.equal(invalid.connection.sourceReady, false);
  assert.doesNotMatch(JSON.stringify(invalid.statuses), /synthetic-invalid-private-url|synthetic-secret/);
  let instance;
  class FailingClient {constructor(options) {instance = this; this.options = options; this.stopped = false;} start() {throw Error('synthetic-secret http://private.invalid');} stop() {this.stopped = true;}}
  const f = fixture(t, {Client: FailingClient});
  assert.equal(f.connection.start(), null); assert.equal(instance.stopped, true); assert.equal(f.connection.client, null); assert.equal(f.connection.sourceReady, false);
  assert.doesNotMatch(JSON.stringify(f.statuses), /synthetic-secret|private.invalid/);
  instance.options.onRegistry(directory); assert.equal(f.connection.sourceReady, false, 'failed transport callbacks cannot resurrect authority');
});

test('valid reconciliation enables source authority, and stop/replacement rejects old callbacks', t => {
  const f = fixture(t); const first = f.connection.start(); assert.equal(f.connection.sourceReady, false);
  first.options.onRegistry(directory); assert.equal(f.connection.sourceReady, true);
  f.connection.stop(); assert.equal(f.connection.sourceReady, false); assert.equal(first.stops, 1);
  first.options.onRegistry(directory); first.options.onStateChanged({entity_id: 'light.synthetic'}, 1); assert.equal(f.connection.sourceReady, false); assert.equal(f.states.length, 0);
  const second = f.connection.start(); const gateBeforeOldCallbacks = f.connection.sourceReady;
  first.options.onRegistryError(); first.options.onRegistry(directory); assert.equal(f.connection.client, second);
  assert.equal(f.connection.sourceReady, gateBeforeOldCallbacks, 'old callbacks must not change the current source fence');
  second.options.onRegistry(directory); assert.equal(f.connection.sourceReady, true);
  f.config.homeAssistant.token = ''; assert.equal(f.connection.start(), null); assert.equal(second.stops, 1); assert.equal(f.connection.sourceReady, false);
});

test('spatial fence failures propagate even with missing configuration instead of being swallowed as offline', t => {
  const f = fixture(t, {config: {}, onSpatialChange() {throw Error('synthetic spatial cleanup fault');}});
  assert.throws(() => f.connection.start(), /HA空间事实清理未完成/); assert.equal(f.connection.sourceReady, false); assert.equal(f.instances.length, 0);
  assert.throws(() => f.connection.stop(), /HA空间事实清理未完成/);
});

test('revocation failures remain visible and block constructing a transport', t => {
  const f = fixture(t, {definitions: {list: () => [], invalidateSpaceGrants() {throw Error('synthetic revocation persistence fault');}}});
  assert.throws(() => f.connection.start(), /HA来源身份撤权未完成/); assert.equal(f.connection.sourceReady, false); assert.equal(f.instances.length, 0);
});

test('a transport swallowing a safety hook error cannot make synchronous startup look successful', t => {
  let checks = 0, instance;
  class SwallowingClient {constructor(options) {instance = this; this.options = options;} start() {try {this.options.onRegistryPending();} catch {}} stop() {this.stopped = true;}}
  const f = fixture(t, {Client: SwallowingClient, onSpatialChange() {if (++checks > 2) throw Error('synthetic late spatial fault');}});
  assert.throws(() => f.connection.start(), /HA空间事实清理未完成/);
  assert.equal(f.connection.sourceReady, false); assert.equal(f.connection.client, null); assert.equal(instance.stopped, true);
});

test('transport failures cannot swallow a cleanup barrier failure in the recovery path', t => {
  let checks = 0;
  class FailingClient {start() {throw Error('synthetic transport error');} stop() {}}
  const f = fixture(t, {Client: FailingClient, onSpatialChange() {if (++checks > 2) throw Error('synthetic recovery fence failure');}});
  assert.throws(() => f.connection.start(), /HA空间事实清理未完成/); assert.equal(f.connection.sourceReady, false); assert.equal(f.connection.client, null);
});
