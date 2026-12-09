const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-release-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const vendor = path.join(dir, 'payload'), source = path.join(dir, 'source');
  fs.cpSync(path.join(root, 'vendor/memory-core'), vendor, { recursive: true });
  const manifestPath = path.join(vendor, 'SNAPSHOT.json'), declaration = JSON.parse(fs.readFileSync(manifestPath));
  declaration.source.license = {status: 'undeclared', spdx: null}; fs.writeFileSync(manifestPath, JSON.stringify(declaration));
  fs.rmSync(path.join(vendor, 'LICENSE'), {force: true});
  fs.mkdirSync(path.join(source, 'lib'), { recursive: true });
  for (const name of ['preferences.js', 'memory-store.js']) fs.copyFileSync(path.join(vendor, 'lib', name), path.join(source, 'lib', name));
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'memory-core', version: '0.1.0', private: true }));
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'scripts/verify-memory-snapshot.js'), '--vendor-dir', vendor, ...args], { encoding: 'utf8' });
  const manifest = change => { const file = path.join(vendor, 'SNAPSHOT.json'); const value = JSON.parse(fs.readFileSync(file)); change(value); fs.writeFileSync(file, JSON.stringify(value)); };
  return { dir, vendor, source, run, manifest };
}
function blocked(result) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  const error = JSON.parse(result.stderr);
  assert.match(error.error, /^MEMORY_SNAPSHOT_/);
  assert.doesNotMatch(result.stderr, /synthetic-release-review|\/Users\/|synthetic private payload/);
}
test('snapshot CLI distinguishes local integrity from explicit source comparison without claiming a license', t => {
  const f = fixture(t), local = f.run('--vendor-only'), source = f.run('--source-dir', f.source);
  assert.equal(local.status, 0); assert.equal(source.status, 0);
  assert.equal(JSON.parse(local.stdout).sourceVerified, false);
  assert.equal(JSON.parse(source.stdout).sourceVerified, true);
  for (const result of [local, source]) {
    assert.equal(JSON.parse(result.stdout).licenseStatus, 'undeclared');
    assert.equal(JSON.parse(result.stdout).releaseStatus, 'unreleased-development-snapshot');
  }
  blocked(f.run()); blocked(f.run('--vendor-only', '--source-dir', f.source));
  blocked(f.run('--vendor-only', '--vendor-only'));
});
test('snapshot missing or tampered manifest and payload cannot pass local verification', t => {
  const mutations = [
    f => fs.unlinkSync(path.join(f.vendor, 'SNAPSHOT.json')),
    f => fs.writeFileSync(path.join(f.vendor, 'SNAPSHOT.json'), '{invalid'),
    f => f.manifest(m => { m.files[0].sha256 = '0'.repeat(64); }),
    f => f.manifest(m => { m.files[0].path = '../source/lib/preferences.js'; }),
    f => f.manifest(m => { m.files.push(m.files[0]); }),
    f => fs.appendFileSync(path.join(f.vendor, 'lib/preferences.js'), '\n// synthetic private payload'),
    f => fs.unlinkSync(path.join(f.vendor, 'lib/preferences.js')),
  ];
  for (const mutate of mutations) { const f = fixture(t); mutate(f); blocked(f.run('--vendor-only')); }
});
test('snapshot rejects unlisted payload and symbolic links even when target bytes match', t => {
  for (const name of ['unexpected.js', 'lib/unexpected.js']) {
    const f = fixture(t); fs.writeFileSync(path.join(f.vendor, name), 'synthetic'); blocked(f.run('--vendor-only'));
  }
  for (const name of ['SNAPSHOT.json', 'lib/preferences.js']) {
    const f = fixture(t), file = path.join(f.vendor, name), target = path.join(f.dir, 'synthetic-target');
    fs.renameSync(file, target); fs.symlinkSync(target, file); blocked(f.run('--vendor-only'));
  }
});
test('explicit source comparison refuses altered bytes, metadata, added code and symlinks', t => {
  const mutations = [
    f => fs.appendFileSync(path.join(f.source, 'lib/preferences.js'), '\n// synthetic private payload'),
    f => fs.writeFileSync(path.join(f.source, 'package.json'), JSON.stringify({ name: 'memory-core', version: '9.9.9', private: true })),
    f => fs.writeFileSync(path.join(f.source, 'LICENSE'), 'synthetic undeclared change'),
    f => fs.writeFileSync(path.join(f.source, 'lib/unlisted.js'), 'synthetic'),
    f => { const file = path.join(f.source, 'lib/preferences.js'); fs.unlinkSync(file); fs.symlinkSync(path.join(f.vendor, 'lib/preferences.js'), file); },
  ];
  for (const mutate of mutations) { const f = fixture(t); mutate(f); blocked(f.run('--source-dir', f.source)); assert.equal(f.run('--vendor-only').status, 0); }
});

