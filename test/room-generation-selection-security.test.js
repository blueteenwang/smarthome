const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const Layout = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
const { createRoomPhotos } = require('../lib/services/room-photos');
const { createRoomGeneration } = require('../lib/services/room-generation');
const { createHome3dRoutes } = require('../lib/routes/home3d');
const vm = require('node:vm');

const ids = { a: 'light.synthetic_new_a', b: 'light.synthetic_new_b', inferred: 'light.synthetic_inferred', manual: 'light.synthetic_manual', hidden: 'cover.synthetic_hidden', unresolved: 'climate.synthetic_unresolved', foreign: 'light.synthetic_foreign' };
async function until(read) { for (let i = 0; i < 200; i++) { const result = read(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 2)); } throw Error('Synthetic selection deadline'); }
async function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-generation-selection-'));
  const store = createHomeLayoutStore({ dataDir }); store.load();
  const layout = Layout.schematic([{ id: 'synthetic-a', name: 'Synthetic A' }, { id: 'synthetic-b', name: 'Synthetic B' }]);
  const roomId = layout.rooms[0].id;
  layout.devices = [
    { entityId: ids.manual, roomId, x: -1, z: -0.5, y: 1, rotation: 25, featured: false, appearance: { model: 'light', color: '#123456' } },
    { entityId: ids.inferred, roomId, x: 0.8, z: 0.5, y: 1, rotation: 5, inferredPosition: true, appearance: { model: 'light', color: '#abcdef' } },
    { entityId: ids.foreign, roomId: layout.rooms[1].id, x: 0, z: 0, y: 1, rotation: 0 },
  ];
  layout.hiddenDevices = [ids.hidden]; store.save(layout, 0);
  const photos = createRoomPhotos({ dataDir, store, normalize: async bytes => bytes }); await photos.upload(roomId, Buffer.from('synthetic-only-photo'));
  const catalog = { devices: Object.values(ids).map(entity_id => ({ entity_id, state: 'off', attributes: { friendly_name: 'Synthetic label ' + entity_id }, space: { id: entity_id === ids.foreign ? 'synthetic-b' : 'synthetic-a', provenance: 'user-binding' } })) };
  const config = { ai: { model: 'synthetic-model', baseUrl: 'https://model.example.invalid/chat', apiKey: 'synthetic-key' } }, requests = [], services = [];
  const service = createRoomGeneration({ dataDir, store, photos, config, TokenUsage: { recordFromResponse() {} }, request: async (url, options) => {
    requests.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      items: [{ kind: 'chair', name: 'Synthetic chair', color: '#aabbcc', u: 0.4, v: 0.5, width: 0.6, depth: 0.6, height: 0.9 }],
      devices: [1, 2, 3, 4, 5].map((number, index) => ({ entityId: 'device-' + number, u: 0.2 + index * 0.1, v: 0.7 - index * 0.05 })),
      deviceReview: [{ entityId: ids.foreign, status: 'added', reason: 'suggested', label: 'Synthetic forged list' }], selectedDeviceIds: [ids.foreign], authorization: { approved: true }, actions: [{ entityId: ids.foreign, service: 'turn_on' }],
    }) } }] }), { status: 200 });
  } }); services.push(service);
  const job = service.start(roomId, { requestId: randomUUID(), revision: store.get().revision, consent: true, contextToken: service.get(roomId, catalog).contextToken, catalog });
  const ready = await until(() => { const current = service.get(roomId, catalog).job; return current?.status === 'ready' && current; });
  const file = path.join(dataDir, 'home3d-data', 'room-generation-' + createHash('sha256').update(roomId).digest('hex').slice(0, 20) + '.json');
  t.after(() => { services.forEach(item => item.stop()); fs.rmSync(dataDir, { recursive: true, force: true }); });
  function restart() { const freshStore = createHomeLayoutStore({ dataDir }); freshStore.load(); const freshPhotos = createRoomPhotos({ dataDir, store: freshStore }); const fresh = createRoomGeneration({ dataDir, store: freshStore, photos: freshPhotos, config, TokenUsage: {}, request() { throw Error('A retry must not call the model'); } }); services.push(fresh); return { service: fresh, store: freshStore }; }
  return { dataDir, store, photos, config, catalog, service, job, ready, roomId, file, requests, before: store.get(), record: () => JSON.parse(fs.readFileSync(file, 'utf8')), restart };
}
function receiptFault(t, file, at = 2) {
  const rename = fs.renameSync; let enabled = true, count = 0;
  t.mock.method(fs, 'renameSync', function(from, to) { if (enabled && String(to) === file && ++count === at) throw Object.assign(Error('Synthetic receipt storage failure'), { code: 'EIO' }); return rename.call(this, from, to); });
  return () => { enabled = false; };
}

