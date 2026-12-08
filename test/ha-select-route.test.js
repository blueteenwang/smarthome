const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { createHaSelectRoute } = require('../lib/routes/ha-select');
const { createHouseholdRoutes } = require('../lib/routes/household');
const { SpaceRegistry } = require('../lib/spatial-intelligence');

function fixture() {
  let actor = { id: 'synthetic-admin', role: 'admin' }, source = {}, beforeRead = () => {};
  const config = { homeAssistant: { url: 'http://synthetic.invalid', token: 'synthetic-placeholder' } };
  const calls = [], state = { entity_id: 'select.synthetic_program', state: '示例标准', attributes: { options: ['示例标准', '示例轻柔'] } };
  const deps = {
    config, accounts: { session: () => actor }, getHaRealtime: () => source,
    haRequest: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET') { beforeRead(); return structuredClone(state); }
      return [];
    },
  };
  return {
    deps, calls, state, config,
    revokeDuringRead: () => { beforeRead = () => { actor = null; }; },
    swapDuringRead: () => { beforeRead = () => { source = {}; }; },
    reconfigureDuringRead: () => { beforeRead = () => { config.homeAssistant.token = 'synthetic-replacement'; }; },
    async request(input = { entity_id: state.entity_id, option: '示例轻柔' }, service = 'select_option', beforeBody) {
      const req = Readable.from((async function* () { beforeBody?.(); yield JSON.stringify(input); })());
      req.method = 'POST'; req.account = { id: 'synthetic-admin', role: 'admin' }; req.headers = {};
      const pathname = '/api/ha/services/select/' + service;
      let status, body;
      await createHaSelectRoute(deps).handle(req, { writeHead(code) { status = code; }, end(bytes) { body = JSON.parse(bytes); } }, new URL('http://synthetic.invalid' + pathname));
      return { status, body };
    },
    revoke: () => { actor = null; },
  };
}

test('select route precedes generic forwarding and preserves other domain dispatch', () => {
  const f = fixture(), routes = createHouseholdRoutes({ ...f.deps, SpatialRegistry: new SpaceRegistry({ rooms: [] }) });
  const select = routes.find(route => route.matches({ method: 'POST' }, '/api/ha/services/select/select_option'));
  assert.equal(select.name, 'POST /api/ha/services/select/select_option');
  assert.equal(routes.find(route => route.matches({ method: 'POST' }, '/api/ha/services/light/turn_on')).name, 'POST /api/ha/services/');
});

test('valid selection reads current options before one exact command', async () => {
  const f = fixture(); assert.equal((await f.request()).status, 200);
  assert.deepEqual(f.calls, [
    { method: 'GET', path: '/api/states/select.synthetic_program', body: undefined },
    { method: 'POST', path: '/api/services/select/select_option', body: { entity_id: 'select.synthetic_program', option: '示例轻柔' } },
  ]);
});

test('arbitrary service, multi-target, malformed, injected and extra fields never reach HA', async () => {
  for (const input of [null, [], {}, { entity_id: ['select.synthetic_program'], option: '示例轻柔' },
    { entity_id: 'select.synthetic_program,select.synthetic_other', option: '示例轻柔' },
    { entity_id: 'switch.synthetic_program', option: '示例轻柔' },
    { entity_id: 'select.synthetic_program', option: '{{ synthetic }}', area_id: 'synthetic' },
    { entity_id: 'select.synthetic_program', option: 1 }, { entity_id: 'select.synthetic_program', option: 'a\nb' }]) {
    const f = fixture(); assert.equal((await f.request(input)).status, 400); assert.equal(f.calls.length, 0);
  }
  const f = fixture(); assert.equal((await f.request(undefined, 'select_next')).status, 400); assert.equal(f.calls.length, 0);
});

test('unknown, unavailable, stale options and mismatched entities cannot be written', async () => {
  for (const patch of [{ state: 'unknown' }, { state: 'unavailable' }, { attributes: { options: ['示例标准'] } },
    { attributes: {} }, { entity_id: 'select.synthetic_other' }]) {
    const f = fixture(); Object.assign(f.state, patch);
    assert.equal((await f.request({ entity_id: 'select.synthetic_program', option: '示例轻柔' })).status, 409);
    assert.equal(f.calls.filter(call => call.method === 'POST').length, 0);
  }
});

test('original administrator and HA source are rechecked after body and fresh state awaits', async () => {
  for (const mutation of ['revokeDuringRead', 'swapDuringRead', 'reconfigureDuringRead']) {
    const f = fixture(); f[mutation]();
    assert.equal((await f.request()).status, mutation === 'revokeDuringRead' ? 403 : 409);
    assert.equal(f.calls.filter(call => call.method === 'POST').length, 0);
  }
  const f = fixture(); assert.equal((await f.request(undefined, 'select_option', f.revoke)).status, 403); assert.equal(f.calls.length, 0);
});
