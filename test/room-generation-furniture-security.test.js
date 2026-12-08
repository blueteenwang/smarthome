const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const Layout = require('../home-layout-model');
const { buildRoomGeneration } = require('../lib/room-generation-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
const { createRoomPhotos } = require('../lib/services/room-photos');
const { createRoomGeneration } = require('../lib/services/room-generation');
const { createHome3dRoutes } = require('../lib/routes/home3d');

const item = extra => ({ kind: 'chair', name: 'Synthetic chair', u: .5, v: .5, width: .3, depth: .3, height: .7, color: '#abcdef', ...extra });
const oldItem = index => ({ kind: 'chair', name: 'Synthetic previous ' + index, x: 0, z: 0, y: 0, width: .3, depth: .3, height: .7, color: '#123456', rotation: 0 });
function base({ manual = false, none = false, count = 2 } = {}) {
  const layout = Layout.schematic([{ id: 'synthetic-space', name: 'Synthetic room' }]), room = layout.rooms[0];
  room.decor = { kind: none ? 'none' : 'auto', floor: 'walnut', wallColor: '#334455', reconstruction: { items: Array.from({ length: count }, (_, i) => oldItem(i)) } };
  if (manual) room.decor.items = [{ id: 'observed_0', hidden: true }, { id: 'synthetic_manual', model: 'chair', x: .2, z: .2, rotation: 40, scale: .9 }];
  layout.devices = [{ entityId: 'light.synthetic_manual', roomId: room.id, x: -.5, z: .5, y: 1, rotation: 0, featured: false }];
  layout.hiddenDevices = ['light.synthetic_hidden'];
  return Layout.validate(layout);
}
async function until(check) { for (let i = 0; i < 200; i++) { const value = check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 2)); } throw Error('Synthetic furniture deadline'); }
async function fixture(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-furniture-security-')), services = [];
  t.after(() => { services.forEach(service => service.stop()); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const store = createHomeLayoutStore({ dataDir }); store.load(); store.save(base(options), 0); const roomId = store.get().rooms[0].id;
  const photos = createRoomPhotos({ dataDir, store, normalize: async bytes => bytes }); await photos.upload(roomId, Buffer.from('synthetic-photo-not-a-household-image'));
  const config = { ai: { model: 'synthetic-model', baseUrl: 'https://model.example.invalid/chat' } };
  const catalog = { devices: ['new', 'manual', 'hidden'].map(name => ({ entity_id: 'light.synthetic_' + name, attributes: { friendly_name: 'Synthetic ' + name }, space: { id: 'synthetic-space', provenance: 'user-binding' } })) };
  let requests = 0, allow = true;
  const assertAuthorized = () => { if (!allow) throw Object.assign(Error('Synthetic revoked authority'), { status: 403 }); };
  const serviceOptions = { dataDir, store, photos, config, TokenUsage: { recordFromResponse() {} }, request: async () => {
    requests++; if (options.beforeResponse) await options.beforeResponse();
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      items: options.items || [item({ id: 'forged-admin-id', name: '<img src=x onerror=synthetic()>', u: .3 }), item({ id: 'forged-admin-id', name: 'Synthetic second', u: .7 })],
      devices: [{ entityId: 'device-1', u: .6, v: .6 }], furnitureReview: [{ id: 'forged-admin-id', defaultSelected: true, item: { kind: 'vent' } }], selectedFurnitureIds: ['forged-admin-id'], authorization: { approved: true },
    }) } }] }));
  } };
  const service = createRoomGeneration(serviceOptions); services.push(service);
  const job = service.start(roomId, { requestId: randomUUID(), revision: store.get().revision, catalog, consent: true, contextToken: service.get(roomId, catalog).contextToken, assertAuthorized });
  if (!options.beforeResponse) await until(() => ['ready', 'failed'].includes(service.get(roomId, catalog).job.status));
  const file = path.join(dataDir, 'home3d-data', 'room-generation-' + createHash('sha256').update(roomId).digest('hex').slice(0, 20) + '.json');
  function restart() { const nextStore = createHomeLayoutStore({ dataDir }); nextStore.load(); const next = createRoomGeneration({ ...serviceOptions, store: nextStore, photos: createRoomPhotos({ dataDir, store: nextStore }), request() { throw Error('Recovery cannot call a model'); } }); services.push(next); return { service: next, store: nextStore }; }
  return { dataDir, store, photos, config, catalog, roomId, service, job, file, before: store.get(), requests: () => requests, record: () => JSON.parse(fs.readFileSync(file, 'utf8')), restart, revoke() { allow = false; } };
}
function fault(t, file, at = 2) { const original = fs.renameSync; let active = true, count = 0; t.mock.method(fs, 'renameSync', function(from, to) { if (active && String(to) === file && ++count === at) throw Object.assign(Error('Synthetic storage failure'), { code: 'EIO' }); return original.call(this, from, to); }); return () => { active = false; }; }
const rows = f => f.service.get(f.roomId, f.catalog).job.preview.furnitureReview;

