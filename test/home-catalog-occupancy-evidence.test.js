const test = require('node:test');
const assert = require('node:assert/strict');
const { createHome3dRoutes } = require('../lib/routes/home3d');
const { SpaceRegistry } = require('../lib/spatial-intelligence');

function fixture({ rooms, snapshot, registry } = {}) {
  let reads = 0, snapshots = 0, ingests = 0;
  const spatial = registry || { rooms, allRooms: () => rooms, resolve: () => null, haBindings: new Map() };
  const route = createHome3dRoutes({ store: {}, SpatialRegistry: spatial, getHaRealtime: () => null,
    HomeState: { ingestHaStates() { ingests++; }, snapshot() { snapshots++; return typeof snapshot === 'function' ? snapshot(snapshots) : snapshot; } },
    haRequest: async (method, path) => { assert.equal(method, 'GET'); assert.equal(path, '/api/states'); reads++; return []; },
  })[0];
  return { counts: () => ({ reads, snapshots, ingests }), async read() {
    let status, body;
    await route.handle({ method: 'GET', account: { id: 'synthetic-admin', role: 'admin' } },
      { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } },
      new URL('http://synthetic.invalid/api/home3d/catalog'));
    assert.equal(status, 200); return body;
  } };
}
const evidence = (patch = {}) => ({ value: 'occupied', since: 1000, updatedAt: 2000, expiresAt: 90000,
  confidence: 0.9, phase: 'presence', decision: { status: 'confirmed', reasons: ['synthetic-presence'] },
  sources: ['binary_sensor.synthetic_presence'], ...patch });

test('catalog occupancy string, full evidence and revision come from one snapshot without an extra HA read', async () => {
  const original = evidence(), f = fixture({ rooms: [{ id: 'canonical-room', name: '示例书房' }],
    snapshot: call => ({ revision: call === 1 ? 41 : 99, spaces: { 示例书房: { occupancy: call === 1 ? original : evidence({ value: 'vacant' }) } } }) });
  const first = await f.read(), room = first.spaces[0];
  assert.equal(first.householdRevision, 41); assert.equal(room.occupancy, 'occupied');
  assert.deepEqual(room.occupancyEvidence, original); assert.equal(room.occupancyEvidence.updatedAt, 2000);
  assert.deepEqual(f.counts(), { reads: 1, snapshots: 1, ingests: 1 });
  assert.deepEqual(await f.read(), first); assert.deepEqual(f.counts(), { reads: 1, snapshots: 1, ingests: 1 });
});

test('real structured registry IDs differing from canonical names join only their own facts, with unique ID fallback', async () => {
  const registry = new SpaceRegistry({ rooms: [{ id: 'room-a', name: '示例书房' }, { id: 'room-b', name: '示例卧室' }] });
  const a = evidence(), b = evidence({ value: 'vacant', phase: 'vacant', since: 600, updatedAt: 800 });
  const f = fixture({ registry, snapshot: { revision: 7, spaces: { 示例书房: { occupancy: a }, 'room-b': { occupancy: b },
    'unknown-foreign-space': { occupancy: evidence({ value: 'unrelated' }) } } } });
  const catalog = await f.read();
  assert.deepEqual(catalog.spaces.map(room => [room.id, room.occupancy]), [['room-a', 'occupied'], ['room-b', 'vacant']]);
  assert.deepEqual(catalog.spaces[0].occupancyEvidence, a); assert.deepEqual(catalog.spaces[1].occupancyEvidence, b);
});

test('missing evidence is explicit null while expired, conflicting and pending evidence retain their original clocks and details', async () => {
  const samples = [null, evidence({ updatedAt: 1, expiresAt: 2 }),
    evidence({ conflicts: [{ sourceId: 'synthetic-other', value: 'vacant' }], decision: { status: 'conflict' } }),
    evidence({ value: 'unknown', phase: 'absence-pending', confidence: 0.4 })];
  const rooms = samples.map((value, i) => ({ id: 'synthetic-' + i, name: '示例空间' + i }));
  const spaces = Object.fromEntries(samples.map((value, i) => ['示例空间' + i, value ? { occupancy: value } : {}]));
  const catalog = await fixture({ rooms, snapshot: { spaces } }).read();
  assert.equal(catalog.householdRevision, null);
  catalog.spaces.forEach((room, i) => {
    assert.deepEqual(room.occupancyEvidence, samples[i]); assert.equal(room.occupancy, samples[i]?.value || 'unknown');
  });
});

test('dual canonical/ID facts, even an identical aliased object, are rejected as in the existing household projection', async () => {
  for (const shared of [false, true]) {
    const fact = { occupancy: evidence() };
    const catalog = await fixture({ rooms: [{ id: 'synthetic-id', name: '示例空间' }], snapshot: { spaces: {
      示例空间: fact, 'synthetic-id': shared ? fact : { occupancy: evidence({ value: 'vacant' }) },
    } } }).read();
    assert.equal(catalog.spaces[0].occupancyEvidence, null); assert.equal(catalog.spaces[0].occupancy, 'unknown');
  }
});

test('duplicate names and cross-room ID/name aliases never copy facts into another room', async () => {
  for (const rooms of [[{ id: 'a', name: '示例重复' }, { id: 'b', name: '示例重复' }],
    [{ id: 'a', name: 'b' }, { id: 'b', name: '示例另一个空间' }]]) {
    const spaces = Object.fromEntries(rooms.map(room => [room.name, { occupancy: evidence() }]));
    const catalog = await fixture({ rooms, snapshot: { spaces } }).read();
    assert.ok(catalog.spaces.every(room => room.occupancyEvidence === null && room.occupancy === 'unknown'));
  }
});

test('a room whose canonical name equals its own ID has one unambiguous fact', async () => {
  const original = evidence(), catalog = await fixture({ rooms: [{ id: 'synthetic-room', name: 'synthetic-room' }],
    snapshot: { revision: Infinity, spaces: { 'synthetic-room': { occupancy: original } } } }).read();
  assert.deepEqual(catalog.spaces[0].occupancyEvidence, original); assert.equal(catalog.householdRevision, null);
});
