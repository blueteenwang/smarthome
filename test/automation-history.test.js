const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { RuntimeLedger } = require('../lib/runtime-ledger');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { createAutomationHistoryReader } = require('../lib/automation-history');
const { createAutomationRoutes } = require('../lib/routes/automation');
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-automation-history-'));
  const ledger = new RuntimeLedger(path.join(dir, 'events.sqlite'));
  const db = new DatabaseSync(path.join(dir, 'runs.sqlite'));
  let at = Date.now();
  const records = createAutomationRunStore({ db, now: () => at });
  t.after(() => { ledger.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const activities = [], readAutomationHistory = createAutomationHistoryReader();
  const event = (id, ts = at, type = 'command.accepted_unverified') => ({ id: id + ':' + type,
    type, occurredAt: ts, correlationId: id, payload: { name: '虚构设备' } });
  function run(id, ts = at, status = 'succeeded', verified = true) {
    at = ts; records.begin({ id, episode: id, kind: 'rule', mode: 'auto' });
    records.finish(id, status, { actions: [{ verified }], presentation: { name: '虚构自动化' } });
  }
  return { ledger, records, activities, event, run, at, query: input => readAutomationHistory({ ledger, records, activities, ...input }) };
}

test('pages all retained runs and over 700 event groups with stable ties and authoritative deduplication during insertions', t => {
  const f = setup(t), at = f.at;
  for (let i = 0; i < 137; i++) f.run('run-' + String(i).padStart(3, '0'), at);
  const events = [];
  for (let i = 0; i < 720; i++) events.push(f.event('event-' + String(i).padStart(3, '0'), at), f.event('event-' + String(i).padStart(3, '0'), at + 1, 'command.requested'));
  events.push(f.event('run-001', at - 100));
  f.ledger.appendEvents(events);
  f.activities.push({ id: 'event-001', ts: at - 100, source: 'voice', name: '虚构语音' },
    { id: 'run-001', ts: at - 100, source: 'manual' },
    { id: 'legacy-voice', ts: at, source: 'voice', name: '旧语音' },
    { id: 'legacy-manual', ts: at, source: 'manual', name: '旧手动' },
    { id: 'already-canonical', runId: 'run-001', ts: at, source: 'automation' });
  const first = f.query({ limit: 50 }), rows = [...first.timeline];
  assert.ok(first.nextCursor);
  // Backdated inserts must not disturb an in-progress traversal either.
  f.run('new-run', at - 10); f.ledger.appendEvents([f.event('new-event', at - 10)]);
  f.activities.unshift({ id: 'new-activity', ts: at - 10, source: 'manual' });
  f.ledger.appendEvents([f.event('event-400', at - 1000, 'command.failed')]);
  let cursor = first.nextCursor, pages = 0;
  while (cursor) { const page = f.query({ limit: 50, before: cursor }); rows.push(...page.timeline); cursor = page.nextCursor; assert.ok(++pages < 30); }
  assert.equal(rows.length, 859); assert.equal(new Set(rows.map(x => x.id)).size, 859);
  assert.equal(rows.filter(x => x.runId).length, 137);
  assert.equal(rows.find(x => x.id === 'event-001').source, 'voice');
  assert.equal(rows.find(x => x.id === 'run-001').outcomeLabel, '设备状态已验证');
  assert.equal(rows.find(x => x.id === 'event-400').status, 'success');
  assert.ok(rows.some(x => x.id === 'legacy-voice')); assert.ok(rows.some(x => x.id === 'legacy-manual'));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].ts < rows[i - 1].ts || (rows[i].ts === rows[i - 1].ts && rows[i].id < rows[i - 1].id));
  assert.equal(f.query({ limit: 100 }).timeline.length, 100);
  const fresh = []; cursor = undefined;
  do { const page = f.query({ limit: 100, before: cursor }); fresh.push(...page.timeline); cursor = page.nextCursor || undefined; } while (cursor);
  assert.equal(fresh.length, 862);
});

test('server projects received, verified, uncertain and legacy semantics plus active locks', t => {
  const f = setup(t);
  f.run('verified', f.at, 'succeeded', true); f.run('accepted', f.at, 'succeeded', null);
  f.records.begin({ id: 'uncertain', episode: 'uncertain', kind: 'rule' });
  assert.equal(f.records.acquire('uncertain', 'light.synthetic'), true);
  f.records.action('uncertain', 'light.synthetic', { status: 'uncertain' });
  f.records.finish('uncertain', 'uncertain');
  f.activities.push({ id: 'legacy', ts: f.at, source: 'manual', name: '虚构旧记录' });
  const rows = f.query({}).timeline;
  assert.match(rows.find(x => x.id === 'accepted').outcomeLabel, /仅受理/);
  assert.match(rows.find(x => x.id === 'verified').outcomeLabel, /已验证/);
  assert.match(rows.find(x => x.id === 'legacy').outcomeLabel, /未提供设备验证信息/);
  const uncertain = rows.find(x => x.id === 'uncertain');
  assert.match(uncertain.outcomeLabel, /结果不确定/); assert.deepEqual(uncertain.lockedTargets, ['light.synthetic']);
  f.records.resolve('light.synthetic', 'uncertain');
  assert.deepEqual(f.query({}).timeline.find(x => x.id === 'uncertain').lockedTargets, []);
  assert.equal(f.query({}).timeline.find(x => x.id === 'uncertain').status, 'uncertain');
});