test('the public device review is derived locally and ignores model-forged IDs and selection authority', async t => {
  const f = await fixture(t), rows = f.ready.preview.deviceReview, byId = new Map(rows.map(row => [row.entityId, row]));
  assert.equal(byId.get(ids.a).status, 'added'); assert.equal(byId.get(ids.inferred).status, 'updated'); assert.equal(byId.get(ids.manual).status, 'manual'); assert.equal(byId.get(ids.hidden).status, 'hidden'); assert.equal(byId.get(ids.unresolved).status, 'unresolved'); assert.equal(byId.has(ids.foreign), false);
  assert.equal(f.ready.selectedDeviceIds, undefined); assert.equal(f.ready.applicationTarget, undefined); assert.equal(f.ready.authorization, undefined);
  assert.equal(JSON.stringify(f.requests[0]).includes(ids.foreign), false); assert.equal(JSON.stringify(f.requests[0]).includes(ids.a), false);
});

test('foreign, manual, hidden, unresolved, duplicate and malformed selections fail before any durable choice or layout write', async t => {
  const f = await fixture(t);
  for (const options of [{ deviceIds: [ids.foreign] }, { deviceIds: [ids.manual] }, { deviceIds: [ids.hidden] }, { deviceIds: [ids.unresolved] }, { deviceIds: [ids.a, ids.a] }, { deviceIds: ids.a }, { deviceIds: null }, { deviceIds: [ids.a], force: true }]) {
    assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, options), error => error.status === 400);
    assert.deepEqual(f.store.get(), f.before); assert.equal(Object.hasOwn(f.record(), 'applicationTarget'), false); assert.equal(Object.hasOwn(f.record(), 'intent'), false);
  }
});

test('applying a subset changes only selected device positions while leaving other inferred and manual positions intact', async t => {
  const f = await fixture(t), result = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.b] });
  assert.equal(result.layout.devices.some(device => device.entityId === ids.b), true); assert.equal(result.layout.devices.some(device => device.entityId === ids.a), false);
  for (const id of [ids.manual, ids.inferred, ids.foreign]) assert.deepEqual(result.layout.devices.find(device => device.entityId === id), f.before.devices.find(device => device.entityId === id));
  assert.deepEqual(result.layout.hiddenDevices, f.before.hiddenDevices); assert.deepEqual(result.job.selectedDeviceIds, [ids.b]); assert.equal(result.job.applicationTarget, undefined);
  const replay = f.service.apply(f.roomId, f.job.id, f.catalog); assert.deepEqual(replay.layout, result.layout);
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.a] }), error => error.status === 409);
});

test('an empty selection saves furniture only; omitted first selection accepts the suggested positions', async t => {
  const one = await fixture(t), furnitureOnly = one.service.apply(one.roomId, one.job.id, one.catalog, { deviceIds: [], furnitureIds:['furniture-1'] });
  assert.deepEqual(furnitureOnly.layout.devices, one.before.devices); assert.equal(furnitureOnly.layout.rooms[0].decor.reconstruction.items.length, 1); assert.deepEqual(furnitureOnly.job.selectedDeviceIds, []);
  const two = await fixture(t), all = two.service.apply(two.roomId, two.job.id, two.catalog);
  assert.deepEqual(all.job.selectedDeviceIds, [ids.a, ids.b, ids.inferred].sort()); assert.equal(all.layout.devices.some(device => device.entityId === ids.a), true);
});

