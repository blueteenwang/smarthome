const test = require('node:test');
const assert = require('node:assert/strict');
const {HaRealtimeClient} = require('../lib/ha-realtime');

function fixture(t, overrides = {}) {
  const sockets = [], scheduled = new Map(); let sequence = 0;
  class Socket {
    constructor() { this.listeners = {}; this.sent = []; sockets.push(this); }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    close() { this.closed = true; this.emit('close'); }
    emit(type, value) { this.listeners[type]?.({data: JSON.stringify(value)}); }
  }
  const client = new HaRealtimeClient({url: 'http://synthetic.invalid', token: 'synthetic-test-token',
    WebSocketImpl: Socket, now: () => 123456,
    setTimer(fn, ms) { const id = ++sequence; scheduled.set(id, {fn, ms}); return id; },
    clearTimer(id) { scheduled.delete(id); }, ...overrides});
  t.after(() => client.stop()); client.start();
  const run = key => {
    const id = client.timers.get(key), timer = scheduled.get(id);
    assert.ok(timer, `expected ${key} timer`); scheduled.delete(id); timer.fn();
  };
  const authenticate = () => {
    const socket = sockets.at(-1); socket.emit('open');
    socket.emit('message', {type: 'auth_required'}); socket.emit('message', {type: 'auth_ok'});
    return socket;
  };
  const acknowledge = (socket = sockets.at(-1), success = true, error) => socket.emit('message', {
    type: 'result', id: socket.sent.find(m => m.event_type === 'state_changed').id, success, error,
  });
  return {client, sockets, scheduled, run, authenticate, acknowledge};
}

test('silent connection and stalled authentication both expire and reconnect', t => {
  for (const open of [false, true]) {
    const f = fixture(t), old = f.sockets[0];
    if (open) { old.emit('open'); old.emit('message', {type: 'auth_required'}); }
    f.run('handshake');
    assert.equal(old.closed, true); assert.equal(f.client.snapshot().authenticated, false);
    assert.equal(f.client.snapshot().eventsReady, false); assert.match(f.client.snapshot().error, /握手超时/);
    f.run('reconnect'); assert.equal(f.sockets.length, 2);
  }
});

test('authentication alone is not event readiness and lost subscription ACK reconnects', t => {
  const f = fixture(t), socket = f.authenticate();
  assert.equal(f.client.timers.has('handshake'), false);
  assert.equal(f.client.snapshot().authenticated, true); assert.equal(f.client.snapshot().eventsReady, false);
  f.run('state-subscription'); assert.equal(socket.closed, true);
  assert.equal(f.client.snapshot().eventsReady, false); assert.match(f.client.snapshot().error, /订阅超时/);
});

test('only successful state subscription ACK establishes readiness; transient failure retries', t => {
  const f = fixture(t); f.authenticate(); f.acknowledge();
  assert.equal(f.client.snapshot().eventsReady, true); assert.equal(f.client.timers.has('state-subscription'), false);
  f.sockets[0].emit('error'); f.run('reconnect'); f.authenticate(); f.acknowledge(undefined, false, {code: 'unknown_error'});
  assert.equal(f.client.snapshot().eventsReady, false); assert.equal(f.client.timers.has('reconnect'), true);
});

test('repeated event subscription timeouts retain reconnect backoff until ACK success', t => {
  const f = fixture(t); f.authenticate(); f.run('state-subscription');
  assert.equal(f.client.snapshot().reconnectInMs, 1000); f.run('reconnect');
  f.authenticate(); f.run('state-subscription');
  assert.equal(f.client.snapshot().reconnectInMs, 2000); f.run('reconnect');
  f.authenticate(); f.acknowledge(); assert.equal(f.client.snapshot().retryCount, 0);
  f.sockets.at(-1).emit('error'); assert.equal(f.client.snapshot().reconnectInMs, 1000);
});

