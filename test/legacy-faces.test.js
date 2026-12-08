const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createFaceIdentity} = require('../lib/services/face-identity');
const {createFacesRoutes} = require('../lib/routes/faces');
function fixture(t, data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-legacy-faces-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'legacy-index.json');
  if (data) fs.writeFileSync(file, JSON.stringify(data));
  const faces = createFaceIdentity({FACE_DATA_DIR: dir, FACE_INDEX_PATH: file,
    execFile() {throw Error('legacy helpers must not run');}});
  faces.load();
  return {faces, dir, file};
}
const record = (id, extra = {}) => ({id, name: 'Synthetic Same Name', createdAt: 1, ...extra});
async function request(routes, pathname, method = 'GET') {
  let status, data, headers, resumed = false;
  const req = {method, resume() {resumed = true;}, on() {throw Error('retired uploads must not be parsed');}};
  const route = routes.find(item => item.matches(req, pathname));
  assert.ok(route);
  await route.handle(req, {writeHead(code, values) {status = code; headers = values;}, end(value) {data = JSON.parse(value);}}, {pathname});
  return {status, data, headers, resumed};
}

test('legacy load preserves duplicate names and exact file contents without writing', t => {
  const raw = {version: 1, note: 'synthetic-preserved-metadata', people: [record('synthetic-a'), record('synthetic-b')]};
  const f = fixture(t, raw); const before = fs.readFileSync(f.file, 'utf8');
  f.faces.load(); assert.equal(f.faces.people.length, 2);
  assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(f.dir), ['legacy-index.json']);
  assert.equal(f.faces.people[0].memberId, undefined); assert.equal(f.faces.people[0].identityEligible, false);
});

test('retired service cannot enroll, recognize, automatically update or save legacy records', async t => {
  const f = fixture(t, {people: [record('synthetic-a')]});
  const before = fs.readFileSync(f.file, 'utf8');
  for (const action of ['enroll', 'update', 'save', 'recognize']) assert.throws(() => f.faces[action](), error => error.status === 410);
  for (const action of ['enrollFromSnapshot', 'recognizeAsync']) await assert.rejects(f.faces[action](), error => error.status === 410);
  assert.equal(f.faces.refreshRecognition('unread-snapshot'), null); assert.equal(f.faces.lastRecognition, null);
  assert.equal(fs.readFileSync(f.file, 'utf8'), before); assert.equal(fs.readdirSync(f.dir).length, 1);
});

test('legacy metadata export omits unknown fields, images, vectors and account bindings', async t => {
  const f = fixture(t, {people: [record('synthetic-a', {memberId: 'synthetic-account', vector: [1,2], image: 'synthetic-image',
    samples: [{id: 'synthetic-sample', source: 'upload', vector: [3,4], privatePath: '/synthetic/path'}]})]});
  const result = await request(createFacesRoutes({FaceIdentity: f.faces}), '/api/faces/export');
  assert.equal(result.status, 200); assert.match(result.headers['Content-Disposition'], /attachment/);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.data.includesBiometricFeatures, false); assert.equal(result.data.includesPhotos, false);
  assert.equal(result.data.identityEligible, false); assert.equal(result.data.registrationUrl, '/account');
  const text = JSON.stringify(result.data);
  assert.doesNotMatch(text, /synthetic-account|synthetic-image|privatePath|vector/);
});

test('legacy revoke preserves unrelated raw records and only deletes safe unshared sample files', t => {
  const other = record('synthetic-b', {extra: {preserved: true}, samples: [{id: 'synthetic-shared'}]});
  const f = fixture(t, {version: 1, unknown: 'preserved', people: [record('synthetic-a', {samples: [
    {id: 'synthetic-removed'}, {id: 'synthetic-shared'}, {id: '../synthetic-outside'}, null]}), other]});
  fs.writeFileSync(path.join(f.dir, 'synthetic-removed.faceprint'), 'synthetic-feature');
  fs.writeFileSync(path.join(f.dir, 'synthetic-shared.faceprint'), 'synthetic-feature');
  assert.equal(f.faces.remove('synthetic-a'), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file, 'utf8')), {version: 1, unknown: 'preserved', people: [other]});
  assert.equal(fs.existsSync(path.join(f.dir, 'synthetic-removed.faceprint')), false);
  assert.equal(fs.existsSync(path.join(f.dir, 'synthetic-shared.faceprint')), true);
  assert.equal(f.faces.remove('../synthetic-outside'), false);
});

test('unreadable legacy index is not silently rewritten and reports actionable read failure', async t => {
  const f = fixture(t); fs.writeFileSync(f.file, '{synthetic broken'); f.faces.load();
  assert.match(f.faces.loadError, /原文件未修改/); assert.throws(() => f.faces.remove('synthetic-a'));
  const response = await request(createFacesRoutes({FaceIdentity: f.faces}), '/api/faces');
  assert.equal(response.status, 503); assert.equal(fs.readFileSync(f.file, 'utf8'), '{synthetic broken');
});

test('both old enrollment APIs and recognition return 410 without consuming media or calling service', async () => {
  const routes = createFacesRoutes({FaceIdentity: {}});
  for (const action of ['enroll', 'enroll-camera', 'recognize']) {
    const response = await request(routes, '/api/faces/' + action, 'POST');
    assert.equal(response.status, 410); assert.equal(response.resumed, true);
    assert.equal(response.data.registrationUrl, '/account'); assert.equal(response.data.identityEligible, false);
    assert.match(response.data.error, /不代表当前成员身份.*不用于个人偏好/);
  }
});

test('legacy listing, export, revoke and retired endpoints retain dispatcher admin boundary', async () => {
  const {handleAccountRequest} = require('../lib/account-routes');
  const {Accounts} = require('../lib/accounts');
  for (const role of ['guest', 'member', 'admin']) for (const [pathname, method] of [
    ['/api/faces', 'GET'], ['/api/faces/export', 'GET'], ['/api/faces/synthetic-a', 'DELETE'],
    ['/api/faces/enroll', 'POST'], ['/api/faces/enroll-camera', 'POST'], ['/api/faces/recognize', 'POST'],
  ]) {
    let status;
    const handled = await handleAccountRequest({method, headers: {host: 'localhost'}},
      {writeHead(code) {status = code;}, end() {}}, {pathname, root: process.cwd(), security: {localOnly: true},
        accounts: {enabled: true, session: () => ({role}), allowed: Accounts.prototype.allowed}});
    assert.equal(handled, role !== 'admin'); if (role !== 'admin') assert.equal(status, 403);
  }
});

test('feature cleanup failure keeps revocation record and permits a safe retry', async t => {
  const f = fixture(t, {people: [record('synthetic-a', {samples: [{id: 'synthetic-sample'}]})]});
  const sample = path.join(f.dir, 'synthetic-sample.faceprint'); fs.mkdirSync(sample);
  const routes = createFacesRoutes({FaceIdentity: f.faces});
  assert.equal((await request(routes, '/api/faces/synthetic-a', 'DELETE')).status, 503);
  assert.equal(f.faces.people.length, 1); assert.equal(JSON.parse(fs.readFileSync(f.file, 'utf8')).people.length, 1);
  fs.rmdirSync(sample); fs.writeFileSync(sample, 'synthetic-feature');
  assert.equal((await request(routes, '/api/faces/synthetic-a', 'DELETE')).status, 200);
  assert.equal(f.faces.people.length, 0); assert.equal(fs.existsSync(sample), false);
});
