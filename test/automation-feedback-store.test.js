const test = require('node:test'), assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
function fixture(t, file = ':memory:') {
 const db = new DatabaseSync(file); let at = 10000000;
 const store = createAutomationRunStore({ db, now: () => at });
 t.after(() => db.close());
 function run(id, changes = {}) {
  const { status = 'suggested', result = { observedProposal: true }, actions = [], ...input } = changes;
  store.begin({ id, episode: id, kind: 'lighting', memberId: 'member-a', definitionId: 'plan-synthetic', mode: 'suggest',
   context: { spaceId: 'space-synthetic', entityId: 'light.synthetic', memoryId: 'memory-synthetic', occupancySince: at - 1000, planVersion: 1 }, ...input });
  at += 100; store.finish(id, status, { result, actions }); return store.get(id);
 }
 return { db, store, run, advance: ms => at += ms };
}
const adjustment = { verdict: 'adjust', value: 40, basis: 'observation' };
test('canonical feedback appends immutable revisions, deduplicates only latest and projects without a second body copy', t => {
 const { db, store, run } = fixture(t); run('synthetic-run');
 const first = store.recordFeedback('synthetic-run', 'member-a', adjustment);
 assert.equal(first.runId, 'synthetic-run'); assert.equal(first.memberId, 'member-a'); assert.equal(first.value, 40);
 assert.equal(store.recordFeedback('synthetic-run', 'member-a', { ...adjustment }).id, first.id);
 const next = store.recordFeedback('synthetic-run', 'member-a', { verdict: 'suitable', basis: 'observation' });
 assert.notEqual(first.id, next.id); assert.equal(Object.hasOwn(next, 'value'), false);
 const restored = store.recordFeedback('synthetic-run', 'member-a', adjustment);
 assert.notEqual(restored.id, first.id);
 assert.deepEqual(store.feedbackHistory('synthetic-run', 'member-a').map(f => f.id), [first.id, next.id, restored.id]);
 assert.equal(store.latestFeedback('synthetic-run', 'member-a').id, restored.id);
 assert.equal(store.get('synthetic-run').feedback.id, restored.id);
 const body = JSON.parse(db.prepare('SELECT body FROM automation_runs WHERE id=?').get('synthetic-run').body);
 assert.equal(Object.hasOwn(body, 'feedback'), false);
 assert.equal(Object.hasOwn(store.list()[0], 'feedback'), false);
 store.finish('synthetic-run', 'succeeded', { feedback: { verdict: 'temporary' } });
 store.resolve('light.unheld', 'synthetic-run');
 assert.equal(Object.hasOwn(JSON.parse(db.prepare('SELECT body FROM automation_runs WHERE id=?').get('synthetic-run').body), 'feedback'), false);
 assert.equal(store.get('synthetic-run').feedback.id, restored.id);
 assert.throws(() => db.prepare('UPDATE automation_feedback SET verdict=? WHERE id=?').run('temporary', first.id), /immutable/);
 assert.throws(() => db.prepare('DELETE FROM automation_feedback WHERE id=?').run(first.id), /immutable/);
 assert.equal(store.feedbackHistory('synthetic-run', 'member-a').length, 3);
});
test('feedback never crosses members and rejects preview, interrupted, uncertain or incomplete evidence without poisoning healthy store', t => {
 const { store, run } = fixture(t); run('valid');
 store.recordFeedback('valid', 'member-a', adjustment);
 assert.equal(store.latestFeedback('valid', 'member-b'), null);
 assert.deepEqual(store.feedbackHistory('valid', 'member-b'), []);
 assert.equal(store.latestFeedback('valid'), null);
 assert.deepEqual(store.feedbackHistory('valid'), []);
 assert.throws(() => store.recordFeedback('valid', 'member-b', adjustment), { code: 'feedback_run_ineligible' });
 for (const [id, changes] of [
  ['preview', { kind: 'preview' }], ['rule', { kind: 'rule' }], ['interrupted', { status: 'interrupted' }], ['uncertain', { status: 'uncertain' }],
  ['unverified', { mode: 'auto', status: 'succeeded', result: { verified: false }, actions: [{ entityId: 'light.synthetic', status: 'completed', verified: false }] }],
  ['accepted', { mode: 'auto', status: 'succeeded', result: { verified: true }, actions: [{ entityId: 'light.synthetic', status: 'accepted', verified: true }] }],
  ['wrong-target', { mode: 'auto', status: 'succeeded', result: { verified: true }, actions: [{ entityId: 'light.other', status: 'completed', verified: true }] }],
  ['no-actions', { mode: 'auto', status: 'succeeded', result: { verified: true } }], ['proposal-actions', { actions: [{ entityId: 'light.synthetic' }] }],
  ['no-context', { context: {} }], ['no-definition', { definitionId: '' }], ['no-result', { result: {} }],
 ]) { run(id, changes); assert.throws(() => store.recordFeedback(id, 'member-a', adjustment), { code: 'feedback_run_ineligible' }); }
 for (const input of [null, [], 'invalid']) assert.throws(() => store.recordFeedback('valid', 'member-a', input), { code: 'invalid_feedback' });
 assert.throws(() => store.recordFeedback(undefined, 'member-a', adjustment), { code: 'invalid_feedback' });
 assert.equal(store.recordFeedback('valid', 'member-a', { verdict: 'temporary', basis: 'observation' }).verdict, 'temporary');
});
test('verified execution requires matching basis and valid adjustment; expired/future facts cannot create feedback', t => {
 const { store, run, advance, db } = fixture(t);
 run('executed', { mode: 'auto', status: 'succeeded', result: { verified: true }, actions: [{ entityId: 'light.synthetic', status: 'completed', verified: true }] });
 assert.throws(() => store.recordFeedback('executed', 'member-a', adjustment), { code: 'invalid_feedback' });
 const actual = { ...adjustment, basis: 'verified-execution' };
 for (const value of [0, 101, '40', NaN, Infinity]) assert.throws(() => store.recordFeedback('executed', 'member-a', { ...actual, value }), { code: 'invalid_feedback' });
 assert.throws(() => store.recordFeedback('executed', 'member-a', { ...actual, verdict: 'unknown' }), { code: 'invalid_feedback' });
 assert.equal(store.recordFeedback('executed', 'member-a', actual).value, 40);
 const body = store.get('executed'); body.completedAt += 100000;
 db.prepare('UPDATE automation_runs SET body=? WHERE id=?').run(JSON.stringify(body), body.id);
 assert.throws(() => store.recordFeedback('executed', 'member-a', actual), { code: 'feedback_run_ineligible' });
 run('old'); advance(31 * 86400000);
 assert.throws(() => store.recordFeedback('old', 'member-a', adjustment), { code: 'feedback_run_ineligible' });
});
test('feedback SQL failure rolls back all revisions and closes writes and reads until explicit store recovery', t => {
 const { store, run, db } = fixture(t); run('synthetic-run');
 const first = store.recordFeedback('synthetic-run', 'member-a', adjustment);
 db.exec("CREATE TRIGGER synthetic_failure AFTER INSERT ON automation_feedback BEGIN SELECT RAISE(ABORT,'synthetic fault'); END");
 assert.throws(() => store.recordFeedback('synthetic-run', 'member-a', { ...adjustment, value: 50 }), /写入失败/);
 assert.equal(db.prepare('SELECT count(*) AS n FROM automation_feedback').get().n, 1);
 assert.equal(db.prepare('SELECT id FROM automation_feedback').get().id, first.id);
 assert.throws(() => store.get('synthetic-run'), /已阻止执行/);
 assert.throws(() => store.recordFeedback('synthetic-run', 'member-a', adjustment), /已阻止执行/);
 assert.throws(() => store.latestFeedback('synthetic-run', 'member-a'), /已阻止执行/);
});
test('feedback survives restart and two SQLite connections deduplicate the same latest revision', t => {
 const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-feedback-synthetic-'));
 t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
 const file = path.join(dir, 'runs.sqlite'), db = new DatabaseSync(file);
 const store = createAutomationRunStore({ db, now: () => 2000 });
 store.begin({ id: 'run', episode: 'run', kind: 'lighting', memberId: 'member-a', definitionId: 'plan', mode: 'suggest', context: { spaceId: 'space', entityId: 'light.synthetic', memoryId: 'memory', occupancySince: 1000, planVersion: 1 } });
 store.finish('run', 'suggested', { result: { observedProposal: true } });
 const first = store.recordFeedback('run', 'member-a', adjustment); db.close();
 const leftDb = new DatabaseSync(file), rightDb = new DatabaseSync(file);
 t.after(() => { leftDb.close(); rightDb.close(); });
 const left = createAutomationRunStore({ db: leftDb, now: () => 3000 }), right = createAutomationRunStore({ db: rightDb, now: () => 3000 });
 assert.equal(right.recordFeedback('run', 'member-a', adjustment).id, first.id);
 const next = left.recordFeedback('run', 'member-a', { verdict: 'temporary', basis: 'observation' });
 assert.equal(right.recordFeedback('run', 'member-a', { verdict: 'temporary', basis: 'observation' }).id, next.id);
 assert.equal(left.feedbackHistory('run', 'member-a').length, 2);
 leftDb.exec('BEGIN IMMEDIATE');
 assert.throws(() => right.recordFeedback('run', 'member-a', adjustment), /写入失败/);
 leftDb.exec('ROLLBACK');
 assert.throws(() => right.get('run'), /已阻止执行/);
 assert.equal(left.feedbackHistory('run', 'member-a').length, 2);
});