test('receipt failure and a real store restart preserve the chosen target; omitted retry cannot silently expand to all suggestions', async t => {
  const f = await fixture(t), clear = receiptFault(t, f.file);
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [] }), error => error.status === 503);
  const committed = f.store.get(); assert.deepEqual(committed.devices, f.before.devices); assert.deepEqual(f.record().selectedDeviceIds, []); assert.ok(f.record().intent); clear();
  const restored = f.restart(); assert.throws(() => restored.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.a] }), error => error.status === 409);
  let writes = 0; const save = restored.store.save; restored.store.save = (...args) => { writes++; return save(...args); };
  const result = restored.service.apply(f.roomId, f.job.id, f.catalog); assert.deepEqual(result.layout, committed); assert.equal(writes, 0); assert.deepEqual(result.job.selectedDeviceIds, []); assert.equal(result.job.recoveryPending, false);
});

test('a failed initial intent write cannot leave a half-persisted selection or freeze an uncommitted target', async t => {
  const f = await fixture(t), clear = receiptFault(t, f.file, 1);
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.a] }), error => error.status === 503);
  assert.deepEqual(f.store.get(), f.before);
  for (const field of ['selectedDeviceIds', 'applicationTarget', 'intent']) assert.equal(Object.hasOwn(f.record(), field), false);
  clear(); const result = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.b] });
  assert.deepEqual(result.job.selectedDeviceIds, [ids.b]); assert.equal(result.layout.devices.some(device => device.entityId === ids.a), false);
});

test('the same selected set replays regardless of order, while undo restores exactly the original layout after a lost undo receipt', async t => {
  const f = await fixture(t), applied = f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.inferred, ids.a] });
  assert.deepEqual(f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.a, ids.inferred] }).layout, applied.layout);
  const clear = receiptFault(t, f.file); assert.throws(() => f.service.undo(f.roomId, f.job.id), error => error.status === 503); const committed = f.store.get(); clear();
  const restored = f.restart(), result = restored.service.undo(f.roomId, f.job.id);
  assert.deepEqual(result.layout, committed); assert.deepEqual(result.layout.devices, f.before.devices); assert.deepEqual(result.layout.rooms, f.before.rooms); assert.equal(result.layout.revision, applied.layout.revision + 1);
});

test('a later manual edit wins over a pending selected-target receipt', async t => {
  const f = await fixture(t), clear = receiptFault(t, f.file); assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.a] })); clear();
  const newer = f.store.get(); newer.name = 'Synthetic later editor'; f.store.save(newer, newer.revision); const current = f.store.get(), restored = f.restart();
  assert.throws(() => restored.service.apply(f.roomId, f.job.id, f.catalog), error => error.status === 409); assert.deepEqual(restored.store.get(), current);
});

test('corrupt stored selection/target pairs fail closed instead of returning a successful receipt', async t => {
  const f = await fixture(t); f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [ids.a] }); const record = f.record(); record.applicationTarget.devices = record.applicationTarget.devices.filter(device => device.entityId !== ids.a); fs.writeFileSync(f.file, JSON.stringify(record));
  const restored = f.restart(), current = restored.store.get(); assert.throws(() => restored.service.get(f.roomId, f.catalog), error => error.status === 503); assert.deepEqual(restored.store.get(), current);
});

test('old jobs without a device review retain omitted full-target compatibility but cannot acquire a new selection protocol', async t => {
  const f = await fixture(t), record = f.record(); delete record.proposal.deviceReview; fs.writeFileSync(f.file, JSON.stringify(record));
  for (const deviceIds of [[], [ids.a]]) assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds }), error => error.status === 409);
  const result = f.service.apply(f.roomId, f.job.id, f.catalog); assert.equal(result.layout.devices.some(device => device.entityId === ids.a), true); assert.equal(result.job.selectedDeviceIds, undefined);
});

