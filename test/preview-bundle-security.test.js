const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { stagePreview, verifyPreview, ROOT_FILES, SOURCE_DIRS, PUBLIC_TREE_FILES, MANIFEST } = require('../lib/preview-bundle');

function unlock(root) {
  if (!fs.existsSync(root)) return;
  if (fs.lstatSync(root).isSymbolicLink()) return;
  if (fs.statSync(root).isDirectory()) {
    fs.chmodSync(root, 0o700);
    for (const name of fs.readdirSync(root)) unlock(path.join(root, name));
  } else fs.chmodSync(root, 0o600);
}
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'synthetic-frozen-preview-'));
  const source = path.join(root, 'source'), target = path.join(root, 'bundle'); fs.mkdirSync(source);
  for (const name of ROOT_FILES) fs.writeFileSync(path.join(source, name), '/* synthetic ' + name + ' */');
  for (const name of SOURCE_DIRS) fs.mkdirSync(path.join(source, name));
  for (const name of PUBLIC_TREE_FILES) { const file = path.join(source, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, name.endsWith('.glb') ? fs.readFileSync(path.resolve(name)) : '/* synthetic ' + name + ' */'); }
  t.after(() => { unlock(root); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, source, target, stage: () => stagePreview({ sourceDir: source, targetDir: target }) };
}

test('module and CLI imports do not perform filesystem work', () => {
  let calls = 0;
  const fakeFs = new Proxy(fs, { get(object, key) { const value = object[key]; return typeof value === 'function' ? () => { calls++; throw Error('unexpected import IO'); } : value; } });
  let exported = {};
  for (const [filename, destination] of [['lib/preview-bundle.js', exported], ['scripts/stage-preview.js', {}]]) {
    const source = fs.readFileSync(path.resolve(filename), 'utf8').replace(/^#![^\n]*\n/, '');
    const wrapped = vm.runInNewContext('(function(require,module,exports){' + source + '\n})');
    const module = { exports: destination };
    const requireLocal = name => name === 'node:fs' ? fakeFs : name === '../lib/preview-bundle' ? exported : name === './public-asset-policy' ? require('../lib/public-asset-policy') : require(name);
    wrapped(requireLocal, module, module.exports);
    if (filename.startsWith('lib/')) exported = module.exports;
  }
  assert.equal(calls, 0);
  assert.equal(typeof exported.stagePreview, 'function');
});

test('root private data is excluded, and later source edits cannot change a verified frozen bundle', t => {
  const f = fixture(t);
  for (const name of ['config.json', '.env', 'accounts.json', 'private-report.json']) fs.writeFileSync(path.join(f.source, name), 'synthetic-private');
  for (const name of ['runtime', 'snapshots', 'uploads', 'reports', '.git']) { fs.mkdirSync(path.join(f.source, name)); fs.writeFileSync(path.join(f.source, name, 'synthetic.json'), 'synthetic-private'); }
  const result = f.stage(); assert.equal(result.verified, true); assert.equal(result.releaseReadiness, 'not-release-ready'); assert.equal(result.privacyReviewed, false);
  const manifest = JSON.parse(fs.readFileSync(path.join(f.target, MANIFEST), 'utf8'));
  assert.equal(JSON.stringify(manifest).includes(f.source), false);
  assert.equal(JSON.stringify(manifest).includes('synthetic-private'), false);
  assert.ok(manifest.files.every(row => !['config.json', '.env', 'accounts.json', 'private-report.json'].includes(row.path)));
  const original = fs.readFileSync(path.join(f.target, 'server.js'), 'utf8');
  fs.writeFileSync(path.join(f.source, 'server.js'), '/* synthetic source changed */');
  assert.equal(fs.readFileSync(path.join(f.target, 'server.js'), 'utf8'), original);
  assert.equal(verifyPreview({ bundleDir: f.target }).contentHash, result.contentHash);
});

test('data-like directories nested inside a code root are not promoted to public source', t => {
  for (const name of ['reports', 'uploads', 'images', 'private-backups', 'metadata']) {
    const f = fixture(t), dir = path.join(f.source, 'lib', name); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'synthetic-record.json'), '{"syntheticPrivate":true}');
    assert.throws(f.stage, undefined, 'nested ' + name + ' must not become a shipped payload');
    assert.equal(fs.existsSync(f.target), false);
  }
});

test('unknown empty metadata directories are excluded as well as data-bearing files', t => {
  const f = fixture(t); fs.mkdirSync(path.join(f.source, 'lib', 'private-backups'));
  assert.throws(f.stage, /unapproved|directory|path/i);
  assert.equal(fs.existsSync(f.target), false);
});

test('a missing known nested public dependency prevents staging even before any manifest exists', t => {
  const f = fixture(t); fs.unlinkSync(path.join(f.source, 'lib', 'runtime-paths.js'));
  assert.throws(f.stage, /missing|required|source|ENOENT|inventory/i);
  assert.equal(fs.existsSync(f.target), false);
});

