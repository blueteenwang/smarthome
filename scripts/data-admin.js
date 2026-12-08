#!/usr/bin/env node
// Run only while HomeSense is stopped. Backups contain private household data.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const files = ['restore-review.json', 'ha-space-source.json', 'automation-store.sqlite', 'automation-store.sqlite-journal', 'household-care.json', 'model-usage.sqlite', 'model-usage.sqlite-wal', 'model-usage.sqlite-shm', 'personal-memory.sqlite', 'personal-memory.sqlite-wal', 'personal-memory.sqlite-shm', 'accounts.json', 'accounts.json.sessions.json', '.env', 'config.json', 'memory.json', 'activity-history.json', 'decision-quality.json', 'home-state.json', 'home-events.json', 'nova-runtime.sqlite', 'nova-runtime.sqlite-wal', 'nova-runtime.sqlite-shm'];
const dirs = ['home3d-data', 'config', 'runtime', 'face-data', 'member-features'];
function copy(source, target) {
  let entry;
  try { entry = fs.lstatSync(source); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (entry.isSymbolicLink()) throw new Error('Symbolic links are not supported: ' + source);
  if (entry.isDirectory()) {
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
    for (const name of fs.readdirSync(source)) copy(path.join(source, name), path.join(target, name));
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(target, 0o600);
  }
}
function inventory(root, relative = '') {
  return fs.readdirSync(path.join(root, relative)).sort().flatMap(name => {
    const rel = path.join(relative, name), full = path.join(root, rel);
    if (fs.lstatSync(full).isSymbolicLink()) throw new Error('Symbolic links are not supported');
    return fs.statSync(full).isDirectory() ? inventory(root, rel) : [{ path: rel, sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') }];
  });
}
function entryAt(file) {
  try { return fs.lstatSync(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function sameDirectory(file, expected) {
  const current = entryAt(file);
  return current?.isDirectory() && !current.isSymbolicLink() && current.dev === expected.dev && current.ino === expected.ino;
}
function stageAndPublish(destination, operation, prepare) {
  const stage = fs.mkdtempSync(path.join(path.dirname(destination), '.homesense-' + operation + '-'));
  fs.chmodSync(stage, 0o700);
  const stageEntry = fs.lstatSync(stage);
  let reservation;
  try {
    prepare(stage);
    // An exclusive empty reservation prevents competing operations/creators from
    // claiming this target. Never rename over a target we did not create.
    fs.mkdirSync(destination, { mode: 0o700 });
    reservation = fs.lstatSync(destination);
    if (!sameDirectory(destination, reservation) || fs.readdirSync(destination).length) throw new Error('Destination changed before publication');
    // Node has no portable directory RENAME_NOREPLACE. This coordinates normal
    // creators, not hostile replacement after the final identity check.
    fs.renameSync(stage, destination);
  } finally {
    // Never recursively clean the destination: a concurrent writer may own it
    // or have added content. Only remove our exact, still-empty reservation.
    if (reservation && sameDirectory(destination, reservation)) {
      try { fs.rmdirSync(destination); } catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
    }
    if (sameDirectory(stage, stageEntry)) fs.rmSync(stage, { recursive: true, force: true });
  }
}
function restore(source, destination, actual) {
  stageAndPublish(destination, 'restore', stage => {
    for (const item of actual) copy(path.join(source, item.path), path.join(stage, item.path));
    if (JSON.stringify(inventory(stage)) !== JSON.stringify(actual)) throw new Error('Restored checksum verification failed');
    const marker = require('../lib/automation-restore-review').markRestoredDirectory(stage);
    for (const dir of [stage, ...(entryAt(path.join(stage, 'runtime')) ? [path.join(stage, 'runtime')] : [])]) {
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'restore-review.json'), 'utf8'));
      if (saved.status !== 'pending' || saved.restoreId !== marker.restoreId) throw new Error('Restore review marker verification failed');
    }
  });
}
function migrationPlan(source) {
  for (const name of ['config', 'runtime']) {
    if (entryAt(path.join(source, name))?.isSymbolicLink()) throw new Error('Symbolic links are not supported');
  }
  const configSource = entryAt(path.join(source, 'config/config.json')) ? 'config/config.json' : 'config.json';
  if (!entryAt(path.join(source, configSource))) throw new Error('No configuration found');
  const plan = [[configSource, 'config/config.json'], ['.env', '.env']];
  for (const name of [...files.filter(name => !['config.json', '.env'].includes(name)), 'face-data', 'home3d-data', 'member-features']) {
    const modern = path.join('runtime', name);
    plan.push([entryAt(path.join(source, modern)) ? modern : name, path.join('runtime', name)]);
  }
  plan.push(['restore-review.json', 'restore-review.json'], ['config/restore-review.json', 'config/restore-review.json']);
  return plan;
}
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
function migrationInventory(source, plan) {
  return plan.flatMap(([from, to]) => {
    const full = path.join(source, from), entry = entryAt(full);
    if (!entry) return [];
    if (entry.isSymbolicLink()) throw new Error('Symbolic links are not supported');
    return entry.isDirectory() ? inventory(full).map(item => ({...item, path: path.join(to, item.path)})) :
      [{path: to, sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}];
  }).sort(byPath);
}
function migrate(source, destination) {
  const plan = migrationPlan(source), expected = migrationInventory(source, plan);
  stageAndPublish(destination, 'migrate', stage => {
    for (const [from, to] of plan) copy(path.join(source, from), path.join(stage, to));
    fs.mkdirSync(path.join(stage, 'runtime'), {recursive: true, mode: 0o700});
    for (const name of ['snapshots', 'audio']) fs.mkdirSync(path.join(stage, name), {mode: 0o700});
    // Verify all supported mapped content, including accounts, sessions and
    // layout, before exposing configuration at the requested startup path.
    if (JSON.stringify(inventory(stage).sort(byPath)) !== JSON.stringify(expected) ||
        JSON.stringify(migrationPlan(source)) !== JSON.stringify(plan) ||
        JSON.stringify(migrationInventory(source, plan)) !== JSON.stringify(expected)) {
      throw new Error('Migration checksum verification failed');
    }
  });
}
function main([command, sourceArg, destinationArg, confirmation]) {
  if (!['backup', 'restore', 'migrate'].includes(command) || !sourceArg || !destinationArg || confirmation !== '--service-stopped') {
    throw new Error('Usage: node scripts/data-admin.js backup|restore|migrate SOURCE NEW_DESTINATION --service-stopped');
  }
  const source = fs.realpathSync(sourceArg);
  const destination = path.join(fs.realpathSync(path.dirname(path.resolve(destinationArg))), path.basename(destinationArg));
  if (destination === source || destination.startsWith(source + path.sep)) throw new Error('Destination must be outside source');
  if (entryAt(destination)) throw new Error('Destination must not exist; existing data is never overwritten');
  // The canonical store holds an exclusive connection while running. Never copy
  // it as a live raw file, even when an operator passed the offline flag.
  const storeFiles=[path.join(source,'automation-store.sqlite'),path.join(source,'runtime','automation-store.sqlite')].filter(file=>fs.existsSync(file));
  for(const storeFile of storeFiles){
    if(fs.lstatSync(storeFile).isSymbolicLink())throw new Error('Symbolic links are not supported');
    const {DatabaseSync}=require('node:sqlite');let probe;
    try{probe=new DatabaseSync(storeFile,{readOnly:true});probe.prepare('SELECT count(*) FROM sqlite_master').get();}
    catch{throw new Error('Automation storage is busy or invalid; stop the service before backup/restore');}
    finally{probe?.close();}
  }
  if (command === 'restore') {
    const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json')));
    if (manifest.format !== 'homesense-backup-v1' || !Array.isArray(manifest.files)) throw new Error('Invalid backup');
    const actual = inventory(source).filter(item => item.path !== 'manifest.json');
    if (JSON.stringify(actual) !== JSON.stringify(manifest.files)) throw new Error('Backup checksum verification failed');
    restore(source, destination, actual);
  } else if (command === 'backup') {
    if (!fs.existsSync(path.join(source, 'config.json')) && !fs.existsSync(path.join(source, 'config/config.json'))) throw new Error('No configuration found');
    fs.mkdirSync(destination, { mode: 0o700 });
    for (const name of [...files, ...dirs]) copy(path.join(source, name), path.join(destination, name));
    fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify({ format: 'homesense-backup-v1', createdAt: new Date().toISOString(), files: inventory(destination) }, null, 2), { mode: 0o600 });
  } else {
    migrate(source, destination);
  }
  console.log(command + ' complete: ' + destination);
}
try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
