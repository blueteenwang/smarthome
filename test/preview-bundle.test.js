const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { stagePreview, verifyPreview, ROOT_FILES, SOURCE_DIRS, PUBLIC_TREE_FILES, MANIFEST } = require('../lib/preview-bundle');
function unlock(dir) {
  if (!fs.existsSync(dir)) return;
  fs.chmodSync(dir, 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) unlock(path.join(dir, entry.name));
    else if (!entry.isSymbolicLink()) fs.chmodSync(path.join(dir, entry.name), 0o600);
  }
}
function fixture(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'synthetic-preview-')), source = path.join(base, 'source'), target = path.join(base, 'preview');
  fs.mkdirSync(source);
  for (const file of ROOT_FILES) fs.writeFileSync(path.join(source, file), file === 'package.json' ? '{"name":"synthetic-preview"}' : 'Synthetic public text\n');
  for (const dir of SOURCE_DIRS) fs.mkdirSync(path.join(source, dir));
  for (const file of PUBLIC_TREE_FILES) { fs.mkdirSync(path.dirname(path.join(source, file)), {recursive:true});fs.writeFileSync(path.join(source, file), file.endsWith('.glb') ? fs.readFileSync(path.resolve(file)) : 'Synthetic public text\n'); }
  // These private paths are never inventoried, opened, or included.
  fs.writeFileSync(path.join(source, 'config.json'), '{"private":"synthetic-do-not-copy"}');
  fs.mkdirSync(path.join(source, 'runtime'));fs.writeFileSync(path.join(source, 'runtime/private.json'), 'synthetic-private');
  t.after(() => { unlock(base); fs.rmSync(base, { recursive: true, force: true }); });
  return { base, source, target, stage: () => stagePreview({ sourceDir: source, targetDir: target }) };
}
test('explicit source staging freezes public text, excludes private roots, creates readonly code and verifies without source', t => {
  const f = fixture(t), result = f.stage(), manifest = JSON.parse(fs.readFileSync(path.join(f.target, MANIFEST)));
  assert.equal(result.verified, true);assert.equal(result.purpose, 'local-preview');assert.equal(result.releaseReadiness, 'not-release-ready');assert.equal(result.privacyReviewed, false);
  assert.equal(manifest.files.length, ROOT_FILES.length + PUBLIC_TREE_FILES.length);assert.equal(manifest.entry, 'server.js');assert.equal(manifest.nodeVersion, process.version);
  assert.equal(JSON.stringify(manifest).includes(f.base), false);assert.equal(JSON.stringify(manifest).includes('synthetic-private'), false);
  assert.equal(fs.existsSync(path.join(f.target, 'runtime')), false);assert.equal(fs.existsSync(path.join(f.target, 'config.json')), false);
  assert.equal(fs.statSync(path.join(f.target, 'server.js')).mode & 0o222, 0);assert.equal(fs.statSync(f.target).mode & 0o222, 0);
  fs.writeFileSync(path.join(f.source, 'server.js'), 'Changed mutable source');fs.rmSync(f.source, { recursive: true });
  assert.equal(verifyPreview({ bundleDir: f.target }).contentHash, result.contentHash);assert.equal(fs.readFileSync(path.join(f.target, 'server.js'), 'utf8'), 'Synthetic public text\n');
});
test('targets must be new, outside source, and without linked ancestors', t => {
  const f = fixture(t);fs.mkdirSync(f.target);assert.throws(f.stage, /Existing/);assert.deepEqual(fs.readdirSync(f.target), []);
  assert.throws(() => stagePreview({ sourceDir: f.source, targetDir: path.join(f.source, 'nested') }), /outside/);
  fs.symlinkSync(f.source, path.join(f.base, 'linked'));assert.throws(() => stagePreview({ sourceDir: path.join(f.base, 'linked'), targetDir: path.join(f.base, 'other') }), /links/);
  assert.throws(() => stagePreview({ sourceDir: f.source, targetDir: path.join(f.base, 'linked/new') }), /links/);
});
for (const [name, setup] of [
  ['linked file', f => { fs.unlinkSync(path.join(f.source, 'lib/preview-bundle.js'));fs.symlinkSync(path.join(f.source, 'config.json'), path.join(f.source, 'lib/preview-bundle.js')); }],
  ['linked directory', f => fs.symlinkSync(path.join(f.source, 'runtime'), path.join(f.source, 'lib/linked'))],
  ['binary', f => fs.writeFileSync(path.join(f.source, 'lib/binary.js'), Buffer.from([0, 255]))],
  ['invalid UTF8', f => fs.writeFileSync(path.join(f.source, 'lib/binary.js'), Buffer.from([255]))],
  ['unknown extension', f => fs.writeFileSync(path.join(f.source, 'home3d/household.jpg'), 'Synthetic')],
  ['private subdirectory', f => fs.mkdirSync(path.join(f.source, 'scripts/runtime'))],
  ['private configuration', f => fs.writeFileSync(path.join(f.source, 'lib/config.json'), '{}')],
  ['hidden file', f => fs.writeFileSync(path.join(f.source, 'lib/.env'), 'Synthetic')],
]) test(`unapproved source ${name} fails closed without publishing a target`, t => {
  const f = fixture(t);setup(f);assert.throws(f.stage);assert.equal(fs.existsSync(f.target), false);assert.deepEqual(fs.readdirSync(f.base).sort(), ['source']);
});
test('same-size source replacement during copying fails closed and removes incomplete staging', t => {
  const f = fixture(t), original = fs.writeFileSync;let changed = false;
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    const value = original(file, ...args);
    if (!changed && String(file).includes('.local-preview-stage-')) { changed = true;original(path.join(f.source, 'server.js'), 'Synthetic public swap\n'); }
    return value;
  });
  assert.throws(f.stage, /Source changed/);assert.equal(changed, true);assert.equal(fs.existsSync(f.target), false);assert.deepEqual(fs.readdirSync(f.base).sort(), ['source']);
});
test('new source files during copying and failed copies cannot produce a partial target', t => {
  const f = fixture(t), original = fs.writeFileSync;let changed = false;
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    const value = original(file, ...args);
    if (!changed && String(file).includes('.local-preview-stage-')) { changed = true;original(path.join(f.source, 'lib/added.js'), 'Synthetic newly added source'); }
    return value;
  });
  assert.throws(f.stage, /Source changed|Unapproved/);assert.equal(fs.existsSync(f.target), false);assert.deepEqual(fs.readdirSync(f.base).sort(), ['source']);
});
for (const change of ['bytes', 'extra', 'empty-directory', 'missing', 'symlink', 'traversal-manifest']) test(`verify rejects ${change} in a completed snapshot`, t => {
  const f = fixture(t);f.stage();unlock(f.target);
  const file = path.join(f.target, 'lib/preview-bundle.js');
  if (change === 'bytes') fs.writeFileSync(file, 'Synthetic changed text');
  if (change === 'extra') fs.writeFileSync(path.join(f.target, 'lib/extra.js'), 'Synthetic extra');
  if (change === 'empty-directory') fs.mkdirSync(path.join(f.target, 'lib/extra'));
  if (change === 'missing') fs.unlinkSync(file);
  if (change === 'symlink') { fs.unlinkSync(file);fs.symlinkSync(path.join(f.source, 'lib/preview-bundle.js'), file); }
  if (change === 'traversal-manifest') { const manifest = JSON.parse(fs.readFileSync(path.join(f.target, MANIFEST)));manifest.files[0].path = '../private';fs.writeFileSync(path.join(f.target, MANIFEST), JSON.stringify(manifest)); }
  assert.throws(() => verifyPreview({ bundleDir: f.target }));
});
test('CLI has explicit modes, no default staging and bounded non-secret failure messages', t => {
  const f = fixture(t), cli = path.join(__dirname, '../scripts/stage-preview.js');
  const missing = spawnSync(process.execPath, [cli], { encoding: 'utf8' });assert.equal(missing.status, 1);assert.equal(fs.existsSync(f.target), false);
  const staged = spawnSync(process.execPath, [cli, 'stage', '--source-dir', f.source, '--target-dir', f.target], { encoding: 'utf8' });assert.equal(staged.status, 0, staged.stderr);assert.equal(JSON.parse(staged.stdout).verified, true);assert.equal(staged.stdout.includes(f.base), false);
  const verified = spawnSync(process.execPath, [cli, 'verify', '--bundle-dir', f.target], { encoding: 'utf8' });assert.equal(verified.status, 0, verified.stderr);
  const duplicate = spawnSync(process.execPath, [cli, 'verify', '--bundle-dir', f.target, '--bundle-dir', f.target], { encoding: 'utf8' });assert.equal(duplicate.status, 1);
  const invalid = spawnSync(process.execPath, [cli, 'verify', '--bundle-dir', path.join(f.base, 'secret-location')], { encoding: 'utf8' });assert.equal(invalid.status, 1);assert.equal(invalid.stderr.includes(f.base), false);
});
test('helper and CLI imports are inert', () => {
  const helper = path.join(__dirname, '../lib/preview-bundle.js'), cli = path.join(__dirname, '../scripts/stage-preview.js');
  const script = `const fs=require('node:fs'),Module=require('node:module');const files=[${JSON.stringify(path.join(__dirname, '../lib/public-asset-policy.js'))},${JSON.stringify(helper)},${JSON.stringify(cli)}],sources=files.map(f=>fs.readFileSync(f,'utf8'));for(const name of ['readFileSync','writeFileSync','readdirSync','statSync','lstatSync','mkdirSync','renameSync','openSync'])fs[name]=()=>{throw Error('Unexpected import IO')};files.forEach((file,i)=>{const m=new Module(file);m.filename=file;m.paths=Module._nodeModulePaths(require('node:path').dirname(file));require.cache[file]=m;m._compile(sources[i],file)});`;
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });assert.equal(result.status, 0, result.stderr);
});
test('static allowlist and Docker COPY contain the same public entry assets', () => {
  const docker = fs.readFileSync(path.join(__dirname, '../Dockerfile'), 'utf8'), copied = [];
  for (const line of docker.split('\n')) if (line.startsWith('COPY ')) copied.push(...line.trim().split(/\s+/).slice(1, -1));
  assert.deepEqual(copied.filter(file => !ROOT_FILES.includes(file) && !SOURCE_DIRS.includes(file)), []);
  assert.deepEqual(ROOT_FILES.filter(file => !copied.includes(file)), []);
});