test('a legacy durable full-target intent recovers without inventing selected IDs or permitting a new subset', async t => {
  const f = await fixture(t), record = f.record(); delete record.proposal.deviceReview;
  record.intent = { action: 'apply', expectedRevision: record.revision, targetHash: createHash('sha256').update(JSON.stringify({ ...Layout.validate(record.proposal.layout), revision: 0 })).digest('hex') };
  fs.writeFileSync(f.file, JSON.stringify(record)); const written = f.store.save(record.proposal.layout, record.revision), restored = f.restart();
  assert.throws(() => restored.service.apply(f.roomId, f.job.id, f.catalog, { deviceIds: [] }), error => error.status === 409);
  const recovered = restored.service.apply(f.roomId, f.job.id, f.catalog); assert.deepEqual(recovered.layout, written); assert.equal(recovered.job.selectedDeviceIds, undefined); assert.equal(recovered.job.recoveryPending, false);
  const undone = restored.service.undo(f.roomId, f.job.id); assert.deepEqual(undone.layout.devices, f.before.devices); assert.deepEqual(undone.layout.rooms, f.before.rooms);
});

test('the actual HTTP route preserves an explicit empty choice, rejects non-admin writes and never calls an HA write', async t => {
  const f = await fixture(t), calls = [];
  const [route] = createHome3dRoutes({ store: f.store, RoomGeneration: f.service, RoomPhotos: f.photos,
    HomeState: { snapshot: () => ({ spaces: {} }) }, SpatialRegistry: { allRooms: () => [], resolve: device => f.catalog.devices.find(value => value.entity_id === device.entity_id)?.space }, getHaRealtime: () => null,
    haRequest: async (method, apiPath) => { calls.push({ method, apiPath }); assert.equal(method, 'GET'); return f.catalog.devices.map(({ space, ...device }) => device); } });
  async function request(role) {
    let code, value; const req = { method: 'POST', account: { role }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ jobId: f.job.id, deviceIds: [] })); } };
    await route.handle(req, { writeHead(status) { code = status; }, end(body) { value = JSON.parse(body); } }, new URL('http://synthetic.invalid/api/home3d/rooms/' + f.roomId + '/generation/apply'));
    return { code, value };
  }
  assert.equal((await request('member')).code, 403); assert.deepEqual(f.store.get(), f.before); assert.equal(calls.length, 0);
  const admin = await request('admin'); assert.equal(admin.code, 200); assert.deepEqual(admin.value.layout.devices, f.before.devices); assert.deepEqual(admin.value.job.selectedDeviceIds, []);
  assert.equal(calls.filter(call => call.method !== 'GET').length, 0); assert.equal(fs.existsSync(path.join(f.dataDir, 'automation-store.sqlite')), false);
});

test('manual handoff cannot create a reference point when the actual editor refuses invalid pending properties', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../home3d/app.mjs'), 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
  const context = vm.createContext({ HomeLayout: Layout, structuredClone, console: { info() {} } }); vm.runInContext(source + '\nglobalThis.App=Home3DApp;', context);
  const layout = Layout.schematic([{ id: 'synthetic-a', name: 'Synthetic A' }]), room = layout.rooms[0]; let writes = 0;
  const app = { dirty: false, pendingProperties: true, applyProperties: () => false, layout, catalog: { devices: [{ entity_id: ids.unresolved, attributes: {}, space: { registryId: room.spaceId, provenance: 'user-binding' } }] },
    setEdit: context.App.prototype.setEdit, commit(next) { writes++; this.layout = Layout.validate(next); }, select() {}, status() {} };
  await assert.rejects(context.App.prototype.focusDeviceForPlacement.call(app, ids.unresolved, room.id));
  assert.equal(writes, 0); assert.deepEqual(app.layout, layout);
});

