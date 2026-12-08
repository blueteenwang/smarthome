const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const Model = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
const { createRoomPhotos } = require('../lib/services/room-photos');
const { createRoomGeneration } = require('../lib/services/room-generation');

async function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-scheme-generation-review-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = createHomeLayoutStore({ dataDir }); store.load();
  store.save(Model.schematic([{ id: 'synthetic-living', name: '虚构起居室' }]), 0);
  const roomId = store.get().rooms[0].id;
  const config = { ai: { model: 'synthetic-vision', baseUrl: 'https://synthetic.invalid/chat/completions', apiKey: 'synthetic-test' } };
  function services(currentStore) {
    const photos = createRoomPhotos({ dataDir, store: currentStore, normalize: async bytes => bytes });
    const service = createRoomGeneration({ dataDir, store: currentStore, photos, config,
      TokenUsage: { recordFromResponse() {} }, request: async () => new Response(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
          summary: '虚构家具建议', items: [{ kind: 'sofa', name: '虚构沙发', u: .35, v: .4, width: 1.8, depth: .75, height: .8, color: '#ccddee' }], devices: [],
        }) } }],
      }), { status: 200 }),
    });
    return { photos, service };
  }
  const { photos, service } = services(store);
  await photos.upload(roomId, Buffer.from('synthetic-room-photo'));
  const state = service.get(roomId, { devices: [] });
  const job = service.start(roomId, { revision: store.get().revision, requestId: randomUUID(), catalog: { devices: [] }, consent: true, contextToken: state.contextToken });
  for (let i = 0; i < 200; i++) {
    if (service.get(roomId).job.status === 'ready') return { dataDir, store, roomId, service, job, services };
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw Error('Synthetic fixture deadline');
}

test('photo generation forks a saved scheme and undo switches back while retaining the generated scheme', async t => {
  const f = await fixture(t), before = f.store.get(), oldId = f.store.listSchemes().activeId;
  const result = f.service.apply(f.roomId, f.job.id, { devices: [] });
  const generatedId = f.store.listSchemes().activeId;
  assert.notEqual(generatedId, oldId);
  assert.equal(f.store.listSchemes().schemes.length, 2);
  assert.deepEqual(f.store.getScheme(oldId).layout, before);
  const undone = f.service.undo(f.roomId, f.job.id);
  assert.equal(f.store.listSchemes().activeId, oldId);
  assert.deepEqual({ ...undone.layout, revision: before.revision }, before);
  assert.equal(f.store.listSchemes().schemes.length, 2);
  assert.deepEqual(f.store.getScheme(generatedId).layout, result.layout);
});

test('a lost photo-generation receipt recovers the same fork instead of creating a duplicate scheme', async t => {
  const f = await fixture(t), oldId = f.store.listSchemes().activeId, create = f.store.createScheme;
  f.store.createScheme = (...args) => { create(...args); throw Error('Synthetic lost receipt'); };
  assert.throws(() => f.service.apply(f.roomId, f.job.id, { devices: [] }), /Synthetic lost receipt/);
  assert.equal(f.store.listSchemes().schemes.length, 2);
  const generatedId = f.store.listSchemes().activeId;
  f.store.createScheme = create;
  const recovered = f.service.apply(f.roomId, f.job.id, { devices: [] });
  assert.equal(recovered.job.status, 'applied');
  assert.equal(f.store.listSchemes().activeId, generatedId);
  assert.equal(f.store.listSchemes().schemes.length, 2);
  f.service.undo(f.roomId, f.job.id);
  assert.equal(f.store.listSchemes().activeId, oldId);
});

test('photo-generation undo refuses an externally modified original scheme without overwriting either layout', async t => {
  const f = await fixture(t), oldId = f.store.listSchemes().activeId;
  f.service.apply(f.roomId, f.job.id, { devices: [] });
  const catalogFile = path.join(f.dataDir, 'home3d-data', 'schemes.json');
  const catalog = JSON.parse(fs.readFileSync(catalogFile));
  catalog.schemes.find(row => row.id === oldId).layout.name = '虚构外部修改';
  fs.writeFileSync(catalogFile, JSON.stringify(catalog));
  const reopened = createHomeLayoutStore({ dataDir: f.dataDir }); reopened.load();
  const { service } = f.services(reopened), before = reopened.get(), inactive = reopened.getScheme(oldId);
  assert.throws(() => service.undo(f.roomId, f.job.id), /原方案已修改/);
  assert.deepEqual(reopened.get(), before);
  assert.deepEqual(reopened.getScheme(oldId), inactive);
});

test('an unrelated ordinary save of identical generated geometry is not a committed generation fork', async t => {
  const f = await fixture(t), create = f.store.createScheme, oldId = f.store.listSchemes().activeId;
  f.store.createScheme = () => { throw Error('Synthetic failure before scheme commit'); };
  assert.throws(() => f.service.apply(f.roomId, f.job.id, { devices: [] }), /Synthetic failure before scheme commit/);
  f.store.createScheme = create;
  const folder = path.join(f.dataDir, 'home3d-data');
  const jobFile = fs.readdirSync(folder).find(name => name.startsWith('room-generation-') && name.endsWith('.json'));
  const pending = JSON.parse(fs.readFileSync(path.join(folder, jobFile)));
  const target = pending.applicationTarget || pending.proposal.layout;
  f.store.save(target, f.store.get().revision);
  const before = f.store.get();
  assert.equal(f.store.listSchemes().activeId, oldId);
  assert.equal(f.service.get(f.roomId).job.recoveryCommitted, false);
  assert.throws(() => f.service.apply(f.roomId, f.job.id, { devices: [] }), error => error.status === 409);
  assert.equal(f.store.listSchemes().schemes.length, 1);
  assert.deepEqual(f.store.get(), before);
});
