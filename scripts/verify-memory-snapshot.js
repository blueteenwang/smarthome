#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const FILES = ['lib/memory-store.js', 'lib/preferences.js'];
const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'];
const CAPABILITIES = ['set', 'propose', 'propose-once', 'approve', 'reject', 'history', 'resolve', 'outcome', 'rollback', 'withdraw'];
function failure(code, file) { return Object.assign(new Error(code), { code, ...(file ? { file } : {}) }); }
function read(file, code, label) { try { return fs.readFileSync(file); } catch { throw failure(code, label); } }
function json(file, code, label) { try { return JSON.parse(read(file, code, label).toString('utf8')); } catch (error) { if (error.code === code) throw error; throw failure(code, label); } }
function keys(value, expected) { return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key)); }
function validLicense(license) {
  return (keys(license, ['status', 'spdx']) && license.status === 'undeclared' && license.spdx === null) ||
    (keys(license, ['status', 'spdx', 'path', 'sha256']) && license.status === 'declared' && (license.spdx === null || (typeof license.spdx === 'string' && /^[A-Za-z0-9.+-]{1,120}$/.test(license.spdx))) && LICENSE_FILES.includes(license.path) && /^[a-f0-9]{64}$/.test(license.sha256));
}
function validateManifest(manifest) {
  const source = manifest?.source, protocol = manifest?.protocol;
  if (!keys(manifest, ['manifestVersion', 'source', 'protocol', 'files', 'payloadScope']) || !keys(source, ['repository', 'packageName', 'packageVersion', 'upstreamRevision', 'releaseStatus', 'license']) || !keys(protocol, ['namespace', 'version', 'status', 'capabilities']) || !keys(manifest.payloadScope, ['include', 'nonPayloadFiles']) || manifest?.manifestVersion !== 1 || source?.repository !== 'https://github.com/blueteenwang/memory-core' ||
      source.packageName !== 'memory-core' || typeof source.packageVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(source.packageVersion) ||
      source.upstreamRevision !== null || source.releaseStatus !== 'unreleased-development-snapshot' ||
      !validLicense(source.license) ||
      protocol?.namespace !== '/v1/preferences' || protocol.version !== 'v1' || protocol.status !== 'development' ||
      !Array.isArray(protocol.capabilities) || protocol.capabilities.length !== CAPABILITIES.length || CAPABILITIES.some(operation => !protocol.capabilities.includes(operation)) ||
      JSON.stringify(manifest.payloadScope?.include) !== JSON.stringify(FILES) ||
      JSON.stringify(manifest.payloadScope?.nonPayloadFiles) !== JSON.stringify(['README.md', 'SNAPSHOT.json']) ||
      !Array.isArray(manifest.files) || manifest.files.length !== FILES.length ||
      FILES.some(file => manifest.files.filter(entry => keys(entry, ['path', 'sha256']) && entry.path === file && /^[a-f0-9]{64}$/.test(entry.sha256)).length !== 1))
    throw failure('MEMORY_SNAPSHOT_MANIFEST_INVALID', 'SNAPSHOT.json');
}
function regularFile(file, code, label) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { throw failure(code, label); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw failure('MEMORY_SNAPSHOT_UNSUPPORTED_ENTRY', label);
}
function inventory(directory, expected, code) {
  let entries;
  try {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw failure('MEMORY_SNAPSHOT_UNSUPPORTED_ENTRY');
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) { if (error.code?.startsWith('MEMORY_SNAPSHOT_')) throw error; throw failure(code, 'lib'); }
  if (entries.length !== expected.length || entries.some(entry => !expected.includes(entry.name))) throw failure('MEMORY_SNAPSHOT_INVENTORY_DRIFT');
  for (const entry of entries) if (entry.isSymbolicLink()) throw failure('MEMORY_SNAPSHOT_UNSUPPORTED_ENTRY');
}
/** Explicit verification only: importing this module does not read or write files. */
function verifyMemorySnapshot({ vendorDir, sourceDir, vendorOnly = false } = {}) {
  if (typeof vendorOnly !== 'boolean' || (vendorOnly && sourceDir !== undefined) || (!vendorOnly && (typeof sourceDir !== 'string' || !sourceDir.trim()))) throw failure('MEMORY_SNAPSHOT_MODE_REQUIRED');
  if (typeof vendorDir !== 'string' || !vendorDir.trim()) throw failure('MEMORY_SNAPSHOT_VENDOR_DIR_REQUIRED');
  const presentLicenses = LICENSE_FILES.filter(file => fs.existsSync(path.join(vendorDir, file)));
  inventory(vendorDir, ['lib', 'README.md', 'SNAPSHOT.json', ...presentLicenses], 'MEMORY_SNAPSHOT_VENDOR_MISSING');
  inventory(path.join(vendorDir, 'lib'), FILES.map(file => path.basename(file)), 'MEMORY_SNAPSHOT_VENDOR_MISSING');
  for (const file of ['README.md', 'SNAPSHOT.json', ...FILES]) regularFile(path.join(vendorDir, file), 'MEMORY_SNAPSHOT_VENDOR_MISSING', file);
  const manifest = json(path.join(vendorDir, 'SNAPSHOT.json'), 'MEMORY_SNAPSHOT_MANIFEST_UNREADABLE', 'SNAPSHOT.json');
  validateManifest(manifest);
  const license = manifest.source.license;
  if (license.status === 'undeclared' && presentLicenses.length) throw failure('MEMORY_SNAPSHOT_LICENSE_UNDECLARED', 'license');
  let vendorLicense;
  if (license.status === 'declared') {
    if (presentLicenses.length !== 1 || presentLicenses[0] !== license.path) throw failure('MEMORY_SNAPSHOT_LICENSE_MISSING', 'license');
    regularFile(path.join(vendorDir, license.path), 'MEMORY_SNAPSHOT_LICENSE_MISSING', 'license');
    vendorLicense = read(path.join(vendorDir, license.path), 'MEMORY_SNAPSHOT_LICENSE_MISSING', 'license');
    if (createHash('sha256').update(vendorLicense).digest('hex') !== license.sha256) throw failure('MEMORY_SNAPSHOT_LICENSE_DRIFT', 'license');
  }
  if (!vendorOnly) {
    inventory(path.join(sourceDir, 'lib'), FILES.map(file => path.basename(file)), 'MEMORY_SNAPSHOT_SOURCE_MISSING');
    regularFile(path.join(sourceDir, 'package.json'), 'MEMORY_SNAPSHOT_SOURCE_MISSING', 'package.json');
    const metadata = json(path.join(sourceDir, 'package.json'), 'MEMORY_SNAPSHOT_SOURCE_MISSING', 'package.json');
    if (metadata.name !== manifest.source.packageName || metadata.version !== manifest.source.packageVersion || metadata.private !== true || metadata.license !== (license.status === 'declared' ? license.spdx || undefined : undefined))
      throw failure('MEMORY_SNAPSHOT_SOURCE_METADATA_DRIFT', 'package.json');
    for (const license of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']) {
      if (fs.existsSync(path.join(sourceDir, license)) && manifest.source.license.path !== license) throw failure('MEMORY_SNAPSHOT_SOURCE_METADATA_DRIFT', 'license');
    }
    if (license.status === 'declared') {
      regularFile(path.join(sourceDir, license.path), 'MEMORY_SNAPSHOT_SOURCE_MISSING', 'license');
      const sourceLicense = read(path.join(sourceDir, license.path), 'MEMORY_SNAPSHOT_SOURCE_MISSING', 'license');
      if (!sourceLicense.equals(vendorLicense)) throw failure('MEMORY_SNAPSHOT_LICENSE_DRIFT', 'license');
    }
  }
  const digest = buffer => createHash('sha256').update(buffer).digest('hex');
  for (const entry of manifest.files) {
    const vendor = read(path.join(vendorDir, entry.path), 'MEMORY_SNAPSHOT_VENDOR_MISSING', entry.path);
    if (digest(vendor) !== entry.sha256) throw failure('MEMORY_SNAPSHOT_VENDOR_DRIFT', entry.path);
    if (!vendorOnly) {
      regularFile(path.join(sourceDir, entry.path), 'MEMORY_SNAPSHOT_SOURCE_MISSING', entry.path);
      const source = read(path.join(sourceDir, entry.path), 'MEMORY_SNAPSHOT_SOURCE_MISSING', entry.path);
      if (digest(source) !== entry.sha256) throw failure('MEMORY_SNAPSHOT_SOURCE_DRIFT', entry.path);
      if (!source.equals(vendor)) throw failure('MEMORY_SNAPSHOT_CONTENT_MISMATCH', entry.path);
    }
  }
  return { verified: true, sourceVerified: !vendorOnly, packageName: manifest.source.packageName, packageVersion: manifest.source.packageVersion,
    protocolVersion: manifest.protocol.version, files: manifest.files.map(entry => entry.path),
    releaseStatus: manifest.source.releaseStatus, licenseStatus: manifest.source.license.status };
}
function main(args = process.argv.slice(2)) {
  let sourceDir, vendorOnly = false, vendorDir = path.resolve(__dirname, '../vendor/memory-core');
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (seen.has(flag) || !['--source-dir', '--vendor-dir', '--vendor-only'].includes(flag)) throw failure('MEMORY_SNAPSHOT_ARGUMENTS_INVALID');
    seen.add(flag);
    if (flag === '--vendor-only') { vendorOnly = true; continue; }
    const value = args[++index];
    if (!value || value.startsWith('--')) throw failure('MEMORY_SNAPSHOT_ARGUMENTS_INVALID');
    if (flag === '--source-dir') sourceDir = value; else vendorDir = value;
  }
  const result = verifyMemorySnapshot({ vendorDir, sourceDir, vendorOnly });
  process.stdout.write(JSON.stringify(result) + '\n');
  return result;
}
if (require.main === module) {
  try { main(); } catch (error) {
    process.stderr.write(JSON.stringify({ error: error.code?.startsWith('MEMORY_SNAPSHOT_') ? error.code : 'MEMORY_SNAPSHOT_FAILED', ...(FILES.includes(error.file) || ['SNAPSHOT.json', 'package.json', 'license'].includes(error.file) ? { file: error.file } : {}) }) + '\n');
    process.exitCode = 1;
  }
}
module.exports = { verifyMemorySnapshot, main };