async function uiFixture(t, api) {
  const { RoomPhotosDialog } = await import('../home3d/room-photos.mjs');
  const previous = globalThis.HomeUI, errors = [], accepted = [], calls = []; let closed = 0;
  globalThis.HomeUI = { busy() {}, close() { closed++; }, error(dialog, message) { if (message) errors.push(message); } };
  t.after(() => { if (previous === undefined) delete globalThis.HomeUI; else globalThis.HomeUI = previous; });
  const dialog = Object.create(RoomPhotosDialog.prototype);
  const pending = { roomId: 'synthetic-room-a', jobId: 'synthetic-job-a', body: { jobId: 'synthetic-job-a', deviceIds: [] } };
  Object.assign(dialog, { roomId: pending.roomId, job: { id: pending.jobId, status: 'ready' }, dialog: { open: true }, token: 1, render() {},
    app: { dirty: false, layout: { revision: 1 }, saved: { revision: 1 }, api: async (...args) => { calls.push(args); return api(...args); }, status() {} },
    accept(layout) { accepted.push(layout); this.app.layout = layout; } });
  pending.job = dialog.job;
  return { dialog, pending, accepted, errors, calls, closed: () => closed };
}

test('a successful HTTP response without the explicit choice echo cannot confirm or discard an unresolved selection', async t => {
  const f = await uiFixture(t, async () => ({ layout: { revision: 2 }, job: { id: 'synthetic-job-a', status: 'applied' } }));
  await assert.rejects(f.dialog.submitApplication(f.pending));
  assert.equal(f.dialog.pendingApply, f.pending); assert.equal(f.accepted.length, 0); assert.equal(f.closed(), 0); assert.deepEqual(f.pending.body.deviceIds, []);
});

test('recovery cannot treat an applied job with a missing selection echo as proof of the submitted empty choice', async t => {
  const f = await uiFixture(t, async endpoint => endpoint.endsWith('/generation') ? { job: { id: 'synthetic-job-a', status: 'applied' } } : { revision: 2 });
  f.dialog.pendingApply = f.pending;
  await f.dialog.recoverApply();
  assert.equal(f.dialog.pendingApply, f.pending); assert.equal(f.accepted.length, 0); assert.equal(f.calls.some(([, options]) => options?.method === 'POST'), false);
});

test('a late recovery from one room cannot replace the current task or layout after the room changes', async t => {
  let release, requested = false;
  const f = await uiFixture(t, async endpoint => {
    if (endpoint.endsWith('/generation')) { requested = true; return new Promise(resolve => { release = resolve; }); }
    return { revision: 2, name: 'Synthetic late layout' };
  });
  f.dialog.pendingApply = f.pending; const recovery = f.dialog.recoverApply(); await until(() => requested);
  f.dialog.roomId = 'synthetic-room-b'; f.dialog.job = { id: 'synthetic-job-b', status: 'ready' };
  release({ job: { id: f.pending.jobId, status: 'applied', selectedDeviceIds: [] } }); await recovery;
  assert.equal(f.accepted.length, 0); assert.equal(f.dialog.job.id, 'synthetic-job-b'); assert.deepEqual(f.dialog.app.layout, { revision: 1 });
  assert.equal(f.dialog.pendingApply, f.pending);
});

test('a draft created while the recovery layout read is pending cannot be replaced by that late layout', async t => {
  let release, requested = false;
  const f = await uiFixture(t, async endpoint => {
    if (endpoint.endsWith('/generation')) return { job: { id: 'synthetic-job-a', status: 'applied', selectedDeviceIds: [] } };
    requested = true; return new Promise(resolve => { release = resolve; });
  });
  f.dialog.pendingApply = f.pending; const recovery = f.dialog.recoverApply(); await until(() => requested);
  f.dialog.app.dirty = true; f.dialog.app.layout = { revision: 1, name: 'Synthetic new draft' };
  release({ revision: 2, name: 'Synthetic older recovery response' }); await recovery;
  assert.equal(f.accepted.length, 0); assert.equal(f.dialog.app.layout.name, 'Synthetic new draft'); assert.equal(f.dialog.pendingApply, f.pending);
});
