const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const SOURCE_DIRECTORY = 'docs/container-source';
const SOURCE_FILE = 'node-22-bookworm-slim.source.json';
const INDEX_FILE = 'node-22-bookworm-slim.index.json';
const REGISTRY = 'https://registry-1.docker.io/v2/library/node/manifests/';
const digest = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
function demand(condition, reason) {
  if (!condition) throw Object.assign(Error('Container source verification failed: ' + reason), {code: 'CONTAINER_SOURCE_INVALID'});
}

/** Explicit, offline repository check. Importing this module reads no files. */
function verifyContainerSource({root = path.resolve(__dirname, '..')} = {}) {
  const directory = path.join(root, SOURCE_DIRECTORY);
  const source = JSON.parse(fs.readFileSync(path.join(directory, SOURCE_FILE), 'utf8'));
  demand(source.schemaVersion === 1 && source.registry === 'registry-1.docker.io' &&
    source.repository === 'library/node' && source.tag === '22-bookworm-slim' &&
    source.source === REGISTRY + '22-bookworm-slim', 'expected official repository and tag metadata');
  demand(typeof source.fetchedAt === 'string' && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(source.fetchedAt) &&
    Number.isFinite(Date.parse(source.fetchedAt)), 'missing registry fetch time');
  demand(source.indexFile === INDEX_FILE, 'unexpected index path');
  const raw = fs.readFileSync(path.join(directory, INDEX_FILE));
  const indexDigest = digest(raw), index = JSON.parse(raw);
  demand(source.registryDigest === indexDigest && source.computedDigest === indexDigest, 'index byte digest differs from recorded registry digest');
  demand(index.schemaVersion === 2 && index.mediaType === 'application/vnd.oci.image.index.v1+json' &&
    source.mediaType === index.mediaType && Array.isArray(index.manifests), 'base must be a multi-platform OCI index');
  const from = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8').split(/\r?\n/).filter(line => /^\s*FROM\s+/i.test(line));
  const reference = 'node:22-bookworm-slim@' + indexDigest;
  demand(from.length === 1 && from[0] === 'FROM ' + reference, 'Dockerfile must have exactly one reviewed index-pinned FROM');
  const descriptors = index.manifests.map(item => ({digest:item.digest,size:item.size,mediaType:item.mediaType,
    platform:item.platform || {},referenceType:item.annotations?.['vnd.docker.reference.type'] || null}));
  demand(isDeepStrictEqual(source.platforms, descriptors), 'recorded descriptors differ from raw index');
  for (const item of descriptors) {
    demand(/^sha256:[a-f0-9]{64}$/.test(item.digest) && Number.isSafeInteger(item.size) && item.size > 0, 'invalid index descriptor');
    if (item.platform.os === 'unknown' || item.platform.architecture === 'unknown')
      demand(item.referenceType === 'attestation-manifest', 'unknown platform must be identified as attestation');
  }
  const targets = descriptors.filter(item => item.platform.os === 'linux' && item.referenceType !== 'attestation-manifest');
  demand(Array.isArray(source.verifiedChildManifests) && source.verifiedChildManifests.length === 2, 'expected two checked child manifests');
  for (const architecture of ['amd64', 'arm64']) {
    const target = targets.find(item => item.platform.architecture === architecture);
    demand(Boolean(target), 'required linux/' + architecture + ' platform missing');
    const entry = source.verifiedChildManifests.find(item => item.platform?.architecture === architecture);
    const filename = 'node-22-bookworm-slim.linux-' + architecture + '.manifest.json';
    demand(entry?.file === filename && isDeepStrictEqual(entry.platform, target.platform), 'child platform or path mismatch');
    const childRaw = fs.readFileSync(path.join(directory, filename));
    demand(digest(childRaw) === target.digest && entry.registryDigest === target.digest && entry.computedDigest === target.digest &&
      childRaw.length === target.size && entry.size === target.size && entry.source === REGISTRY + target.digest, 'child byte digest, size or source mismatch');
    demand(JSON.parse(childRaw).mediaType === 'application/vnd.oci.image.manifest.v1+json', 'expected child image manifest');
  }
  return {reference,indexDigest,fetchedAt:source.fetchedAt,
    platforms:targets.map(item => [item.platform.os,item.platform.architecture,item.platform.variant].filter(Boolean).join('/')),
    verifiedChildPlatforms:source.verifiedChildManifests.map(item => [item.platform.os,item.platform.architecture,item.platform.variant].filter(Boolean).join('/')),buildVerified:false};
}

module.exports = {verifyContainerSource};
if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    demand(args.length === 0 || (args.length === 2 && args[0] === '--root'), 'usage: verify-container-source.js [--root directory]');
    process.stdout.write(JSON.stringify(verifyContainerSource(args.length ? {root:path.resolve(args[1])} : {}), null, 2) + '\n');
  } catch (error) {
    process.stderr.write('Container source verification failed (' + (error.code || 'INVALID_SOURCE_RECORD') + ').\n');
    process.exitCode = 1;
  }
}
