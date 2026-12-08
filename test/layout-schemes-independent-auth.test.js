const test = require('node:test');
const assert = require('node:assert/strict');
const { createHome3dRoutes } = require('../lib/routes/home3d');

const schemeId = '11111111-1111-4111-8111-111111111111';
function fixture(authorize) {
  let live = true;
  const calls = [];
  const record = name => () => { calls.push(name); return { private: 'synthetic-layout' }; };
  const route = createHome3dRoutes({
    store: Object.fromEntries(['get', 'save', 'listSchemes', 'getScheme', 'createScheme', 'activateScheme', 'renameScheme', 'deleteScheme'].map(name => [name, record(name)])),
    authorizeAdmin: authorize || ((req, principal) => live && req.account?.id === principal.id && principal.role === 'admin'),
  })[0];
  async function run(path, method = 'GET', { onBody, account = { id: 'synthetic-admin', role: 'admin' } } = {}) {
    let status, result;
    const req = { method, account, headers: {}, async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify({ revision: 7, name: '虚构方案', layout: {} }));
      onBody?.(req);
    } };
    const res = { writeHead(value) { status = value; }, end(value) { result = JSON.parse(value); } };
    await route.handle(req, res, new URL(path, 'http://synthetic.invalid'));
    return { status, result };
  }
  return { run, calls, revoke() { live = false; } };
}

for (const [path, method] of [
  ['/api/home3d/schemes', 'POST'],
  [`/api/home3d/schemes/${schemeId}/activate`, 'POST'],
  [`/api/home3d/schemes/${schemeId}`, 'PATCH'],
  [`/api/home3d/schemes/${schemeId}`, 'DELETE'],
]) {
  test(`scheme write rechecks revocation after the complete body: ${method} ${path}`, async () => {
    const f = fixture();
    const response = await f.run(path, method, { onBody: () => f.revoke() });
    assert.equal(response.status, 403);
    assert.deepEqual(f.calls, []);
    assert.equal(JSON.stringify(response.result).includes('synthetic-layout'), false);
  });
  test(`a replacement administrator cannot inherit an in-flight scheme write: ${method} ${path}`, async () => {
    const f = fixture();
    const response = await f.run(path, method, { onBody: req => { req.account = { id: 'other-synthetic-admin', role: 'admin' }; } });
    assert.equal(response.status, 403);
    assert.deepEqual(f.calls, []);
  });
}

for (const path of ['/api/home3d/schemes', `/api/home3d/schemes/${schemeId}`]) {
  test(`scheme read rejects a non-administrator without reaching private data: ${path}`, async () => {
    const f = fixture();
    const response = await f.run(path, 'GET', { account: { id: 'synthetic-member', role: 'member' } });
    assert.equal(response.status, 403);
    assert.deepEqual(f.calls, []);
    assert.equal(JSON.stringify(response.result).includes('synthetic-layout'), false);
  });
}

test('scheme endpoints reject an asynchronous authorizer before reaching the store', async () => {
  const f = fixture(async () => true);
  const response = await f.run('/api/home3d/schemes');
  assert.equal(response.status, 403);
  assert.deepEqual(f.calls, []);
});
