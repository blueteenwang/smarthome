const test = require('node:test');
const assert = require('node:assert/strict');
const { createHome3dRoutes } = require('../lib/routes/home3d');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const { HomeStateEngine } = require('../lib/home-state');

function fixture({ rooms, snapshot, states = [], registry } = {}) {
  let reads = 0, snapshots = 0, ingests = 0;
  const route = createHome3dRoutes({ store: {}, getHaRealtime: () => null,
    SpatialRegistry: registry || { rooms, allRooms: () => rooms, resolve: () => null, haBindings: new Map() },
    HomeState: { ingestHaStates() { ingests++; }, snapshot() { snapshots++; return typeof snapshot === 'function' ? snapshot(snapshots) : snapshot; } },
    haRequest: async (method, uri) => { assert.equal(method, 'GET'); assert.equal(uri, '/api/states'); reads++; return states; },
  })[0];
  return { counts: () => ({ reads, snapshots, ingests }), async read() {
    let status, body;
    await route.handle({ method: 'GET', account: { id: 'synthetic-admin', role: 'admin' } },
      { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } },
      new URL('http://synthetic.invalid/api/home3d/catalog'));
    assert.equal(status, 200); return body;
  } };
}
const metric = (patch = {}) => ({ value: 21, unit: '°C', entityId: 'sensor.synthetic_selected', provenance: 'user-binding',
  candidateCount: 2, kind: 'fact', confidence: 0.9, since: 100, updatedAt: 200, expiresAt: 300,
  sources: [{ eventId: 'synthetic-env-event', sourceId: 'sensor.synthetic_selected', adapter: 'home-assistant' }], ...patch });

test('catalog environment and occupancy are copied from one canonical snapshot without extra reads or rewritten metadata', async () => {
  const environment = { temperature: metric(), humidity: metric({ value: 55, unit: '%' }), illuminance: metric({ value: 42, unit: 'lx' }) };
  const occupancy = { value: 'vacant', updatedAt: 111, confidence: 0.8 };
  const f = fixture({ rooms: [{ id: 'synthetic-id', name: '示例书房' }], snapshot: n => ({ revision: n,
    spaces: { 示例书房: { occupancy, environment: n === 1 ? environment : { temperature: metric({ value: 99 }) } } } }) });
  const first = await f.read(); assert.equal(first.householdRevision, 1);
  assert.deepEqual(first.spaces[0].environment, environment); assert.deepEqual(first.spaces[0].occupancyEvidence, occupancy);
  assert.deepEqual(f.counts(), { reads: 1, snapshots: 1, ingests: 1 });
  assert.deepEqual(await f.read(), first); assert.deepEqual(f.counts(), { reads: 1, snapshots: 1, ingests: 1 });
});

test('real canonical environment selection overrides neither source preference nor raw HA inventory ordering', async () => {
  const state = new HomeStateEngine({ persist: false, environmentSource: () => 'sensor.synthetic_preferred' });
  for (const [entityId, value, provenance] of [['sensor.synthetic_raw_first', 5, 'name-inference'], ['sensor.synthetic_preferred', 27, 'user-binding']]) {
    state.emit({ type: 'environment.observed', spaceId: '示例空间', occurredAt: 1000,
      payload: { metric: 'temperature', value, unit: '°C', entityId, provenance } });
  }
  const selected = state.snapshot().spaces.示例空间.environment;
  const registry = new SpaceRegistry({ rooms: [{ id: 'synthetic-canonical-id', name: '示例空间' }] });
  const f = fixture({ registry, snapshot: () => state.snapshot(), states: [
    { entity_id: 'sensor.synthetic_raw_first', state: '5', attributes: { device_class: 'temperature', unit_of_measurement: '°C' } },
    { entity_id: 'sensor.synthetic_preferred', state: '27', attributes: { device_class: 'temperature', unit_of_measurement: '°C' } },
  ] });
  const catalog = await f.read();
  assert.deepEqual(catalog.spaces[0].environment, selected);
  assert.equal(catalog.spaces[0].environment.temperature.entityId, 'sensor.synthetic_preferred');
  assert.equal(catalog.spaces[0].environment.temperature.value, 27);
  assert.equal(catalog.devices[0].state, '5', 'raw inventory remains independent of selected evidence');
});

test('missing, empty, stale, conflicting and unknown selected environments remain distinct without fallback or unit conversion', async () => {
  const samples = [undefined, null, {}, { temperature: metric({ updatedAt: 1, expiresAt: 2, expiredAt: 3 }) },
    { temperature: metric({ conflicts: [{ entityId: 'sensor.synthetic_other', value: 99 }], decision: { status: 'conflict' } }) },
    { temperature: metric({ value: 'unknown', unit: '°F', confidence: 0 }) }];
  const rooms = samples.map((_, i) => ({ id: 'synthetic-' + i, name: '示例空间' + i }));
  const spaces = Object.fromEntries(samples.map((environment, i) => ['示例空间' + i, { environment }]));
  const catalog = await fixture({ rooms, snapshot: { spaces }, states: [
    { entity_id: 'sensor.synthetic_fallback', state: '88', attributes: { device_class: 'temperature', unit_of_measurement: '°C' } },
  ] }).read();
  catalog.spaces.forEach((room, i) => {
    assert.equal(Object.hasOwn(room, 'environment'), true);
    assert.deepEqual(room.environment, samples[i] ?? null);
  });
});

test('canonical names and unique ID fallback map environments only to their own structured rooms', async () => {
  const a = { temperature: metric({ value: 10 }) }, b = { humidity: metric({ value: 60, unit: '%' }) };
  const registry = new SpaceRegistry({ rooms: [{ id: 'room-a', name: '示例甲' }, { id: 'room-b', name: '示例乙' }] });
  const catalog = await fixture({ registry, snapshot: { spaces: { 示例甲: { environment: a }, 'room-b': { environment: b },
    'synthetic-foreign': { environment: { temperature: metric({ value: 999 }) } } } } }).read();
  assert.deepEqual(catalog.spaces.map(room => room.environment), [a, b]);
});

test('dual aliases and duplicate or cross-room registry aliases null both evidence projections rather than borrow another room', async () => {
  const scenarios = [
    { rooms: [{ id: 'a', name: '示例甲' }], spaces: { a: { environment: { temperature: metric() } }, 示例甲: { occupancy: { value: 'occupied' } } } },
    { rooms: [{ id: 'a', name: '示例重复' }, { id: 'b', name: '示例重复' }], spaces: { 示例重复: { environment: { temperature: metric() } } } },
    { rooms: [{ id: 'a', name: 'b' }, { id: 'b', name: '示例乙' }], spaces: { b: { environment: { temperature: metric() } } } },
  ];
  for (const { rooms, spaces } of scenarios) {
    const catalog = await fixture({ rooms, snapshot: { spaces } }).read();
    for (const room of catalog.spaces) { assert.equal(room.environment, null); assert.equal(room.occupancyEvidence, null); }
  }
});
