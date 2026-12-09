const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { verifyMemorySnapshot } = require('../scripts/verify-memory-snapshot');
function fixture(t) {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-snapshot-synthetic-')), vendorDir = path.join(dir, 'vendor'), sourceDir = path.join(dir, 'source');
 fs.cpSync('vendor/memory-core', vendorDir, { recursive: true });
 const manifestPath = path.join(vendorDir, 'SNAPSHOT.json'), manifest = JSON.parse(fs.readFileSync(manifestPath));
 manifest.source.license = {status: 'undeclared', spdx: null}; fs.writeFileSync(manifestPath, JSON.stringify(manifest));
 fs.rmSync(path.join(vendorDir, 'LICENSE'), {force: true});
 fs.mkdirSync(sourceDir); fs.cpSync(path.join(vendorDir, 'lib'), path.join(sourceDir, 'lib'), { recursive: true });
 fs.writeFileSync(path.join(sourceDir, 'package.json'), JSON.stringify({ name: 'memory-core', version: '0.1.0', private: true }));
 t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
 return { dir, vendorDir, sourceDir };
}
test('snapshot verifies only in an explicit mode and differentiates offline vendor hashes from source provenance', t => {
 const f = fixture(t);
 assert.throws(() => verifyMemorySnapshot({ vendorDir: f.vendorDir }), { code: 'MEMORY_SNAPSHOT_MODE_REQUIRED' });
 assert.throws(() => verifyMemorySnapshot({ ...f, vendorOnly: true }), { code: 'MEMORY_SNAPSHOT_MODE_REQUIRED' });
 const source = verifyMemorySnapshot(f), local = verifyMemorySnapshot({ vendorDir: f.vendorDir, vendorOnly: true });
 assert.equal(source.sourceVerified, true); assert.equal(local.sourceVerified, false);
 assert.equal(source.packageVersion, '0.1.0'); assert.equal(source.licenseStatus, 'undeclared'); assert.equal(source.releaseStatus, 'unreleased-development-snapshot');
});
test('source and vendor drift or missing payload files fail without updating the pinned manifest', t => {
 for (const target of ['sourceDir', 'vendorDir']) {
  const f = fixture(t), file = path.join(f[target], 'lib/preferences.js'), manifest = fs.readFileSync(path.join(f.vendorDir, 'SNAPSHOT.json'));
  const original = fs.readFileSync(file); fs.appendFileSync(file, '\n// synthetic drift\n');
  assert.throws(() => verifyMemorySnapshot(f), { code: target === 'sourceDir' ? 'MEMORY_SNAPSHOT_SOURCE_DRIFT' : 'MEMORY_SNAPSHOT_VENDOR_DRIFT' });
  assert.ok(fs.readFileSync(path.join(f.vendorDir, 'SNAPSHOT.json')).equals(manifest));
  fs.writeFileSync(file, original); fs.unlinkSync(file);
  assert.throws(() => verifyMemorySnapshot(f), { code: 'MEMORY_SNAPSHOT_INVENTORY_DRIFT' });
 }
});
test('undeclared package identity, revision and protocol claims cannot silently change', t => {
 const f = fixture(t), packageFile = path.join(f.sourceDir, 'package.json');
 for (const change of [{ version: '0.2.0' }, { name: 'different' }, { private: false }, { license: 'MIT' }]) {
  fs.writeFileSync(packageFile, JSON.stringify({ name: 'memory-core', version: '0.1.0', private: true, ...change }));
  assert.throws(() => verifyMemorySnapshot(f), { code: 'MEMORY_SNAPSHOT_SOURCE_METADATA_DRIFT' });
 }
 fs.writeFileSync(packageFile, JSON.stringify({ name: 'memory-core', version: '0.1.0', private: true }));
 fs.writeFileSync(path.join(f.sourceDir, 'LICENSE'), 'Synthetic license metadata change');
 assert.throws(() => verifyMemorySnapshot(f), { code: 'MEMORY_SNAPSHOT_SOURCE_METADATA_DRIFT' });
 fs.unlinkSync(path.join(f.sourceDir, 'LICENSE'));
 const manifestFile = path.join(f.vendorDir, 'SNAPSHOT.json'), manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
 manifest.source.upstreamRevision = 'invented-revision'; fs.writeFileSync(manifestFile, JSON.stringify(manifest));
 assert.throws(() => verifyMemorySnapshot(f), { code: 'MEMORY_SNAPSHOT_MANIFEST_INVALID' });
});
test('unlisted source/vendor code and symbolic payload links are rejected before reading their content', t => {
 for (const target of ['sourceDir', 'vendorDir']) {
  const f = fixture(t), extra = path.join(f[target], 'lib/unlisted.js');
  fs.writeFileSync(extra, 'Synthetic unlisted code');
  assert.throws(() => verifyMemorySnapshot(f), { code: 'MEMORY_SNAPSHOT_INVENTORY_DRIFT' });
  fs.unlinkSync(extra);
  const file = path.join(f[target], 'lib/preferences.js'); fs.unlinkSync(file); fs.symlinkSync(path.join(f[target], 'lib/memory-store.js'), file);
  assert.throws(() => verifyMemorySnapshot(f), { code: 'MEMORY_SNAPSHOT_UNSUPPORTED_ENTRY' });
 }
 const f = fixture(t); fs.writeFileSync(path.join(f.vendorDir, 'unlisted-private.bin'), 'Synthetic unlisted bytes');
 assert.throws(() => verifyMemorySnapshot({ vendorDir: f.vendorDir, vendorOnly: true }), { code: 'MEMORY_SNAPSHOT_INVENTORY_DRIFT' });
});
test('CLI has separate source and offline modes and reports failures without paths or file contents', t => {
 const f = fixture(t), run = args => spawnSync(process.execPath, ['scripts/verify-memory-snapshot.js', '--vendor-dir', f.vendorDir, ...args], { encoding: 'utf8' });
 const source = run(['--source-dir', f.sourceDir]), local = run(['--vendor-only']);
 assert.equal(source.status, 0, source.stderr); assert.equal(JSON.parse(source.stdout).sourceVerified, true);
 assert.equal(local.status, 0, local.stderr); assert.equal(JSON.parse(local.stdout).sourceVerified, false);
 assert.equal(run([]).status, 1);
 assert.equal(run(['--vendor-only', '--source-dir', f.sourceDir]).status, 1);
 assert.equal(run(['--vendor-only', '--vendor-only']).status, 1);
 fs.appendFileSync(path.join(f.sourceDir, 'lib/preferences.js'), '\nSynthetic-private-drift');
 const failed = run(['--source-dir', f.sourceDir]); assert.equal(failed.status, 1);
 assert.equal(JSON.parse(failed.stderr).error, 'MEMORY_SNAPSHOT_SOURCE_DRIFT');
 assert.equal(failed.stderr.includes(f.dir), false); assert.equal(failed.stderr.includes('Synthetic-private-drift'), false);
});
test('importing verifier performs no filesystem operation or output', () => {
 const code = fs.readFileSync('scripts/verify-memory-snapshot.js', 'utf8'), exported = { exports: {} };
 const forbidden = new Proxy({}, { get() { throw Error('filesystem access during import'); } });
 const controlledRequire = name => name === 'node:fs' ? forbidden : require(name);
 controlledRequire.main = {};
 const wrapper = vm.runInNewContext('(function(require,module,exports,__dirname,process){' + code.replace(/^#!.*\n/, '') + '\n})');
 wrapper(controlledRequire, exported, exported.exports, '/synthetic-module', { stdout: { write() { throw Error('output during import'); } }, stderr: { write() { throw Error('output during import'); } } });
 assert.equal(typeof exported.exports.verifyMemorySnapshot, 'function'); assert.equal(typeof exported.exports.main, 'function');
});

test('a future license payload must be explicitly pinned, while current undeclared snapshots reject unrecorded license files', t => {
 const f = fixture(t), text = 'Synthetic integrity-test text only; this is not a license selection.\n';
 fs.writeFileSync(path.join(f.vendorDir, 'LICENSE'), text);
 assert.throws(() => verifyMemorySnapshot({ vendorDir: f.vendorDir, vendorOnly: true }), { code: 'MEMORY_SNAPSHOT_LICENSE_UNDECLARED' });
 const manifestFile = path.join(f.vendorDir, 'SNAPSHOT.json'), manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
 manifest.source.license = { status: 'declared', spdx: null, path: 'LICENSE', sha256: require('node:crypto').createHash('sha256').update(text).digest('hex') };
 fs.writeFileSync(manifestFile, JSON.stringify(manifest)); fs.writeFileSync(path.join(f.sourceDir, 'LICENSE'), text);
 assert.equal(verifyMemorySnapshot(f).sourceVerified, true);
 fs.appendFileSync(path.join(f.vendorDir, 'LICENSE'), 'Synthetic drift');
 assert.throws(() => verifyMemorySnapshot({ vendorDir: f.vendorDir, vendorOnly: true }), { code: 'MEMORY_SNAPSHOT_LICENSE_DRIFT' });
});
test('manifest cannot acquire unreviewed machine paths or author metadata outside its schema', t => {
 const f = fixture(t), file = path.join(f.vendorDir, 'SNAPSHOT.json'), manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
 manifest.source.localPath = '/synthetic-private-not-a-real-machine'; fs.writeFileSync(file, JSON.stringify(manifest));
 assert.throws(() => verifyMemorySnapshot(f), { code: 'MEMORY_SNAPSHOT_MANIFEST_INVALID' });
});
