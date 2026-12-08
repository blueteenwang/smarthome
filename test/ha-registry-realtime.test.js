const test = require('node:test');
const assert = require('node:assert/strict');
const {HaRealtimeClient} = require('../lib/ha-realtime');
function fixture(t, overrides = {}) {
  const sockets = [], timers = new Map(), commits = [], errors = [], pending = [], states = [], statuses = [];
  let sequence = 0;
  class Socket {
    constructor() {this.listeners = {}; this.sent = []; sockets.push(this);}
    addEventListener(type, callback) {this.listeners[type] = callback;}
    send(raw) {this.sent.push(JSON.parse(raw));}
    emit(type, data) {this.listeners[type]?.({data: JSON.stringify(data)});}
    close() {this.closed = true; this.emit('close');}
  }
  const client = new HaRealtimeClient({url: 'http://synthetic.invalid', token: 'synthetic-secret', WebSocketImpl: Socket,
    onRegistry: (value, meta) => commits.push({value, meta}), onRegistryPending: value => pending.push(value),
    onRegistryError: value => errors.push(value), onStatus: value => statuses.push(value), onStateChanged: value => states.push(value),
    now: () => 100000, setTimer: (callback, delay) => {const id = ++sequence; timers.set(id, {callback, delay}); return id;}, clearTimer: id => timers.delete(id),
    registryTimeoutMs: 50, registryDebounceMs: 5, registryRetryMs: 10, ...overrides});
  t.after(() => client.stop());
  const run = delay => {const entry = [...timers].find(([, timer]) => delay == null || timer.delay === delay); assert.ok(entry, `expected timer ${delay}`); timers.delete(entry[0]); entry[1].callback();};
  const result = (socket, id, data) => socket.emit('message', {type: 'result', id, success: true, result: data});
  const authenticate = (socket = sockets.at(-1)) => {socket.emit('open'); socket.emit('message', {type: 'auth_required'}); socket.emit('message', {type: 'auth_ok'}); result(socket, socket.sent.find(command => command.event_type === 'state_changed').id, null); return socket;};
  const subscribe = (socket = sockets.at(-1)) => {for (const command of socket.sent.filter(c => c.type === 'subscribe_events' && c.event_type !== 'state_changed')) result(socket, command.id, null);};
  const directoryTimers = () => [...client.timers.keys()].filter(key => key.startsWith('registry-') || key.startsWith('subscriptions'));
  const lists = (socket = sockets.at(-1)) => socket.sent.filter(c => c.type.endsWith('_registry/list'));
  const complete = (label, socket = sockets.at(-1)) => {for (const command of lists(socket).slice(-3).reverse()) result(socket, command.id, [{id: label + '-' + command.type}]);};
  const event = (kind = 'area', socket = sockets.at(-1)) => {const subscription = socket.sent.find(c => c.event_type === kind + '_registry_updated'); socket.emit('message', {id: subscription.id, type: 'event', event: {event_type: subscription.event_type, data: {action: 'update'}}});};
  client.start();
  return {client, sockets, timers, directoryTimers, commits, errors, pending, states, statuses, run, result, authenticate, subscribe, lists, complete, event};
}

test('official registry event subscriptions are acknowledged before an atomic initial list', t => {
  const f = fixture(t), socket = f.authenticate();
  assert.deepEqual(socket.sent.filter(c => c.type === 'subscribe_events').map(c => c.event_type), ['state_changed', 'area_registry_updated', 'device_registry_updated', 'entity_registry_updated']);
  assert.equal(f.lists().length, 0); f.subscribe(); assert.equal(f.lists().length, 3);
  const [area, device, entity] = f.lists();
  f.result(socket, device.id, []); f.result(socket, area.id, [{id: 'synthetic-area'}]); assert.equal(f.commits.length, 0);
  f.result(socket, entity.id, []); assert.equal(f.commits.length, 1);
  assert.deepEqual(f.commits[0].value, {devices: [], areas: [{id: 'synthetic-area'}], entities: []});
  assert.equal(f.client.snapshot().registryPending, false); assert.ok(f.commits[0].meta.roundId);
});

