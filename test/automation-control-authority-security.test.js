const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const { Accounts } = require('../lib/accounts');
const { createAdminRecheck } = require('../lib/admin-recheck');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createAutomationRoutes } = require('../lib/routes/automation');

const entityId = 'light.synthetic_authority', runId = 'synthetic-authority-run';
async function until(read) { for (let i = 0; i < 200; i++) { const value = read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 2)); } throw Error('Synthetic authority deadline'); }
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(t, { readEntity, legacy = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-automation-authority-')), accountFile = path.join(dataDir, 'accounts.json');
  const users = ['a', 'b'].map(id => ({ id: 'synthetic-admin-' + id, username: 'synthetic_' + id, role: 'admin', salt: 'synthetic-unused', hash: '0'.repeat(128) })); fs.writeFileSync(accountFile, JSON.stringify({ users }));
  const accounts = new Accounts(accountFile), tokens = ['a'.repeat(64), 'b'.repeat(64)]; users.forEach((user, i) => accounts.sessions.set(tokens[i], { userId: user.id, expires: Date.now() + 60000 }));
  const db = new DatabaseSync(path.join(dataDir, 'runs.sqlite')), records = createAutomationRunStore({ db }), runtime = createAutomationRuntime({ journal: records });
  records.begin({ id: runId, episode: runId, kind: 'rule', mode: 'auto' }); assert.equal(records.acquire(runId, entityId), true); records.action(runId, entityId, { status: 'uncertain' }); records.finish(runId, 'uncertain'); runtime.setPaused(true, records.control().revision);
  const security = { localOnly: true, accessToken: '' }, authorizeAdmin = createAdminRecheck({ accounts, security }); let lastRequest, reads = 0, admissions = 0;
  const getEntity = async id => { reads++; assert.equal(id, entityId); return readEntity ? readEntity(id) : { entity_id: id, state: 'off' }; };
  const route = createAutomationRoutes({ AutomationRuntime: runtime, getEntity, authorizeAdmin, AutomationEngine: { history: [] }, HomeState: {} }).find(route => route.name === 'automation common control'); assert.ok(route);
  const server = http.createServer((req, res) => { req.account = legacy ? { id: 'legacy-admin', role: 'admin' } : accounts.session(req); lastRequest = req; admissions++; const parsed = new URL(req.url, 'http://synthetic.invalid'); Promise.resolve(route.handle(req, res, { pathname: parsed.pathname, query: Object.fromEntries(parsed.searchParams) })).catch(() => { if (!res.headersSent) res.writeHead(500); res.end('{}'); }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const clients = [];
  t.after(async () => { clients.forEach(client => client.destroy()); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); runtime.stop(); db.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  async function begin(endpoint, body, { split = false, token = tokens[0], authorization } = {}) {
    const expected = admissions + 1, text = body === undefined ? '' : JSON.stringify(body); let responseResolve, responseReject;
    const response = new Promise((resolve, reject) => { responseResolve = resolve; responseReject = reject; });
    const request = http.request({ host: '127.0.0.1', port: server.address().port, path: endpoint, method: body === undefined ? 'GET' : 'POST', headers: { cookie: 'homesense_session=' + token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(authorization ? { authorization } : {}) } }, res => { let value = ''; res.setEncoding('utf8'); res.on('data', chunk => { value += chunk; }); res.on('end', () => responseResolve({ status: res.statusCode, body: value ? JSON.parse(value) : null })); }); request.on('error', responseReject); clients.push(request);
    if (split) { request.flushHeaders(); request.write(text.slice(0, Math.max(1, Math.floor(text.length / 2)))); } else request.end(text);
    await until(() => admissions >= expected); return { response, finish() { request.end(text.slice(Math.max(1, Math.floor(text.length / 2)))); } };
  }
  function revoke(mode) {
    if (mode === 'logout') accounts.sessions.delete(tokens[0]);
    if (mode === 'disabled') accounts.disable(users[0].id, true, users[1].id);
    if (mode === 'demoted') accounts.users.find(user => user.id === users[0].id).role = 'member';
    if (mode === 'expired') accounts.sessions.set(tokens[0], { userId: users[0].id, expires: Date.now() - 1 });
    if (mode === 'different-admin') { lastRequest.headers.cookie = 'homesense_session=' + tokens[1]; lastRequest.account = accounts.session(lastRequest); }
  }
  return { records, runtime, accounts, security, tokens, begin, revoke, reads: () => reads, locked: () => records.targets().some(target => target.entityId === entityId && target.runId === runId && target.uncertain) };
}

for (const mode of ['logout', 'disabled', 'demoted', 'expired', 'different-admin']) test(`real HTTP slow-body resume rejects ${mode} before changing durable pause state`, async t => {
  const f = await fixture(t), before = f.records.control(), request = await f.begin('/api/automation/control', { paused: false, revision: before.revision }, { split: true }); f.revoke(mode); request.finish();
  const response = await request.response; assert.equal(response.status, 403); assert.deepEqual(f.records.control(), before); assert.equal(f.locked(), true); assert.equal(f.reads(), 0);
});

for (const mode of ['logout', 'disabled', 'demoted', 'expired', 'different-admin']) test(`real HTTP acknowledge after an awaited entity read rejects ${mode} without clearing the uncertain lease`, async t => {
  const waiting = deferred(), f = await fixture(t, { readEntity: () => waiting.promise }), before = f.records.control();
  const request = await f.begin('/api/automation/targets/acknowledge', { entityId, runId, acknowledge: true }); await until(() => f.reads() === 1); f.revoke(mode); waiting.resolve({ entity_id: entityId, state: 'off' });
  const response = await request.response; assert.equal(response.status, 403); assert.equal(f.locked(), true); assert.equal(f.records.get(runId).acknowledgedAt, undefined); assert.deepEqual(f.records.control(), before);
});

test('a revoked slow-body acknowledgement never initiates a device read or resolves the lock', async t => {
  const f = await fixture(t), request = await f.begin('/api/automation/targets/acknowledge', { entityId, runId, acknowledge: true }, { split: true }); f.revoke('logout'); request.finish(); assert.equal((await request.response).status, 403); assert.equal(f.reads(), 0); assert.equal(f.locked(), true);
});

test('failed, mismatched or unknown HA reads preserve the uncertain lock and never claim acknowledgement', async t => {
  for (const result of [null, { entity_id: 'light.synthetic_other', state: 'off' }, { entity_id: entityId, state: 'unknown' }, new Error('Synthetic read failed')]) {
    const f = await fixture(t, { readEntity: async () => { if (result instanceof Error) throw result; return result; } }), request = await f.begin('/api/automation/targets/acknowledge', { entityId, runId, acknowledge: true });
    assert.equal((await request.response).status, 409); assert.equal(f.locked(), true); assert.equal(f.records.get(runId).acknowledgedAt, undefined);
  }
});

test('a fresh independent administrator request retains normal resume and acknowledgement without dispatching a device action', async t => {
  const f = await fixture(t); f.revoke('logout'); const before = f.records.control(), resumed = await f.begin('/api/automation/control', { paused: false, revision: before.revision }, { token: f.tokens[1] });
  const first = await resumed.response; assert.equal(first.status, 200); assert.equal(first.body.deviceAction, false); assert.equal(f.records.control().paused, false);
  const acknowledged = await f.begin('/api/automation/targets/acknowledge', { entityId, runId, acknowledge: true }, { token: f.tokens[1] }); const second = await acknowledged.response; assert.equal(second.status, 200); assert.equal(second.body.acknowledged, true); assert.equal(second.body.deviceAction, false); assert.equal(f.locked(), false); assert.equal(f.reads(), 1);
});

test('legacy loopback without a configured credential is not administrator authority and token rotation revokes a pending request', async t => {
  const f = await fixture(t, { legacy: true }), before = f.records.control(); let request = await f.begin('/api/automation/control', { paused: false, revision: before.revision }); assert.equal((await request.response).status, 403); assert.deepEqual(f.records.control(), before);
  f.security.accessToken = 'synthetic-original-token'; request = await f.begin('/api/automation/control', { paused: false, revision: before.revision }, { split: true, authorization: 'Bearer synthetic-original-token' }); f.security.accessToken = 'synthetic-rotated-token'; request.finish(); assert.equal((await request.response).status, 403); assert.deepEqual(f.records.control(), before);
});