const { inspectReleaseLicenseGates, releaseVerdict } = require('../scripts/release-license-gates');
// Shape-only synthetic document: passing these gates never certifies legal rights.
const syntheticDocument = 'Synthetic evaluation document. No legal rights or real license choice are represented by this test. '.repeat(4);
function licenseFixture(t) {
  const f = fixture(t);
  const writeCore = (text = syntheticDocument) => {
    fs.writeFileSync(path.join(f.vendor, 'LICENSE'), text);
    f.manifest(m => { m.source.license = { status: 'declared', spdx: null, path: 'LICENSE', sha256: require('node:crypto').createHash('sha256').update(text).digest('hex') }; });
  };
  const gates = () => inspectReleaseLicenseGates({ root: f.dir });
  // The inspector consumes the release layout, not the source comparison fixture.
  fs.mkdirSync(path.join(f.dir, 'vendor'), { recursive: true });
  fs.renameSync(f.vendor, path.join(f.dir, 'vendor', 'memory-core'));
  f.vendor = path.join(f.dir, 'vendor', 'memory-core');
  f.manifest = change => { const file = path.join(f.vendor, 'SNAPSHOT.json'), m = JSON.parse(fs.readFileSync(file)); change(m); fs.writeFileSync(file, JSON.stringify(m)); };
  return { ...f, writeCore, gates };
}
test('default release verdict blocks missing, short, pending and symbolic project license documents', t => {
  const f = licenseFixture(t); f.writeCore();
  for (const document of [null, '', 'short', syntheticDocument + ' TODO', syntheticDocument + ' TBD', syntheticDocument + ' PLACEHOLDER', syntheticDocument + ' 待补']) {
    const file = path.join(f.dir, 'LICENSE'); if (fs.existsSync(file)) fs.unlinkSync(file);
    if (document !== null) fs.writeFileSync(file, document);
    const checks = f.gates(); assert.equal(checks[0].ok, false); assert.equal(checks[1].ok, true);
    assert.equal(releaseVerdict({ checks }).exitCode, 1);
  }
  const file = path.join(f.dir, 'LICENSE'); fs.unlinkSync(file);
  fs.symlinkSync(path.join(f.vendor, 'LICENSE'), file); assert.equal(f.gates()[0].ok, false);
});
test('core license gate requires an explicit scoped declaration and the exact nonplaceholder document', t => {
  for (const mutate of [
    f => f.manifest(m => { m.source.license.status = 'undeclared'; }),
    f => f.manifest(m => { m.source.license.sha256 = '0'.repeat(64); }),
    f => f.manifest(m => { m.source.license.path = '../../LICENSE'; }),
    f => fs.unlinkSync(path.join(f.vendor, 'LICENSE')),
    f => fs.appendFileSync(path.join(f.vendor, 'LICENSE'), ' altered'),
    f => f.writeCore(syntheticDocument + ' TODO'),
    f => { const file = path.join(f.vendor, 'LICENSE'); fs.unlinkSync(file); fs.symlinkSync(path.join(f.dir, 'LICENSE'), file); },
  ]) {
    const f = licenseFixture(t); fs.writeFileSync(path.join(f.dir, 'LICENSE'), syntheticDocument); f.writeCore(); mutate(f);
    const checks = f.gates(); assert.equal(checks[0].ok, true); assert.equal(checks[1].ok, false);
    assert.equal(releaseVerdict({ checks }).exitCode, 1);
  }
});
test('technical preflight ignores only license failures and never declares release readiness', t => {
  const f = licenseFixture(t), missingLicenses = f.gates();
  assert.equal(releaseVerdict({ checks: missingLicenses }).exitCode, 1);
  const preflight = releaseVerdict({ checks: missingLicenses, preflight: true });
  assert.equal(preflight.exitCode, 0); assert.equal(preflight.mode, 'technical-preflight');
  for (const id of ['automated-tests', 'memory-snapshot-content', 'container-source-content', 'docker-available']) {
    for (const preflight of [true, false]) {
      const verdict = releaseVerdict({ checks: [...missingLicenses, { id, stage: 'technical', ok: false }], preflight });
      assert.equal(verdict.exitCode, 1); assert.equal(verdict.result, 'BLOCKED');
    }
  }
  fs.writeFileSync(path.join(f.dir, 'LICENSE'), syntheticDocument); f.writeCore();
  const checks = f.gates(); assert.equal(checks.every(c => c.ok), true);
  for (const preflight of [true, false]) {
    const verdict = releaseVerdict({ checks, preflight });
    assert.equal(verdict.exitCode, 0); assert.equal(verdict.releaseReady, false); assert.equal(verdict.manualReviewRequired, true);
  }
});
test('release checker import runs no subprocess and invalid arguments cannot start tests or Docker', () => {
  const code = `const cp=require('node:child_process'),fs=require('node:fs');cp.spawnSync=()=>{throw Error('unexpected execution')};fs.readdirSync=()=>{throw Error('unexpected inventory')};const {main}=require(${JSON.stringify(path.join(root, 'scripts/release-check.js'))});for(const args of [['--unknown'],['--preflight','--preflight']])if(main(args)!==2)process.exitCode=1;`;
  const result = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.equal(result.status, 0); assert.equal(result.stdout, '');
  assert.equal(result.stderr.split('\n').filter(Boolean).length, 2);
});
test('preflight uses the project root from an unrelated cwd and keeps both source gates and Docker mandatory', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-release-cwd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'test'));
  fs.writeFileSync(path.join(dir, 'test/unrelated.test.js'), 'throw Error("unrelated tests must never be selected");');
  const calls = [], output = [], previous = process.cwd();
  t.mock.method(console, 'log', (...args) => output.push(args.join(' ')));
  let code;
  try {
    process.chdir(dir);
    code = require('../scripts/release-check').main(['--preflight'], { spawn(command, args, options) {
      calls.push({ command, args, options });
      assert.equal(options.cwd, root); assert.equal(options.encoding, 'utf8');
      return { status: command === 'docker' ? 1 : 0, stdout: '', stderr: '' };
    } });
  } finally { process.chdir(previous); }
  assert.equal(code, 1, 'Docker unavailability must still block technical preflight');
  const tests = calls.find(call => call.args[0] === '--test');
  assert.equal(tests.command, process.execPath);
  const expectedTests = fs.readdirSync(path.join(root, 'test')).filter(name => /\.test\.(?:js|mjs)$/.test(name)).map(name => 'test/' + name);
  assert.deepEqual(tests.args.slice(1), expectedTests);
  assert.ok(tests.args.some(name => name.endsWith('.test.js')));
  assert.ok(tests.args.some(name => name.endsWith('.test.mjs')));
  assert.ok(!tests.args.includes('test/unrelated.test.js'));
  for (const args of [
    ['scripts/architecture-check.js'], ['scripts/privacy-check.js', '--working-tree'],
    ['diff', '--check'], ['scripts/ui-check.js'],
    ['scripts/verify-memory-snapshot.js', '--vendor-only'], ['scripts/verify-container-source.js'], ['info'],
  ]) assert.equal(calls.filter(call => JSON.stringify(call.args) === JSON.stringify(args)).length, 1);
  assert.equal(calls.length, 8, 'no unreviewed subprocess or container build after unavailable Docker');
  assert.ok(calls.some(call => call.command === 'docker' && call.args[0] === 'info'));
  const verdict = JSON.parse(output.find(line => line.startsWith('{')));
  assert.equal(verdict.result, 'BLOCKED'); assert.equal(verdict.releaseReady, false);
  assert.equal(verdict.mode, 'technical-preflight');
});

test('release checks stream large child output and still block a nonzero test exit', () => {
  for (const exitCode of [0, 7]) {
    const child = `process.stdout.write('x'.repeat(2*1024*1024));process.exitCode=${exitCode};`;
    const code = `const cp=require('node:child_process');const {main}=require(${JSON.stringify(path.join(root,'scripts/release-check.js'))});process.exitCode=main([],{spawn(command,args,options){return args[0]==='--test'?cp.spawnSync(process.execPath,['-e',${JSON.stringify(child)}],options):{status:0};}});`;
    const result=spawnSync(process.execPath,['-e',code],{encoding:'utf8',maxBuffer:4*1024*1024});
    assert.equal(result.status,exitCode===0?0:1,result.stderr);
    assert.ok(result.stdout.length>2*1024*1024);
    assert.match(result.stdout,exitCode===0?/PASS automated-tests/:/BLOCKED automated-tests/);
  }
});