test('furniture IDs and geometry are local projections, never raw IDs, HTML authority or private candidate payload', async t => {
  const f = await fixture(t), review = rows(f);
  assert.equal(review.length, 2); assert.equal(new Set(review.map(row => row.id)).size, 2);
  for (const row of review) { assert.match(row.id, /^furniture-\d+$/); assert.notEqual(row.id, 'forged-admin-id'); assert.deepEqual(Object.keys(row).sort(), ['defaultSelected', 'geometry', 'id', 'kind', 'label', 'mode', 'placementStatus']); }
  assert.equal(review[0].label, '<img src=x onerror=synthetic()>');
  const view = f.service.get(f.roomId, f.catalog).job; assert.equal(view.selectedFurnitureIds, undefined); assert.equal(view.authorization, undefined);
});

test('foreign, duplicate, malformed and model-forged furniture selections fail before durable intent', async t => {
  const f = await fixture(t), id = rows(f)[0].id, before = fs.readFileSync(f.file, 'utf8');
  for (const furnitureIds of [['forged-admin-id'], ['furniture-9999'], [id, id], [null], null, id]) {
    assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds }), error => error.status === 400);
    assert.deepEqual(f.store.get(), f.before); assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  }
});

test('manual observed overrides and hidden indices survive default-off and explicit append without index reassignment', async t => {
  const f = await fixture(t, { manual: true }); assert.ok(rows(f).every(row => row.defaultSelected === false && row.mode === 'append-preserved'));
  const result = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: [rows(f)[1].id] }), decor = result.layout.rooms[0].decor;
  assert.deepEqual(decor.items, f.before.rooms[0].decor.items); assert.deepEqual(decor.reconstruction.items.slice(0, 2), f.before.rooms[0].decor.reconstruction.items);
  assert.equal(decor.reconstruction.items.length, 3); assert.equal(decor.reconstruction.items[2].name, 'Synthetic second'); assert.deepEqual(result.layout.devices, f.before.devices); assert.deepEqual(result.layout.hiddenDevices, f.before.hiddenDevices);
});

test('none and manual layers default to no furniture adoption while an explicit empty set preserves every decor field', async t => {
  for (const options of [{ manual: true }, { none: true }, {}]) {
    const f = await fixture(t, options), result = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: [] });
    assert.deepEqual(result.layout.rooms, f.before.rooms); assert.deepEqual(result.job.selectedFurnitureIds, []);
    if (options.manual || options.none) assert.ok(rows(f).every(row => !row.defaultSelected));
  }
});

test('omitted first furniture choice honors local defaults and cannot infer consent from model-forged default flags', async t => {
  for (const options of [{ manual: true }, { none: true }, {}]) {
    const f = await fixture(t, options), result = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [] });
    assert.deepEqual(result.layout.rooms, f.before.rooms); assert.deepEqual(result.job.selectedFurnitureIds, []);
  }
});

test('pure generated adoption replaces only the selected subset and can be undone exactly', async t => {
  const f = await fixture(t), chosen = rows(f)[1].id; assert.ok(rows(f).every(row => !row.defaultSelected && row.placementStatus === 'unconfirmed' && row.mode === 'replace-generated'));
  const applied = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: [chosen] });
  assert.deepEqual(applied.layout.rooms[0].decor.reconstruction.items.map(value => value.name), ['Synthetic second']);
  assert.deepEqual(applied.job.selectedFurnitureIds, [chosen]); const undone = f.service.undo(f.roomId, f.job.id); assert.deepEqual(undone.layout.rooms, f.before.rooms); assert.deepEqual(undone.layout.devices, f.before.devices);
});

