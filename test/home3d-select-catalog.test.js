const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createHome3dRoutes, cleanDevice } = require('../lib/routes/home3d');

function fixture() {
  let subscriber, allowed = true;
  const calls = [];
  const select = {
    entity_id: 'select.synthetic_laundry_program', state: '示例标准',
    attributes: { friendly_name: '示例洗衣机程序', options: ['示例标准', '示例轻柔'], access_token: 'synthetic-private-value', device_id: 'forged-device' },
  };
  const client = { status: { authenticated: true, eventsReady: true, registrySyncedAt: 1 }, registryPending: false,
    registry: { entities: [{ entity_id: select.entity_id, device_id: 'synthetic-laundry' }] } };
  const [route] = createHome3dRoutes({
    store: {}, SpatialRegistry: { allRooms: () => [], resolve: () => null, haBindings: new Map() },
    HomeState: { snapshot: () => ({}), subscribe(fn) { subscriber = fn; return () => { subscriber = null; }; } },
    getHaRealtime: () => client, authorizeAdmin: () => allowed,
    haRequest: async (...args) => { calls.push(args); return [select, { entity_id: 'button.synthetic_start', attributes: {} }, { entity_id: 'number.synthetic_temperature', attributes: {} }]; },
  });
  return {
    select, client, calls, revoke() { allowed = false; }, emit(event) { subscriber?.(event); },
    async read() {
      let status, body;
      await route.handle({ method: 'GET' }, { writeHead(code) { status = code; }, end(bytes) { body = JSON.parse(bytes); } }, new URL('http://synthetic.invalid/api/home3d/catalog'));
      return { status, body };
    },
    async stream() {
      const req = new EventEmitter(), res = new EventEmitter(), packets = [];
      req.method = 'GET';
      Object.assign(res, { writeHead() {}, flushHeaders() {}, write(bytes) { packets.push(JSON.parse(bytes.slice(6))); return true; }, end() { res.writableEnded = true; } });
      await route.handle(req, res, new URL('http://synthetic.invalid/api/home3d/events'));
      return { packets, res, close: () => res.emit('close') };
    },
  };
}

test('catalog includes exact select options and accepted registry identity without sending commands', async () => {
  const f = fixture(), { status, body } = await f.read();
  assert.equal(status, 200);
  assert.equal(body.devices.length, 1);
  assert.equal(body.devices[0].deviceId, 'synthetic-laundry');
  assert.deepEqual(body.devices[0].attributes.options, ['示例标准', '示例轻柔']);
  assert.equal(body.devices[0].attributes.access_token, undefined);
  assert.equal(body.devices[0].attributes.device_id, undefined);
  assert.deepEqual(f.calls, [['GET', '/api/states']]);
});

test('select observations keep options and identity, and revocation ends the existing stream', async () => {
  const f = fixture(), stream = await f.stream();
  try {
    f.emit({ type: 'device.state.observed', payload: { ...f.select, state: '示例轻柔' } });
    const device = stream.packets.find(packet => packet.type === 'device').device;
    assert.equal(device.state, '示例轻柔');
    assert.equal(device.deviceId, 'synthetic-laundry');
    assert.deepEqual(device.attributes.options, f.select.attributes.options);
    assert.equal(device.attributes.access_token, undefined);
    const count = stream.packets.length;
    f.revoke();
    f.emit({ type: 'device.state.observed', payload: f.select });
    assert.equal(stream.packets.length, count);
    assert.equal(stream.res.writableEnded, true);
  } finally { stream.close(); }
});

test('options are bounded exact strings confined to select entities', () => {
  const project = (options, entity_id = 'select.synthetic') => cleanDevice({ entity_id, attributes: { options } }).attributes;
  assert.deepEqual(project(['示例标准', ' a ', '示例标准']).options, ['示例标准', ' a ']);
  for (const options of [null, {}, 'synthetic', [''], [4], ['a\nb'], ['x'.repeat(257)], Array(129).fill('x')]) {
    assert.equal(Object.hasOwn(project(options), 'options'), false);
  }
  assert.equal(Object.hasOwn(project(['synthetic'], 'sensor.synthetic'), 'options'), false);
});
