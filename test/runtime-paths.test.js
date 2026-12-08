const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const {spawn} = require('node:child_process');
const {resolveRuntimePaths} = require('../lib/runtime-paths');
const {stagePreview, verifyPreview} = require('../lib/preview-bundle');

test('default paths retain legacy locations; environment-selected data keeps capture media private', () => {
  const root = path.resolve('synthetic-source'), data = path.resolve('synthetic-data');
  const legacy = resolveRuntimePaths({sourceDir: root, env: {}});
  assert.equal(legacy.dataDir, root); assert.equal(legacy.snapshotPath, path.join(root, 'snapshots', 'latest.jpg'));
  assert.equal(legacy.audioPath, path.join(root, 'audio', 'latest.wav'));
  assert.equal(legacy.faceHelperPath, path.join(root, '.local', 'bin', 'face-vision'));
  for (const name of ['HOMESENSE_DATA_DIR', 'HAVENMIND_DATA_DIR', 'NOVA_DATA_DIR']) {
    const selected = resolveRuntimePaths({sourceDir: root, env: {[name]: data}});
    assert.equal(selected.dataDir, data); assert.equal(selected.snapshotDir, path.join(data, 'snapshots')); assert.equal(selected.audioDir, path.join(data, 'audio'));
    assert.equal(selected.faceHelperPath, legacy.faceHelperPath, 'media data location does not relocate private host tooling');
  }
  const preferred = resolveRuntimePaths({sourceDir: root, env: {HOMESENSE_DATA_DIR: data, HAVENMIND_DATA_DIR: '/unused-legacy', NOVA_DATA_DIR: '/unused-oldest', HOMESENSE_FACE_HELPER: path.join(data, 'external-face-tool')}});
  assert.equal(preferred.dataDir, data); assert.equal(preferred.faceHelperPath, path.join(data, 'external-face-tool'));
});

function treeFiles(directory) {
  return fs.readdirSync(directory).sort().flatMap(name => {
    const full = path.join(directory, name), entry = fs.lstatSync(full);
    assert.equal(entry.isSymbolicLink(), false, 'only regular synthetic source fixtures are copied');
    return entry.isDirectory() ? treeFiles(full) : [full];
  });
}
function chmodTree(directory, readonly) {
  for (const name of fs.readdirSync(directory)) {
    const full = path.join(directory, name);
    if (fs.statSync(full).isDirectory()) chmodTree(full, readonly); else fs.chmodSync(full, readonly ? 0o444 : 0o644);
  }
  fs.chmodSync(directory, readonly ? 0o555 : 0o755);
}

test('actual server starts with read-only synthetic source and writable external data, without camera/model/identity tools', {timeout: 20000}, async t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'synthetic-frozen-runtime-'));
  const source = path.join(root, 'source'), data = path.join(root, 'runtime'), configuration = path.join(root, 'private-config');
  fs.mkdirSync(data); fs.mkdirSync(configuration);
  let child;
  t.after(async () => {
    if (child && child.exitCode === null) {const exited = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM'); await exited;}
    chmodTree(source, false); fs.rmSync(root, {recursive: true, force: true});
  });
  // Exercise the production stage whitelist and manifest, not a hand-picked
  // subset that could conceal a missing page or browser dependency.
  const staged = stagePreview({sourceDir: fs.realpathSync(path.resolve(__dirname, '..')), targetDir: source});
  const hashes = () => Object.fromEntries(treeFiles(source).map(file => [path.relative(source, file), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  const before = hashes(); chmodTree(source, true);
  assert.equal(fs.statSync(source).mode & 0o222, 0);
  assert.throws(() => fs.accessSync(source, fs.constants.W_OK), 'test process must actually lack source write access');
  const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  const config = JSON.parse(fs.readFileSync('config.json.example', 'utf8'));
  config.server = {host: '127.0.0.1', port}; config.homeAssistant = {url: '', token: ''};
  config.camera = {...config.camera, rtspUrl: ''}; config.cameras = [];
  config.audio = {...config.audio, enabled: false}; config.voiceControl = {...config.voiceControl, enabled: false};
  config.ai = {...config.ai, apiKey: '', baseUrl: '', model: 'synthetic-disabled'}; config.automation = {enabled: false, rules: []};
  config.rooms = []; const configPath = path.join(configuration, 'config.json'); fs.writeFileSync(configPath, JSON.stringify(config));
  const helper = path.join(root, 'external-face-tool'); fs.writeFileSync(helper, 'synthetic executable placeholder; must not run', {mode: 0o700});
  const env = {...process.env};
  for (const key of Object.keys(env)) if (/^(HOMESENSE|HAVENMIND|NOVA)_/.test(key)) delete env[key];
  Object.assign(env, {HOMESENSE_CONFIG_PATH: configPath, HOMESENSE_DATA_DIR: data, HOMESENSE_FACE_HELPER: helper, HOMESENSE_HOST: '127.0.0.1'});
  let diagnostics = '';
  child = spawn(process.execPath, ['server.js'], {cwd: source, env, stdio: ['ignore', 'pipe', 'pipe']});
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => diagnostics = (diagnostics + chunk).slice(-2500));
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) assert.fail('Synthetic server failed: ' + diagnostics);
    try {if ((await fetch(`http://127.0.0.1:${port}/healthz`)).status === 200) {ready = true; break;}} catch {}
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  assert.equal(ready, true, 'Synthetic server readiness: ' + diagnostics);
  for (const asset of ['camera-preview.js', 'space-management.js', 'home3d/entry.mjs', 'home3d/room-live.mjs', 'vendor/three/OrbitControls.js', 'interaction.css']) {
    const response = await fetch(`http://127.0.0.1:${port}/${asset}`);
    assert.equal(response.status, 200, asset + ' must be served from the frozen bundle');
    assert.equal(Buffer.compare(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(source, asset))), 0);
  }
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/spaces/sources`)).status, 401, 'frozen preview retains authentication');
  assert.equal(fs.statSync(path.join(data, 'snapshots')).isDirectory(), true); assert.equal(fs.statSync(path.join(data, 'audio')).isDirectory(), true);
  assert.equal(fs.existsSync(path.join(source, 'snapshots')), false); assert.equal(fs.existsSync(path.join(source, 'audio')), false); assert.equal(fs.existsSync(path.join(source, '.local')), false);
  assert.equal(fs.existsSync(path.join(data, 'automation-store.sqlite')), true);
  assert.deepEqual(hashes(), before, 'source tree remains byte-for-byte unchanged');
  assert.equal(verifyPreview({bundleDir: source}).contentHash, staged.contentHash);
  assert.doesNotMatch(diagnostics, /EACCES|EROFS|external-face-tool/);
});