test('rotated out-of-polygon footprints, excessive vertical bounds and screen-only points never become selectable furniture', () => {
  const layout = base(), room = layout.rooms[0];
  for (const bad of [item({ u: .99, width: 2, rotation: 45 }), item({ y: room.height - .1, height: 1 }), item({ u: '0.5' }), item({ u: undefined, v: undefined, x: .2, y: .4 }), item({ width: Infinity })]) {
    const proposal = buildRoomGeneration(layout, room.id, { items: [bad], devices: [] }, []);
    assert.deepEqual(proposal.layout.rooms, layout.rooms); assert.equal(proposal.furnitureReview.length, 0);
  }
});

test('a footprint cannot bridge a concave wall cutout even when its center and all four corners are inside', () => {
  const layout = base(), room = layout.rooms[0]; room.points = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 4 }, { x: 3, z: 4 }, { x: 3, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 4 }, { x: 0, z: 4 }];
  room.decor.reconstruction.items = []; layout.devices = [];
  const proposal = buildRoomGeneration(Layout.validate(layout), room.id, { items: [item({ u: .5, v: .1875, width: 3, depth: 1.4 })], devices: [] }, []);
  assert.equal(proposal.furnitureReview.length, 0);
});

test('append capacity counts existing reconstruction items and rejects overflow before selection or layout mutation', async t => {
  const f = await fixture(t, { manual: true, count: 49 }), ids = rows(f).map(row => row.id), before = fs.readFileSync(f.file, 'utf8');
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds: ids }), error => error.status === 400);
  assert.equal(fs.readFileSync(f.file, 'utf8'), before); assert.deepEqual(f.store.get(), f.before);
  const result = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: ids.slice(0, 1) }); assert.equal(result.layout.rooms[0].decor.reconstruction.items.length, 50);
});

test('two chosen groups survive receipt failure and restart; omitted retry cannot broaden either group', async t => {
  const f = await fixture(t, { manual: true }), chosen = rows(f)[1].id, clear = fault(t, f.file);
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: [chosen] }), error => error.status === 503); clear();
  const committed = f.store.get(), restored = f.restart(); assert.deepEqual(f.record().selectedFurnitureIds, [chosen]); assert.deepEqual(f.record().selectedDeviceIds, []);
  for (const options of [{ furnitureIds: [] }, { deviceIds: ['light.synthetic_new'] }]) assert.throws(() => restored.service.apply(f.roomId, f.job.id, f.catalog, options), error => error.status === 409);
  let writes = 0; const save = restored.store.save; restored.store.save = (...args) => { writes++; return save(...args); };
  const result = restored.service.apply(f.roomId, f.job.id, f.catalog); assert.deepEqual(result.layout, committed); assert.equal(writes, 0); assert.deepEqual(result.job.selectedFurnitureIds, [chosen]); assert.deepEqual(result.job.selectedDeviceIds, []);
});

test('failed initial choice persistence leaves both groups unfixed and permits an explicit different retry', async t => {
  const f = await fixture(t), clear = fault(t, f.file, 1), ids = rows(f).map(row => row.id);
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: [ids[0]] }), error => error.status === 503); clear();
  assert.deepEqual(f.store.get(), f.before); for (const key of ['selectedDeviceIds', 'selectedFurnitureIds', 'intent', 'applicationTarget']) assert.equal(Object.hasOwn(f.record(), key), false);
  const result = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: [ids[1]] }); assert.deepEqual(result.job.selectedFurnitureIds, [ids[1]]);
});

test('lost undo receipt restores both groups exactly and later edits block stale apply recovery', async t => {
  const f = await fixture(t), ids = rows(f).map(row => row.id); f.service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds: ids, deviceIds: [] });
  assert.equal(f.service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds: [...ids].reverse() }).job.status, 'applied');
  const clear = fault(t, f.file); assert.throws(() => f.service.undo(f.roomId, f.job.id), error => error.status === 503); clear(); const saved = f.store.get(), restored = f.restart();
  assert.deepEqual(restored.service.undo(f.roomId, f.job.id).layout, saved); assert.deepEqual(saved.rooms, f.before.rooms);
  const g = await fixture(t), release = fault(t, g.file); assert.throws(() => g.service.apply(g.roomId, g.job.id, g.catalog, { furnitureIds: [], deviceIds: [] })); release();
  const next = g.store.get(); next.name = 'Synthetic independent edit'; g.store.save(next, next.revision); const current = g.store.get(); assert.throws(() => g.restart().service.apply(g.roomId, g.job.id, g.catalog), error => error.status === 409); assert.deepEqual(g.store.get(), current);
});