test('verification detects changes to an earlier file while later files are being read', t => {
  const f = fixture(t);f.stage();unlock(f.target);const original = fs.readFileSync;let changed = false;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    const result = original(file, ...args);
    // readFile uses a file descriptor; alter an earlier source after a later
    // descriptor has been read, not before its own local stat checks.
    if (!changed && typeof file === 'number' && Buffer.isBuffer(result) && result.toString() === 'Synthetic public text\n') {
      const fdPath = fs.fstatSync(file); // Track the last listed root/static file by inode.
      const later = fs.statSync(path.join(f.target, 'workspace.css'));
      if (fdPath.ino === later.ino) { changed = true;fs.writeFileSync(path.join(f.target, 'server.js'), 'Synthetic public swap\n'); }
    }
    return result;
  });
  assert.throws(() => verifyPreview({ bundleDir: f.target }), /changed|match/);assert.equal(changed, true);
});
test('write failure removes only its incomplete temporary directory and keeps an existing destination untouched', t => {
  const f = fixture(t), original = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, ...args) => { if (String(file).includes('.local-preview-stage-')) throw Object.assign(Error('Synthetic write failure'), { code: 'EIO' });return original(file, ...args); });
  assert.throws(f.stage, error => error.code === 'EIO');assert.equal(fs.existsSync(f.target), false);assert.deepEqual(fs.readdirSync(f.base).sort(), ['source']);
});
test('a concurrently used destination lock prevents a second writer without altering that lock or source', t => {
  const f = fixture(t), lock = path.join(f.base, '.preview.preview-lock');fs.writeFileSync(lock, 'Synthetic lock owner');
  assert.throws(f.stage, error => error.code === 'EEXIST');assert.equal(fs.readFileSync(lock, 'utf8'), 'Synthetic lock owner');assert.equal(fs.existsSync(f.target), false);
});

test('known public files are required and cannot be removed by forging a self-consistent manifest', t => {
  const f = fixture(t), known = PUBLIC_TREE_FILES.find(file => file.startsWith('lib/'));
  const original = fs.readFileSync(path.join(f.source, known));fs.unlinkSync(path.join(f.source, known));
  assert.throws(f.stage, /inventory is incomplete/);assert.equal(fs.existsSync(f.target), false);
  fs.writeFileSync(path.join(f.source, known), original);f.stage();unlock(f.target);
  fs.unlinkSync(path.join(f.target, known));
  const manifestPath = path.join(f.target, MANIFEST), manifest = JSON.parse(fs.readFileSync(manifestPath));
  manifest.files = manifest.files.filter(file => file.path !== known);
  manifest.contentHash = require('node:crypto').createHash('sha256').update(JSON.stringify({files:manifest.files,directories:manifest.directories})).digest('hex');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.throws(() => verifyPreview({ bundleDir: f.target }), /inventory is incomplete/);
});