test('denied state subscription stops safely, fences directory and never leaks provider details', t => {
  let fenced = 0;
  const f = fixture(t, {onRegistry() {}, onRegistryPending() {}, onRegistryError() { fenced++; }});
  f.authenticate(); f.acknowledge(undefined, false, {code: 'unauthorized', message: 'synthetic-test-token private provider details'});
  assert.equal(f.client.stopped, true); assert.ok(fenced > 0);
  assert.equal(f.client.snapshot().authenticated, false); assert.equal(f.client.snapshot().eventsReady, false);
  assert.equal(f.scheduled.size, 0); assert.doesNotMatch(JSON.stringify(f.client.snapshot()), /synthetic-test-token|private provider/);
});

test('matching pong maintains an idle healthy connection; unrelated messages do not satisfy deadline', t => {
  const f = fixture(t), socket = f.authenticate(); f.acknowledge();
  f.run('heartbeat'); const first = socket.sent.at(-1);
  assert.equal(first.type, 'ping'); socket.emit('message', {type: 'pong', id: first.id});
  assert.equal(f.client.snapshot().lastHeartbeatAt, 123456); assert.equal(f.client.timers.has('heartbeat-deadline'), false);
  f.run('heartbeat'); const second = socket.sent.at(-1); assert.notEqual(second.id, first.id);
  socket.emit('message', {type: 'pong', id: first.id});
  socket.emit('message', {type: 'event', event: {event_type: 'unrelated'}});
  f.run('heartbeat-deadline'); assert.equal(socket.closed, true);
  assert.equal(f.client.snapshot().eventsReady, false); f.run('reconnect'); assert.equal(f.sockets.length, 2);
});

test('stop and replacement connections ignore old callbacks, ACKs, close and pong', t => {
  const f = fixture(t), old = f.authenticate(); f.acknowledge(); f.run('heartbeat');
  const ping = old.sent.at(-1), callbacks = [...f.scheduled.values()].map(x => x.fn);
  f.client.stop(); assert.equal(f.scheduled.size, 0);
  f.client.start(); const current = f.authenticate(); f.acknowledge();
  for (const callback of callbacks) callback();
  old.emit('message', {type: 'pong', id: ping.id}); old.emit('close'); old.emit('error');
  assert.equal(f.client.socket, current); assert.equal(f.sockets.length, 2);
  assert.equal(f.client.snapshot().eventsReady, true); assert.equal(f.client.snapshot().lastHeartbeatAt, undefined);
});

test('duplicate auth and ACKs cannot replace the event stream or retire a confirmed subscription', t => {
  const f = fixture(t), socket = f.authenticate(); f.acknowledge();
  const count = socket.sent.length, subscription = socket.sent.find(m => m.event_type === 'state_changed');
  socket.emit('message', {type: 'auth_ok'});
  socket.emit('message', {type: 'result', id: subscription.id, success: false, error: {code: 'unauthorized'}});
  assert.equal(socket.sent.length, count); assert.equal(f.client.snapshot().eventsReady, true);
  socket.emit('error');
  assert.equal(f.client.snapshot().authenticated, false); assert.equal(f.client.snapshot().eventsReady, false);
  f.run('reconnect'); assert.equal(f.client.snapshot().authenticated, false);
  const current = f.authenticate();
  current.emit('message', {type: 'result', id: subscription.id, success: true});
  assert.equal(f.client.snapshot().eventsReady, false); f.acknowledge();
  assert.equal(f.client.snapshot().eventsReady, true);
});

test('duplicate pong does not postpone the next probe or satisfy a later heartbeat', t => {
  const f = fixture(t), socket = f.authenticate(); f.acknowledge();
  f.run('heartbeat'); const ping = socket.sent.at(-1);
  socket.emit('message', {type: 'pong', id: ping.id});
  const nextProbe = f.client.timers.get('heartbeat');
  socket.emit('message', {type: 'pong', id: ping.id});
  assert.equal(f.client.timers.get('heartbeat'), nextProbe);
  f.run('heartbeat'); socket.emit('message', {type: 'pong', id: ping.id});
  assert.equal(f.client.timers.has('heartbeat-deadline'), true);
});
