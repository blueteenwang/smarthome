const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Model = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-schemes-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = createHomeLayoutStore({ dataDir }); store.load();
  return { store, dataDir, layout: () => Model.schematic([{ id: 'synthetic-space', name: 'Synthetic room' }]) };
}
test('scheme capacity never silently prunes old plans and inactive deletion provides a safe way to continue', t => {
  const { store, layout } = fixture(t), original = store.listSchemes().activeId;
  for (let i = 1; i < 30; i++) store.createScheme({ name: 'Synthetic scheme ' + i, layout: layout(), revision: store.get().revision });
  const before = store.get();
  assert.throws(() => store.createScheme({ name: 'Synthetic overflow', layout: layout(), revision: before.revision }), e => e.status === 409);
  assert.deepEqual(store.get(), before);
  assert.equal(store.listSchemes().schemes.length, 30);
  store.deleteScheme(original, before.revision);
  assert.throws(() => store.getScheme(original), e => e.status === 404);
  store.createScheme({ name: 'Synthetic replacement', layout: layout(), revision: store.get().revision });
  assert.equal(store.listSchemes().schemes.length, 30);
});
test('schemes share private plan bytes, persist transforms and colors, and switching restores each complete layout', t => {
  const { store, layout, dataDir } = fixture(t);
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
  const image = store.upload(bytes), first = layout();
  first.plan = { imageId: image.id, x: 2, z: -1, width: 12, depth: 9, rotation: 17, opacity: .5 };
  first.rooms[0].decor = { kind: 'none', floor: 'walnut', items: [{ id: 'synthetic_sofa', model: 'sofa', name: 'Synthetic sofa', x: 0, z: 0, rotation: 42, scale: 1, color: '#3e778a' }] };
  const saved = store.save(first, 0), oldId = store.listSchemes().activeId;
  const second = structuredClone(saved); second.rooms[0].name = 'Synthetic alternate'; second.rooms[0].decor.items[0].rotation = 95;
  const alternate = store.createScheme({ name: 'Synthetic alternative', layout: second, revision: saved.revision });
  const files = fs.readdirSync(path.join(dataDir, 'home3d-data')).filter(name => name.startsWith('plan-'));
  assert.equal(files.length, 1);
  const fresh = createHomeLayoutStore({ dataDir }); fresh.load();
  const restored = fresh.activateScheme(oldId, fresh.get().revision);
  assert.deepEqual({ ...restored.layout, revision: saved.revision }, saved);
  const redo = fresh.activateScheme(alternate.activeId, restored.layout.revision);
  assert.equal(redo.layout.rooms[0].decor.items[0].rotation, 95);
  assert.deepEqual(fresh.image(image.id), bytes);
  assert.equal(fs.statSync(path.join(dataDir, 'home3d-data', 'schemes.json')).mode & 0o777, 0o600);
});
test('invalid names and activation options are rejected before persisted layout or scheme changes', t => {
  const { store, layout, dataDir } = fixture(t), before = store.get(), names = fs.readdirSync(path.join(dataDir, 'home3d-data'));
  for (const name of ['', ' ', '\ninvalid', 'x'.repeat(61), 5]) assert.throws(() => store.createScheme({ name, layout: layout(), revision: 0 }), e => e.status === 400);
  assert.throws(() => store.createScheme({ name: 'Synthetic invalid', layout: layout(), revision: 0, activate: 'yes' }), e => e.status === 400);
  assert.deepEqual(store.get(), before);
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'home3d-data')), names);
});
test('trusted preallocated scheme identities cannot collide or be injected through the public input object', t => {
  const { store, layout } = fixture(t), id = '33333333-3333-4333-8333-333333333333';
  const publicInput = store.createScheme({ name: 'Synthetic untrusted identity', layout: layout(), revision: 0, id });
  assert.notEqual(publicInput.activeId, id);
  const trusted = store.createScheme({ name: 'Synthetic trusted identity', layout: layout(), revision: publicInput.layout.revision }, { id });
  assert.equal(trusted.activeId, id);
  assert.throws(() => store.createScheme({ name: 'Synthetic invalid identity', layout: layout(), revision: trusted.layout.revision }, { id: '-'.repeat(36) }), e => e.status === 409);
  assert.throws(() => store.createScheme({ name: 'Synthetic duplicate', layout: layout(), revision: trusted.layout.revision }, { id }), e => e.status === 409);
  assert.equal(store.listSchemes().schemes.length, 3);
});
