const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { probe } = require('../scripts/container-smoke-state');
function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-container-state-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const configPath = path.join(dataDir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ perception: { enabled: false }, audio: { enabled: false }, voiceControl: { enabled: false } }));
  const db = new DatabaseSync(path.join(dataDir, 'automation-store.sqlite'));
  db.exec('CREATE TABLE automation_aggregates(id TEXT PRIMARY KEY,body TEXT NOT NULL)'); db.close();
  return { dataDir, configPath };
}
function recover(f) {
  const db = new DatabaseSync(path.join(f.dataDir, 'automation-store.sqlite'));
  try { require('../lib/automation-run-store').createAutomationRunStore({ db }); } finally { db.close(); }
}
function change(f, file, sql) { const db = new DatabaseSync(path.join(f.dataDir, file)); try { db.exec(sql); } finally { db.close(); } }
test('synthetic smoke verifies real business rows after closing and reopening SQLite', t => {
  const f = fixture(t); assert.equal(probe({ ...f, seed: true }).persistedRun, true);
  assert.throws(() => probe(f), /interrupted/);
  recover(f);
  assert.deepEqual(probe(f), { perceptionDisabled: true, persistedUsage: true, persistedPause: true, persistedRun: true, noExecutionGrant: true });
});
test('smoke rejects lost state, resumed pause, new model calls and expanded grants', t => {
  for (const mutate of [
    f => change(f, 'model-usage.sqlite', 'DELETE FROM inference_usage'),
    f => change(f, 'model-usage.sqlite', 'INSERT INTO inference_usage(ts,model,type,deployment,status) VALUES(1,\'extra\',\'extra\',\'local\',\'ok\')'),
    f => change(f, 'automation-store.sqlite', 'UPDATE automation_control SET paused=0'),
    f => change(f, 'automation-store.sqlite', 'DELETE FROM automation_runs'),
    f => change(f, 'automation-store.sqlite', `INSERT INTO automation_aggregates VALUES('synthetic', '{"mode":"auto","authorization":{"status":"valid"}}')`),
    f => fs.writeFileSync(f.configPath, JSON.stringify({ perception: { enabled: true } })),
  ]) { const f = fixture(t); probe({ ...f, seed: true }); recover(f); mutate(f); assert.throws(() => probe(f)); }
});

test('smoke probe CLI rejects missing, repeated and unknown phases before reading data', () => {
  const { spawnSync } = require('node:child_process');
  for (const args of [[], ['--typo'], ['--seed', '--verify']]) {
    const result = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/container-smoke-state.js'), ...args], { encoding: 'utf8', env: {} });
    assert.equal(result.status, 2); assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Usage:/); assert.doesNotMatch(result.stderr, /\/Users\/|config\.json/);
  }
});
test('importing the probe performs no data reads, writes or directory creation', () => {
  const { spawnSync } = require('node:child_process');
  const file = path.resolve(__dirname, '../scripts/container-smoke-state.js');
  const code = `const fs=require('node:fs'),assert=require('node:assert/strict');require('node:path');const original=fs.readFileSync;fs.readFileSync=(file,...args)=>{assert.equal(file,${JSON.stringify(file)});return original(file,...args)};for(const key of ['writeFileSync','mkdirSync','openSync'])fs[key]=()=>{throw Error('unexpected data access')};require(${JSON.stringify(file)});`;
  const result = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout, '');
});
