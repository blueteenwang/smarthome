const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Readable } = require('node:stream');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const { createAutomationScope } = require('../lib/services/automation-scope');
const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
const { createSpaceRegistryConfig } = require('../lib/services/space-registry-config');
const { createSpaceSourceRoutes } = require('../lib/routes/space-sources');
const { writeJsonAtomic } = require('../lib/atomic-json');
const { HomeStateEngine } = require('../lib/home-state');
const Layout = require('../home-layout-model');
const { projectCameras } = require('../lib/space-projection');
const { createRoomExperience } = require('../lib/services/room-experience');
const { SourceTask } = require('../space-management');
const actor = { id: 'synthetic-account', role: 'admin', memberId: 'synthetic-admin' };
const rooms = [{ id: 'canonical-a', name: 'Synthetic A' }, { id: 'canonical-b', name: 'Synthetic B' }];
const directory = { areas: [{ area_id: 'source-a', name: 'Synthetic source A' }, { area_id: 'source-b', name: 'Synthetic source B' }, { area_id: 'source-window', name: 'Synthetic source window' }], devices: [],
  entities: [{ entity_id: 'light.synthetic_a', area_id: 'source-a' }, { entity_id: 'light.synthetic_b', area_id: 'source-b' }, { entity_id: 'light.synthetic_window', area_id: 'source-window' }] };