test('registry bursts coalesce; changes during a round discard all old arrays before a fresh complete round', t => {
  const f = fixture(t); f.authenticate(); f.subscribe(); f.complete('initial');
  const pendingBefore = f.pending.length;
  for (let i = 0; i < 30; i++) f.event(i % 2 ? 'entity' : 'device');
  assert.equal(f.pending.length, pendingBefore + 1); assert.deepEqual(f.directoryTimers(), ['registry-refresh']); assert.equal(f.lists().length, 3);
  f.run(5); const old = f.lists().slice(-3); f.result(f.sockets[0], old[0].id, [{id: 'old-area'}]);
  f.event('area'); f.event('device');
  f.result(f.sockets[0], old[1].id, [{id: 'old-device'}]); f.result(f.sockets[0], old[2].id, [{id: 'old-entity'}]);
  assert.equal(f.commits.length, 1); f.run(5); assert.equal(f.lists().length, 9);
  // Duplicate old result IDs cannot satisfy any request in the new round.
  for (const command of old) f.result(f.sockets[0], command.id, [{id: 'stale'}]);
  assert.equal(f.commits.length, 1); f.complete('new'); assert.equal(f.commits.length, 2);
  assert.ok(Object.values(f.commits[1].value).every(rows => rows[0].id.startsWith('new-')));
});

test('late old socket messages/close/error and cancelled timers cannot damage a new connection', t => {
  const f = fixture(t), first = f.authenticate(); f.subscribe();
  const oldLists = f.lists(); first.emit('error'); assert.equal(first.closed, true); assert.equal(f.errors.at(-1).code, 'transport_error');
  const reconnect = [...f.timers.values()][0].callback; f.run(1000);
  const second = f.authenticate(); f.subscribe();
  first.emit('close'); first.emit('error'); for (const command of oldLists) f.result(first, command.id, [{id: 'old'}]);
  assert.equal(f.sockets.length, 2); assert.equal(f.client.socket, second); assert.equal(f.commits.length, 0);
  f.complete('current'); assert.equal(f.commits.length, 1);
  f.client.stop(); f.client.start(); const third = f.sockets.at(-1); reconnect(); second.emit('close');
  assert.equal(f.client.socket, third); assert.equal(f.sockets.length, 3);
});

test('registry timeouts have bounded backoff retries and do not combine previous partial results', t => {
  const f = fixture(t); f.authenticate(); f.subscribe();
  const first = f.lists(); f.result(f.sockets[0], first[0].id, [{id: 'partial'}]);
  f.run(50); assert.equal(f.errors.at(-1).code, 'registry_timeout'); f.run(10);
  f.run(50); f.run(20); f.run(50);
  assert.equal(f.lists().length, 9); assert.deepEqual(f.directoryTimers(), []); assert.equal(f.errors.at(-1).retryable, false); assert.equal(f.commits.length, 0);
  for (const command of first) f.result(f.sockets[0], command.id, []);
  assert.equal(f.commits.length, 0);
  f.event(); f.run(5); f.complete('recovered'); assert.equal(f.commits.length, 1);
});

test('registry permission errors are safe, terminal and never publish half a directory', t => {
  const f = fixture(t); f.authenticate(); f.subscribe();
  const commands = f.lists();
  f.sockets[0].emit('message', {type: 'result', id: commands[1].id, success: false, error: {code: 'unauthorized', message: 'synthetic-secret http://private.invalid'}});
  assert.equal(f.errors.at(-1).code, 'registry_permission_denied'); assert.deepEqual(f.directoryTimers(), []);
  for (const command of commands) f.result(f.sockets[0], command.id, []);
  assert.equal(f.commits.length, 0);
  assert.doesNotMatch(JSON.stringify([f.errors, f.statuses, f.client.snapshot()]), /synthetic-secret|private.invalid|synthetic.invalid/);
});

test('denied or timed-out event subscription cannot masquerade as a complete directory', t => {
  for (const timeout of [false, true]) {
    const f = fixture(t); f.authenticate();
    const subscriptions = f.sockets[0].sent.filter(c => c.event_type?.endsWith('_registry_updated'));
    if (timeout) f.run(50);
    else f.sockets[0].emit('message', {id: subscriptions[0].id, type: 'result', success: false});
    if (!timeout) f.subscribe();
    assert.equal(f.lists().length, 0); assert.equal(f.commits.length, 0); assert.equal(f.client.snapshot().registryPending, true);
    assert.equal(f.errors.at(-1).code, timeout ? 'registry_subscription_timeout' : 'registry_subscription_failed');
  }
});

