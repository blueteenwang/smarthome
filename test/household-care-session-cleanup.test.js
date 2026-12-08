const test = require('node:test');
const assert = require('node:assert/strict');
const { authorizedRecheckFixture } = require('./helpers/authorized-recheck-fixture');

const spaceId = 'synthetic-room';
async function observingThenGranted(t) {
  const f = authorizedRecheckFixture(t, { grant: false });
  await f.care.tick();
  const original = f.care.list(f.user).sessions[0];
  assert.equal(original.mode, 'observe'); assert.equal(original.observedProposal, true);
  assert.equal(original.endedAt, undefined); assert.equal(f.calls(), 0);
  f.grant();
  await f.care.tick();
  assert.equal(f.calls(), 0, 'grant cannot upgrade the existing observing session');
  return { f, original };
}
function vacancy(f, patch = {}) {
  f.state.spaces[spaceId].occupancy = { value: 'vacant', confidence: 0.8, since: f.now() - 60000,
    updatedAt: f.now(), expiresAt: f.now() + 90000, decision: { status: 'confirmed' }, ...patch };
}
function event(f, id) {
  f.care.onEvent({ id, type: 'space.occupancy.observed', observationKind: 'change', spaceId,
    occurredAt: f.now(), payload: { value: f.state.spaces[spaceId].occupancy.value } });
}
function enter(f) {
  f.advance(20000);
  f.state.spaces[spaceId].occupancy = { value: 'occupied', confidence: 0.95, since: f.now() - 15000,
    updatedAt: f.now(), expiresAt: f.now() + 90000 };
}

test('changed plans retain the old observing session until reliable vacancy, then allow an independently authorized episode', async t => {
  const { f, original } = await observingThenGranted(t);
  const memoryReads = f.memoryReads();
  // No activation or runner remains after the definition edit. Reconciliation
  // may close this session but must not evaluate the new execution policy.
  await f.care.tick({ source: 'reconcile' });
  assert.equal(f.memoryReads(), memoryReads); assert.equal(f.calls(), 0);
  const knownSpace = f.state.spaces[spaceId];
  delete f.state.spaces[spaceId];
  await f.care.tick({ source: 'reconcile' });
  assert.equal(f.care.list(f.user).sessions[0].endedAt, undefined, 'an unmapped space is not proof of vacancy');
  f.state.spaces[spaceId] = knownSpace;
  for (const patch of [{ value: 'unknown' }, { confidence: 0.6 }, { since: f.now() - 59999 },
    { conflicts: ['synthetic-conflict'] }, { decision: { status: 'conflict' } },
    { expiresAt: f.now() - 1 }, { updatedAt: f.now() - 60001 }, { updatedAt: f.now() + 1 }]) {
    vacancy(f, patch); await f.care.tick({ source: 'reconcile' });
    assert.equal(f.care.list(f.user).sessions[0].endedAt, undefined);
    assert.equal(f.calls(), 0); assert.equal(f.memoryReads(), memoryReads);
  }
  vacancy(f); await f.care.tick({ source: 'reconcile' });
  const ended = f.care.list(f.user).sessions.find(s => s.id === original.id);
  assert.equal(ended.endedAt, f.now()); assert.equal(ended.startedAt, original.startedAt);
  assert.equal(ended.mode, 'observe'); assert.equal(ended.planVersion, original.planVersion);
  const oldRun = f.runtime.records().get(original.runId);
  assert.equal(oldRun.mode, 'suggest'); assert.equal(oldRun.actions.length, 0);
  enter(f); event(f, 'synthetic-enter-without-identity');
  await f.care.tick({ source: 'reconcile' });
  assert.equal(f.calls(), 0); assert.equal(f.care.list(f.user).sessions.length, 1);
  f.care.confirm(f.user, spaceId); event(f, 'synthetic-enter-confirmed');
  await f.care.tick({ source: 'reconcile' });
  assert.equal(f.calls(), 1);
  const fresh = f.care.list(f.user).sessions.find(s => s.id !== original.id);
  assert.ok(fresh); assert.equal(fresh.mode, 'execute'); assert.equal(fresh.verified, true);
  assert.equal(fresh.planVersion, f.definition().revision);
});

test('a vacancy event schedules orphaned-runner cleanup without waiting for the next reconcile', async t => {
  const { f, original } = await observingThenGranted(t);
  vacancy(f); event(f, 'synthetic-reliable-vacancy');
  f.advance(100);
  await new Promise(resolve => setTimeout(resolve, 120));
  const ended = f.care.list(f.user).sessions.find(s => s.id === original.id);
  assert.equal(ended.endedAt, f.now()); assert.equal(ended.mode, 'observe'); assert.equal(f.calls(), 0);
});

test('closing an old session does not grant execution for a newly confirmed member episode', async t => {
  const { f, original } = await observingThenGranted(t);
  f.definitions.invalidateSpaceGrants([spaceId]); f.care.refreshDefinitions();
  vacancy(f); await f.care.tick({ source: 'reconcile' });
  assert.equal(f.care.list(f.user).sessions.find(s => s.id === original.id).endedAt, f.now());
  enter(f); f.care.confirm(f.user, spaceId); event(f, 'synthetic-new-without-grant');
  await f.care.tick({ source: 'reconcile' });
  assert.equal(f.calls(), 0);
  const fresh = f.care.list(f.user).sessions.find(s => s.id !== original.id);
  assert.ok(fresh); assert.equal(fresh.mode, 'observe'); assert.equal(fresh.observedProposal, true);
});

test('off and archived plans retain existing session history without gaining cleanup or execution triggers', async t => {
  for (const archive of [false, true]) {
    const { f, original } = await observingThenGranted(t), def = f.definition();
    const input = { requestId: 'synthetic-disable-' + archive, expectedRevision: def.revision, mode: 'off' };
    if (archive) f.definitions.archive(f.user, def.id, input);
    else f.definitions.update(f.user, def.id, input);
    f.care.refreshDefinitions(); vacancy(f); event(f, 'synthetic-disabled-vacancy-' + archive);
    await f.care.tick({ source: 'reconcile' });
    const retained = f.care.list(f.user).sessions.find(s => s.id === original.id);
    assert.equal(retained.endedAt, undefined); assert.equal(retained.mode, 'observe'); assert.equal(f.calls(), 0);
  }
});
