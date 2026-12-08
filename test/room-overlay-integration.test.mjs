import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import Experience from '../lib/services/room-experience.js';
import Evidence from '../lib/services/room-experience-evidence.js';
import { RoomOverlayEditor } from '../home3d/room-overlay-editor.mjs';
import Routes from '../lib/routes/home3d.js';
import { RoomExperience } from '../home3d/room-experience.mjs';
import { RoomPhotosDialog } from '../home3d/room-photos.mjs';
import Video from '../lib/services/room-video.js';

function photoFixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-overlay-integration-'));
  const roomId = 'synthetic-room', photoId = randomUUID();
  const layout = { rooms: [{ id: roomId, name: 'Synthetic room', x: 0, z: 0, rotation: 0, height: 2.7,
    points: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }],
    decor: { reconstruction: { items: [{ kind: 'vent', name: 'Synthetic object A', x: 1, z: 1 }, { kind: 'vent', name: 'Synthetic object B', x: 2, z: 1 }] } } }],
    devices: [{ entityId: 'climate.synthetic', roomId, x: 1, z: 1 }], plan: null };
  const catalog = { devices: [{ entity_id: 'climate.synthetic', state: 'off', attributes: { friendly_name: 'Synthetic single device' } }] };
  const store = { get: () => structuredClone(layout) }, photos = { list: () => [{ id: photoId, createdAt: 1 }] }, config = { ai: { model: 'synthetic', baseUrl: 'https://synthetic.invalid/model' } };
  const record = { roomId, preferences: {}, bindings: {} };
  const context = Evidence.evidence({ store, photos, config, roomId, catalog, record }).context;
  record.analysis = { version: 1, context: context.fingerprint, views: [{ photoId, quality: { usable: true }, anchors: context.objects.map((object, index) => ({ objectId: object.id, entityId: null, x: .3 + index * .3, y: .5, confidence: .9, evidence: 'Synthetic appearance suggestion', origin: 'model', verified: false })) }] };
  const dir = path.join(dataDir, 'home3d-data'); fs.mkdirSync(dir);
  const file = path.join(dir, 'room-view-' + createHash('sha256').update(roomId).digest('hex').slice(0, 20) + '.json');
  fs.writeFileSync(file, JSON.stringify(record));
  let modelCalls = 0;
  const service = Experience.createRoomExperience({ dataDir, store, photos, config, TokenUsage: {}, request: async () => { modelCalls++; throw Error('no model request is authorized'); } });
  t.after(() => { service.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { service, roomId, photoId, catalog, context, layout, dataDir, store, photos, config, modelCalls: () => modelCalls };
}
test('confirming two photo objects as the same canonical device cannot duplicate that device in one view', t => {
  const { service, roomId, photoId, catalog, context, layout, modelCalls } = photoFixture(t);
  for (const object of context.objects) service.bind(roomId, { objectId: object.id, entityId: 'climate.synthetic', contextToken: service.get(roomId, catalog).contextToken }, catalog);
  const state = service.get(roomId, catalog), devicePins = state.views[0].anchors.filter(anchor => anchor.entityId === 'climate.synthetic');
  assert.equal(devicePins.length, 1, 'one photo must not create two actionable markers for the same HA entity');
  assert.equal(devicePins[0].origin, 'user'); assert.equal(devicePins[0].verified, true);
  assert.equal(state.deviceIds.length, 1); assert.equal(layout.devices.length, 1); assert.equal(modelCalls(), 0);
});
test('removing a manual photo marker cannot resurrect the older confirmed model marker', t => {
  const { service, roomId, photoId, catalog, context, layout, modelCalls } = photoFixture(t);
  service.bind(roomId, { objectId: context.objects[0].id, entityId: 'climate.synthetic', contextToken: service.get(roomId, catalog).contextToken }, catalog);
  let state = service.get(roomId, catalog);
  assert.equal(state.views[0].anchors.find(a => a.entityId === 'climate.synthetic').verified, true);
  state = service.anchor(roomId, { photoId, entityId: 'climate.synthetic', x: .8, y: .7, contextToken: state.contextToken, markerRevision: state.markerRevision }, catalog);
  assert.equal(state.views[0].anchors.find(a => a.entityId === 'climate.synthetic').manual, true);
  state = service.anchor(roomId, { photoId, entityId: 'climate.synthetic', remove: true, contextToken: state.contextToken, markerRevision: state.markerRevision }, catalog);
  assert.equal(state.views.flatMap(view => view.anchors).filter(a => a.entityId === 'climate.synthetic').length, 0);
  assert.equal(layout.devices.length, 1); assert.equal(modelCalls(), 0);
});

function node() {
  const controls = new Map();
  return { style: {}, dataset: {}, children: [], disabled: false, hidden: false,
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }, remove() {}, focus() {}, before() {}, addEventListener() {}, removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
    querySelector(selector) { if (!controls.has(selector)) controls.set(selector, node()); return controls.get(selector); } };
}
async function editorFixture(t, { video = false, fail = false } = {}) {
  const previous = { document: globalThis.document, Option: globalThis.Option, DeviceModel: globalThis.DeviceModel, HomeUI: globalThis.HomeUI };
  Object.assign(globalThis, { document: { createElement: () => node() }, Option: class { constructor(label, value) { this.label = label; this.value = value; } }, DeviceModel: { describe: () => ({ name: 'Synthetic device' }) }, HomeUI: { confirm: async () => true } });
  t.after(() => Object.assign(globalThis, previous));
  const controls = new Map(), elements = new Map(), stage = node(), image = { ...node(), naturalWidth: 1600, parentElement: stage };
  const requests = []; let resolve;
  const host = { roomId: 'synthetic-room', photoId: 'synthetic-photo-a', cameraId: 'synthetic-camera-a', mode: video ? 'live' : 'photo', state: { contextToken: 'synthetic-photo-token', markerRevision: 0, old: true },
    panel: node(), selection: null, currentView: () => ({ anchors: [], manualEntityIds: [] }), devices: () => [{ entity_id: 'climate.synthetic' }],
    q(selector) { if (selector === '[data-rx-photo]') return image; if (!elements.has(selector)) elements.set(selector, node()); return elements.get(selector); },
    render() { this.renders = (this.renders || 0) + 1; },
    app: { edit: false, root: { dataset: {} }, api: async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); if (fail) throw Object.assign(Error('Synthetic storage unavailable'), { status: 503 }); return new Promise(done => { resolve = done; }); } },
    video: { showingLive: true, image, generation: 10, camera: { id: 'synthetic-camera-a' }, validated: { overlayToken: 'synthetic-video-token', markerRevision: 0, anchors: [], manualEntityIds: [] }, present() {}, lastCheck: 0 },
    path: suffix => '/synthetic/rooms/synthetic-room' + suffix };
  const editor = new RoomOverlayEditor(host);
  await editor.open(); editor.point = { x: .25, y: .6 }; editor.dirty = true;
  return { host, editor, requests, resolve: value => resolve(value) };
}
for (const video of [false, true]) test(`${video ? 'video' : 'photo'}: a late saved response cannot overwrite a different source in the same room`, async t => {
  const f = await editorFixture(t, { video }), saving = f.editor.save();
  if (video) { f.host.cameraId = 'synthetic-camera-b'; f.host.video.camera = { id: 'synthetic-camera-b' }; f.host.video.generation++; }
  else f.host.photoId = 'synthetic-photo-b';
  const next = { contextToken: 'synthetic-new-token', next: true };
  f.host.state = next; const nextVideo = { overlayToken: 'synthetic-new-video-token' }; f.host.video.validated = nextVideo;
  f.resolve({ oldSource: true }); await saving;
  assert.equal(f.host.state, next); assert.equal(f.host.video.validated, nextVideo); assert.equal(f.host.renders, undefined);
});
test('actual editor opening and a failed save retain selected entity, point and local-only request scope', async t => {
  const f = await editorFixture(t, { fail: true }); await f.editor.save();
  assert.equal(f.editor.active, true); assert.equal(f.editor.dirty, true); assert.equal(f.editor.busy, false);
  assert.equal(f.editor.entityId, 'climate.synthetic'); assert.deepEqual(f.editor.point, { x: .25, y: .6 });
  assert.deepEqual(f.requests[0].body, { entityId: 'climate.synthetic', photoId: 'synthetic-photo-a', contextToken: 'synthetic-photo-token', markerRevision: 0, x: .25, y: .6 });
  assert.equal(f.host.state.old, true); assert.match(f.editor.message.textContent, /Synthetic storage unavailable/);
});
test('409 recheck preserves the selected point and requires a new explicit point confirmation before retry', async t => {
  const f = await editorFixture(t), calls = [];
  f.host.app.api = async (url, options) => {
    calls.push({ url, options });
    if (!options) return { photos: [{ id: 'synthetic-photo-a' }], contextToken: 'synthetic-rechecked-token', markerRevision: 5 };
    if (calls.filter(call => call.options).length === 1) throw Object.assign(Error('Synthetic stale view'), { status: 409 });
    return { photos: [{ id: 'synthetic-photo-a' }], contextToken: 'synthetic-saved-token', markerRevision: 6 };
  };
  const point = { ...f.editor.point };
  await f.editor.save(); assert.equal(f.editor.needsReview, true); assert.equal(f.editor.active, true);
  await f.editor.save(); assert.equal(calls.length, 1, '409 cannot automatically retry with a new context');
  await f.editor.recheck(); assert.equal(calls.length, 2); assert.ok(!calls[1].url.endsWith('/anchor'));
  assert.equal(f.editor.token, 'synthetic-rechecked-token'); assert.deepEqual(f.editor.point, point);
  assert.equal(f.editor.entityId, 'climate.synthetic'); assert.equal(f.editor.needsReview, true);
  await f.editor.save(); assert.equal(calls.length, 2, 'fetching new context alone cannot approve the old point');
  f.editor.pick({ clientX: 400, clientY: 540, preventDefault() {}, stopImmediatePropagation() {} });
  await f.editor.save(); assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(calls[2].options.body), { entityId: 'climate.synthetic', photoId: 'synthetic-photo-a', contextToken: 'synthetic-rechecked-token', markerRevision: 5, x: .25, y: .6 });
  assert.equal(f.editor.active, true);assert.equal(f.editor.dirty,false);
});
test('a pending remove confirmation cannot delete from an editor session opened later', async t => {
  const f = await editorFixture(t); let confirm;
  f.host.app.api = async (url, options) => { f.requests.push({ url, body: JSON.parse(options.body) }); return {}; };
  globalThis.HomeUI.confirm = () => new Promise(resolve => { confirm = resolve; });
  const pending = f.editor.save(true);
  f.editor.close(true); f.host.photoId = 'synthetic-photo-b'; await f.editor.open();
  confirm(true); await pending;
  assert.equal(f.requests.length, 0, 'a confirmation for photo A cannot authorize deleting the newly opened photo B marker');
  assert.equal(f.editor.active, true); assert.equal(f.editor.photoId, 'synthetic-photo-b');
});
test('both manual-anchor routes reject unauthenticated and non-admin callers before any writer', async () => {
  let writes = 0;
  const route = Routes.createHome3dRoutes({ RoomExperience: { anchor() { writes++; }, get() { writes++; } }, RoomVideo: { anchor() { writes++; } } })[0];
  for (const role of [null, 'member']) for (const suffix of ['/anchor', '/video/anchor']) {
    let status;
    const request = { method: 'POST', ...(role ? { account: { role } } : {}), async *[Symbol.asyncIterator]() { throw Error('must reject before reading the body'); } };
    await route.handle(request, { writeHead(code) { status = code; }, end() {} }, new URL('http://synthetic.invalid/api/home3d/rooms/synthetic-room/experience' + suffix));
    assert.equal(status, 403);
  }
  assert.equal(writes, 0);
});
test('manual placement cannot expand its canonical device scope or carry command and identity fields', t => {
  const f = photoFixture(t), token = f.service.get(f.roomId, f.catalog).contextToken;
  const point = { entityId: 'climate.synthetic', photoId: f.photoId, contextToken: token, markerRevision: 0, x: .4, y: .5 };
  for (const extra of [{ entityId: 'climate.synthetic_foreign' }, { contextToken: 'forged' }, { x: NaN }, { y: 1.01 }, { service: 'turn_on' }, { memberId: 'synthetic-other' }, { consent: true }]) {
    assert.throws(() => f.service.anchor(f.roomId, { ...point, ...extra }, f.catalog), error => [400, 409].includes(error.status));
  }
  assert.equal(f.service.get(f.roomId, f.catalog).manualAnchorCount, 0);
  assert.equal(f.layout.devices.length, 1); assert.equal(f.modelCalls(), 0);
});
test('first room refresh with job:null renders usable metadata without assuming an owned model task', async () => {
  const calls = [], elements = new Map(), state = { job: null, photos: [{ id: 'synthetic-first-photo' }], preferences: {}, cameras: [], views: [], objects: [], deviceIds: ['climate.synthetic'], contextToken: 'synthetic-first-context' };
  const f = Object.create(RoomExperience.prototype);
  Object.assign(f, { roomId: 'synthetic-first-room', sequence: 0, active: false, panel: node(), stage: node(),
    app: { layout: { rooms: [{ id: 'synthetic-first-room' }] }, api: async (url, options) => { calls.push({ url, options }); return state; } },
    q(selector) { if (!elements.has(selector)) elements.set(selector, node()); return elements.get(selector); },
    currentView: () => null, render() { this.renders = (this.renders || 0) + 1; } });
  assert.equal(await f.refresh(), true);
  assert.equal(f.state, state); assert.equal(f.photoId, 'synthetic-first-photo'); assert.equal(f.renders, 1);
  assert.equal(f.panel.inert, false); assert.equal(f.stage.inert, false); assert.equal(f.ownedJob, undefined);
  assert.equal(calls.length, 1); assert.equal(calls[0].options, undefined);
  assert.equal(f.q('[data-rx-error]').textContent, undefined);
});
test('first photo-manager refresh with job:null keeps its consent token and renders without launching a task', async t => {
  const previous = globalThis.HomeUI, errors = [], calls = [], elements = new Map();
  globalThis.HomeUI = { error: (_dialog, text) => errors.push(text) }; t.after(() => { globalThis.HomeUI = previous; });
  const photos = [{ id: 'synthetic-first-photo' }], state = { job: null, contextToken: 'synthetic-first-generation-context', sendPhotoCount: 1, includesPlan: false, model: null };
  const f = Object.create(RoomPhotosDialog.prototype);
  Object.assign(f, { roomId: 'synthetic-first-room', dialog: {}, app: { api: async (url, options) => { calls.push({ url, options }); return url.endsWith('/photos') ? { photos } : state; } },
    q(selector) { if (!elements.has(selector)) elements.set(selector, node()); return elements.get(selector); }, render() { this.renders = (this.renders || 0) + 1; } });
  await f.refresh();
  assert.equal(f.photos, photos); assert.equal(f.job, null); assert.equal(f.renders, 1);
  assert.equal(f.contextToken, state.contextToken); assert.equal(f.sendPhotoCount, 1); assert.equal(f.ownedJob, undefined);
  assert.deepEqual(errors, ['']); assert.equal(calls.length, 2); assert.ok(calls.every(call => call.options === undefined));
});
test('photo stale delete and stale move cannot erase a later point, but current revision can remove an invalidated view', t => {
  const f = photoFixture(t); let state = f.service.get(f.roomId, f.catalog);
  const base = { entityId: 'climate.synthetic', photoId: f.photoId };
  const write = (state, x) => f.service.anchor(f.roomId, { ...base, x, y: .4, contextToken: state.contextToken, markerRevision: state.markerRevision }, f.catalog);
  assert.equal(state.markerRevision, 0); state = write(state, .2);
  const oldRemove = { ...base, remove: true, contextToken: state.contextToken, markerRevision: state.markerRevision }, stale = state;
  state = write(state, .8); assert.equal(state.markerRevision, 2);
  assert.throws(() => f.service.anchor(f.roomId, oldRemove, f.catalog), error => error.status === 409);
  assert.throws(() => write(stale, .3), error => error.status === 409);
  const latest = f.service.get(f.roomId, f.catalog);
  assert.equal(latest.views.flatMap(view => view.anchors).find(anchor => anchor.manual).x, .8);
  assert.equal(latest.markerRevision, 2);
  for (const markerRevision of [undefined, '2', null, -1, 1.5]) {
    for (const remove of [false, true]) assert.throws(() => f.service.anchor(f.roomId, { ...base, x: .5, y: .5, contextToken: latest.contextToken, markerRevision, remove }, f.catalog), error => error.status === 400);
  }
  f.layout.rooms[0].name = 'Synthetic changed geometry context';
  const hidden = f.service.get(f.roomId, f.catalog); assert.equal(hidden.hiddenManualAnchorCount, 1);
  const removed = f.service.anchor(f.roomId, { ...base, remove: true, contextToken: 'stale-view-token', markerRevision: hidden.markerRevision }, f.catalog);
  assert.equal(removed.markerRevision, 3); assert.equal(removed.manualAnchorCount, 0); assert.equal(removed.hiddenManualAnchorCount, 0);
  assert.equal(f.modelCalls(), 0); assert.equal(f.layout.devices.length, 1);
});
test('video stale delete cannot erase a later point and current revision can delete during frame outage', async t => {
  const f = photoFixture(t), cameraId = 'synthetic-camera', frame = { at: 10000, jpeg: Buffer.from('synthetic-frame'), healthy: true };
  let modelCalls = 0;
  const video = Video.createRoomVideo({ dataDir: f.dataDir, store: f.store, photos: f.photos, config: {}, TokenUsage: {},
    getCameras: () => [{ id: cameraId, primary: true, url: 'rtsp://synthetic.invalid/camera' }], readFrame: () => frame, now: () => 10000,
    checkQuality: async () => ({ usable: true }), signature: async () => Array.from({ length: 768 }, (_, i) => 30 + i % 180),
    request: async () => { modelCalls++; throw Error('Manual editing cannot authorize a model'); } });
  t.after(() => video.stop());
  const get = () => video.get(f.roomId, cameraId, f.catalog);
  const write = (state, x) => video.anchor(f.roomId, { entityId: 'climate.synthetic', x, y: .4, markerRevision: state.markerRevision, contextToken: state.overlayToken }, { cameraId, catalog: f.catalog });
  let state = await get(); assert.equal(state.markerRevision, 0); state = await write(state, .2);
  const staleRemove = { entityId: 'climate.synthetic', remove: true, markerRevision: state.markerRevision, contextToken: state.overlayToken }, stale = state;
  state = await write(state, .8); assert.equal(state.markerRevision, 2);
  await assert.rejects(video.anchor(f.roomId, staleRemove, { cameraId, catalog: f.catalog }), error => error.status === 409);
  await assert.rejects(write(stale, .3), error => error.status === 409);
  const latest = await get(); assert.equal(latest.markerRevision, 2); assert.equal(latest.anchors[0].x, .8);
  await assert.rejects(video.anchor(f.roomId, { entityId: 'climate.synthetic', remove: true }, { cameraId, catalog: f.catalog }), error => error.status === 400);
  let releaseCatalog;
  const pending = video.anchor(f.roomId, { entityId: 'climate.synthetic', x: .3, y: .4, markerRevision: latest.markerRevision, contextToken: latest.overlayToken }, {
    cameraId, catalog: f.catalog, readCatalog: () => new Promise(resolve => { releaseCatalog = resolve; }),
  });
  const rejected = assert.rejects(pending, error => error.status === 409);
  for (let i = 0; !releaseCatalog && i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof releaseCatalog, 'function');
  const newer = await write(latest, .9); assert.equal(newer.markerRevision, 3);
  releaseCatalog(f.catalog); await rejected;
  assert.equal((await get()).anchors[0].x, .9, 'an older write awaiting fresh catalog cannot overwrite a completed newer write');
  frame.healthy = false;
  const hidden = await get(); assert.equal(hidden.overlayToken, null); assert.equal(hidden.anchors.length, 0);
  const removed = await video.anchor(f.roomId, { entityId: 'climate.synthetic', remove: true, markerRevision: hidden.markerRevision }, { cameraId, catalog: f.catalog });
  assert.equal(removed.markerRevision, hidden.markerRevision + 1); assert.deepEqual(removed.manualEntityIds, []); assert.equal(removed.hiddenManualAnchorCount, 0);
  assert.equal(modelCalls, 0); assert.equal(f.layout.devices.length, 1);
});