function draft(type, space, entity) {
  return { name: 'Synthetic ' + type + ' ' + space, scope: { spaceIds: [space], memberIds: type === 'lighting' ? [actor.memberId] : [] },
    policy: { type, config: type === 'lighting' ? {} : { schemaVersion: 1, logic: 'all', durationSec: 0, confidenceThreshold: 0, conditions: [{ kind: 'occupancy', space, operator: 'eq', value: 'occupied' }] } },
    actions: [{ entityId: entity, domain: 'light', service: 'turn_on', params: {}, ...(type === 'lighting' ? { parameterConstraints: { brightness: { min: 20, max: 60 } } } : {}) }], constraints: { cooldownSec: 300 } };
}
function fixture(t, hooks = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-space-integration-')), configPath = path.join(dir, 'config.json');
  const config = { rooms: structuredClone(rooms), spaceRegistry: { revision: 0, managedAreas: true, areaBindings: { 'source-a': 'canonical-a', 'source-b': 'canonical-b' }, bindings: {}, environmentSources: {} }, unrelated: { retained: 'synthetic' } };
  writeJsonAtomic(configPath, config);
  const registry = new SpaceRegistry({ rooms: config.rooms, ...config.spaceRegistry }); registry.syncHaRegistry(structuredClone(directory));
  const owner = createAutomationDefinitionStore({ dataDir: dir, configPath }); owner.open();
  t.after(() => { owner.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const state = { spaces: { stale: { id: 'Synthetic removed room', name: 'Synthetic removed room' } }, devices: Object.fromEntries(directory.entities.map(entity => [entity.entity_id, { entityId: entity.entity_id, domain: 'light', available: true, attributes: { friendly_name: entity.entity_id } }])) };
  const scope = createAutomationScope({ strictSpaces: true, spaces: () => registry.allRooms().map(room => ({ id: room.name, name: room.name })), snapshot: () => state,
    users: () => [actor], resolveSpace: device => registry.resolve({ entity_id: device.entityId, attributes: device.attributes }) });
  const defs = createAutomationDefinitionService({ store: owner.aggregateStore(), validateScope: scope.validateScope, validateAuthority: scope.validateAuthority });
  const writes = [], revoked = [], changed = [];
  const invalidate = details => { revoked.push(details); if (hooks.invalidate) return hooks.invalidate(details); return defs.invalidateSpaceGrants([...details.affectedSpaceIds, ...details.affectedSpaceNames], details.reason); };
  const service = createSpaceRegistryConfig({ config, configPath, registry, invalidateGrants: invalidate,
    write: (file, value) => { writes.push(structuredClone(value)); if (hooks.write) return hooks.write(file, value); return writeJsonAtomic(file, value); },
    onChanged: details => { changed.push(details); hooks.onChanged?.(details); } });
  const input = () => ({ spaceId: 'canonical-a', areaIds: ['source-window'], managedAreas: true, revision: config.spaceRegistry.revision });
  const fence = def => ({ generation: defs.meta().generation, revision: def.revision, authorizationRevision: def.authorization.revision });
  return { dir, configPath, config, registry, scope, defs, service, input, fence, state, writes, revoked, changed, invalidate };
}
test('strict scope rejects stale state-only rooms, strings, inferred names and unavailable source evidence', () => {
  let resolved = { id: 'Synthetic A', provenance: 'ha-registry', sourceArea: { available: true } };
  const scope = createAutomationScope({ strictSpaces: true, spaces: () => [{ id: 'Synthetic A', name: 'Synthetic A' }],
    users: () => [actor], snapshot: () => ({ spaces: { old: { id: 'Synthetic removed room', name: 'Synthetic removed room' } }, devices: { lamp: { entityId: 'light.synthetic_a', domain: 'light' } } }), resolveSpace: () => resolved });
  const good = draft('structured', 'Synthetic A', 'light.synthetic_a');
  assert.equal(scope.validateScope(good, actor), true);
  assert.equal(scope.options().spaces.length, 1);
  for (const value of ['Synthetic A', { id: 'Synthetic A' }, { id: 'Synthetic A', provenance: 'name-inference' }, { id: 'Synthetic A', provenance: 'ha-area', sourceArea: { available: false } }, { id: 'Synthetic removed room', provenance: 'ha-registry' }]) {
    resolved = value; assert.throws(() => scope.validateScope(good, actor), { code: 'AUTOMATION_TARGET_INVALID' });
  }
  assert.throws(() => scope.validateScope(draft('structured', 'Synthetic removed room', 'light.synthetic_a'), actor), { code: 'AUTOMATION_SCOPE_INVALID' });
});
test('a successful source change revokes affected structured and lighting grants without touching unrelated grants', t => {
  const f = fixture(t);
  const originalRequest = { requestId: 'synthetic-rule', draft: draft('structured', 'Synthetic A', 'light.synthetic_a'), mode: 'auto', authorization: { confirmed: true } };
  const structured = f.defs.create(actor, originalRequest);
  const lighting = f.defs.create(actor, { requestId: 'synthetic-lighting', draft: draft('lighting', 'Synthetic A', 'light.synthetic_a'), mode: 'auto', authorization: { confirmed: true } });
  const unrelated = f.defs.create(actor, { requestId: 'synthetic-other', draft: draft('structured', 'Synthetic B', 'light.synthetic_b'), mode: 'auto', authorization: { confirmed: true } });
  const input = f.input(), preview = f.service.preview(input);
  assert.equal(f.writes.length, 0); assert.equal(f.revoked.length, 0);
  const saved = f.service.save({ ...input, previewToken: preview.previewToken });
  assert.equal(saved.saved, true); assert.equal(saved.revision, 1); assert.equal(f.changed.length, 1);
  for (const old of [structured, lighting]) {
    assert.equal(f.defs.get(old.id).mode, 'suggest'); assert.equal(f.defs.get(old.id).authorization.status, 'revoked');
    assert.throws(() => f.defs.assertExecutable(old.id, f.fence(old)), { code: 'AUTOMATION_GRANT_STALE' });
  }
  assert.equal(f.defs.get(unrelated.id).mode, 'auto'); assert.equal(f.defs.assertExecutable(unrelated.id, f.fence(unrelated)), true);
  assert.equal(f.registry.resolve({ entity_id: 'light.synthetic_a' }), null);
  assert.equal(f.registry.resolve({ entity_id: 'light.synthetic_window' }).registryId, 'canonical-a');
  const replayed = f.defs.create(actor, originalRequest);
  assert.deepEqual(replayed, f.defs.get(structured.id), 'old request replay must return current revoked facts instead of the original auto receipt');
  assert.equal(replayed.mode, 'suggest'); assert.equal(replayed.authorization.status, 'revoked');
  const restore = { ...f.input(), areaIds: ['source-a'] }, restorePreview = f.service.preview(restore);
  f.service.save({ ...restore, previewToken: restorePreview.previewToken });
  assert.equal(f.defs.get(structured.id).mode, 'suggest'); assert.equal(f.defs.get(lighting.id).mode, 'suggest');
  assert.throws(() => f.defs.assertExecutable(structured.id, f.fence(structured)), { code: 'AUTOMATION_GRANT_STALE' });
});
test('durable write failure preserves old mapping and disk while already revoked grants stay revoked', t => {
  let fail = true;
  const f = fixture(t, { write: (file, value) => { if (fail) throw Object.assign(Error('Synthetic storage failure'), { code: 'EIO' }); writeJsonAtomic(file, value); } });
  const def = f.defs.create(actor, { requestId: 'synthetic-before-fault', draft: draft('structured', 'Synthetic A', 'light.synthetic_a'), mode: 'auto', authorization: { confirmed: true } });
  const beforeConfig = structuredClone(f.config), beforeRegistry = f.registry.snapshot(), beforeDisk = fs.readFileSync(f.configPath, 'utf8'), input = f.input(), preview = f.service.preview(input);
  assert.throws(() => f.service.save({ ...input, previewToken: preview.previewToken }), error => error.status === 503 && error.grantsInvalidated && error.reauthorizationRequired);
  assert.deepEqual(f.config, beforeConfig); assert.deepEqual(f.registry.snapshot(), beforeRegistry); assert.equal(fs.readFileSync(f.configPath, 'utf8'), beforeDisk); assert.equal(f.changed.length, 0);
  assert.equal(f.defs.get(def.id).mode, 'suggest'); assert.throws(() => f.defs.assertExecutable(def.id, f.fence(def)), { code: 'AUTOMATION_GRANT_STALE' });
  fail = false; f.service.save({ ...input, previewToken: preview.previewToken });
  assert.equal(f.config.spaceRegistry.revision, 1); assert.equal(f.defs.get(def.id).mode, 'suggest');
});
test('revocation failure and directory changes during revocation stop configuration writes', t => {
  const blocked = fixture(t, { invalidate: () => { throw Error('Synthetic revoke failure'); } }), input = blocked.input(), preview = blocked.service.preview(input), before = structuredClone(blocked.config);
  assert.throws(() => blocked.service.save({ ...input, previewToken: preview.previewToken }), error => error.status === 503);
  assert.equal(blocked.writes.length, 0); assert.deepEqual(blocked.config, before);
  let changing;
  changing = fixture(t, { invalidate: details => { changing.defs.invalidateSpaceGrants([...details.affectedSpaceIds, ...details.affectedSpaceNames]); changing.registry.syncHaRegistry({ ...structuredClone(directory), entities: [] }); } });
  const next = changing.input(), consent = changing.service.preview(next);
  assert.throws(() => changing.service.save({ ...next, previewToken: consent.previewToken }), error => error.status === 409 && error.grantsInvalidated);
  assert.equal(changing.writes.length, 0); assert.equal(changing.config.spaceRegistry.revision, 0);
});
test('preview tokens cannot be borrowed across proposed mappings or service instances', t => {
  const f = fixture(t), input = f.input(), preview = f.service.preview(input);
  assert.throws(() => f.service.save({ ...input, areaIds: [], previewToken: preview.previewToken }), error => error.status === 409);
  const other = createSpaceRegistryConfig({ config: f.config, configPath: f.configPath, registry: f.registry, invalidateGrants: f.invalidate });
  assert.throws(() => other.save({ ...input, previewToken: preview.previewToken }), error => error.status === 409);
  assert.equal(f.revoked.length, 0); assert.equal(f.writes.length, 0);
});
test('HTTP upload rechecks live account identity and role before preview or save', async t => {
  const f = fixture(t); let session = actor;
  const route = createSpaceSourceRoutes({ config: f.config, configPath: f.configPath, registry: f.registry, accounts: { session: () => session }, invalidateGrants: f.invalidate })[0];
  for (const suffix of ['/preview', '']) for (const changed of [null, { ...actor, role: 'member' }, { ...actor, id: 'synthetic-other-account' }]) {
    session = actor; let status, result;
    const req = Readable.from((async function* () { yield Buffer.from('{"revision":0,'); session = changed; yield Buffer.from('"spaceId":"canonical-a","areaIds":[]}'); })());
    req.method = 'POST'; req.account = actor;
    await route.handle(req, { writeHead(code) { status = code; }, end(body) { result = JSON.parse(body); } }, { pathname: '/api/spaces/sources' + suffix });
    assert.equal(status, 401); assert.match(result.error, /会话/);
  }
  assert.equal(f.writes.length, 0); assert.equal(f.revoked.length, 0); assert.equal(f.config.spaceRegistry.revision, 0);
});
test('an explicit but unregistered legacy area name cannot impersonate authoritative HA assignment in strict scope', () => {
  const registry = new SpaceRegistry({ rooms: structuredClone(rooms) });
  registry.syncHaRegistry({ areas: [], devices: [], entities: [] });
  const device = { entityId: 'light.synthetic_unknown', domain: 'light', attributes: { area_name: 'Synthetic A' } };
  const scope = createAutomationScope({ strictSpaces: true, spaces: () => [{ id: 'Synthetic A', name: 'Synthetic A' }], users: () => [actor],
    snapshot: () => ({ devices: { unknown: device }, spaces: {} }), resolveSpace: d => registry.resolve({ entity_id: d.entityId, attributes: d.attributes }) });
  assert.throws(() => scope.validateScope(draft('structured', 'Synthetic A', device.entityId), actor), { code: 'AUTOMATION_TARGET_INVALID' });
});
test('managed HomeState cannot promote registry name inference into room environment or occupancy evidence', () => {
  const registry = new SpaceRegistry({ rooms: structuredClone(rooms), managedAreas: true });
  registry.syncHaRegistry({ areas: [], devices: [], entities: [] });
  const engine = new HomeStateEngine({ persist: false, homeId: 'synthetic-home', strictSpaceResolution: () => registry.managedAreas,
    spaceResolver: entity => registry.resolve(entity), spaceReference: ref => registry.resolveSpace(ref)?.name });
  const emitted = engine.ingestHaStates([
    { entity_id: 'sensor.synthetic_unknown', state: '22', attributes: { friendly_name: 'Synthetic A temperature', device_class: 'temperature', unit_of_measurement: '°C' } },
    { entity_id: 'binary_sensor.synthetic_unknown', state: 'on', attributes: { friendly_name: 'Synthetic A occupancy', device_class: 'occupancy' } },
  ]);
  assert.equal(emitted.filter(event => ['environment.observed', 'space.occupancy.observed'].includes(event.type)).length, 0);
  assert.equal(Object.keys(engine.snapshot().devices).length, 2, 'unassigned devices remain visible without fabricating spatial observations');
});
function aliasFixture() {
  const registry = new SpaceRegistry({ rooms: structuredClone(rooms), managedAreas: true, areaBindings: { 'source-a': 'canonical-a', 'source-window': 'canonical-a' } });
  registry.syncHaRegistry(structuredClone(directory));
  const layout = Layout.schematic([{ id: 'source-a', name: 'Synthetic original A geometry' }, { id: 'source-window', name: 'Synthetic window geometry' }, { id: 'canonical-a', name: 'Synthetic canonical geometry' }]);
  const device = { entity_id: 'light.synthetic_window', state: 'on', attributes: { brightness: 255, friendly_name: 'Synthetic window lamp' }, space: registry.resolve({ entity_id: 'light.synthetic_window' }) };
  return { registry, layout, catalog: { devices: [device], spaces: [] } };
}
test('old source-specific 3D rooms retain exact source membership while a canonical room aggregates the group', async () => {
  const f = aliasFixture(), before = structuredClone(f.layout), { devicesForRoom } = await import('../home3d/display-policy.mjs'), { roomLighting } = await import('../home3d/lighting.mjs');
  const placed = Layout.autoPlace(f.layout, f.catalog).layout;
  assert.equal(placed.devices[0].roomId, f.layout.rooms[1].id, 'source-window cannot be placed in the first unrelated source-a geometry');
  assert.equal(devicesForRoom(f.layout, f.catalog, f.layout.rooms[0], Layout.displayRole).length, 0);
  assert.equal(devicesForRoom(f.layout, f.catalog, f.layout.rooms[1], Layout.displayRole).length, 1);
  assert.equal(devicesForRoom(f.layout, f.catalog, f.layout.rooms[2], Layout.displayRole).length, 1);
  assert.deepEqual(roomLighting(f.layout, f.catalog).map(room => room.on), [false, true, true]);
  const canonicalOnly = { ...structuredClone(f.layout), rooms: [f.layout.rooms[2]] };
  assert.equal(Layout.autoPlace(canonicalOnly, f.catalog).layout.devices[0].roomId, f.layout.rooms[2].id);
  assert.deepEqual(f.layout, before, 'alias projection must not silently merge or rewrite saved geometry');
});
test('a camera bound to one legacy source is not auto-selected for its sibling source geometry', t => {
  const f = aliasFixture(), dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-camera-alias-'));
  const cameras = projectCameras(f.registry, [{ id: 'synthetic-camera', name: 'Synthetic camera', spaceId: 'source-window', source: 'ha', primary: true }]);
  const experience = createRoomExperience({ dataDir, store: { get: () => structuredClone(f.layout) }, photos: { list: () => [] }, config: {}, getCameras: () => cameras });
  t.after(() => { experience.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  assert.equal(experience.get(f.layout.rooms[0].id, f.catalog).camera, null);
  assert.equal(experience.get(f.layout.rooms[1].id, f.catalog).camera.id, 'synthetic-camera');
  assert.equal(experience.get(f.layout.rooms[2].id, f.catalog).camera.id, 'synthetic-camera');
});
test('projection invalidation clears spatial and identity facts while retaining raw device observations and history', () => {
  const engine = new HomeStateEngine({ persist: false, homeId: 'synthetic-home' });
  engine.ingestHaStates([{ entity_id: 'light.synthetic_a', state: 'off', attributes: { friendly_name: 'Synthetic lamp' } }]);
  engine.state.spaces = { old: { id: 'old', occupancy: { value: 'occupied' } } };
  engine.state.environment = { temperature: { value: 22 } }; engine.state.activities = { old: { label: { value: 'working' } } }; engine.state.people = { old: { id: 'synthetic-person' } };
  const devices = structuredClone(engine.snapshot().devices), events = engine.recentEvents({ limit: 100 }), revision = engine.state.revision;
  engine.invalidateSpatialProjection();
  const state = engine.snapshot();
  for (const key of ['spaces', 'environment', 'activities', 'people']) assert.deepEqual(state[key], {});
  assert.deepEqual(state.devices, devices); assert.deepEqual(engine.recentEvents({ limit: 100 }), events); assert.equal(state.revision, revision + 1);
});

function taskWithActualWriter(f, loseOnce = false) {
  const requests = []; let lost = loseOnce;
  const read = () => { const value = f.service.view(); return { ...value, spaces: value.rooms.map(room => ({ id: room.name, registryId: room.id, name: room.name, sources: room.sources })) }; };
  const task = new SourceTask(async (url, body) => {
    requests.push({ url, body: body && structuredClone(body) });
    if (!body) return read();
    if (url.endsWith('/preview')) return f.service.preview(body);
    const saved = f.service.save(body);
    if (lost) { lost = false; throw TypeError('Synthetic response lost after commit'); }
    return { ...saved, ...read() };
  });
  return { task, requests };
}

test('identical no-op proposals cannot borrow preview authority between family scope and one space', t => {
  const f = fixture(t), global = { operation: 'familyScope', managedAreas: true, revision: 0 }, areas = { operation: 'areas', spaceId: 'canonical-a', areaIds: ['source-a'], revision: 0 };
  const one = f.service.preview(global), two = f.service.preview(areas);
  assert.equal(Object.hasOwn(one.proposal, 'spaceId'), false); assert.equal(one.proposal.noChange, true); assert.equal(two.proposal.noChange, true);
  assert.notEqual(one.previewToken, two.previewToken);
  assert.throws(() => f.service.save({ ...areas, previewToken: one.previewToken }), error => error.status === 409);
  assert.throws(() => f.service.save({ ...global, previewToken: two.previewToken }), error => error.status === 409);
  assert.throws(() => f.service.preview({ ...global, spaceId: 'canonical-a' }), error => error.status === 400);
  assert.throws(() => f.service.preview({ ...areas, managedAreas: false }), error => error.status === 409);
  assert.deepEqual([f.writes.length, f.revoked.length, f.changed.length], [0, 0, 0]);
});

test('a real global change causes an areas conflict, and reloading its draft never reverses the other editor global mode', async t => {
  const f = fixture(t), { task, requests } = taskWithActualWriter(f);
  const unrelated = f.defs.create(actor, { requestId: 'synthetic-unrelated-global', draft: draft('structured', 'Synthetic B', 'light.synthetic_b'), mode: 'auto', authorization: { confirmed: true } });
  await task.load(); task.open('canonical-a'); task.choose(['source-window']); await task.inspect();
  const global = { operation: 'familyScope', managedAreas: false, revision: 0 }, preview = f.service.preview(global); f.service.save({ ...global, previewToken: preview.previewToken });
  await assert.rejects(task.save(), error => error.status === 409);
  assert.equal(task.needsReload, true); assert.deepEqual(task.draft.areaIds, ['source-window']); assert.equal(Object.hasOwn(task.draft, 'managedAreas'), false);
  await task.reload(); await task.inspect(); await task.save();
  assert.equal(f.registry.managedAreas, false); assert.deepEqual(f.config.spaceRegistry.areaBindings, { 'source-b': 'canonical-b', 'source-window': 'canonical-a' });
  assert.equal(f.defs.get(unrelated.id).mode, 'auto', 'an unrelated fixed grant must not be promoted, revoked or rebound by the areas edit');
  assert.ok(requests.filter(call => call.body).every(call => !Object.hasOwn(call.body, 'managedAreas')));
});

test('an unknown committed areas result retains the original task and completes from current facts without another write or global reversal', async t => {
  const f = fixture(t), { task, requests } = taskWithActualWriter(f, true);
  await task.load(); task.open('canonical-a'); task.choose(['source-window']); await task.inspect();
  await assert.rejects(task.save(), TypeError); assert.equal(task.uncertain, true);
  const original = structuredClone(task.draft);
  assert.throws(() => task.openFamilyScope()); assert.throws(() => task.open('canonical-b'));
  assert.equal(task.mode, 'areas'); assert.deepEqual(task.draft, original);
  const global = { operation: 'familyScope', managedAreas: false, revision: 1 }, preview = f.service.preview(global); f.service.save({ ...global, previewToken: preview.previewToken });
  assert.equal((await task.reload()).matched, true); assert.equal(task.recovered, true); assert.equal(task.uncertain, false);
  await assert.rejects(task.save()); await assert.rejects(task.inspect());
  assert.equal(requests.filter(call => call.url === '/api/spaces/sources' && call.body).length, 1);
  assert.equal(f.registry.managedAreas, false); assert.equal(f.config.spaceRegistry.revision, 2); assert.deepEqual(task.draft.areaIds, original.areaIds);
});
