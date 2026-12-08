const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createHouseholdCare } = require('../lib/services/household-care');
const { createCareRoutes } = require('../lib/routes/care');
function fixture(t, { latestOwn = false, latestEnded = true, latestStatus = 'suggested' } = {}) {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-session-synthetic-')), db = new DatabaseSync(':memory:');
 let at = 100000;
 const records = createAutomationRunStore({ db, now: () => at }), runtime = createAutomationRuntime({ journal: records, now: () => at });
 const users = [{ role: 'admin', memberId: 'synthetic-a' }, { role: 'member', memberId: 'synthetic-b' }], references = [];
 function add(id, memberId = users[0].memberId, fields = {}) {
  const { runStatus = 'suggested', ...referenceFields } = fields;
  const context = { spaceId: 'synthetic-space', entityId: 'light.synthetic', memoryId: 'synthetic-memory', occupancySince: at - 1000, planVersion: 1 };
  const run = records.begin({ id, episode: id, kind: 'lighting', definitionId: 'synthetic-definition', memberId, mode: 'suggest', context }).run;
  at++; records.finish(run.id, runStatus, { result: { observedProposal: true, brightness: 40 } });
  references.push({ id: 'session-' + id, runId: id, automationId: 'synthetic-definition', planId: 'synthetic-legacy-plan', planVersion: 1, memberId, spaceId: context.spaceId, entityId: context.entityId, memoryId: context.memoryId, occupancySince: context.occupancySince, startedAt: run.startedAt, endedAt: at, mode: 'observe', observedProposal: false, brightness: 99, verified: true, ...referenceFields });
 }
 for (let index = 0; index < 45; index++) add('synthetic-run-' + index);
 add('synthetic-foreign-run', users[1].memberId);
 add('synthetic-spoofed-reference', users[1].memberId, { memberId: users[0].memberId });
 if (latestOwn) add('synthetic-latest-owned:1', users[0].memberId, { ...(latestEnded ? {} : { endedAt: undefined }), runStatus: latestStatus });
 fs.writeFileSync(path.join(dir, 'household-care.json'), JSON.stringify({ version: 1, profiles: {}, plans: [], sessions: references }));
 const care = createHouseholdCare({ dataDir: dir, runtime, getUsers: () => users, snapshot: () => ({}), resolveSpace: () => null, biometrics: { status: () => ({}), count: () => 0 }, now: () => at });
 t.after(() => { care.stop(); runtime.stop(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
 const route = createCareRoutes({ Care: care })[0];
 async function get(query, user = users[0]) {
  let status, body;
  await route.handle({ method: 'GET', account: user }, { writeHead(code) { status = code; }, end(value) { body = JSON.parse(value); } }, { pathname: '/api/care/sessions', query });
  return { status, body };
 }
 return { care, records, users, get, db, now: () => at };
}
test('exact own run lookup projects canonical results and immutable feedback beyond the latest thirty sessions', async t => {
 const f = fixture(t), before = f.db.prepare('SELECT total_changes() AS n').get().n;
 const listed = await f.get({}); assert.equal(listed.status, 200); assert.equal(listed.body.sessions.length, 30);
 assert.equal(listed.body.sessions.some(session => session.runId === 'synthetic-run-0'), false);
 const exact = await f.get({ runId: 'synthetic-run-0' });
 assert.equal(exact.status, 200); assert.equal(exact.body.sessions, undefined);
 assert.equal(exact.body.session.runId, 'synthetic-run-0'); assert.equal(exact.body.session.mode, 'observe');
 assert.equal(exact.body.session.observedProposal, true); assert.equal(exact.body.session.verified, false); assert.equal(exact.body.session.brightness, 40);
 assert.equal(f.db.prepare('SELECT total_changes() AS n').get().n, before, 'session read must not append a result, event or feedback');
 const feedback = f.records.recordFeedback('synthetic-run-0', 'synthetic-a', { verdict: 'temporary', basis: 'observation' });
 assert.equal((await f.get({ runId: 'synthetic-run-0' })).body.session.feedback.id, feedback.id);
});
test('unknown, another member and a spoofed cached owner all yield the same scoped 404; live membership is rechecked', async t => {
 const f = fixture(t);
 const missing = await f.get({ runId: 'synthetic-missing-run' });
 for (const runId of ['synthetic-foreign-run', 'synthetic-spoofed-reference']) {
  const result = await f.get({ runId }); assert.equal(result.status, 404); assert.deepEqual(result.body, missing.body);
 }
 assert.equal(missing.status, 404); assert.equal(missing.body.code, 'CARE_SESSION_NOT_FOUND');
 assert.equal((await f.get({ runId: 'synthetic-run-0' }, f.users[1])).status, 404);
 assert.equal((await f.get({ runId: 'synthetic-foreign-run' }, f.users[1])).status, 200);
 f.users[0].disabled = true;
 const disabled = await f.get({ runId: 'synthetic-run-0' }); assert.equal(disabled.status, 403);
});
test('exact-session query rejects empty, malformed, repeated and impersonation parameters without falling back to a broad list', async t => {
 const f = fixture(t);
 for (const query of [{ runId: '' }, { runId: ['synthetic-run-0', 'synthetic-run-1'] }, { runId: 'synthetic/run' }, { runId: 'x'.repeat(161) }, { runId: 'synthetic-run-0', memberId: 'synthetic-b' }, { memberId: 'synthetic-b' }]) {
  const result = await f.get(query); assert.equal(result.status, 400); assert.equal(result.body.code, 'CARE_RUN_ID_INVALID'); assert.equal(result.body.sessions, undefined);
 }
 assert.equal((await f.get()).status, 200);
});

function feedbackView(f) {
 const definition = { id: 'synthetic-definition', mode: 'suggest', policy: { type: 'lighting', config: {} }, authorization: { status: 'none' } };
 return require('../lib/services/automation-definition-view').createAutomationDefinitionView({ service: { list: () => [definition] }, runtime: { records: () => f.records, active: true }, Care: f.care, snapshot: () => ({}), now: f.now });
}
test('card feedback link continues the exact own ended canonical run rather than the thirty-item list', t => {
 const f = fixture(t, { latestOwn: true });
 const own = feedbackView(f).list(f.users[0])[0].status.latestRun;
 assert.equal(own.id, 'synthetic-latest-owned:1');
 assert.equal(own.feedbackUrl, '/account?runId=synthetic-latest-owned%3A1#care-experience');
 f.users[1].role = 'admin';
 assert.equal(feedbackView(f).list(f.users[1])[0].status.latestRun.feedbackUrl, undefined);
});
for (const fields of [{ latestEnded: false }, { latestStatus: 'uncertain' }]) test('ongoing or uncertain experience never receives an actionable feedback deep link: ' + JSON.stringify(fields), t => {
 const f = fixture(t, { latestOwn: true, ...fields });
 assert.ok(f.care.session(f.users[0], 'synthetic-latest-owned:1'));
 assert.equal(feedbackView(f).list(f.users[0])[0].status.latestRun.feedbackUrl, undefined);
});

test('one read-only feedback-link owner handles scope and eligibility while exposing storage failures accurately', t => {
 const f = fixture(t, { latestOwn: true }), runId = 'synthetic-latest-owned:1';
 const before = f.db.prepare('SELECT total_changes() AS n').get().n;
 assert.equal(f.care.feedbackLink(f.users[0], runId), '/account?runId=synthetic-latest-owned%3A1#care-experience');
 assert.equal(f.care.feedbackLink(f.users[0], 'synthetic-missing'), null);
 assert.equal(f.care.feedbackLink(f.users[1], runId), null);
 assert.equal(f.care.feedbackLink(f.users[0], 'bad/run'), null);
 assert.equal(f.db.prepare('SELECT total_changes() AS n').get().n, before);
 t.mock.method(f.records, 'get', () => { throw Error('synthetic read failure'); });
 assert.throws(() => f.care.feedbackLink(f.users[0], runId), { statusCode: 503, code: 'CARE_STORAGE_UNAVAILABLE' });
 const status = feedbackView(f).list(f.users[0])[0].status;
 assert.equal(status.latestRun.id, runId);
 assert.equal(status.latestRun.feedbackUrl, undefined);
 assert.equal(status.feedbackUnavailable, true);
 assert.match(status.reason, /体验记录暂不可用/);
});

function timelineRoute(f) {
 const routes = require('../lib/routes/automation').createAutomationRoutes({
  AutomationEngine: { history: [] }, HomeState: { events: [] },
  AutomationRuntime: { records: () => f.records }, getFeedbackUrl: (user, runId) => f.care.feedbackLink(user, runId),
 });
 const route = routes.find(item => item.name === 'GET /api/automation/timeline');
 return async user => {
  let status, body;
  await route.handle({ method: 'GET', account: user }, { writeHead(code) { status = code; }, end(value) { body = JSON.parse(value); } }, { pathname: '/api/automation/timeline', query: { limit: '100' } });
  return { status, body };
 };
}
test('real timeline route reuses the same own feedback-link authority and never offers a structured or foreign feedback action', async t => {
 const f = fixture(t, { latestOwn: true }), runId = 'synthetic-latest-owned:1';
 f.records.begin({ id: 'synthetic-structured-run', episode: 'synthetic-structured-run', definitionId: 'synthetic-structured-definition', kind: 'rule', memberId: 'synthetic-a', mode: 'auto' });
 f.records.finish('synthetic-structured-run', 'succeeded', { actions: [{ entityId: 'switch.synthetic', status: 'completed', verified: true }] });
 const calls = [], link = f.care.feedbackLink.bind(f.care);
 t.mock.method(f.care, 'feedbackLink', (user, id) => { calls.push({ user, id }); return link(user, id); });
 const before = f.db.prepare('SELECT total_changes() AS n').get().n;
 const response = await timelineRoute(f)(f.users[0]); assert.equal(response.status, 200);
 const own = response.body.timeline.find(item => item.id === runId);
 assert.equal(own.feedbackUrl, link(f.users[0], runId));
 assert.equal(own.feedbackUrl, feedbackView(f).list(f.users[0])[0].status.latestRun.feedbackUrl);
 assert.equal(response.body.timeline.find(item => item.id === 'synthetic-foreign-run').feedbackUrl, undefined);
 assert.equal(response.body.timeline.find(item => item.id === 'synthetic-structured-run').feedbackUrl, undefined);
 assert.equal(calls.some(call => call.id === 'synthetic-structured-run'), false, 'structured results must not be passed to a lighting feedback provider');
 assert.ok(calls.every(call => call.user.memberId === 'synthetic-a'));
 assert.equal(f.db.prepare('SELECT total_changes() AS n').get().n, before);
});
test('feedback lookup failure keeps actual timeline history and marks the affected row unavailable rather than empty', async t => {
 const f = fixture(t, { latestOwn: true }), read = timelineRoute(f), runId = 'synthetic-latest-owned:1';
 const baseline = await read(f.users[0]);
 t.mock.method(f.records, 'get', () => { throw Error('synthetic canonical read unavailable'); });
 const response = await read(f.users[0]); assert.equal(response.status, 200);
 assert.deepEqual(response.body.timeline.map(item => item.id), baseline.body.timeline.map(item => item.id));
 const affected = response.body.timeline.find(item => item.id === runId);
 assert.equal(affected.feedbackUnavailable, true); assert.equal(affected.feedbackUrl, undefined);
 assert.equal(affected.status, baseline.body.timeline.find(item => item.id === runId).status);
 assert.ok(response.body.timeline.length > 30, 'the history itself must remain present');
});
