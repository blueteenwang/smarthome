const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const http = require('node:http');
const {createHaClient} = require('../lib/adapters/ha-client');
const {websocketUrl} = require('../lib/ha-realtime');

const client = () => createHaClient({config: {homeAssistant: {url: 'http://synthetic.invalid/prefix/', token: 'synthetic-token'}}, cameraUpstreams: new Set()});

test('realtime HTTP fallback matches REST while HTTPS and explicit ports are preserved', () => {
  assert.equal(websocketUrl('http://synthetic.invalid/prefix/'), 'ws://synthetic.invalid:8123/prefix/api/websocket');
  assert.equal(websocketUrl('https://synthetic.invalid/prefix/'), 'wss://synthetic.invalid/prefix/api/websocket');
  assert.equal(websocketUrl('http://synthetic.invalid:9080/'), 'ws://synthetic.invalid:9080/api/websocket');
});

test('REST IPv6 host options omit URL brackets and preserve port and path', () => {
  const c = createHaClient({config: {homeAssistant: {url: 'http://[2001:db8::1]:9123/prefix', token: 'synthetic-token'}}, cameraUpstreams: new Set()});
  const {options} = c.buildHaRequest('/api/states');
  assert.equal(options.hostname, '2001:db8::1');
  assert.equal(options.port, '9123');
  assert.equal(options.path, '/prefix/api/states');
});

test('HA transport reset replaces only instance pools and source changes refresh once', () => {
  const config = {homeAssistant: {url: 'http://synthetic.invalid:8123', token: 'synthetic-token'}};
  const c = createHaClient({config, cameraUpstreams: new Set()});
  const other = client();
  const first = c.buildHaRequest('/api/states').options.agent;
  const unrelated = other.buildHaRequest('/api/states').options.agent;
  let destroyed = 0;
  first.destroy = () => { destroyed++; };
  c.resetHaTransport();
  assert.equal(destroyed, 1);
  const second = c.buildHaRequest('/api/states').options.agent;
  assert.notEqual(second, first);
  assert.notEqual(second, http.globalAgent);
  assert.equal(other.buildHaRequest('/api/states').options.agent, unrelated);
  config.homeAssistant.token = 'synthetic-new-token';
  const third = c.buildHaRequest('/api/states').options.agent;
  assert.notEqual(third, second);
  assert.equal(c.buildHaRequest('/api/states').options.agent, third);
});

test('partial responses and timeouts settle without retrying GET or POST', async t => {
  const original = http.request;
  t.after(() => { http.request = original; });
  for (const method of ['GET', 'POST']) {
    for (const failure of ['aborted', 'error', 'close', 'end', 'timeout']) {
      let calls = 0;
      http.request = (_options, callback) => {
        calls++;
        const req = new EventEmitter();
        req.write = () => {};
        req.destroy = error => { req.emit('error', error); };
        req.end = () => queueMicrotask(() => {
          if (failure === 'timeout') return req.emit('timeout');
          const res = new EventEmitter();
          res.statusCode = 200; res.complete = false;
          callback(res);
          res.emit('data', Buffer.from('{"partial":'));
          if (failure === 'error') res.emit('error', Object.assign(Error('synthetic interruption'), {code: 'ECONNRESET'}));
          else res.emit(failure);
          // Real IncomingMessage can deliver error/close after aborted.
          res.emit('error', Object.assign(Error('synthetic later error'), {code: 'ECONNRESET'}));
          res.emit('close');
        });
        return req;
      };
      await assert.rejects(client().haRequest(method, '/api/states', method === 'POST' ? {} : undefined), {code: failure === 'timeout' ? 'ETIMEDOUT' : 'ECONNRESET'});
      assert.equal(calls, 1, `${method} ${failure} must not retry`);
    }
  }
});
