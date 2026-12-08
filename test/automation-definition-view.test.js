const test = require('node:test'), assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const user = { role: 'admin', memberId: 'synthetic-admin' };
function definition(id = 'synthetic-rule', type = 'structured') {
 return { id, name: 'Synthetic automation', revision: 1, mode: 'suggest', scope: { spaceIds: ['room'], memberIds: [] },
  policy: { type, config: { schemaVersion: 1, logic: 'all', conditions: [{ kind: 'occupancy', space: 'room', operator: 'eq', value: 'occupied', label: '房间有人' }], durationSec: 10, confidenceThreshold: 0.6 } }, authorization: { revision: 1, status: 'none' } };
}
function source(t) {
 const db = new DatabaseSync(':memory:'); t.after(() => db.close()); let at = 100000;
 const records = createAutomationRunStore({ db, now: () => at });
 return { db, records, now: () => at, advance() { at += 1000; }, run(id, definitionId, kind = 'rule', mode = 'suggest', status = 'suggested', actions = []) {
  records.begin({ id, episode: id, definitionId, kind, mode }); records.finish(id, status, { actions });
 } };
}
test('latest definition lookup finds old runs beyond 100 unrelated rows, isolates kinds and uses an expression index', t => {
 const f = source(t); f.run('wanted-a', 'wanted'); f.run('wanted-z', 'wanted');
 f.run('wrong-kind', 'wanted', 'lighting');
 for (let index = 0; index < 180; index++) { f.advance(); f.run('unrelated-' + index, 'other'); }
 assert.equal(f.records.latestForDefinition('wanted', { kind: 'rule' }).id, 'wanted-z');
 assert.equal(f.records.latestForDefinition('wanted', { kind: 'lighting' }).id, 'wrong-kind');
 assert.equal(f.records.latestForDefinition('missing'), null);
 const plan = f.db.prepare("EXPLAIN QUERY PLAN SELECT body FROM automation_runs WHERE json_extract(body,'$.definitionId')=? AND kind=? ORDER BY started DESC,id DESC LIMIT 1").all('wanted', 'rule');
 assert.match(JSON.stringify(plan), /USING INDEX automation_runs_definition/);
 assert.equal(f.db.prepare('PRAGMA table_info(automation_runs)').all().some(column => column.name === 'definition_id'), false);
});

function viewFixture(t, definitions) {
 const f = source(t); let occupied = 'occupied', stateFailure = false, careFailure = false, evidenceAge = 0;
 const view = require('../lib/services/automation-definition-view').createAutomationDefinitionView({
  service: { list: () => structuredClone(definitions), get: id => structuredClone(definitions.find(def => def.id === id)) },
  runtime: { records: () => f.records, active: true }, now: f.now,
  Care: { list() { if (careFailure) throw Error('synthetic unavailable'); return { plans: [
   { id: 'wrong', automationId: 'other-lighting', state: { reason: '不应附到别人的自动化' } },
   { id: 'legacy-light', automationId: 'light-a', state: { reason: '当前身份未知，保持现状' } },
  ] }; } },
  snapshot() { if (stateFailure) throw Error('synthetic unavailable'); return { spaces: { room: { id: 'room', occupancy: { value: occupied, confidence: 1, updatedAt: f.now() - evidenceAge, observedAt: f.now() - evidenceAge, since: f.now() - 20000 } } } }; },
 });
 return { ...f, view, vacant() { occupied = 'vacant'; }, evidenceAge(ms) { evidenceAge = ms; }, stateFail() { stateFailure = true; }, careFail() { careFailure = true; } };
}
test('read-only status prioritizes common pause, off and legacy review without claiming device execution', t => {
 const definitions = [definition('off'), definition('old', 'legacy-text'), definition('current')]; definitions[0].mode = 'off';
 const f = viewFixture(t, definitions), changes = () => f.db.prepare('SELECT total_changes() AS n').get().n;
 const before = changes(), rows = f.view.list(user);
 assert.equal(rows[0].status.code, 'off'); assert.equal(rows[1].status.code, 'legacy-review');
 assert.equal(rows[2].status.code, 'conditions-met'); assert.match(rows[2].status.reason, /仅提供建议/);
 assert.equal(rows[2].status.latestRun, undefined);
 assert.equal(changes(), before, 'view must never write definitions, control or run state');
 f.records.setPaused(true, f.records.control().revision);
 const pausedBefore = changes(); assert.ok(f.view.list(user).every(def => def.status.code === 'paused'));
 assert.equal(changes(), pausedBefore);
 assert.throws(() => f.view.list({ role: 'member', memberId: 'someone' }), { statusCode: 403 });
});
test('lighting reasons come from the matching canonical Care plan while condition errors stay actionable', t => {
 const defs = [definition('light-a', 'lighting'), definition('current')], f = viewFixture(t, defs);
 const rows = f.view.list(user);
 assert.equal(rows[0].status.reason, '当前身份未知，保持现状');
 assert.equal(rows[0].status.code, 'lighting-state');
 f.vacant(); assert.equal(f.view.get(user, 'current').status.code, 'conditions-unmet');
 f.stateFail(); assert.equal(f.view.get(user, 'current').status.code, 'state-unavailable');
 f.careFail(); assert.equal(f.view.get(user, 'light-a').status.code, 'lighting-unavailable');
});
test('latest run summaries distinguish suggestions, acceptance, verified execution and uncertain outcomes', t => {
 const defs = [definition('suggestion'), definition('accepted'), definition('verified'), definition('uncertain')];
 const f = viewFixture(t, defs);
 f.run('suggestion-run', 'suggestion', 'rule', 'suggest', 'suggested');
 f.run('accepted-run', 'accepted', 'rule', 'auto', 'succeeded', [{ status: 'completed', verified: false }]);
 f.run('verified-run', 'verified', 'rule', 'auto', 'succeeded', [{ status: 'completed', verified: true }]);
 f.run('uncertain-run', 'uncertain', 'rule', 'auto', 'uncertain', [{ status: 'uncertain', verified: true }]);
 const rows = f.view.list(user);
 assert.equal(rows[0].status.latestRun.verified, false); assert.equal(rows[0].status.latestRun.status, 'suggested');
 assert.equal(rows[1].status.latestRun.verified, false);
 assert.equal(rows[2].status.latestRun.verified, true);
 assert.equal(rows[3].status.latestRun.verified, false);
 assert.deepEqual(Object.keys(rows[2].status.latestRun).sort(), ['completedAt', 'id', 'mode', 'startedAt', 'status', 'verified']);
});
test('alias lookup cannot attach a lighting run with the same old ID to an imported rule', t => {
 const def = definition('canonical-id'); def.origin = { kind: 'rule', id: 'same-legacy-id' };
 const f = viewFixture(t, [def]);
 f.run('legacy-rule', 'same-legacy-id', 'rule'); f.advance(); f.run('newer-legacy-light', 'same-legacy-id', 'lighting');
 for (let index = 0; index < 180; index++) { f.advance(); f.run('unrelated-' + index, 'other'); }
 assert.equal(f.view.list(user)[0].status.latestRun.id, 'legacy-rule');
});


test('stale and future evidence never produces a current conditions-met explanation', t => {
 const f = viewFixture(t, [definition()]);
 for (const age of [61000, -1000]) { f.evidenceAge(age); const status = f.view.list(user)[0].status; assert.equal(status.code, 'evidence-unavailable'); assert.match(status.reason, /过期/); }
});
