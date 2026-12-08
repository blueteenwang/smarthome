const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { ROOT_FILES, PUBLIC_TREE_FILES } = require('../lib/preview-bundle');
const repo = path.resolve(__dirname, '..');
const dataAdmin = path.join(repo, 'scripts/data-admin.js');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'synthetic-release-security-')), source = path.join(root, 'source'); fs.mkdirSync(source);
  t.after(() => fs.rmSync(root, { recursive: true, force: true })); fs.writeFileSync(path.join(source, 'config.json'), JSON.stringify({ server: { host: '127.0.0.1', port: 0 }, automation: { enabled: false } }));
  return { root, source, run(command, from, to, extra = '--service-stopped') { return spawnSync(process.execPath, [dataAdmin, command, from, to, extra], { encoding: 'utf8', cwd: repo, env: { PATH: process.env.PATH, LANG: 'C' } }); } };
}

test('the public candidate inventory contains current scope helpers and closes over direct local runtime module dependencies', () => {
  const files = new Set([...ROOT_FILES, ...PUBLIC_TREE_FILES]);
  for (const file of ['lib/photo-link-scope.js', 'lib/room-confirmed-links.js', 'lib/admin-recheck.js', 'lib/automation-restore-review.js', 'home3d/local-plan-review.mjs']) assert.ok(files.has(file), file);
  for (const relative of files) {
    // Tool scripts may contain node -e programs whose imports resolve from a
    // separately declared working directory. Check direct application modules.
    if (!/\.(?:js|mjs)$/.test(relative) || relative.startsWith('scripts/')) continue;
    const source = fs.readFileSync(path.join(repo, relative), 'utf8');
    for (const match of source.matchAll(/(?:\brequire\(\s*|\bfrom\s*|\bimport\(\s*)['"](\.[^'"]+)['"]/g)) {
      const base = path.resolve(repo, path.dirname(relative), match[1]), resolved = [base, base + '.js', base + '.mjs', path.join(base, 'index.js')].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
      assert.ok(resolved, relative + ' local dependency is missing'); assert.ok(files.has(path.relative(repo, resolved)), relative + ' local dependency is outside candidate inventory');
    }
  }
});

test('a stale legacy SQLite cannot hide the active modern canonical store from the offline backup guard', t => {
  const f = fixture(t); fs.mkdirSync(path.join(f.source, 'runtime'));
  const legacy = new DatabaseSync(path.join(f.source, 'automation-store.sqlite')); legacy.exec('CREATE TABLE synthetic_legacy(id INTEGER)'); legacy.close();
  const active = new DatabaseSync(path.join(f.source, 'runtime/automation-store.sqlite'));
  try {
    active.exec('CREATE TABLE synthetic_current(id INTEGER); PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; INSERT INTO synthetic_current VALUES (1)');
    const destination = path.join(f.root, 'must-not-copy-live-runtime'), result = f.run('backup', f.source, destination);
    assert.equal(result.status, 1, 'all canonical store locations must be checked, not just the first existing legacy file'); assert.equal(fs.existsSync(destination), false);
  } finally { active.exec('ROLLBACK'); active.close(); }
});

test('offline CLI rejects source descendants, existing destinations, linked data and missing explicit stop confirmation', t => {
  const f = fixture(t), existing = path.join(f.root, 'existing'); fs.mkdirSync(existing); fs.writeFileSync(path.join(existing, 'synthetic-sentinel'), 'preserve');
  for (const destination of [f.source, path.join(f.source, 'nested'), existing]) assert.equal(f.run('backup', f.source, destination).status, 1);
  assert.equal(f.run('backup', f.source, path.join(f.root, 'missing-confirmation'), '--synthetic-no-confirmation').status, 1);
  const external = path.join(f.root, 'synthetic-outside'); fs.writeFileSync(external, 'synthetic-private-only'); fs.symlinkSync(external, path.join(f.source, 'accounts.json'));
  assert.equal(f.run('backup', f.source, path.join(f.root, 'linked-backup')).status, 1); assert.equal(fs.readFileSync(path.join(existing, 'synthetic-sentinel'), 'utf8'), 'preserve'); assert.equal(fs.readFileSync(external, 'utf8'), 'synthetic-private-only');
});
