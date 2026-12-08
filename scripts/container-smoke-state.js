// Synthetic offline probes only. Importing never opens household data or a database.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const RUN_ID = 'synthetic-container-smoke-run';
function probe({ configPath, dataDir, seed = false }) {
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(config.perception?.enabled, false, 'Perception must remain disabled');
  assert.equal(config.audio?.enabled, false, 'Audio must remain disabled');
  assert.equal(config.voiceControl?.enabled, false, 'Voice must remain disabled');
  const { DatabaseSync } = require('node:sqlite');
  const usagePath = path.join(dataDir, 'model-usage.sqlite');
  const storePath = path.join(dataDir, 'automation-store.sqlite');
  if (seed) {
    const { createTokenUsage } = require('../lib/services/token-usage');
    const usage = createTokenUsage({ config, filePath: usagePath });
    try { usage.load(); usage.record('synthetic-smoke-model', 'synthetic-smoke', 17, 5, { deployment: 'local' }); }
    finally { usage.close(); }
    const db = new DatabaseSync(storePath);
    try {
      const store = require('../lib/automation-run-store').createAutomationRunStore({ db });
      store.setPaused(true, store.control().revision);
      store.begin({ id: RUN_ID, episode: RUN_ID, kind: 'structured', definitionId: 'synthetic-smoke-definition', mode: 'suggest' });
    } finally { db.close(); }
  }
  const usage = new DatabaseSync(usagePath, { readOnly: true });
  try {
    const rows = usage.prepare('SELECT model,type,deployment,prompt,completion,cost FROM inference_usage').all();
    assert.equal(rows.length, 1, 'Unexpected background model usage or lost ledger');
    assert.deepEqual({ ...rows[0] }, { model: 'synthetic-smoke-model', type: 'synthetic-smoke', deployment: 'local', prompt: 17, completion: 5, cost: 0 });
    assert.equal(usage.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { usage.close(); }
  const db = new DatabaseSync(storePath, { readOnly: true });
  try {
    const control = db.prepare('SELECT paused,revision FROM automation_control WHERE id=1').get();
    assert.equal(control.paused, 1, 'Common pause must survive recreation');
    assert.equal(control.revision, 2);
    const run = JSON.parse(db.prepare('SELECT body FROM automation_runs WHERE id=?').get(RUN_ID).body);
    assert.equal(run.status, seed ? 'running' : 'interrupted');
    if (!seed) assert.equal(run.reason, 'process-restart'); assert.equal(run.mode, 'suggest'); assert.deepEqual(run.actions, []);
    const granted = db.prepare('SELECT body FROM automation_aggregates').all().map(row => JSON.parse(row.body));
    assert.equal(granted.some(item => item.mode === 'auto' || item.authorization?.status === 'valid'), false, 'Recreation must not grant execution');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { db.close(); }
  return { perceptionDisabled: true, persistedUsage: true, persistedPause: true, persistedRun: true, noExecutionGrant: true };
}
function main(args = process.argv.slice(2)) {
  if (args.length !== 1 || !['--seed', '--verify'].includes(args[0])) {
    console.error('Usage: container-smoke-state.js --seed|--verify'); return 2;
  }
  try { console.log(JSON.stringify(probe({ configPath: process.env.HOMESENSE_CONFIG_PATH, dataDir: process.env.HOMESENSE_DATA_DIR, seed: args[0] === '--seed' }))); return 0; }
  catch { console.error('Synthetic container state verification failed'); return 1; }
}
if (require.main === module) process.exitCode = main();
module.exports = { probe, main };
