const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Model = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-scheme-review-'));
  const folder = path.join(dir, 'home3d-data');
  fs.mkdirSync(folder);
  const source = { ...Model.empty(), revision: 7, name: '虚构原布局', rooms: [{
    id: 'synthetic-room', name: '虚构起居室', spaceId: null,
    x: 0, z: 0, height: 2.7, rotation: 13.5, color: '#456789',
    points: [{ x: -3, z: -2 }, { x: 3, z: -2 }, { x: 3, z: 2 }, { x: -3, z: 2 }], openings: [],
  }] };
  const original = JSON.stringify(source, null, 3) + '\n';
  const head = path.join(folder, 'layout.json');
  fs.writeFileSync(head, original, { mode: 0o600 });
  const store = createHomeLayoutStore({ dataDir: dir });
  store.load();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reopen = () => { const next = createHomeLayoutStore({ dataDir: dir }); next.load(); return next; };
  const alternate = () => { const next = store.get(); next.rooms[0].name = '虚构新起居室'; next.rooms[0].rotation = -24; return next; };
  return { dir, folder, head, store, original, reopen, alternate };
}

test('scheme previews and returned metadata cannot mutate active or inactive saved layouts', t => {
  const f = fixture(t), oldId = f.store.listSchemes().activeId;
  const saved = f.store.createScheme({ name: '虚构新版', layout: f.alternate(), revision: 7 });
  const preview = f.store.getScheme(oldId);
  preview.layout.rooms[0].name = 'client mutation'; preview.scheme.name = 'client metadata mutation';
  const listing = f.store.listSchemes(); listing.schemes[0].name = 'listing mutation';
  saved.layout.rooms[0].rotation = 99;
  assert.equal(f.store.getScheme(oldId).layout.rooms[0].name, '虚构起居室');
  assert.equal(f.store.listSchemes().schemes[0].name, '原有布局');
  assert.equal(f.store.get().rooms[0].rotation, -24);
  assert.deepEqual(f.reopen().get(), f.store.get());
  assert.equal(fs.readFileSync(path.join(f.folder, 'layout-before-schemes.json'), 'utf8'), f.original);
});

test('inactive save-as preserves old content and every mutation rejects the old active revision', t => {
  const f = fixture(t), old = f.store.get(), oldId = f.store.listSchemes().activeId;
  const created = f.store.createScheme({ name: '虚构备选', layout: f.alternate(), revision: 7, activate: false });
  assert.equal(created.activeId, oldId);
  assert.deepEqual({ ...f.store.get(), revision: 7 }, old);
  const beforeHead = fs.readFileSync(f.head), beforeCatalog = fs.readFileSync(path.join(f.folder, 'schemes.json'));
  for (const mutate of [
    () => f.store.save(f.alternate(), 7),
    () => f.store.createScheme({ name: '虚构过期', layout: f.alternate(), revision: 7 }),
    () => f.store.activateScheme(created.scheme.id, 7),
    () => f.store.renameScheme(oldId, '虚构过期重命名', 7),
  ]) assert.throws(mutate, error => error.status === 409);
  assert.deepEqual(fs.readFileSync(f.head), beforeHead);
  assert.deepEqual(fs.readFileSync(path.join(f.folder, 'schemes.json')), beforeCatalog);
  const activated = f.store.activateScheme(created.scheme.id, 8);
  assert.equal(activated.layout.revision, 9);
  const restored = f.store.activateScheme(oldId, 9);
  assert.equal(restored.layout.revision, 10);
  assert.deepEqual({ ...restored.layout, revision: 7 }, old);
});

test('a crash after head replacement recovers both schemes without discarding the original', t => {
  const f = fixture(t), oldId = f.store.listSchemes().activeId;
  const originalRename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (to === path.join(f.folder, 'schemes.json')) throw Object.assign(Error('Synthetic storage failure'), { code: 'EIO' });
      return originalRename(from, to);
    };
    assert.throws(() => f.store.createScheme({ name: '虚构中断方案', layout: f.alternate(), revision: 7 }), error => error.status === 503);
    assert.throws(() => f.store.get(), /备份恢复/);
  } finally { fs.renameSync = originalRename; }
  assert.ok(fs.existsSync(path.join(f.folder, 'scheme-transaction.json')));
  const restored = f.reopen();
  assert.equal(restored.get().revision, 8);
  assert.equal(restored.get().rooms[0].name, '虚构新起居室');
  assert.equal(restored.listSchemes().schemes.length, 2);
  assert.equal(restored.getScheme(oldId).layout.rooms[0].name, '虚构起居室');
  assert.equal(fs.existsSync(path.join(f.folder, 'scheme-transaction.json')), false);
});

