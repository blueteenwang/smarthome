const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const Model = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
const { createRoomPhotos } = require('../lib/services/room-photos');
const { createRoomGeneration } = require('../lib/services/room-generation');
async function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-generated-schemes-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = createHomeLayoutStore({ dataDir }); store.load();
  const initial = Model.schematic([{ id: 'synthetic-room', name: 'Synthetic room' }]); store.save(initial, 0);
  const roomId = store.get().rooms[0].id, photos = createRoomPhotos({ dataDir, store, normalize: async b => b });
  await photos.upload(roomId, Buffer.from('synthetic room image'));
  let calls = 0;
  const service = createRoomGeneration({ dataDir, store, photos, config: { ai: { model: 'synthetic', baseUrl: 'https://model.example.invalid/v1/chat/completions' } }, TokenUsage: { recordFromResponse() {} }, request: async () => {
    calls++; return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items: [{ kind: 'sofa', name: 'Synthetic generated sofa', u: .5, v: .5, width: 1, depth: .5, height: .8 }] }) } }] }));
  } });
  const catalog = { devices: [] }, before = store.get(), sourceId = store.listSchemes().activeId;
  const job = service.start(roomId, { revision: before.revision, requestId: randomUUID(), catalog, consent: true, contextToken: service.get(roomId, catalog).contextToken });
  for (let i = 0; i < 100 && service.get(roomId, catalog).job.status === 'running'; i++) await new Promise(r => setTimeout(r, 3));
  assert.equal(service.get(roomId, catalog).job.status, 'ready');
  return { store, service, roomId, catalog, before, sourceId, job, calls: () => calls };
}
test('applying photo-generated furnishing forks a scheme; undo restores old scheme and keeps generated result for later', async t => {
  const f = await fixture(t), applied = f.service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds: ['furniture-1'] });
  const generatedId = f.store.listSchemes().activeId;
  assert.notEqual(generatedId, f.sourceId);
  assert.deepEqual(f.store.getScheme(f.sourceId).layout, f.before);
  assert.equal(f.store.listSchemes().schemes.length, 2);
  assert.equal(f.service.apply(f.roomId, f.job.id, f.catalog).layout.revision, applied.layout.revision);
  const undone = f.service.undo(f.roomId, f.job.id);
  assert.equal(f.store.listSchemes().activeId, f.sourceId);
  assert.deepEqual(undone.layout.rooms, f.before.rooms);
  assert.deepEqual(f.store.getScheme(generatedId).layout, applied.layout);
  assert.equal(f.calls(), 1);
});
test('a changed active scheme cannot be overwritten by old generation undo', async t => {
  const f = await fixture(t); f.service.apply(f.roomId, f.job.id, f.catalog);
  const next = f.store.get(); next.name = 'Synthetic manual update'; f.store.save(next, next.revision);
  const saved = f.store.get(), schemes = f.store.listSchemes();
  assert.throws(() => f.service.undo(f.roomId, f.job.id), error => error.status === 409);
  assert.deepEqual(f.store.get(), saved); assert.deepEqual(f.store.listSchemes(), schemes);
});
test('an unrelated metadata edit cannot be mistaken for a completed zero-change generation fork', async t => {
  const f = await fixture(t), original = f.store.createScheme;
  f.store.createScheme = () => { throw Object.assign(Error('Synthetic precommit interruption'), { code: 'EIO' }); };
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog, { furnitureIds: [] }), e => e.status === 503);
  f.store.createScheme = original;
  f.store.renameScheme(f.sourceId, 'Synthetic unrelated rename', f.store.get().revision);
  const before = f.store.get(), info = f.service.get(f.roomId, f.catalog).job;
  assert.equal(info.recoveryCommitted, false);
  assert.throws(() => f.service.apply(f.roomId, f.job.id, f.catalog), e => e.status === 409);
  assert.deepEqual(f.store.get(), before);
  assert.equal(f.store.listSchemes().schemes.length, 1);
});