test('a revoked background principal cannot persist furniture proposals or selections after its response arrives', async t => {
  let release, requested = false;
  const f = await fixture(t, { beforeResponse: () => { requested = true; return new Promise(resolve => { release = resolve; }); } }); await until(() => requested); f.revoke(); release();
  const job = await until(() => { const job = f.service.get(f.roomId, f.catalog).job; return job.status === 'failed' && job; }); assert.equal(job.errorStatus, 403); assert.equal(job.preview, null); assert.deepEqual(f.store.get(), f.before); assert.equal(Object.hasOwn(f.record(), 'proposal'), false);
});

test('pre-furniture jobs and durable device-only choices cannot silently acquire a new furniture group', async t => {
  const f = await fixture(t), record = f.record(); delete record.proposal.furnitureReview; fs.writeFileSync(f.file, JSON.stringify(record));
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds: [] }), error => error.status === 409);
  const applied = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [] }); assert.equal(applied.job.selectedFurnitureIds, undefined);
  const chosenRecord = f.record(); chosenRecord.proposal.furnitureReview = [{ id: 'furniture-1', label: 'Synthetic future review', kind: 'chair', mode: 'replace-generated', defaultSelected: true, item: oldItem(0) }]; fs.writeFileSync(f.file, JSON.stringify(chosenRecord));
  assert.throws(() => f.restart().service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds: ['furniture-1'] }), error => error.status === 409);
  assert.deepEqual(f.restart().service.apply(f.roomId, f.job.id, f.catalog).layout, applied.layout);
});

test('corrupt fixed furniture selection and target fail closed without overwriting the canonical layout', async t => {
  const f = await fixture(t), chosen = rows(f)[0].id; f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [], furnitureIds: [chosen] }); const record = f.record(), current = f.store.get();
  record.selectedFurnitureIds = []; fs.writeFileSync(f.file, JSON.stringify(record)); assert.throws(() => f.restart().service.get(f.roomId, f.catalog), error => error.status === 503); assert.deepEqual(f.store.get(), current);
});

test('the actual route rejects revoked or member writes and forwards furniture selection without any HA action', async t => {
  const f = await fixture(t), calls = []; let allowed = true;
  const [route] = createHome3dRoutes({ store: f.store, RoomGeneration: f.service, RoomPhotos: f.photos, authorizeAdmin: (req, principal) => allowed && principal.role === 'admin', HomeState: { snapshot: () => ({ spaces: {} }) }, SpatialRegistry: { allRooms: () => [], resolve: device => f.catalog.devices.find(value => value.entity_id === device.entity_id)?.space }, getHaRealtime: () => null, haRequest: async method => { calls.push(method); assert.equal(method, 'GET'); return f.catalog.devices.map(({ space, ...device }) => device); } });
  async function request(role, revoke) { let status, result; const req = { method: 'POST', account: { id: 'synthetic-admin', role }, async *[Symbol.asyncIterator]() { if (revoke) allowed = false; yield Buffer.from(JSON.stringify({ jobId: f.job.id, deviceIds: [], furnitureIds: [] })); } }; await route.handle(req, { writeHead(code) { status = code; }, end(body) { result = JSON.parse(body); } }, new URL('http://synthetic.invalid/api/home3d/rooms/' + f.roomId + '/generation/apply')); return { status, result }; }
  assert.equal((await request('member')).status, 403); assert.equal((await request('admin', true)).status, 403); assert.deepEqual(f.store.get(), f.before); allowed = true;
  const result = await request('admin'); assert.equal(result.status, 200); assert.deepEqual(result.result.job.selectedFurnitureIds, []); assert.deepEqual(result.result.layout.rooms, f.before.rooms); assert.ok(calls.every(method => method === 'GET'));
});

