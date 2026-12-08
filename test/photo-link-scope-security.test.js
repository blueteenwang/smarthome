const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const Layout = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
const { createRoomPhotos } = require('../lib/services/room-photos');
const { createRoomExperience } = require('../lib/services/room-experience');
const { createRoomGeneration } = require('../lib/services/room-generation');
const entities = ['climate.synthetic_scope_a', 'light.synthetic_scope_b'];
async function until(read) { for (let i = 0; i < 200; i++) { const value = read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 2)); } throw Error('Synthetic scope deadline'); }
async function fixture(t, { bind = true, delayed = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-photo-scope-')), services = [], calls = []; let release, secondView = false;
  t.after(() => { services.forEach(service => service.stop()); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const store = createHomeLayoutStore({ dataDir }); store.load(); const layout = Layout.schematic([{ id: 'synthetic-space', name: 'Synthetic scope room' }, { id: 'synthetic-other', name: 'Synthetic other room' }]), roomId = layout.rooms[0].id;
  const furniture = (name, x) => ({ kind: 'vent', name, x, z: .4, y: 1, width: .4, depth: .1, height: .4, rotation: 0, color: '#abcdef' });
  layout.rooms[0].decor = { kind: 'none', floor: 'walnut', wallColor: '#334455', reconstruction: { items: [furniture('Synthetic original A', -.5), furniture('Synthetic original B', .5)] } };
  layout.devices = [{ entityId: entities[0], roomId, x: -.5, z: .4, y: 1.3, rotation: 20, appearance: { model: 'climate', color: '#334455' } }]; store.save(layout, 0);
  const photos = createRoomPhotos({ dataDir, store, normalize: async bytes => bytes }); await photos.upload(roomId, Buffer.from('synthetic-scope-photo-one')); await photos.upload(roomId, Buffer.from('synthetic-scope-photo-two')); const images = photos.list(roomId);
  const config = { homeAssistant: { url: 'https://ha.example.invalid', token: 'synthetic-private-token' }, ai: { baseUrl: 'https://model.example.invalid/chat', model: 'synthetic-model' } }, catalog = { devices: entities.map(entity_id => ({ entity_id, attributes: { friendly_name: 'Synthetic private device' }, space: { registryId: 'synthetic-space', provenance: 'user-binding' } })) };
  const experience = createRoomExperience({ dataDir, store, photos, config, TokenUsage: { recordFromResponse() {} }, request: async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ views: [{ photoId: 'photo-1', quality: { usable: true }, anchors: [{ objectId: 'object-1', entityId: 'device-1', x: .3, y: .4, confidence: .9, visible: true }, { objectId: null, entityId: 'device-2', x: .7, y: .6, confidence: .9, visible: true }] }, { photoId: 'photo-2', quality: { usable: true }, anchors: secondView ? [{ objectId: 'object-1', entityId: 'device-1', x: .8, y: .2, confidence: .9, visible: true }] : [] }] }) } }] })) }); services.push(experience);
  experience.start(roomId, { requestId: randomUUID(), catalog, consent: true, contextToken: experience.get(roomId, catalog).contextToken }); await until(() => experience.get(roomId, catalog).job.status === 'ready');
  const state = () => experience.get(roomId, catalog);
  if (bind) { experience.bind(roomId, { photoId: images[0].id, objectId: state().objects[0].id, entityId: entities[0], contextToken: state().contextToken }, catalog); experience.bind(roomId, { photoId: images[0].id, entityId: entities[1], contextToken: state().contextToken }, catalog); }
  const generation = createRoomGeneration({ dataDir, store, photos, config, TokenUsage: { recordFromResponse() {} }, request: async (endpoint, options) => { calls.push(JSON.parse(options.body)); if (delayed) await new Promise(resolve => { release = resolve; }); return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items: [], devices: [] }) } }] })); } }); services.push(generation);
  const file = path.join(dataDir, 'home3d-data', 'room-view-' + createHash('sha256').update(roomId).digest('hex').slice(0, 20) + '.json');
  function start(extra = {}) { return generation.start(roomId, { requestId: randomUUID(), revision: store.get().revision, consent: true, contextToken: generation.get(roomId, catalog).contextToken, catalog, ...extra }); }
  async function ready() { return until(() => { const job = generation.get(roomId, catalog).job; return ['ready', 'failed'].includes(job?.status) && job; }); }
  function change(edit) { const next = store.get(); edit(next); store.save(next, next.revision); }
  function marker(entityId = entities[0], photoId = images[1].id) { const current = state(); return experience.anchor(roomId, { entityId, photoId, x: .2, y: .8, contextToken: current.contextToken, markerRevision: current.markerRevision }, catalog); }
  const count = () => generation.get(roomId, catalog).confirmedPhotoLinkCount;
  return { dataDir, store, roomId, photos, images, config, catalog, experience, generation, state, start, ready, change, marker, count, file, calls, async addModelView() { secondView = true; const job = experience.start(roomId, { requestId: randomUUID(), catalog, consent: true, contextToken: state().contextToken }); await until(() => state().job?.id === job.id && state().job.status === 'ready'); }, release: () => release(), record: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('explicit photo confirmations become independent 2D manual evidence and survive decor, 3D movement and observed index reordering', async t => {
  const f = await fixture(t); assert.equal(f.count(), 2); const record = f.record(); assert.equal(record.manualAnchors.length, 2);
  for (const row of record.manualAnchors) { assert.equal(Object.hasOwn(row, 'objectId'), false); assert.ok(Object.hasOwn(row, 'photoScope')); }
  const before = record.manualAnchors.map(({ photoId, entityId, x, y }) => ({ photoId, entityId, x, y }));
  f.change(layout => { layout.rooms[0].decor.floor = 'tile'; layout.rooms[0].decor.wallColor = '#abcdef'; layout.rooms[0].decor.reconstruction.items.reverse(); layout.rooms[0].x += 1; layout.devices[0].x += .1; });
  assert.equal(f.count(), 2); const anchors = f.state().views.flatMap(view => view.anchors.filter(anchor => anchor.manual).map(anchor => ({ photoId: view.photoId, entityId: anchor.entityId, x: anchor.x, y: anchor.y })));
  assert.deepEqual(anchors.sort((a,b) => a.entityId.localeCompare(b.entityId)), before.sort((a,b) => a.entityId.localeCompare(b.entityId)));
  assert.ok(f.state().views.flatMap(view => view.anchors).filter(anchor => anchor.manual).every(anchor => anchor.objectId === null));
});

test('saving an actual generation does not consume stable photo identity or upgrade manual 3D position and device authority', async t => {
  const f = await fixture(t), before = f.store.get(), job = f.start(); assert.equal((await f.ready()).status, 'ready');
  const result = f.generation.apply(f.roomId, job.id, f.catalog, { deviceIds: [], furnitureIds: [] }); assert.equal(f.count(), 2); assert.deepEqual(result.layout.devices, before.devices); assert.deepEqual(result.layout.hiddenDevices, before.hiddenDevices);
  const text = JSON.stringify(f.calls); for (const forbidden of [...entities, 'synthetic-private-token', 'ha.example.invalid', 'photo-link-v1:', f.images[0].id]) assert.equal(text.includes(forbidden), false, forbidden);
  assert.equal(fs.existsSync(path.join(f.dataDir, 'automation-store.sqlite')), false);
});

test('a manual mark survives harmless renames, model changes and a new unrelated photo without inheriting an observed object index', async t => {
  const f = await fixture(t); f.marker(); assert.equal(f.count(), 3); f.change(layout => { layout.name = 'Synthetic renamed plan'; layout.rooms[0].name = 'Synthetic renamed room'; layout.rooms[0].decor.reconstruction.items = []; });
  f.catalog.devices[0].attributes.friendly_name = 'Synthetic changed label'; f.config.ai.model = 'synthetic-other-model'; await f.photos.upload(f.roomId, Buffer.from('synthetic-third-view'));
  assert.equal(f.count(), 3); assert.equal(f.state().views.find(view => view.photoId === f.images[1].id).anchors.find(anchor => anchor.entityId === entities[0]).manual, true);
});

test('room reassignment, a foreign current device despite an old placement, and a different HA source all invalidate stable photo identity', async t => {
  for (const scenario of ['room', 'foreign', 'source']) {
    const f = await fixture(t);
    if (scenario === 'room') f.change(layout => { layout.rooms[0].spaceId = 'synthetic-reassigned'; });
    if (scenario === 'foreign') f.catalog.devices.forEach(device => { device.space.registryId = 'synthetic-other'; });
    if (scenario === 'source') f.config.homeAssistant.url = 'https://other-ha.example.invalid';
    assert.equal(f.count(), 0, scenario); assert.equal(f.state().views.flatMap(view => view.anchors).filter(anchor => anchor.manual).length, 0, scenario);
  }
});

test('remove immediately hides a stable mark, while explicit restore of the same unmodified material can restore it without any new model call', async t => {
  const f = await fixture(t); f.marker(); const calls = f.calls.length; f.photos.remove(f.roomId, f.images[1].id); assert.equal(f.count(), 2);
  f.photos.restore(f.roomId, f.images[1].id); assert.equal(f.count(), 3); assert.equal(f.calls.length, calls);
  const current = f.state(); f.experience.anchor(f.roomId, { photoId: f.images[1].id, entityId: entities[0], remove: true, markerRevision: current.markerRevision }, f.catalog); assert.equal(f.count(), 2);
  f.photos.remove(f.roomId, f.images[1].id); f.photos.restore(f.roomId, f.images[1].id); assert.equal(f.count(), 2, 'per-photo tombstone remains authoritative across restore');
});

test('the same photo ID with changed metadata stamp is not silently treated as the original material', async t => {
  const f = await fixture(t), index = path.join(f.dataDir, 'home3d-data', 'room-photos', 'index.json'), rows = JSON.parse(fs.readFileSync(index, 'utf8')); rows.find(row => row.id === f.images[0].id).createdAt += 1; fs.writeFileSync(index, JSON.stringify(rows)); assert.equal(f.count(), 0);
});

test('legacy full-context markers are never silently promoted to the new scope or retained after their original context changes', async t => {
  const f = await fixture(t, { bind: false }); f.marker(); const record = f.record(); for (const anchor of record.manualAnchors) delete anchor.photoScope; fs.writeFileSync(f.file, JSON.stringify(record)); const bytes = fs.readFileSync(f.file, 'utf8');
  assert.equal(f.count(), 1); f.state(); assert.equal(fs.readFileSync(f.file, 'utf8'), bytes);
  f.change(layout => { layout.rooms[0].decor.floor = 'tile'; }); assert.equal(f.count(), 0); assert.equal(fs.readFileSync(f.file, 'utf8'), bytes);
});

test('an existing but malformed or mismatched scope never falls back to the matching legacy full-context stamp', async t => {
  for (const scope of [null, {}, '', 'photo-link-v99:' + 'a'.repeat(64), 'photo-link-v1:' + 'b'.repeat(64)]) {
    const f = await fixture(t, { bind: false }); f.marker(); const record = f.record(); record.manualAnchors[0].photoScope = scope; fs.writeFileSync(f.file, JSON.stringify(record)); assert.equal(f.count(), 0); assert.equal(f.state().views.flatMap(view => view.anchors).filter(anchor => anchor.manual).length, 0);
  }
});

test('raw model assertions cannot acquire a stable photo scope just by setting verified and origin fields', async t => {
  const f = await fixture(t, { bind: false }), record = f.record(); for (const view of record.analysis.views) for (const anchor of view.anchors) { anchor.origin = 'user'; anchor.verified = true; anchor.photoScope = 'photo-link-v1:' + 'a'.repeat(64); } fs.writeFileSync(f.file, JSON.stringify(record));
  assert.equal(f.count(), 0); assert.equal(f.record().manualAnchors, undefined);
});

test('stable link reuse never weakens the full generation layout context compare-and-swap', async t => {
  const f = await fixture(t), oldToken = f.generation.get(f.roomId, f.catalog).contextToken; f.change(layout => { layout.rooms[0].decor.floor = 'tile'; }); assert.equal(f.count(), 2);
  assert.throws(() => f.start({ contextToken: oldToken }), error => error.status === 409); assert.equal(f.calls.length, 0);
  const job = f.start(); await f.ready(); f.change(layout => { layout.devices[0].z += .1; }); assert.equal(f.count(), 2); const current = f.store.get(); assert.throws(() => f.generation.apply(f.roomId, job.id, f.catalog), error => error.status === 409); assert.deepEqual(f.store.get(), current);
  const g = await fixture(t, { delayed: true }); g.start(); await until(() => g.calls.length); g.change(layout => { layout.rooms[0].decor.floor = 'tile'; }); assert.equal(g.count(), 2); g.release(); assert.equal((await g.ready()).status, 'failed');
});

test('an explicit confirmation of an empty different view cannot authorize the older object anchor in another photo', async t => {
  const f = await fixture(t, { bind: false }), state = f.state();
  try { f.experience.bind(f.roomId, { photoId: f.images[1].id, objectId: state.objects[0].id, entityId: entities[0], contextToken: state.contextToken }, f.catalog); } catch (error) { assert.ok(error.status === 400 || error.status === 409 || /照片|关联|定位/.test(error.message)); }
  assert.equal(f.count(), 0); assert.equal((f.record().manualAnchors || []).length, 0);
});

test('a newly explicit foreign mark cannot regain confirmed reuse by falling back from an unavailable stable scope to legacy context', async t => {
  const f = await fixture(t, { bind: false }); f.catalog.devices[0].space.registryId = 'synthetic-other';
  try { f.marker(); } catch (error) { assert.ok(error.status === 400 || error.status === 409 || /空间|设备|关联/.test(error.message)); }
  assert.equal(f.count(), 0);
});

test('hiding an unplaced entity suppresses its stable confirmation without invalidating the separate still-visible link', async t => {
  const f = await fixture(t); f.change(layout => { layout.hiddenDevices.push(entities[1]); }); assert.equal(f.count(), 1);
});

test('invalidating a scoped user bind cannot revive the same pair through its retained legacy binding or confirmation', async t => {
  const f = await fixture(t), record = f.record(); assert.ok(Object.keys(record.bindings || {}).length); assert.ok(Object.keys(record.confirmations || {}).length);
  for (const anchor of record.manualAnchors) anchor.photoScope = null; fs.writeFileSync(f.file, JSON.stringify(record));
  assert.equal(f.count(), 0); assert.equal(f.state().views.flatMap(view => view.anchors).filter(anchor => anchor.verified && anchor.origin === 'user').length, 0);
});

test('a changed optional registered device identity invalidates only that pair instead of reusing its old contextual confirmation', async t => {
  const f = await fixture(t); f.catalog.devices[0].unique_id = 'synthetic-new-registration'; assert.equal(f.count(), 1);
  assert.equal(f.state().views.flatMap(view => view.anchors).filter(anchor => anchor.verified && anchor.entityId === entities[0]).length, 0);
});

test('unavailable or name-inferred current ownership cannot reuse a placed device confirmation while an unrelated valid pair stays usable', async t => {
  for (const scenario of ['unavailable', 'name-inference']) {
    const f = await fixture(t);
    if (scenario === 'unavailable') f.catalog.devices[0].space.sourceArea = { id: 'synthetic-area', available: false }; else f.catalog.devices[0].space.provenance = 'name-inference';
    assert.equal(f.count(), 1); assert.equal(f.state().views.flatMap(view => view.anchors).filter(anchor => anchor.verified && anchor.entityId === entities[0]).length, 0);
  }
});

test('an explicit offline mark remains compatible as full-context evidence but is never mislabeled stable or auto-migrated', async t => {
  const f = await fixture(t, { bind: false }); delete f.config.homeAssistant.url; f.marker(); const record = f.record(), anchor = record.manualAnchors.find(row => row.photoId === f.images[1].id && row.entityId === entities[0]);
  assert.ok(anchor); assert.equal(Object.hasOwn(anchor, 'photoScope'), false); assert.equal(f.count(), 1); f.change(layout => { layout.rooms[0].decor.floor = 'tile'; }); assert.equal(f.count(), 0); assert.equal(Object.hasOwn(f.record().manualAnchors[0], 'photoScope'), false);
});

test('a later model alignment cannot expand an earlier concrete photo confirmation to a different unconfirmed view', async t => {
  const f = await fixture(t); assert.equal(f.count(), 2); await f.addModelView();
  assert.equal(f.count(), 2); const later = f.state().views.find(view => view.photoId === f.images[1].id).anchors;
  assert.ok(later.every(anchor => anchor.verified !== true && anchor.origin === 'model')); assert.equal(f.record().manualAnchors.some(anchor => anchor.photoId === f.images[1].id), false);
});
