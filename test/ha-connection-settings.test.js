const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Readable } = require('node:stream');
const { createSettingsRoutes } = require('../lib/routes/settings');
const actor = { id: 'synthetic-admin', role: 'admin' };
function fixture(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-settings-source-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, 'config.json');
  const config = { homeAssistant: { url: 'http://synthetic-old.invalid', token: 'synthetic-secret-old' }, camera: { streamFps: 10 }, ai: { model: 'synthetic-model' }, spaceRegistry: { revision: 9, bindings: { 'light.synthetic': 'synthetic-room' } } };
  fs.writeFileSync(configPath, JSON.stringify(config));
  const events = []; let current = actor;
  const routes = createSettingsRoutes({ CONFIG_PATH: configPath, config, accounts: { session: () => current }, MediaHub: { restart: () => events.push('media') },
    beforeHaConnectionChanged: () => events.push('revoke'), onHaConnectionChanged: () => events.push('reconnect'),
    write: (file, value) => { events.push('persist'); fs.writeFileSync(file, JSON.stringify(value)); }, ...overrides });
  async function invoke(patch, duringUpload) {
    const payload = Buffer.from(JSON.stringify(patch));
    const req = Readable.from((async function* () { yield payload; duringUpload?.(); })());
    req.method = 'PUT'; req.account = actor;
    let status, body;
    await routes.find(route => route.matches(req, '/api/settings')).handle(req, { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } }, { pathname: '/api/settings' });
    return { status, body };
  }
  return { config, configPath, events, invoke, changeActor(value) { current = value; } };
}
test('changing HA source revokes before durable configuration and reconnect, preserving all space metadata', async t => {
  const f = fixture(t), before = structuredClone(f.config.spaceRegistry);
  const response = await f.invoke({ homeAssistant: { url: 'http://synthetic-new.invalid/', token: 'synthetic-secret-new' } });
  assert.equal(response.status, 200); assert.equal(response.body.saved, true);
  assert.deepEqual(f.events, ['revoke', 'persist', 'reconnect']);
  assert.deepEqual(f.config.spaceRegistry, before);
  assert.equal(JSON.parse(fs.readFileSync(f.configPath)).homeAssistant.url, 'http://synthetic-new.invalid');
  assert.equal(JSON.stringify(response.body).includes('synthetic-secret'), false);
});
test('failed source revocation cannot switch the configuration or reconnect', async t => {
  const f = fixture(t, { beforeHaConnectionChanged() { throw Error('synthetic-private-failure'); } });
  const before = fs.readFileSync(f.configPath), response = await f.invoke({ homeAssistant: { token: 'synthetic-secret-new' } });
  assert.equal(response.status, 503); assert.deepEqual(f.events, []);
  assert.equal(f.config.homeAssistant.token, 'synthetic-secret-old'); assert.ok(before.equals(fs.readFileSync(f.configPath)));
  assert.equal(JSON.stringify(response.body).includes('synthetic-private-failure'), false);
});
test('failed persistence retains the old source and reports completed permission invalidation', async t => {
  const f = fixture(t, { write() { throw Error('synthetic-private-storage'); } });
  const before = fs.readFileSync(f.configPath), response = await f.invoke({ homeAssistant: { token: 'synthetic-secret-new' } });
  assert.equal(response.status, 503); assert.equal(response.body.grantsInvalidated, true);
  assert.deepEqual(f.events, ['revoke']); assert.equal(f.config.homeAssistant.token, 'synthetic-secret-old');
  assert.ok(before.equals(fs.readFileSync(f.configPath)));
});
test('a masked unchanged source or model-only change does not revoke HA permissions', async t => {
  const f = fixture(t);
  assert.equal((await f.invoke({ homeAssistant: { url: 'http://synthetic-old.invalid/', token: 'masked***token' } })).status, 200);
  assert.equal((await f.invoke({ llm: { analysisIntervalSec: 42 } })).status, 200);
  assert.deepEqual(f.events, ['persist', 'persist']);
});
test('settings recheck the account after upload and reject invalid source URLs before any side effect', async t => {
  const f = fixture(t);
  assert.equal((await f.invoke({ homeAssistant: { token: 'synthetic-new' } }, () => f.changeActor({ id: actor.id, role: 'member' }))).status, 401);
  assert.deepEqual(f.events, []);
  f.changeActor(actor);
  assert.equal((await f.invoke({ homeAssistant: { url: 'file:///synthetic' } })).status, 400);
  assert.deepEqual(f.events, []);
});
test('a reconnect failure reports a saved setting without claiming successful live recovery', async t => {
  const f = fixture(t, { onHaConnectionChanged() { throw Error('synthetic-connect-error'); } });
  const response = await f.invoke({ homeAssistant: { token: 'synthetic-secret-new' } });
  assert.equal(response.status, 200); assert.equal(response.body.saved, true); assert.equal(response.body.connectionRefreshFailed, true);
  assert.equal(f.config.homeAssistant.token, 'synthetic-secret-new');
});
test('a preview restart failure cannot claim the already durable settings were not saved', async t => {
  const f = fixture(t, { MediaHub: { restart() { throw Error('synthetic-preview-error'); } } });
  const response = await f.invoke({ camera: { previewFps: 12 } });
  assert.equal(response.status, 200); assert.equal(response.body.saved, true); assert.equal(response.body.previewRefreshFailed, true);
  assert.equal(JSON.parse(fs.readFileSync(f.configPath)).camera.streamFps, 12);
});
