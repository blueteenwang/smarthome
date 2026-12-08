/** Explicit offline restore markers. Importing this module performs no I/O. */
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const NAME = 'restore-review.json';
function fault(code = 'AUTOMATION_RESTORE_REVIEW_UNAVAILABLE') {return Object.assign(new Error(code), {code});}
function stat(file) {try {return fs.lstatSync(file);} catch (error) {if (error.code === 'ENOENT') return null; throw error;}}
function valid(marker) {
  return marker && marker.schemaVersion === 1 && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(marker.restoreId) &&
    ['pending', 'applied'].includes(marker.status) && typeof marker.createdAt === 'string' && Number.isFinite(Date.parse(marker.createdAt)) &&
    (marker.status !== 'applied' || typeof marker.appliedAt === 'string' && Number.isFinite(Date.parse(marker.appliedAt)));
}
function readMarker(file) {
  const entry = stat(file);
  if (!entry) return null;
  if (entry.isSymbolicLink() || !entry.isFile() || stat(path.dirname(file))?.isSymbolicLink()) throw fault();
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  let marker;
  try {
    const opened = fs.fstatSync(descriptor);
    if (opened.dev !== entry.dev || opened.ino !== entry.ino || opened.size > 8192) throw fault();
    marker = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
  } finally {fs.closeSync(descriptor);}
  if (!valid(marker)) throw fault('AUTOMATION_RESTORE_REVIEW_INVALID');
  return marker;
}
function writeMarker(file, marker) {
  if (!valid(marker)) throw fault('AUTOMATION_RESTORE_REVIEW_INVALID');
  const parent = stat(path.dirname(file)), previous = stat(file);
  if (!parent?.isDirectory() || parent.isSymbolicLink() || previous && (!previous.isFile() || previous.isSymbolicLink())) throw fault();
  const temporary = path.join(path.dirname(file), '.restore-review-' + randomUUID() + '.next');
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(marker, null, 2)); fs.fsyncSync(descriptor);
    fs.closeSync(descriptor); descriptor = undefined;
    // Refuse a replacement symlink even if it appeared after the first check.
    const current = stat(file);
    if (current && (!current.isFile() || current.isSymbolicLink())) throw fault();
    fs.renameSync(temporary, file);
    const directory = fs.openSync(path.dirname(file), 'r');
    try {fs.fsyncSync(directory);} finally {fs.closeSync(directory);}
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    try {fs.unlinkSync(temporary);} catch (error) {if (error.code !== 'ENOENT') throw error;}
  }
}
function markerFiles(dataDir, configPath) {
  const data = path.resolve(dataDir), config = path.dirname(path.resolve(configPath));
  const directories = new Set([data, config]);
  // These are the two supported layouts, not a walk through arbitrary parents.
  if (path.basename(data) === 'runtime' && path.basename(config) === 'config' && path.dirname(data) === path.dirname(config)) directories.add(path.dirname(data));
  if (config === data || config === path.join(data, 'config')) directories.add(path.join(data, 'runtime'));
  return [...directories].map(dir => path.join(dir, NAME));
}
function markRestoredDirectory(destination, {restoreId = randomUUID(), now = Date.now} = {}) {
  const marker = {schemaVersion: 1, restoreId, status: 'pending', createdAt: new Date(now()).toISOString()};
  fs.mkdirSync(destination, {recursive: true, mode: 0o700});
  writeMarker(path.join(destination, NAME), marker);
  const runtime = stat(path.join(destination, 'runtime'));
  if (runtime) {
    if (!runtime.isDirectory() || runtime.isSymbolicLink()) throw fault();
    writeMarker(path.join(destination, 'runtime', NAME), marker);
  }
  return marker;
}
function reviewRestoredAutomations({dataDir, configPath, getAggregate, readReceipt, writeReceipt, now = Date.now}) {
  try {
    const found = markerFiles(dataDir, configPath).map(file => ({file, marker: readMarker(file)})).filter(item => item.marker);
    if (!found.length) return {reviewed: false};
    const groups = new Map();
    for (const item of found) {
      const group = groups.get(item.marker.restoreId) || [];
      if (group.length && group[0].marker.createdAt !== item.marker.createdAt) throw fault('AUTOMATION_RESTORE_REVIEW_INVALID');
      group.push(item); groups.set(item.marker.restoreId, group);
    }
    for (const [restoreId, group] of groups) {
      let receipt = readReceipt(restoreId);
      if (receipt && (!valid(receipt) || receipt.status !== 'applied' || receipt.restoreId !== restoreId || receipt.createdAt !== group[0].marker.createdAt)) throw fault('AUTOMATION_RESTORE_REVIEW_INVALID');
      if (!receipt) {
        if (group.some(item => item.marker.status === 'applied')) throw fault('AUTOMATION_RESTORE_REVIEW_RECEIPT_MISSING');
        getAggregate().changeMany(def => def.mode === 'auto', def => ({...def, mode: 'suggest', authorization: {...def.authorization, revision: def.authorization.revision + 1, status: 'revoked', reason: 'backup-restored'}}));
        receipt = {...group[0].marker, status: 'applied', appliedAt: new Date(now()).toISOString()};
        // open() has not returned: no scheduler or grant writer can intervene
        // between demotion and this durable receipt. Retry before receipt is
        // harmless (no auto definitions remain); retry after it skips demotion.
        writeReceipt(receipt);
      }
      for (const {file, marker} of group) if (marker.status !== 'applied') writeMarker(file, receipt);
    }
    return {reviewed: true, restoreIds: [...groups.keys()]};
  } catch (error) {throw error.code?.startsWith('AUTOMATION_RESTORE_') ? error : fault();}
}
module.exports = {markRestoredDirectory, reviewRestoredAutomations};
