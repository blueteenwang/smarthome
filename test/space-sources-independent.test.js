const test = require('node:test');
const assert = require('node:assert/strict');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const { addSpace } = require('../lib/space-config');
const rooms = [{ id: 'canonical-a', name: 'Synthetic living' }, { id: 'canonical-b', name: 'Synthetic study' }];
const directory = { areas: [{ area_id: 'source-a', name: 'Synthetic shared label' }, { area_id: 'source-foreign', name: 'Synthetic shared label' }, { area_id: 'source-window', name: 'Synthetic window' }],
  devices: [{ id: 'synthetic-device-a', area_id: 'source-a' }],
  entities: [{ entity_id: 'light.synthetic_a', device_id: 'synthetic-device-a' }, { entity_id: 'light.synthetic_foreign', area_id: 'source-foreign' }, { entity_id: 'light.synthetic_window', area_id: 'source-window' }] };
function fixture(config = {}) {
  const registry = new SpaceRegistry({ rooms: structuredClone(rooms), ...config });
  registry.syncHaRegistry(structuredClone(directory)); return registry;
}
test('unmanaged legacy resolution retains HA IDs and explicit user bindings without coalescing equal names', () => {
  const r = fixture({ bindings: { 'light.synthetic_explicit': 'canonical-b' } });
  assert.equal(r.managedAreas, false);
  assert.equal(r.resolve({ entity_id: 'light.synthetic_a' }).registryId, 'source-a');
  assert.equal(r.resolve({ entity_id: 'light.synthetic_foreign' }).registryId, 'source-foreign');
  assert.equal(r.resolveSpace('Synthetic shared label'), null);
  assert.equal(r.resolve({ entity_id: 'light.synthetic_explicit', attributes: { area_id: 'source-foreign' } }).registryId, 'canonical-b');
});
test('managed sources aggregate explicit selections and leave a same-named foreign area unassigned', () => {
  const r = fixture({ managedAreas: true, areaBindings: { 'source-a': 'canonical-a', 'source-window': 'canonical-a' } });
  for (const entity_id of ['light.synthetic_a', 'light.synthetic_window']) assert.equal(r.resolve({ entity_id }).registryId, 'canonical-a');
  assert.equal(r.resolve({ entity_id: 'light.synthetic_foreign', attributes: { friendly_name: 'Synthetic living lamp' } }), null);
  assert.equal(r.resolveSpace('source-foreign'), null); assert.equal(r.resolveSpace('Synthetic shared label'), null);
  assert.equal(r.snapshot().rooms.find(room => room.id === 'canonical-a').sources.length, 2);
});
test('an unselected HA area cannot acquire canonical ownership merely by colliding with its ID', () => {
  const r = new SpaceRegistry({ rooms: [{ id: 'synthetic-collision', name: 'Synthetic own home' }], managedAreas: true });
  r.syncHaRegistry({ areas: [{ area_id: 'synthetic-collision', name: 'Synthetic other home' }], devices: [], entities: [{ entity_id: 'light.synthetic_other_home', area_id: 'synthetic-collision' }] });
  assert.equal(r.resolveSpace('synthetic-collision'), null, 'an ambiguous reference shared by two namespaces fails closed');
  assert.equal(r.resolve({ entity_id: 'light.synthetic_other_home' }), null, 'canonical room lookup must not implicitly select a colliding HA source');
  assert.equal(r.resolve({ entity_id: 'sensor.synthetic_other_home', attributes: { area_id: 'synthetic-collision' } }), null);
  assert.equal(r.snapshot().availableAreas.length, 1);
  r.bind('sensor.synthetic_explicit', 'synthetic-collision');
  assert.equal(r.resolve({ entity_id: 'sensor.synthetic_explicit' }).registryId, 'synthetic-collision', 'an explicit canonical binding remains possible without selecting the foreign source');
  assert.equal(r.resolve({ entity_id: 'light.synthetic_other_home' }), null);
});
test('preparation, rejected takeover and rejected application cannot mutate the live registry or caller data', () => {
  const r = fixture({ managedAreas: true, areaBindings: { 'source-a': 'canonical-a' } });
  const original = r.snapshot(), callerRooms = structuredClone(rooms), request = { spaceId: 'canonical-b', areaIds: ['source-window'], rooms: callerRooms };
  const beforeRequest = structuredClone(request), prepared = r.prepareAreaBindings(request);
  assert.deepEqual(request, beforeRequest); assert.deepEqual(r.snapshot(), original);
  prepared.rooms[0].name = 'Synthetic modified detached draft'; prepared.areaBindings['source-a'] = 'canonical-b';
  assert.deepEqual(r.snapshot(), original);
  assert.throws(() => r.prepareAreaBindings({ spaceId: 'canonical-b', areaIds: ['source-a'] }), error => error.status === 409);
  assert.deepEqual(r.snapshot(), original);
  assert.throws(() => r.applySources({ rooms, managedAreas: true, areaBindings: { 'source-window': 'missing-canonical' } }), error => error.status === 503);
  assert.deepEqual(r.snapshot(), original);
});
test('removed source remains read-only history and malformed registry replacement cannot retain trusted HA attribution', () => {
  const r = fixture({ managedAreas: true, areaBindings: { 'source-a': 'canonical-a', 'source-window': 'canonical-a' } });
  r.syncHaRegistry({ ...structuredClone(directory), areas: directory.areas.filter(area => area.area_id !== 'source-a') });
  assert.equal(r.resolve({ entity_id: 'light.synthetic_a', attributes: { friendly_name: 'Synthetic living lamp' } }), null);
  const missing = r.snapshot().sourceAreas.find(area => area.id === 'source-a');
  assert.equal(missing.available, false); assert.equal(missing.spaceId, 'canonical-a');
  assert.equal(r.resolve({ entity_id: 'light.synthetic_window' }).registryId, 'canonical-a');
  assert.throws(() => r.syncHaRegistry({ areas: null, devices: [], entities: [] }), error => error.status === 503);
  const resolved = r.resolve({ entity_id: 'light.synthetic_window', attributes: { friendly_name: 'Synthetic living lamp' } });
  assert.equal(resolved, null, 'a historically known HA source cannot downgrade to a name-based assignment after registry failure');
  assert.ok(r.snapshot().sourceAreas.every(area => area.available === false));
});
test('local creation produces a fresh canonical identifier and does not modify the old room list', () => {
  const input = structuredClone(rooms), next = addSpace(input, ' Synthetic new space ');
  assert.deepEqual(input, rooms); assert.equal(next.length, 3); assert.equal(next[2].name, 'Synthetic new space');
  assert.ok(!directory.areas.some(area => area.area_id === next[2].id));
});
test('a mutated prepared draft cannot bypass the no-takeover rule for an already known source', () => {
  const r = fixture({ managedAreas: true, areaBindings: { 'source-a': 'canonical-a' } }), before = r.snapshot();
  const prepared = r.prepareAreaBindings({ spaceId: 'canonical-b', areaIds: ['source-window'] });
  prepared.areaBindings['source-a'] = 'canonical-b';
  assert.throws(() => r.applySources(prepared), error => error.status === 409);
  assert.deepEqual(r.snapshot(), before);
});