test('recovery refuses divergent files and preserves the journal and exact originals for offline repair', t => {
  const f = fixture(t), originalRename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (to === f.head) throw Object.assign(Error('Synthetic head failure'), { code: 'EIO' });
      return originalRename(from, to);
    };
    assert.throws(() => f.store.createScheme({ name: '虚构待恢复', layout: f.alternate(), revision: 7 }), error => error.status === 503);
  } finally { fs.renameSync = originalRename; }
  const divergent = { ...Model.empty(), revision: 55, name: '虚构外部修改' };
  fs.writeFileSync(f.head, JSON.stringify(divergent));
  const before = fs.readFileSync(f.head), restarted = f.reopen();
  assert.throws(() => restarted.get(), /备份恢复/);
  assert.deepEqual(fs.readFileSync(f.head), before);
  assert.ok(fs.existsSync(path.join(f.folder, 'scheme-transaction.json')));
  assert.equal(fs.readFileSync(path.join(f.folder, 'layout-before-schemes.json'), 'utf8'), f.original);
});

test('corrupt scheme storage is never silently reset or replaced by a read', t => {
  const f = fixture(t);
  f.store.createScheme({ name: '虚构方案', layout: f.alternate(), revision: 7 });
  const catalog = path.join(f.folder, 'schemes.json');
  fs.writeFileSync(catalog, '{synthetic corruption');
  const before = fs.readFileSync(f.head), restarted = f.reopen();
  assert.throws(() => restarted.listSchemes(), /备份恢复/);
  assert.throws(() => restarted.createScheme({ name: '虚构恢复', layout: f.alternate(), revision: 8 }), /备份恢复/);
  assert.deepEqual(fs.readFileSync(f.head), before);
  assert.equal(fs.readFileSync(catalog, 'utf8'), '{synthetic corruption');
});

test('invalid identifiers and missing floorplans cannot mutate saved scheme state', t => {
  const f = fixture(t), before = fs.readFileSync(f.head), bad = f.alternate();
  bad.plan = { imageId: '22222222-2222-4222-8222-222222222222', x: 0, z: 0, width: 12, depth: 9, rotation: 0, opacity: .6 };
  assert.throws(() => f.store.createScheme({ name: '虚构丢失底图', layout: bad, revision: 7 }), /不存在/);
  for (const id of ['../../config.json', '', '__proto__', null]) {
    assert.throws(() => f.store.getScheme(id));
    assert.throws(() => f.store.activateScheme(id, 7));
  }
  assert.deepEqual(fs.readFileSync(f.head), before);
  assert.equal(fs.existsSync(path.join(f.folder, 'schemes.json')), false);
});

test('deleting an inactive scheme leaves the active geometry and floorplan assets intact', t => {
  const f = fixture(t), oldId = f.store.listSchemes().activeId;
  const next = f.store.createScheme({ name: '虚构新版', layout: f.alternate(), revision: 7 });
  const active = f.store.get(), before = fs.readFileSync(f.head);
  assert.throws(() => f.store.deleteScheme(next.activeId, 8), error => error.status === 409);
  assert.deepEqual(fs.readFileSync(f.head), before);
  f.store.deleteScheme(oldId, 8);
  assert.equal(f.store.listSchemes().schemes.length, 1);
  assert.deepEqual({ ...f.store.get(), revision: 8 }, active);
  assert.throws(() => f.store.getScheme(oldId), error => error.status === 404);
  assert.equal(f.reopen().listSchemes().activeId, next.activeId);
  assert.equal(fs.readFileSync(path.join(f.folder, 'layout-before-schemes.json'), 'utf8'), f.original);
});