test('projection exception remains unavailable and retries without leaking callback messages', t => {
  const f = fixture(t, {onRegistry() {throw Error('synthetic-secret private provider URL');}}); f.authenticate(); f.subscribe(); f.complete('input');
  assert.equal(f.errors.at(-1).code, 'registry_projection_failed'); assert.equal(f.client.snapshot().registryPending, true);
  assert.doesNotMatch(JSON.stringify(f.statuses), /synthetic-secret|private provider/);
  f.run(10); assert.equal(f.lists().length, 6);
});

test('stop cancels every timer and start does not reuse old request IDs or results', t => {
  const f = fixture(t), socket = f.authenticate(); f.subscribe(); const old = f.lists();
  const callbacks = [...f.timers.values()].map(timer => timer.callback);
  f.client.stop(); assert.equal(f.timers.size, 0); f.client.start(); f.authenticate(); f.subscribe();
  for (const callback of callbacks) callback();
  for (const command of old) f.result(socket, command.id, []);
  assert.equal(f.commits.length, 0); assert.ok(f.lists().every(command => command.id > old.at(-1).id));
  f.complete('new'); assert.equal(f.commits.length, 1);
});

test('transport or directory pending stays unavailable despite connected/authenticated state events', t => {
  const f = fixture(t); f.authenticate(); f.subscribe(); f.complete('initial'); f.event();
  const socket = f.sockets[0], id = socket.sent.find(c => c.event_type === 'state_changed').id;
  socket.emit('message', {type: 'event', id, event: {event_type: 'state_changed', data: {new_state: {entity_id: 'light.synthetic', state: 'on'}}}});
  assert.equal(f.states.length, 1); assert.equal(f.client.snapshot().registryPending, true); assert.equal(f.commits.length, 1);
});

test('consumer errors in pending/error callbacks never escape or prevent stop cleanup', t => {
  const f = fixture(t, {onRegistryPending() {throw Error('private');}, onRegistryError() {throw Error('private');}});
  assert.equal(f.sockets.length, 0, 'failed initial evidence fence must not open a connection');
  assert.doesNotThrow(() => f.client.stop()); assert.equal(f.timers.size, 0);
});

test('a failed pending evidence fence retires the current socket and cannot commit a later directory round', t => {
  let fail = false;
  const f = fixture(t, { onRegistryPending() { if (fail) throw Error('synthetic projection unavailable'); } });
  const socket = f.authenticate(); f.subscribe(); f.complete('initial');
  assert.equal(f.commits.length, 1);
  fail = true; f.event('area', socket);
  assert.equal(f.client.snapshot().registryPending, true);
  assert.equal(f.client.snapshot().authenticated, false);
  f.complete('late old round', socket);
  assert.equal(f.commits.length, 1);
  fail = false; f.run(1000);
  f.authenticate(); f.subscribe(); f.complete('fresh recovered');
  assert.equal(f.commits.length, 2);
  assert.equal(f.client.snapshot().registryPending, false);
});

test('subscription acknowledgement timeout retires old IDs and retries a bounded number of subscriptions', t => {
  const f = fixture(t), socket = f.authenticate();
  const old = socket.sent.filter(command => command.event_type?.endsWith('_registry_updated'));
  f.run(50); assert.equal(f.errors.at(-1).retryable, true);
  assert.equal(socket.sent.filter(command => command.type === 'unsubscribe_events').length, 3);
  for (const command of old) f.result(socket, command.id, null);
  assert.equal(f.lists().length, 0);
  f.run(10);
  const fresh = socket.sent.filter(command => command.event_type?.endsWith('_registry_updated')).slice(-3);
  assert.ok(fresh.every(command => command.id > old.at(-1).id));
  f.run(50); f.run(20); f.run(50);
  assert.equal(f.errors.at(-1).retryable, false); assert.deepEqual(f.directoryTimers(), []);
  assert.equal(socket.sent.filter(command => command.event_type?.endsWith('_registry_updated')).length, 9);
  assert.equal(socket.sent.filter(command => command.type === 'unsubscribe_events').length, 9);
  assert.equal(f.commits.length, 0);
});

test('a successful replacement subscription recovers by reading all three fresh lists', t => {
  const f = fixture(t); const socket = f.authenticate(); f.run(50); f.run(10);
  for (const command of socket.sent.filter(c => c.event_type?.endsWith('_registry_updated')).slice(-3)) f.result(socket, command.id, null);
  assert.equal(f.lists().length, 3); f.complete('recovered');
  assert.equal(f.commits.length, 1); assert.equal(f.client.snapshot().registryPending, false);
});
