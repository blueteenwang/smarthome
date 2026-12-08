const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createMemoryEngine } = require('../lib/services/home-memory');
const { createInsightsRoutes } = require('../lib/routes/insights');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-memory-synthetic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'memory.json');
  const data = { observations: [1, 2, 3].map(ts => ({ ts, scene: 'Synthetic room', suggestions: [{ action: 'Synthetic repeated suggestion', domain: 'light' }] })), feedback: [{ id: 'synthetic-feedback', text: 'Unassigned synthetic preference', rating: 1 }], preferences: [{ text: 'Unassigned synthetic legacy content' }], customLegacy: { retained: true } };
  const original = JSON.stringify(data);
  fs.writeFileSync(file, original);
  const engine = createMemoryEngine({ MEMORY_PATH: file }); engine.load();
  return { file, data, original, engine };
}
function response() {
  return { status: null, headers: {}, body: '', writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = JSON.parse(body); } };
}
test('legacy factory is read only, preserves unassigned archive and never mines repeated suggestions', t => {
  const { engine, file, original, data } = fixture(t);
  assert.equal(engine.recordObservation({ scene: 'New synthetic scene' }), false);
  for (const write of [() => engine.save(), () => engine.addFeedback({ text: 'new' }), () => engine.removeFeedback('synthetic-feedback')]) assert.throws(write, { code: 'legacy_memory_read_only', statusCode: 410 });
  assert.equal(engine.promptFragment(), '');
  assert.deepEqual(engine.learnedCandidates(), []);
  const summary = engine.summary();
  assert.equal(summary.readOnly, true);
  assert.equal(summary.feedback[0].text, data.feedback[0].text);
  assert.equal(summary.observationCount, 3);
  assert.equal(Object.hasOwn(summary, 'confidence'), false);
  assert.equal(Object.hasOwn(summary, 'learningThreshold'), false);
  assert.equal(Object.hasOwn(summary, 'learnedCandidates'), false);
  assert.deepEqual(engine.export(), data);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  const emptyPath = path.join(path.dirname(file), 'never-created.json');
  const empty = createMemoryEngine({ MEMORY_PATH: emptyPath });
  empty.recordObservation({ scene: 'ignored' });
  assert.throws(() => empty.save());
  assert.equal(fs.existsSync(emptyPath), false);
});
test('legacy routes reject writes and preserve readable/exportable history with explicit admin guard', async t => {
  const { engine, file, original, data } = fixture(t);
  const routes = createInsightsRoutes({ MemoryEngine: engine });
  const call = async (method, pathname, role = 'admin') => {
    const req = { method, account: { role }, on() { throw Error('retired routes must not accept request body'); } }, res = response();
    const route = routes.find(route => route.matches(req, pathname));
    assert.ok(route);
    await route.handle(req, res, new URL(pathname, 'http://synthetic.invalid'));
    return res;
  };
  for (const [method, pathname] of [['POST', '/api/memory/feedback'], ['DELETE', '/api/memory/feedback/synthetic-feedback']]) {
    const res = await call(method, pathname);
    assert.equal(res.status, 410);
    assert.equal(res.body.error, 'legacy_memory_read_only');
    assert.equal(res.body.preferencesUrl, '/preferences');
    assert.equal(res.body.historyUrl, '/#automations/history');
    assert.equal(res.body.feedbackUrl, '/account#care-experience');
  }
  assert.equal((await call('GET', '/api/memory')).body.feedback[0].id, 'synthetic-feedback');
  const exported = await call('GET', '/api/memory/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers['Content-Disposition'], /attachment/);
  assert.deepEqual(exported.body.data, data);
  assert.equal((await call('GET', '/api/memory/export', 'member')).status, 403);
  assert.equal((await call('GET', '/api/memory/export', 'guest')).status, 403);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('assistant uses current context without reading legacy family feedback', async t => {
  const { EventEmitter } = require('node:events');
  const https = require('node:https');
  const { createAssistant } = require('../lib/services/assistant');
  let sent;
  t.mock.method(https, 'request', (_options, receive) => {
    const req = new EventEmitter();
    req.write = payload => { sent = JSON.parse(payload); };
    req.end = () => queueMicrotask(() => {
      const res = new EventEmitter(); res.statusCode = 200; receive(res);
      res.emit('data', JSON.stringify({ choices: [{ message: { content: '{"understood":false,"actions":[],"reply":"Synthetic reply"}' } }] }));
      res.emit('end');
    });
    return req;
  });
  const engine = { promptFragment() { throw Error('unassigned family feedback must never be read'); } };
  const assistant = createAssistant({ MemoryEngine: engine, HomeState: { snapshot: () => ({ spaces: {} }) }, SpatialEngine: { snapshot: () => ({ contexts: [] }) }, TokenUsage: { recordFromResponse() {} }, config: { ai: { baseUrl: 'https://synthetic.invalid/v1/chat/completions', apiKey: 'synthetic-token' } } });
  const result = await assistant.processNLCommand('Synthetic ambiguous command');
  assert.equal(result.understood, false);
  assert.match(sent.messages[0].content, /无法唯一确定/);
  assert.equal(sent.messages[1].content, 'Synthetic ambiguous command');
});

test('damaged legacy file is unavailable rather than an empty successful export and can recover', async t => {
  const { engine, file, original } = fixture(t);
  fs.writeFileSync(file, '{synthetic malformed archive');
  t.mock.method(console, 'warn', () => {});
  engine.load();
  assert.equal(engine.summary().status, 'unavailable');
  assert.equal(engine.summary().observationCount, undefined);
  assert.throws(() => engine.export(), { code: 'legacy_memory_unavailable', statusCode: 503 });
  const routes = createInsightsRoutes({ MemoryEngine: engine });
  const req = { method: 'GET', account: { role: 'admin' } }, res = response();
  await routes.find(route => route.matches(req, '/api/memory/export')).handle(req, res);
  assert.equal(res.status, 503);
  assert.equal(res.body.error, 'legacy_memory_unavailable');
  assert.equal(res.headers['Content-Disposition'], undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), '{synthetic malformed archive');
  fs.writeFileSync(file, original); engine.load();
  assert.equal(engine.summary().status, 'available');
  assert.equal(engine.export().observations.length, 3);
});
