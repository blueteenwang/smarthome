const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {verifyContainerSource} = require('../scripts/verify-container-source');
const project = path.resolve(__dirname, '..');
const evidencePath = 'docs/container-source/node-22-bookworm-slim.source.json';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-container-source-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  fs.mkdirSync(path.join(root, 'docs'), {recursive:true});
  fs.cpSync(path.join(project, 'docs/container-source'), path.join(root, 'docs/container-source'), {recursive:true});
  fs.copyFileSync(path.join(project, 'Dockerfile'), path.join(root, 'Dockerfile'));
  return root;
}

test('offline verifier checks the pinned official index, both target children and excludes attestations', () => {
  const result = verifyContainerSource({root:project});
  const evidence = JSON.parse(fs.readFileSync(path.join(project, evidencePath), 'utf8'));
  assert.equal(result.reference, 'node:22-bookworm-slim@' + evidence.registryDigest);
  assert.deepEqual(result.verifiedChildPlatforms, ['linux/amd64','linux/arm64/v8']);
  assert.ok(result.platforms.includes('linux/amd64'));
  assert.ok(result.platforms.includes('linux/arm64/v8'));
  assert.ok(result.platforms.every(platform => !platform.includes('unknown')));
  assert.equal(result.fetchedAt, evidence.fetchedAt);
  assert.equal(result.buildVerified, false);
});

test('importing the verifier performs no filesystem reads or network requests', () => {
  const source = fs.readFileSync(path.join(project, 'scripts/verify-container-source.js'), 'utf8');
  const module = {exports:{}};
  const importOnly = name => {
    if (name === 'node:fs') return {readFileSync() {throw Error('unexpected import I/O');}};
    assert.ok(['node:path','node:crypto','node:util'].includes(name), 'network or undeclared dependency');
    return require(name);
  };
  vm.runInNewContext('(function(require,module,exports,__dirname){' + source + '\n})', {})(importOnly,module,module.exports,path.join(project,'scripts'));
  assert.equal(typeof module.exports.verifyContainerSource, 'function');
});

test('offline verifier rejects floating FROM, additional stages and a single-platform digest pin', t => {
  const root = fixture(t), dockerfile = path.join(root, 'Dockerfile');
  const original = fs.readFileSync(dockerfile, 'utf8');
  const evidence = JSON.parse(fs.readFileSync(path.join(root, evidencePath), 'utf8'));
  for (const contents of [original.replace(/FROM node:[^\n]+/, 'FROM node:22-bookworm-slim'),
    original + '\nFROM node:22-bookworm-slim\n',
    original.replace(evidence.registryDigest,evidence.verifiedChildManifests[0].registryDigest)]) {
    fs.writeFileSync(dockerfile,contents);
    assert.throws(() => verifyContainerSource({root}), error => error.code === 'CONTAINER_SOURCE_INVALID');
  }
});

test('offline verifier detects reformatting index bytes and corruption of a retained child manifest', t => {
  const root = fixture(t), index = path.join(root,'docs/container-source/node-22-bookworm-slim.index.json');
  const bytes = fs.readFileSync(index);
  fs.appendFileSync(index,'\n');
  assert.throws(() => verifyContainerSource({root}), /index byte digest/);
  fs.writeFileSync(index,bytes);
  fs.appendFileSync(path.join(root,'docs/container-source/node-22-bookworm-slim.linux-arm64.manifest.json'),'\n');
  assert.throws(() => verifyContainerSource({root}), /child byte digest/);
});

test('offline verifier rejects source substitution and an attestation relabeled as a supported platform', t => {
  const root = fixture(t), file = path.join(root,evidencePath);
  const source = JSON.parse(fs.readFileSync(file,'utf8'));
  fs.writeFileSync(file,JSON.stringify({...source,source:'https://synthetic.invalid/manifest'}));
  assert.throws(() => verifyContainerSource({root}), /official repository/);
  const altered = structuredClone(source);
  altered.platforms.find(item => item.referenceType === 'attestation-manifest').platform = {os:'linux',architecture:'arm64'};
  fs.writeFileSync(file,JSON.stringify(altered));
  assert.throws(() => verifyContainerSource({root}), /recorded descriptors/);
});