async function dialogFixture(t, api) {
  const { RoomPhotosDialog } = await import('../home3d/room-photos.mjs'), previous = globalThis.HomeUI, calls = [], accepted = [], errors = []; let bridged = 0;
  globalThis.HomeUI = { busy() {}, close() {}, error(dialog, message) { if (message) errors.push(message); } }; t.after(() => { if (previous === undefined) delete globalThis.HomeUI; else globalThis.HomeUI = previous; });
  const dialog = Object.create(RoomPhotosDialog.prototype), pending = { roomId: 'synthetic-room', jobId: 'synthetic-job', body: { jobId: 'synthetic-job', deviceIds: [], furnitureIds: ['furniture-2'] }, onSaved() { bridged++; } };
  Object.assign(dialog, { roomId: pending.roomId, job: { id: pending.jobId, status: 'ready' }, dialog: { open: true }, token: 1, render() {}, accept(layout) { accepted.push(layout); }, app: { dirty: false, saved: { revision: 1 }, layout: { revision: 1 }, async api(...args) { calls.push(args); return api(...args); }, status() {} } }); pending.job = dialog.job;
  return { dialog, pending, calls, accepted, errors, bridged: () => bridged };
}

test('UI cannot confirm an explicit furniture group from a missing or different echo even when device echo is valid', async t => {
  for (const echo of [undefined, ['furniture-1'], ['furniture-2', 'furniture-2']]) {
    const f = await dialogFixture(t, async () => ({ layout: { revision: 2 }, job: { id: 'synthetic-job', status: 'applied', selectedDeviceIds: [], selectedFurnitureIds: echo } }));
    await assert.rejects(f.dialog.submitApplication(f.pending)); assert.equal(f.dialog.pendingApply, f.pending); assert.equal(f.accepted.length, 0); assert.equal(f.bridged(), 0); assert.deepEqual(f.pending.body, { jobId: 'synthetic-job', deviceIds: [], furnitureIds: ['furniture-2'] });
  }
});

test('unknown dual-group recovery survives an auth failure and exact readback needs no second POST or model call', async t => {
  let allowed = false;
  const f = await dialogFixture(t, async endpoint => { if (!allowed) throw Object.assign(Error('Synthetic permission revoked'), { status: 403 }); return endpoint.endsWith('/generation') ? { job: { id: 'synthetic-job', status: 'applied', selectedDeviceIds: [], selectedFurnitureIds: ['furniture-2'] } } : { revision: 2 }; });
  f.dialog.pendingApply = f.pending; f.pending.uncertain = true; await f.dialog.recoverApply(); assert.equal(f.dialog.pendingApply, f.pending); assert.equal(f.accepted.length, 0); assert.equal(f.bridged(), 0); allowed = true;
  await f.dialog.recoverApply(); assert.equal(f.dialog.pendingApply, null); assert.equal(f.accepted.length, 1); assert.equal(f.bridged(), 1); assert.ok(f.calls.every(([, options]) => !options));
});

test('late dual-group readback cannot clear pending or place a device after switching source task or creating a draft', async t => {
  for (const boundary of ['job', 'layout']) {
    let release, requested = false;
    const f = await dialogFixture(t, async endpoint => { if ((boundary === 'job') === endpoint.endsWith('/generation')) { requested = true; await new Promise(resolve => { release = resolve; }); } return endpoint.endsWith('/generation') ? { job: { id: 'synthetic-job', status: 'applied', selectedDeviceIds: [], selectedFurnitureIds: ['furniture-2'] } } : { revision: 2 }; });
    f.dialog.pendingApply = f.pending; const recovering = f.dialog.recoverApply(); await until(() => requested);
    if (boundary === 'job') { f.dialog.roomId = 'synthetic-other-room'; f.dialog.job = { id: 'synthetic-other-job', status: 'ready' }; } else { f.dialog.app.dirty = true; f.dialog.app.layout = { revision: 1, name: 'Synthetic new draft' }; }
    release(); await recovering; assert.equal(f.accepted.length, 0); assert.equal(f.dialog.pendingApply, f.pending); assert.equal(f.bridged(), 0); assert.deepEqual(f.pending.body.furnitureIds, ['furniture-2']);
  }
});
