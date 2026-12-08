const test = require('node:test'), assert = require('node:assert/strict');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const { projectCameras } = require('../lib/space-projection');
const { HomeStateEngine } = require('../lib/home-state');
const { candidates } = require('../lib/room-generation-model');
const Layout = require('../home-layout-model');
const { createAutomationScope } = require('../lib/services/automation-scope');
function fixture() {
  const registry = new SpaceRegistry({ rooms: [{ id: 'synthetic-family', name: 'Synthetic family' }], managedAreas: true,
    areaBindings: { 'synthetic-window': 'synthetic-family', 'synthetic-table': 'synthetic-family' } });
  registry.syncHaRegistry({ areas: [
    { area_id: 'synthetic-window', name: 'Synthetic window' },
    { area_id: 'synthetic-table', name: 'Synthetic table' },
    { area_id: 'synthetic-foreign', name: 'Synthetic family' },
  ], devices: [], entities: [{ entity_id: 'light.synthetic_table', area_id: 'synthetic-table' }] });
  return registry;
}
test('camera and old layout references resolve to one canonical household without accepting another residence', () => {
  const registry = fixture();
  const cameras = projectCameras(registry, [{ id: 'synthetic-camera', spaceId: 'synthetic-window' }, { id: 'synthetic-other', spaceId: 'synthetic-foreign' }]);
  assert.equal(cameras[0].spaceId, 'synthetic-family');
  assert.ok(!cameras[0].spaceReferences.includes('synthetic-table'));
  assert.ok(cameras[0].spaceReferences.includes('synthetic-window'));
  assert.equal(cameras[1].spaceId, null);
  const device = { entity_id: 'light.synthetic_table', state: 'on', attributes: {}, space: registry.resolve({ entity_id: 'light.synthetic_table' }) };
  const room = { id: 'synthetic-plan-room', name: 'Synthetic plan', spaceId: 'synthetic-family', x: 0, z: 0, rotation: 0, height: 2.7, color: '#456789',
    points: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 }], openings: [] };
  const layout = { ...Layout.empty(), rooms: [room] }, catalog = { devices: [device] };
  assert.equal(candidates(layout, room, catalog).length, 1);
  assert.equal(Layout.autoPlace(layout, catalog).layout.devices.length, 1);
  const legacy = { ...room, spaceId: "synthetic-window" };
  assert.equal(candidates({ ...layout, rooms: [legacy] }, legacy, catalog).length, 0);
});
test('strict state attribution cannot fall back to a foreign same-name sensor or global occupancy', () => {
  const registry = fixture();
  const engine = new HomeStateEngine({ persist: false, spaceResolver: entity => registry.resolve(entity), strictSpaceResolution: () => true,
    spaceReference: ref => registry.resolveSpace(ref)?.name });
  engine.ingestHaStates([{ entity_id: 'binary_sensor.synthetic_foreign', state: 'on', attributes: { area_id: 'synthetic-foreign', device_class: 'occupancy', friendly_name: 'Synthetic family occupancy' } }]);
  assert.deepEqual(engine.snapshot().spaces, {});
  engine.ingestVision({ spaceId: 'synthetic-foreign', occupied: true, scene: 'Synthetic family' });
  assert.deepEqual(engine.snapshot().spaces, {});
});
test('changing attribution drops old spatial evidence without refreshing device observation time', () => {
  const engine = new HomeStateEngine({ persist: false });
  engine.ingestHaStates([{ entity_id: 'sensor.synthetic_temperature', state: '22', attributes: { area_name: 'Synthetic old space', device_class: 'temperature' } }], 100);
  const before = engine.snapshot();
  assert.ok(Object.keys(before.spaces).length);
  engine.invalidateSpatialProjection();
  const after = engine.snapshot();
  assert.deepEqual(after.spaces, {});
  assert.equal(after.devices['sensor.synthetic_temperature'].updatedAt, 100);
  assert.equal(after.revision, before.revision + 1);
});

test('3D catalog cache cannot retain old entity bindings inside its ordinary cache window', async () => {
  const { createHome3dRoutes } = require('../lib/routes/home3d');
  const registry = fixture();
  registry.rooms.push({ id: 'synthetic-new-room', name: 'Synthetic new room' });
  let requests = 0;
  const routes = createHome3dRoutes({ SpatialRegistry: registry, HomeState: { snapshot: () => ({ spaces: {} }) },
    haRequest: async () => { requests++; return [{ entity_id: 'light.synthetic_table', state: 'on', attributes: {} }]; }, getHaRealtime: () => null });
  async function catalog() {
    let body;
    const req = { method: 'GET', account: { role: 'admin' } }, url = { pathname: '/api/home3d/catalog' };
    await routes.find(route => route.matches(req, url.pathname)).handle(req, { writeHead() {}, end(value) { body = JSON.parse(value); } }, url);
    return body;
  }
  assert.equal((await catalog()).devices[0].space.registryId, 'synthetic-family');
  await catalog(); assert.equal(requests, 1);
  registry.bind('light.synthetic_table', 'synthetic-new-room');
  assert.equal((await catalog()).devices[0].space.registryId, 'synthetic-new-room');
  assert.equal(requests, 2);
});

test('ambiguous legacy display-name scopes cannot silently merge two household execution areas', () => {
  const scope = createAutomationScope({ strictSpaces: true,
    spaces: () => [{ id: 'Synthetic duplicated', name: 'Synthetic duplicated' }, { id: 'Synthetic duplicated', name: 'Synthetic duplicated' }],
    snapshot: () => ({ spaces: {}, devices: { 'light.synthetic': { entityId: 'light.synthetic', domain: 'light', available: true } } }),
    users: () => [{ memberId: 'synthetic-admin', role: 'admin' }],
    resolveSpace: () => ({ id: 'Synthetic duplicated', provenance: 'ha-registry', sourceArea: { available: true } }),
  });
  assert.deepEqual(scope.options().spaces, []);
  assert.throws(() => scope.validateScope({ scope: { spaceIds: ['Synthetic duplicated'], memberIds: [] }, actions: [], policy: { type: 'structured' } }, { memberId: 'synthetic-admin' }));
});