test('hash consistency never upgrades privacy or release approval', t => {
  const f = fixture(t); fs.writeFileSync(path.join(f.source, 'server.js'), '/* synthetic-private-marker: content review is still required */');
  const result = f.stage(); assert.equal(result.verified, true); assert.equal(result.privacyReviewed, false); assert.equal(result.releaseReadiness, 'not-release-ready');
  const file = path.join(f.target, MANIFEST); fs.chmodSync(file, 0o600);
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')); manifest.privacyReviewed = true; fs.writeFileSync(file, JSON.stringify(manifest));
  assert.throws(() => verifyPreview({ bundleDir: f.target }), /contract/i);
});

test('payload symlinks and a linked source ancestor cannot redirect reads', t => {
  const f = fixture(t), secret = path.join(f.root, 'synthetic-secret.js'); fs.writeFileSync(secret, 'synthetic-private');
  fs.symlinkSync(secret, path.join(f.source, 'lib', 'synthetic-link.js'));
  assert.throws(f.stage, /link/i); assert.equal(fs.existsSync(f.target), false);
  fs.unlinkSync(path.join(f.source, 'lib', 'synthetic-link.js'));
  const linked = path.join(f.root, 'linked-source'); fs.symlinkSync(f.source, linked);
  assert.throws(() => stagePreview({ sourceDir: linked, targetDir: f.target }), /link/i);
  assert.throws(() => stagePreview({ sourceDir: f.source, targetDir: path.join(f.source, 'nested-bundle') }), /outside/i);
});

test('a same-size source mutation during copying aborts without a successful or partial target', t => {
  const f = fixture(t), originalWrite = fs.writeFileSync, server = path.join(f.source, 'server.js'), old = fs.readFileSync(server), oldTime = fs.statSync(server).mtime;
  let changed = false;
  t.mock.method(fs, 'writeFileSync', function(file, ...args) {
    const result = originalWrite.call(this, file, ...args);
    if (!changed && String(file).includes('.local-preview-stage-')) { changed = true; originalWrite(server, Buffer.alloc(old.length, 65)); fs.utimesSync(server, oldTime, oldTime); }
    return result;
  });
  assert.throws(f.stage, /changed|source/i); assert.equal(changed, true); assert.equal(fs.existsSync(f.target), false);
  assert.equal(fs.readdirSync(f.root).some(name => name.startsWith('.local-preview-stage-')), false);
});

test('verification rejects extra payload and forged parent-path references without reading a private file', t => {
  const f = fixture(t); f.stage(); fs.chmodSync(f.target, 0o700);
  const extra = path.join(f.target, '.env'); fs.writeFileSync(extra, 'synthetic-private');
  assert.throws(() => verifyPreview({ bundleDir: f.target }), /extra/i); fs.unlinkSync(extra);
  const file = path.join(f.target, MANIFEST); fs.chmodSync(file, 0o600);
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')); manifest.files[0].path = '../synthetic-secret.json';
  fs.writeFileSync(path.join(f.root, 'synthetic-secret.json'), 'synthetic-private'); fs.writeFileSync(file, JSON.stringify(manifest));
  let escapedRead = false; const originalOpen = fs.openSync;
  t.mock.method(fs, 'openSync', function(file, ...args) { if (path.resolve(String(file)) === path.join(f.root, 'synthetic-secret.json')) escapedRead = true; return originalOpen.call(this, file, ...args); });
  assert.throws(() => verifyPreview({ bundleDir: f.target }), /match|contract/i); assert.equal(escapedRead, false);
});

test('verification cannot claim success if a previously hashed file changes during its final reads', t => {
  const f = fixture(t); f.stage();
  const read = fs.readFileSync, server = path.join(f.target, 'server.js'); let changed = false;
  t.mock.method(fs, 'readFileSync', function(file, ...args) {
    const value = read.call(this, file, ...args);
    if (!changed && Buffer.isBuffer(value) && value.toString() === '/* synthetic workspace.css */') {
      changed = true; fs.chmodSync(server, 0o600); fs.writeFileSync(server, '/* synthetic mutation during verification */');
    }
    return value;
  });
  assert.throws(() => verifyPreview({ bundleDir: f.target }), /changed|match/i); assert.equal(changed, true);
});

test('a target created during copying is preserved and rejected before publication', t => {
  const f = fixture(t), write = fs.writeFileSync; let injected = false, expectedInode;
  t.mock.method(fs, 'writeFileSync', function(file, ...args) {
    const result = write.call(this, file, ...args);
    if (!injected && String(file).includes('.local-preview-stage-')) { fs.mkdirSync(f.target); injected = true; expectedInode = fs.statSync(f.target).ino; }
    return result;
  });
  assert.throws(f.stage); assert.equal(injected, true); assert.equal(fs.statSync(f.target).ino, expectedInode); assert.deepEqual(fs.readdirSync(f.target), []);
});

 test('reviewed reference asset bytes cannot be replaced with other model or private binary', t => {
  const f=fixture(t); fs.writeFileSync(path.join(f.source,'vendor/models/reference-sofa.glb'),Buffer.from([0x67,0x6c,0x54,0x46,0,0,0,0]));
  assert.throws(()=>f.stage(),/Reference asset provenance mismatch/);
 });
