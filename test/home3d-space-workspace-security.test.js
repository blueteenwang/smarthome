const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Readable } = require('node:stream');
const { randomUUID, createHash } = require('node:crypto');
const Layout = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
const { createRoomPhotos } = require('../lib/services/room-photos');
const { createRoomExperience } = require('../lib/services/room-experience');
const { createRoomVideo } = require('../lib/services/room-video');
const { createRoomGeneration } = require('../lib/services/room-generation');
const { createHome3dRoutes } = require('../lib/routes/home3d');
const tick = () => new Promise(resolve => setImmediate(resolve));
function appPrototype(HomeUI = {}, dependencies = {}) {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '../home3d/app.mjs'), 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
  const context = vm.createContext({ HomeLayout: Layout, HomeUI, structuredClone, document:{hidden:false}, ...dependencies });
  vm.runInContext(source + '\nglobalThis.App=Home3DApp;', context);
  return context.App.prototype;
}
async function fixture(t, { pending = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-space-review-'));
  const store = createHomeLayoutStore({ dataDir }); store.load();
  const layout = Layout.schematic([{ id: 'synthetic-a', name: 'Synthetic room A' }, { id: 'synthetic-b', name: 'Synthetic room B' }]);
  store.save(layout, 0);
  const [room, other] = store.get().rooms;
  const photos = createRoomPhotos({ dataDir, store, normalize: async bytes => bytes });
  await photos.upload(room.id, Buffer.from('synthetic photo A'));
  await photos.upload(other.id, Buffer.from('synthetic photo B'));
  let states = [{ entity_id: 'light.synthetic_a', state: 'off', attributes: { friendly_name: 'Synthetic private lamp A' } },
    { entity_id: 'light.synthetic_b', state: 'off', attributes: { friendly_name: 'Synthetic private lamp B' } }];
  const cameras = [{ id: 'synthetic-camera-a', spaceId: 'synthetic-a', primary: true, url: 'rtsp://synthetic.invalid/source-a' },
    { id: 'synthetic-camera-b', spaceId: 'synthetic-b', primary: true, url: 'rtsp://synthetic.invalid/source-b' }];
  const config = { ai: { model: 'synthetic-model', baseUrl: 'https://synthetic.invalid/model', apiKey: 'synthetic-credential' } };
  const calls = [], releases = [];
  const frame = { jpeg: Buffer.from('synthetic exact frame A'), at: 10000, healthy: true };
  const request = async (_url, options) => {
    calls.push(JSON.parse(options.body));
    if (pending) await new Promise(resolve => releases.push(resolve));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      views: ['photo-1', 'live'].map(photoId => ({ photoId, quality: { usable: true }, anchors: [
        { entityId: 'device-1', x: .4, y: .5, visible: true, confidence: 1, evidence: 'Synthetic visible evidence', verified: true, origin: 'user' },
        { entityId: 'light.synthetic_b', x: .6, y: .5, visible: true, confidence: 1, evidence: 'Untrusted identifier' },
      ] })),
      items: [{ kind: 'sofa', name: 'Synthetic reference sofa', u: .3, v: .4, width: 1.5, depth: .6, height: .7 }],
      devices: [{ entityId: 'device-1', u: .6, v: .6 }, { entityId: 'light.synthetic_b', u: .5, v: .5 }],
    }) } }] }));
  };
  const deps = { dataDir, store, photos, config, request, TokenUsage: { recordFromResponse() {} }, getCameras: () => cameras };
  const experience = createRoomExperience(deps), generation = createRoomGeneration(deps);
  const video = createRoomVideo({ ...deps, readFrame: () => frame, now: () => 10000,
    checkQuality: async () => ({ usable: true }), signature: async () => Array.from({ length: 768 }, (_, i) => 30 + i % 180) });
  t.after(() => { experience.stop(); generation.stop(); video.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  let haReads = 0;
  const route = createHome3dRoutes({ store, RoomPhotos: photos, RoomExperience: experience, RoomGeneration: generation, RoomVideo: video,
    SpatialRegistry: { allRooms: () => [], resolve: d => ({ id: d.entity_id.endsWith('_a') ? 'synthetic-a' : 'synthetic-b', provenance: 'ha-registry' }) },
    HomeState: { snapshot: () => ({}) }, getHaRealtime: () => null,
    haRequest: async () => { haReads++; return structuredClone(states); } })[0];
  async function http(suffix, { method = 'GET', input, role = 'admin', raw, urlKind = 'whatwg', omitRequestUrl = false } = {}) {
    const req = Readable.from([raw || Buffer.from(input === undefined ? '' : JSON.stringify(input))]);
    req.method = method; req.account = role ? { role } : undefined;
    const requestUrl = '/api/home3d/' + suffix;
    if (!omitRequestUrl) req.url = requestUrl;
    const parsedUrl = urlKind === 'whatwg' ? new URL(requestUrl, 'http://synthetic.invalid') : require('node:url').parse(requestUrl, urlKind === 'node-query-object');
    let status, body;
    await route.handle(req, { writeHead(code) { status = code; }, end(value) { body = value && JSON.parse(String(value)); } }, parsedUrl);
    return { status, body };
  }
  const base = id => 'rooms/' + id;
  async function complete(suffix) {
    for (let i = 0; i < 100; i++) { const result = await http(suffix); if (result.body?.job && result.body.job.status !== 'running') return result.body; await tick(); }
    throw Error('Synthetic job did not finish');
  }
  return { dataDir, store, photos, experience, generation, video, room, other, calls, config, frame, cameras, http, base, complete,
    haReads: () => haReads, setStates: next => { states = next; }, release: () => releases.shift()(), reopenGeneration: () => createRoomGeneration(deps) };
}
test('all actual room writer routes reject non-admins before reading images or changing a layout', async t => {
  const f = await fixture(t), before = f.store.get();
  for (const role of [undefined, 'member']) for (const suffix of ['experience/analyze', 'experience/bind', 'experience/preferences', 'experience/video/calibrate', 'generation', 'generation/apply', 'photos']) {
    const result = await f.http(f.base(f.room.id) + '/' + suffix, { method: 'POST', role: role || null, input: { consent: true, contextToken: 'forged' } });
    assert.equal(result.status, 403, suffix);
  }
  assert.deepEqual(f.store.get(), before); assert.equal(f.calls.length, 0); assert.equal(f.haReads(), 0);
});
test('photo, video and old generation entry routes cannot upload without explicit current-room consent', async t => {
  const f = await fixture(t);
  const a = await f.http(f.base(f.room.id) + '/experience'), b = await f.http(f.base(f.other.id) + '/experience');
  assert.notEqual(a.body.contextToken, b.body.contextToken); assert.equal(f.calls.length, 0);
  for (const suffix of ['experience/analyze', 'experience/video/calibrate', 'generation']) {
    const target = f.base(f.room.id) + '/' + suffix;
    assert.equal((await f.http(target, { method: 'POST', input: { requestId: randomUUID() } })).status, 403);
    const wrongRoom = await f.http(target, { method: 'POST', input: { requestId: randomUUID(), consent: true, contextToken: b.body.contextToken, revision: f.store.get().revision } });
    assert.equal(wrongRoom.status, 409);
  }
  for (const suffix of ['photos/generate', 'photos/generation']) {
    const response = await f.http(f.base(f.room.id) + '/' + suffix, { method: 'POST', input: { consent: true, contextToken: a.body.contextToken } });
    assert.ok([404, 405].includes(response.status));
  }
  assert.equal(f.calls.length, 0);
});
test('route catalog overrides forged client scope, and changed canonical HA membership fences late model results', async t => {
  const f = await fixture(t, { pending: true }), suffix = f.base(f.room.id) + '/experience';
  const current = await f.http(suffix), reads = f.haReads();
  const started = await f.http(suffix + '/analyze', { method: 'POST', input: { requestId: randomUUID(), consent: true, contextToken: current.body.contextToken,
    catalog: { devices: [{ entity_id: 'light.synthetic_b', attributes: { friendly_name: 'Injected member' } }] }, cameraId: 'synthetic-camera-b' } });
  assert.equal(started.status, 202); assert.equal(f.calls.length, 1);
  const sent = JSON.stringify(f.calls[0]);
  for (const forbidden of ['light.synthetic_a', 'light.synthetic_b', 'Synthetic private', 'synthetic-credential', 'Injected member']) assert.equal(sent.includes(forbidden), false);
  f.setStates([]); f.release(); const ended = await f.complete(suffix);
  assert.equal(ended.job.status, 'failed'); assert.equal(ended.views.length, 0);
  assert.ok(f.haReads() > reads, 'completion must refresh HA instead of reuse the cached consent catalog');
});
test('model supplied user verification and real HA IDs never create an actionable photo anchor', async t => {
  const f = await fixture(t), suffix = f.base(f.room.id) + '/experience';
  const current = await f.http(suffix);
  await f.http(suffix + '/analyze', { method: 'POST', input: { requestId: randomUUID(), consent: true, contextToken: current.body.contextToken } });
  const ended = await f.complete(suffix), anchors = ended.views.flatMap(view => view.anchors);
  assert.equal(anchors.length, 1); assert.equal(anchors[0].entityId, 'light.synthetic_a');
  assert.equal(anchors[0].verified, false); assert.equal(anchors[0].origin, 'model');
  const foreign = await f.http(suffix + '/bind', { method: 'POST', input: { entityId: 'light.synthetic_b', photoId: ended.photos[0].id, contextToken: ended.contextToken } });
  assert.notEqual(foreign.status, 200); assert.equal((await f.http(suffix)).body.views[0].anchors[0].verified, false);
});
test('generation apply rejects new canonical layout versions without changing either room', async t => {
  const f = await fixture(t), suffix = f.base(f.room.id) + '/generation';
  const consent = await f.http(suffix), before = f.store.get();
  const started = await f.http(suffix, { method: 'POST', input: { revision: before.revision, requestId: randomUUID(), consent: true, contextToken: consent.body.contextToken } });
  assert.equal(started.status, 202); const ended = await f.complete(suffix);
  assert.deepEqual(f.store.get(), before, 'model completion must not save the layout');
  const edit = f.store.get(); edit.rooms[1].name = 'Synthetic newer room B'; f.store.save(edit, edit.revision);
  const latest = f.store.get();
  assert.equal((await f.http(suffix + '/apply', { method: 'POST', input: { jobId: ended.job.id } })).status, 409);
  assert.deepEqual(f.store.get(), latest);
});
test('corrupt existing experience records return 503 through routes without being replaced as empty', async t => {
  const f = await fixture(t), file = path.join(f.dataDir, 'home3d-data', 'room-view-' + createHash('sha256').update(f.room.id).digest('hex').slice(0, 20) + '.json');
  fs.writeFileSync(file, '{synthetic damaged record');
  assert.equal((await f.http(f.base(f.room.id) + '/experience')).status, 503);
  assert.equal((await f.http(f.base(f.room.id) + '/experience/preferences', { method: 'POST', input: { mode: '3d' } })).status, 503);
  assert.equal(fs.readFileSync(file, 'utf8'), '{synthetic damaged record'); assert.equal(f.calls.length, 0);
});
test('prepared video consent freezes image bytes even if the capture provider reuses its Buffer', async t => {
  const f = await fixture(t), suffix = f.base(f.room.id) + '/experience/video';
  const expected = Buffer.from(f.frame.jpeg), prepared = await f.http(suffix + '?prepare=1');
  assert.equal(prepared.status, 200); assert.ok(prepared.body.contextToken);
  f.frame.jpeg.fill(88);
  const start = await f.http(suffix + '/calibrate', { method: 'POST', input: { requestId: randomUUID(), consent: true, contextToken: prepared.body.contextToken } });
  assert.equal(start.status, 202); await f.complete(suffix);
  const image = f.calls[0].messages[0].content.find(item => item.type === 'image_url');
  assert.deepEqual(Buffer.from(image.image_url.url.split(',')[1], 'base64'), expected);
});
test('a prepared frame is scoped to its canonical room and camera and consumed once across request IDs', async t => {
  const f = await fixture(t), a = f.base(f.room.id) + '/experience/video', b = f.base(f.other.id) + '/experience/video';
  const prepared = await f.http(a + '?prepare=1'), token = prepared.body.contextToken;
  const wrongRoom = await f.http(b + '/calibrate', { method: 'POST', input: { consent: true, contextToken: token, requestId: randomUUID(), cameraId: 'synthetic-camera-a' } });
  assert.equal(wrongRoom.status, 409); assert.equal(f.calls.length, 0);
  const requestId = randomUUID(), input = { consent: true, contextToken: token, requestId, cameraId: 'synthetic-camera-b' };
  assert.equal((await f.http(a + '/calibrate', { method: 'POST', input })).status, 202);
  const completed = await f.complete(a); assert.equal(completed.job.cameraId, 'synthetic-camera-a');
  assert.equal((await f.http(a + '/calibrate', { method: 'POST', input })).status, 202);
  assert.equal((await f.http(a + '/calibrate', { method: 'POST', input: { ...input, requestId: randomUUID() } })).status, 409);
  assert.equal(f.calls.length, 1);
});
test('storage permission errors from each room evidence record return 503 instead of an empty writable record', async t => {
  const f = await fixture(t), read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (/room-(?:view|video|generation)-/.test(path.basename(String(file)))) throw Object.assign(Error('Synthetic read denial'), { code: 'EACCES' });
    return read(file, ...args);
  });
  for (const suffix of ['experience', 'experience/video', 'generation']) assert.equal((await f.http(f.base(f.room.id) + '/' + suffix)).status, 503);
  assert.equal(f.calls.length, 0); assert.equal(fs.readdirSync(path.join(f.dataDir, 'home3d-data')).filter(name => /^room-(?:view|video|generation)-/.test(name)).length, 0);
});
test('generation application can be retried after its job receipt write fails without applying twice', async t => {
  const f = await fixture(t), suffix = f.base(f.room.id) + '/generation';
  const consent = await f.http(suffix), before = f.store.get();
  await f.http(suffix, { method: 'POST', input: { revision: before.revision, requestId: randomUUID(), consent: true, contextToken: consent.body.contextToken } });
  const ended = await f.complete(suffix), rename = fs.renameSync;
  let fail = true, receiptWrites = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (fail && path.basename(String(to)).startsWith('room-generation-') && ++receiptWrites === 2) throw Object.assign(Error('Synthetic receipt IO failure'), { code: 'EIO' });
    return rename(from, to);
  });
  const first = await f.http(suffix + '/apply', { method: 'POST', input: { jobId: ended.job.id } });
  assert.equal(first.status, 503);
  assert.equal(receiptWrites, 2, 'fault occurs after the durable intent and layout, during the final receipt');
  assert.equal(f.store.get().revision, before.revision + 1);
  fail = false;
  const retry = await f.http(suffix + '/apply', { method: 'POST', input: { jobId: ended.job.id } });
  assert.equal(retry.status, 200);
  assert.equal(f.store.get().revision, before.revision + 1);
  assert.equal(retry.body.job.status, 'applied');
});
test('lost apply receipts survive service recreation but cannot overwrite a newer user layout', async t => {
  for (const concurrentEdit of [false, true]) {
    const f = await fixture(t), suffix = f.base(f.room.id) + '/generation', consent = await f.http(suffix), before = f.store.get();
    await f.http(suffix, { method: 'POST', input: { revision: before.revision, requestId: randomUUID(), consent: true, contextToken: consent.body.contextToken } });
    const ended = await f.complete(suffix), rename = fs.renameSync;
    let writes = 0;
    const mock = t.mock.method(fs, 'renameSync', (from, to) => {
      if (path.basename(String(to)).startsWith('room-generation-') && ++writes === 2) throw Object.assign(Error('Synthetic receipt failure'), { code: 'EIO' });
      return rename(from, to);
    });
    assert.equal((await f.http(suffix + '/apply', { method: 'POST', input: { jobId: ended.job.id } })).status, 503);
    mock.mock.restore();
    assert.equal(f.store.get().revision, before.revision + 1);
    if (concurrentEdit) { const next = f.store.get(); next.rooms[1].name = 'Synthetic subsequent edit'; f.store.save(next, next.revision); }
    const expected = f.store.get(), restarted = f.reopenGeneration(); t.after(() => restarted.stop());
    const canonicalCatalog = (await f.http('catalog')).body;
    if (concurrentEdit) assert.throws(() => restarted.apply(f.room.id, ended.job.id, canonicalCatalog), error => error.status === 409);
    else assert.equal(restarted.apply(f.room.id, ended.job.id, canonicalCatalog).job.status, 'applied');
    assert.deepEqual(f.store.get(), expected);
  }
});
test('a fresh HA event retains server-resolved placement metadata and its room lighting contribution', async () => {
  const { observeCatalog, observeDevice, displayCatalog } = await import('../home3d/state-observation.mjs');
  const { roomLighting } = await import('../home3d/lighting.mjs');
  const source = observeCatalog({ spaces: [], devices: [{ entity_id: 'light.synthetic_a', state: 'off', space: { id: 'synthetic-a', provenance: 'ha-registry' }, attributes: { brightness: 128 } }] }, { receivedAt: 1000 });
  // The actual SSE route supplies cleanDevice payloads without registry metadata.
  const event = { entity_id: 'light.synthetic_a', state: 'on', attributes: { brightness: 255 } };
  const current = displayCatalog(observeDevice(source, event, { receivedAt: 1100 }), { now: 1100 });
  assert.deepEqual(current.devices[0].space, source.devices[0].space);
  const lighting = roomLighting({ rooms: [{ id: 'synthetic-room', spaceId: 'synthetic-a' }], devices: [] }, current);
  assert.equal(lighting[0].on, true);
  assert.equal(lighting[0].lights[0].brightness, 1);
});
test('a late HA state event cannot roll back or refresh the newer observed value', async () => {
  const { observeCatalog, observeDevice, displayCatalog } = await import('../home3d/state-observation.mjs');
  const source = observeCatalog({ spaces: [], devices: [{ entity_id: 'light.synthetic_a', state: 'on', last_updated: '2026-11-08T00:00:02Z' }] }, { receivedAt: 2000 });
  const current = observeDevice(source, { entity_id: 'light.synthetic_a', state: 'off', last_updated: '2026-11-08T00:00:01Z' }, { receivedAt: 2100 });
  assert.equal(displayCatalog(current, { now: 2100 }).devices[0].state, 'on');
  assert.equal(current.devices[0].observationAt, 2000, 'late delivery is not a fresh confirmation of the current value');
});
test('video visual consent names all extra reference photos instead of describing only its current frame', async () => {
  const prompts = [], App = appPrototype({ confirm: async prompt => { prompts.push(prompt); return false; } });
  await App.getVisualConsent.call({}, { purpose: '分析当前画面', roomName: 'Synthetic space', photoCount: 4, includesFloorPlan: false, capturedAt: 1794110706000, modelLabel: 'Synthetic model' });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].message, /当前摄像头画面/);
  assert.match(prompts[0].message, /4\s*张.*参考照片/);
  assert.doesNotMatch(prompts[0].message, /和当前户型图/);
});
test('invalid unapplied furniture inputs prevent reload and keep the original layout dirty', async () => {
  const App = appPrototype({ confirm: async () => true }), before = Layout.schematic([{ id: 'synthetic-a', name: 'Synthetic room' }]);
  let reads=0;
  const messages = [], f = { pendingProperties: true, applyProperties(){this.status('Synthetic invalid pending furniture input',true);return false;}, drawing: null, layout: before, saved: structuredClone(before), undo: ['synthetic undo'], redo: [], selected: { type: 'furniture', id: 'synthetic selection' },
    api: async () => { reads++;throw Object.assign(Error('Synthetic unavailable storage'), { status: 503 }); }, render() { throw Error('failed reload must not redraw away input fields'); }, status: (...args) => messages.push(args) };
  Object.defineProperty(f, 'dirty', { get: () => Object.getOwnPropertyDescriptor(App, 'dirty').get.call(f) });
  await App.reload.call(f);
  assert.equal(reads,0);
  assert.equal(f.pendingProperties, true); assert.equal(f.dirty, true); assert.equal(f.layout, before);
  assert.deepEqual(f.undo, ['synthetic undo']); assert.equal(messages[0][1], true);
});
test('an in-flight full catalog read cannot replace a newer event or renew its observation clock', async () => {
  const observation = await import('../home3d/state-observation.mjs'), App = appPrototype({}, observation);
  let resolve;
  const incoming = new Promise(done => { resolve = done; });
  const old = { spaces: [], devices: [{ entity_id: 'light.synthetic_a', state: 'off', last_updated: '2026-11-08T00:00:01Z', space: { id: 'synthetic-a' }, attributes: { brightness: 10 } }] };
  const f = { catalogSource: observation.observeCatalog(old, { receivedAt: 1000 }), refreshing: false, edit: true,
    api: async () => incoming,
    projectCatalog() { this.catalog = observation.displayCatalog(this.catalogSource, { now: 2100 }); }, status() {} };
  const refresh = App.refresh.call(f, false);
  assert.equal(f.refreshing, true);
  f.catalogSource = observation.observeDevice(f.catalogSource, { entity_id: 'light.synthetic_a', state: 'on', last_updated: '2026-11-08T00:00:02Z', attributes: { brightness: 255 } }, { receivedAt: 2000 });
  resolve(structuredClone(old)); await refresh;
  assert.equal(f.catalog.devices[0].state, 'on'); assert.equal(f.catalog.devices[0].attributes.brightness, 255);
  assert.equal(f.catalogSource.devices[0].observationAt, 2000);
  assert.deepEqual(f.catalogSource.devices[0].space, { id: 'synthetic-a' });
  assert.equal(f.refreshing, false);
});
test('production node:url.parse and WHATWG video routes agree on ordinary reads, explicit preparation and duplicate queries', async t => {
  const f = await fixture(t), suffix = f.base(f.room.id) + '/experience/video';
  const before = f.store.get();
  for (const urlKind of ['whatwg', 'node', 'node-query-object']) {
    const ordinary = await f.http(suffix, { urlKind });
    assert.equal(ordinary.status, 200, urlKind); assert.equal(ordinary.body.contextToken, null);
    assert.ok(ordinary.body.overlayToken, 'ordinary video reads can prepare local-only point editing without cloud consent');
    const prepared = await f.http(suffix + '?prepare=1', { urlKind });
    assert.equal(prepared.status, 200, urlKind); assert.equal(typeof prepared.body.contextToken, 'string');
    for (const query of ['?prepare=0', '?prepare=true', '?prepare=', '?prepare=1&prepare=1', '?prepare=1&prepare=0', '?%70repare=1&prepare=1']) {
      assert.equal((await f.http(suffix + query, { urlKind })).status, 400, urlKind + query);
    }
  }
  const pathFallback = await f.http(suffix + '?prepare=1', { urlKind: 'node-query-object', omitRequestUrl: true });
  assert.equal(pathFallback.status, 200); assert.equal(typeof pathFallback.body.contextToken, 'string');
  assert.equal((await f.http(suffix + '?prepare=1&prepare=1', { urlKind: 'node', omitRequestUrl: true })).status, 400);
  assert.equal(f.calls.length, 0, 'parsing and preparing never authorize a model call');
  assert.deepEqual(f.store.get(), before);
});