test('rejects invalid limits and opaque cursors with an actionable 400', t => {
  const f = setup(t);
  for (const before of ['', 'not_a_cursor', Buffer.from('{}').toString('base64url')]) assert.throws(() => f.query({ before }), error => error.statusCode === 400);
  for (const limit of [0, 101, 1.5, NaN]) assert.throws(() => f.query({ limit }), error => error.statusCode === 400);
});

test('route includes pending events without rewriting large state snapshots and maps bad cursors to 400', async t => {
  const f = setup(t), HomeState = { ledger: f.ledger, pendingEvents: [f.event('pending')], events: [], persist() { throw Error('must not rewrite state'); } };
  const route = createAutomationRoutes({ AutomationEngine: { history: [] }, HomeState }).find(x => x.name === 'GET /api/automation/timeline');
  const call = async query => { let status, body; await route.handle({}, { writeHead(code) { status = code; }, end(value) { body = JSON.parse(value); } }, { query }); return { status, body }; };
  const first = await call({}); assert.equal(first.status, 200); assert.equal(first.body.timeline[0].id, 'pending'); assert.equal(HomeState.pendingEvents.length, 0);
  const bad = await call({ before: 'bad' }); assert.equal(bad.status, 400); assert.match(bad.body.error, /分页位置无效/);
});

test('500 UUID activities and 2000 UUID events page over real HTTP with default header limits and short cursors', async t => {
  const http = require('node:http'), { randomUUID } = require('node:crypto');
  const at = Date.now(), activities = Array.from({ length: 500 }, () => ({ id: randomUUID(), ts: at, source: 'manual', name: '虚构旧活动' }));
  const events = Array.from({ length: 2000 }, () => ({ id: randomUUID(), correlationId: randomUUID(), occurredAt: at,
    type: 'command.accepted_unverified', payload: { name: '虚构事件' } }));
  const HomeState = { events }, route = createAutomationRoutes({ AutomationEngine: { history: activities }, HomeState })
    .find(item => item.name === 'GET /api/automation/timeline');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://synthetic.invalid');
    Promise.resolve(route.handle(req, res, { pathname: url.pathname, query: Object.fromEntries(url.searchParams) }))
      .catch(() => { res.writeHead(500); res.end('{}'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = routePath => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path: routePath }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : {} }));
    }).on('error', reject);
  });
  // Reproduce the reviewed failure using the previous format and actual UUID
  // shape. Neither the server nor client increases maxHeaderSize.
  const oldCursor = Buffer.from(JSON.stringify({ v: 1, r: 0, e: 0, a: activities.map(item => item.id),
    b: { ts: at, id: activities[0].id } })).toString('base64url');
  assert.ok(oldCursor.length > http.maxHeaderSize);
  assert.equal((await request('/api/automation/timeline?limit=100&before=' + oldCursor)).status, 431);
  const first = await request('/api/automation/timeline?limit=100');
  assert.equal(first.status, 200); assert.equal(first.body.nextCursor.length, 36);
  const rows = [...first.body.timeline]; let cursor = first.body.nextCursor, pageCount = 1;
  activities.unshift({ id: randomUUID(), ts: at - 100, source: 'voice', name: '中途新增活动' });
  events.push({ id: randomUUID(), correlationId: randomUUID(), occurredAt: at - 100,
    type: 'command.failed', payload: {} });
  while (cursor) {
    assert.equal(cursor.length, 36);
    const response = await request('/api/automation/timeline?limit=100&before=' + encodeURIComponent(cursor));
    assert.equal(response.status, 200); rows.push(...response.body.timeline); cursor = response.body.nextCursor;
    assert.ok(++pageCount <= 25);
  }
  assert.equal(pageCount, 25); assert.equal(rows.length, 2500); assert.equal(new Set(rows.map(row => row.id)).size, 2500);
  t.diagnostic(`Old 500-UUID cursor: ${oldCursor.length} bytes; default HTTP header limit: ${http.maxHeaderSize}; new cursor: 36 bytes.`);
});

test('pagination snapshots expire and have bounded capacity with actionable refresh errors', () => {
  let now = 1000;
  const read = createAutomationHistoryReader({ now: () => now });
  const input = { activities: [{ id: 'synthetic-newer', ts: 2 }, { id: 'synthetic-older', ts: 1 }], limit: 1 };
  const expired = read(input).nextCursor;
  now += 30 * 60 * 1000 + 1;
  assert.throws(() => read({ ...input, before: expired }), error => error.statusCode === 400 && /刷新/.test(error.message));
  const evicted = read(input).nextCursor;
  let latest;
  for (let i = 0; i < 128; i++) latest = read(input).nextCursor;
  assert.throws(() => read({ ...input, before: evicted }), error => error.statusCode === 400);
  assert.equal(read({ ...input, before: latest }).timeline[0].id, 'synthetic-older');
  assert.throws(() => createAutomationHistoryReader()({ ...input, before: latest }), error => error.statusCode === 400);
});
