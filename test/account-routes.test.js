const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Accounts } = require('../lib/accounts');
const { handleAccountRequest } = require('../lib/account-routes');
test('account lifecycle and role restrictions through HTTP', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-route-test-'));
  const accounts = new Accounts(path.join(dir, 'accounts.json'));
  const server = http.createServer(async (req, res) => {
    const handled = await handleAccountRequest(req, res, { accounts, security: { localOnly: true, accessToken: '' }, pathname: new URL(req.url, 'http://localhost').pathname, root: path.resolve('.') });
    if (!handled) { res.writeHead(200); res.end('dashboard'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(route, method = 'GET', input, cookie) {
    return fetch(base + route, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: input ? JSON.stringify(input) : undefined });
  }
  for (const asset of ['/appearance.js', '/design-system.css']) {
    const response = await request(asset);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), asset.endsWith('.js') ? /javascript/ : /text\/css/);
  }
  assert.equal((await request('/')).headers.get('location'), '/setup');
  assert.equal((await request('/api/auth/setup', 'POST', { username: 'admin-test', password: 'synthetic-original-123' })).status, 201);
  const login = await request('/api/auth/login', 'POST', { username: 'admin-test', password: 'synthetic-original-123' });
  const adminCookie = login.headers.get('set-cookie').split(';')[0];
  const memberResult = await request('/api/auth/users', 'POST', { username: 'member-test', password: 'synthetic-member-123' }, adminCookie);
  const member = (await memberResult.json()).user;
  const memberLogin = await request('/api/auth/login', 'POST', { username: 'member-test', password: 'synthetic-member-123' });
  const memberCookie = memberLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/auth/users', 'GET', null, memberCookie)).status, 403);
  assert.equal((await request('/api/command', 'POST', {}, memberCookie)).status, 403);
  assert.match(await (await request('/', 'GET', null, memberCookie)).text(), /你的家庭账号/);
  assert.equal((await request('/api/auth/users/' + member.id, 'PATCH', { disabled: true }, adminCookie)).status, 200);
  assert.equal((await request('/api/auth/me', 'GET', null, memberCookie)).status, 401);
  assert.equal((await request('/api/auth/login', 'POST', { username: 'member-test', password: 'synthetic-member-123' })).status, 401);
  const admin = accounts.users.find(u => u.role === 'admin');
  assert.equal((await request('/api/auth/users/' + admin.id, 'PATCH', { disabled: true }, adminCookie)).status, 400);
  assert.throws(() => accounts.disable(admin.id, true, 'different-actor'));
  assert.equal((await request('/api/auth/password', 'POST', { currentPassword: 'wrong', newPassword: 'synthetic-changed-123' }, adminCookie)).status, 400);
  assert.equal((await request('/api/auth/password', 'POST', { currentPassword: 'synthetic-original-123', newPassword: 'synthetic-changed-123' }, adminCookie)).status, 200);
  assert.equal((await request('/api/auth/me', 'GET', null, adminCookie)).status, 401);
  assert.equal((await request('/api/auth/login', 'POST', { username: 'admin-test', password: 'synthetic-original-123' })).status, 401);
  assert.equal((await request('/api/auth/login', 'POST', { username: 'admin-test', password: 'synthetic-changed-123' })).status, 200);
});
