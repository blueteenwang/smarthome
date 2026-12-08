const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const { createHaSpaceReconciliation } = require('../lib/services/ha-space-reconciliation');
const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
const { createAutomationScope } = require('../lib/services/automation-scope');
const { HaRealtimeClient } = require('../lib/ha-realtime');
const { createHaConnection } = require('../lib/lifecycle/ha-connection');

const actor = { id: 'synthetic-admin', memberId: 'synthetic-member', role: 'admin' };
const directory = () => ({ areas: [{ area_id: 'source-a', name: 'Synthetic source A' }, { area_id: 'source-b', name: 'Synthetic source B' }], devices: [], entities: [{ entity_id: 'light.synthetic_a', area_id: 'source-a' }, { entity_id: 'light.synthetic_b', area_id: 'source-b' }] });
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-ha-reconcile-'));
  const configPath = path.join(dir, 'config.json');
  const config = { rooms: ['A', 'B', 'Manual'].map(name => ({ id: 'canonical-' + name.toLowerCase(), name: 'Synthetic ' + name })), spaceRegistry: { managedAreas: true, areaBindings: { 'source-a': 'canonical-a', 'source-b': 'canonical-b' }, bindings: { 'light.synthetic_manual': 'canonical-manual' }, environmentSources: {} }, automation: { enabled: false, rules: [] } };
  fs.writeFileSync(configPath, JSON.stringify(config));
  const registry = new SpaceRegistry({ rooms: config.rooms, ...config.spaceRegistry });
  const owner = createAutomationDefinitionStore({ dataDir: dir, configPath }); owner.open();
  const store = owner.aggregateStore();
  const devices = Object.fromEntries(['a', 'b', 'manual'].map(id => ['light.synthetic_' + id, { entityId: 'light.synthetic_' + id, domain: 'light', available: true, attributes: {} }]));
  const scope = createAutomationScope({ strictSpaces: true, users: () => [actor], spaces: () => registry.allRooms().map(room => ({ id: room.name, name: room.name })), snapshot: () => ({ devices, spaces: {} }), resolveSpace: device => registry.resolve({ entity_id: device.entityId }) });
  const service = createAutomationDefinitionService({ store, validateScope: scope.validateScope, validateAuthority: scope.validateAuthority });
  const revocations = [], events = []; let source = 'synthetic-source-one';
  const args = { registry, dataDir: dir, getSourceIdentity: () => source, onChanged: event => events.push(event), invalidateGrants: event => { revocations.push(event); return service.invalidateSpaceGrants([...event.affectedSpaceIds, ...event.affectedSpaceNames], event.reason); } };
  const reconciliation = createHaSpaceReconciliation(args); reconciliation.accept(directory()); revocations.length = 0;
  function grant(id, name) {
    return service.create(actor, { requestId: 'synthetic-' + id, mode: 'auto', authorization: { confirmed: true }, draft: { name: 'Synthetic ' + name, scope: { spaceIds: ['Synthetic ' + name], memberIds: [actor.memberId] }, policy: { type: 'lighting', config: {} }, preferenceUse: { scene: 'evening-lighting', attribute: 'brightness' }, constraints: { reserved: true, cooldownSec: 300 }, actions: [{ entityId: 'light.synthetic_' + id, domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 20, max: 60 } } }] } });
  }
  const grants = { a: grant('a', 'A'), b: grant('b', 'B'), manual: grant('manual', 'Manual') };
  const executable = id => service.assertExecutable(grants[id].id, { generation: store.meta().generation, revision: grants[id].revision, authorizationRevision: grants[id].authorization.revision }, { entityId: 'light.synthetic_' + id, domain: 'light', service: 'turn_on', params: { brightness_pct: 40 } });
  t.after(() => { owner.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { dir, registry, scope, service, store, grants, executable, revocations, events, reconciliation, args, changeSource(value = 'synthetic-source-two') { source = value; }, baseline: path.join(dir, 'ha-space-source.json') };
}

test('pending external movement blocks old HA effects before full refresh, and only changed scopes lose grants', t => {
  const f = fixture(t);
  assert.equal(f.executable('a'), true);
  f.reconciliation.pending();
  assert.throws(() => f.executable('a'));
  assert.equal(f.executable('manual'), true);
  assert.equal(f.store.get(f.grants.a.id).mode, 'auto', 'pending blocks evidence without inventing a new approval');
  const moved = directory(); moved.entities[0].area_id = 'source-b';
  f.reconciliation.accept(moved);
  assert.equal(f.store.get(f.grants.a.id).mode, 'suggest'); assert.equal(f.store.get(f.grants.b.id).mode, 'suggest');
  assert.equal(f.store.get(f.grants.manual.id).mode, 'auto');
  f.reconciliation.pending(); f.reconciliation.accept(directory());
  assert.equal(f.store.get(f.grants.a.id).mode, 'suggest', 'returning to an old source cannot restore its grant');
});

test('an unchanged reconnect and permuted full directory do not revoke fixed grants', t => {
  const f = fixture(t), current = directory(); current.areas.reverse(); current.entities.reverse();
  f.reconciliation.pending(); f.reconciliation.accept(current);
  assert.deepEqual(f.revocations, []);
  for (const id of ['a', 'b', 'manual']) assert.equal(f.executable(id), true);
});

test('a corrupt persistent baseline is quarantined and cannot be treated as an unchanged trusted reconnect', t => {
  const f = fixture(t), corrupt = '{"synthetic-corrupt":'; fs.writeFileSync(f.baseline, corrupt);
  const restarted = createHaSpaceReconciliation(f.args);
  restarted.pending(); const result = restarted.accept(directory());
  assert.equal(result.resetReason, 'corrupt'); assert.equal(result.grantsInvalidated, true);
  assert.equal(f.store.get(f.grants.a.id).mode, 'suggest');
  const quarantined = fs.readdirSync(f.dir).find(file => file.startsWith('ha-space-source.json.corrupt-'));
  assert.ok(quarantined); assert.equal(fs.readFileSync(path.join(f.dir, quarantined), 'utf8'), corrupt);
  assert.equal(fs.statSync(path.join(f.dir, quarantined)).mode & 0o777, 0o600);
});

test('baseline storage failure cannot install new authority or restore already revoked effects', t => {
  const f = fixture(t); fs.unlinkSync(f.baseline); fs.mkdirSync(f.baseline);
  f.reconciliation.pending();
  const moved = directory(); moved.entities[0].area_id = 'source-b';
  assert.throws(() => f.reconciliation.accept(moved), error => error.status === 503 && error.authorityAvailable === false);
  assert.equal(f.registry.registrySynced, false); assert.equal(f.registry.resolve({ entity_id: 'light.synthetic_a' }), null);
  assert.throws(() => f.executable('a')); assert.equal(f.store.get(f.grants.a.id).mode, 'suggest');
});

test('a changed HA connection cannot retain a manual fixed-entity grant during pending reconciliation', t => {
  const f = fixture(t); f.changeSource(); f.reconciliation.pending();
  assert.throws(() => f.executable('manual'), 'the same entity string on a replacement HA source is not the previous authorized device');
});

test('an unverifiable HA source fails closed for manual and registry-backed grants before a replacement directory exists', t => {
  const f = fixture(t); f.changeSource(null);
  assert.throws(() => f.reconciliation.pending());
  assert.throws(() => f.executable('a'));
  assert.throws(() => f.executable('manual'));
  assert.equal(f.registry.registrySynced, false);
});

test('projection cleanup failure during a source change cannot skip withdrawal of old manual grants', t => {
  const f = fixture(t); f.changeSource();
  const reconciliation = createHaSpaceReconciliation({ ...f.args, onChanged() { throw Error('synthetic projection storage failure'); } });
  assert.throws(() => reconciliation.pending(), error => error.status === 503);
  assert.throws(() => f.executable('manual'));
});

test('the production source-ready gate blocks manual auto grants even when persistent revocation fails, while suggestions remain available', t => {
  const f = fixture(t);
  const connection = createHaConnection({ config: { homeAssistant: { url: 'http://synthetic.invalid', token: 'synthetic-replacement' } }, dataDir: f.dir, registry: f.registry,
    homeState: { ingestHaStates() {} }, onSpatialChange() {},
    definitions: { ...f.service, invalidateSpaceGrants() { throw Error('synthetic revocation storage failure'); } } });
  const guarded = createAutomationDefinitionService({ store: f.store, validateScope: f.scope.validateScope, validateAuthority: f.scope.validateAuthority, executionSourceReady: () => connection.sourceReady });
  assert.equal(connection.sourceReady, false);
  assert.throws(() => connection.reconciliation.pending(), error => error.status === 503);
  const def = f.grants.manual;
  assert.equal(f.store.get(def.id).mode, 'auto', 'the injected revocation failed, so this must exercise the independent live source fence');
  assert.throws(() => guarded.assertExecutable(def.id, { generation: f.store.meta().generation, revision: def.revision, authorizationRevision: def.authorization.revision }, { entityId: 'light.synthetic_manual', domain: 'light', service: 'turn_on', params: { brightness_pct: 40 } }), { code: 'AUTOMATION_SOURCE_UNVERIFIED' });
  const draft = Object.fromEntries(['name', 'scope', 'policy', 'actions', 'preferenceUse', 'constraints'].map(key => [key, structuredClone(def[key])]));
  assert.equal(guarded.create(actor, { requestId: 'synthetic-unverified-suggest', draft }).mode, 'suggest');
  assert.throws(() => guarded.create(actor, { requestId: 'synthetic-unverified-auto', draft, mode: 'auto', authorization: { confirmed: true } }), { code: 'AUTOMATION_SOURCE_UNVERIFIED' });
});

test('actual client half-rounds and dirty refreshes never install mixed source authority', t => {
  const f = fixture(t), sockets = [], timers = new Map(); let sequence = 0;
  class Socket { constructor() { this.sent = []; this.listeners = {}; sockets.push(this); } addEventListener(type, callback) { this.listeners[type] = callback; } send(raw) { this.sent.push(JSON.parse(raw)); } emit(data) { this.listeners.message?.({ data: JSON.stringify(data) }); } close() {} }
  const client = new HaRealtimeClient({ url: 'http://synthetic.invalid', token: 'synthetic-token', WebSocketImpl: Socket, registryDebounceMs: 5,
    setTimer(callback, delay) { const id = ++sequence; timers.set(id, { callback, delay }); return id; }, clearTimer: id => timers.delete(id),
    onRegistryPending: () => f.reconciliation.pending(), onRegistryError: () => f.reconciliation.failed(), onRegistry: value => f.reconciliation.accept(value) });
  t.after(() => client.stop()); client.start();
  const socket = sockets[0]; socket.emit({ type: 'auth_ok' });
  for (const request of socket.sent.filter(item => item.event_type?.endsWith('_registry_updated'))) socket.emit({ type: 'result', id: request.id, success: true, result: null });
  const lists = () => socket.sent.filter(item => item.type.endsWith('_registry/list')).slice(-3);
  const send = (request, result) => socket.emit({ type: 'result', id: request.id, success: true, result });
  const first = lists(), initial = directory();
  send(first[0], initial.areas); assert.throws(() => f.executable('a'));
  const subscription = socket.sent.find(item => item.event_type === 'entity_registry_updated');
  socket.emit({ type: 'event', id: subscription.id, event: { event_type: 'entity_registry_updated' } });
  send(first[1], initial.devices); send(first[2], initial.entities);
  assert.equal(f.registry.registrySynced, false);
  const refresh = [...timers].find(([, timer]) => timer.delay === 5); assert.ok(refresh); timers.delete(refresh[0]); refresh[1].callback();
  for (const old of first) send(old, []);
  assert.equal(f.registry.registrySynced, false);
  const fresh = lists(), moved = directory(); moved.entities[0].area_id = 'source-b';
  send(fresh[2], moved.entities); send(fresh[0], moved.areas); assert.equal(f.registry.registrySynced, false); send(fresh[1], moved.devices);
  assert.equal(f.registry.resolve({ entity_id: 'light.synthetic_a' }).registryId, 'canonical-b');
  assert.equal(f.store.get(f.grants.a.id).mode, 'suggest');
  socket.listeners.error();
  assert.equal(f.registry.registrySynced, false);
  const reconnect = [...timers].find(([, timer]) => timer.delay === 1000); assert.ok(reconnect); timers.delete(reconnect[0]); reconnect[1].callback();
  const replacement = sockets[1]; replacement.emit({ type: 'auth_ok' });
  for (const old of fresh) send(old, directory().entities);
  socket.listeners.close();
  assert.equal(client.socket, replacement);
  assert.equal(f.registry.registrySynced, false, 'an old socket cannot reinstall its prior authoritative directory');
});
