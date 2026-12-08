const test = require('node:test');
const assert = require('node:assert/strict');
const { authorizedRecheckFixture } = require('./helpers/authorized-recheck-fixture');
const { careIdentityFixture } = require('./helpers/household-care-identity-fixture');
const space = 'synthetic-room';
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
async function gateTick(t, f, phase) {
  const entered = deferred(), release = deferred(); let reads = 0;
  t.after(() => release.resolve());
  if (phase === 'dispatch') {
    const execute = f.runtime.execute;
    f.runtime.execute = async (...args) => { entered.resolve(); await release.promise; return execute(...args); };
  } else f.setMemoryReader(async () => {
    reads++;
    if (reads === (phase === 'initial' ? 1 : 2)) { entered.resolve(); await release.promise; }
    return [structuredClone(f.memory)];
  });
  const task = f.care.tick();
  let timer;
  try { await Promise.race([entered.promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('synthetic gate was not reached: ' + phase)), 1000); })]); }
  finally { clearTimeout(timer); }
  return { task, release: release.resolve };
}
function changeIdentity(f, kind) {
  const before = f.care.selfContext(f.user, space).revision;
  if (kind !== 'conflict') f.care.clearSpatialIdentity(f.user, space);
  if (kind === 'same') f.care.confirm(f.user, space);
  else if (kind !== 'withdrawn') {
    const other = { id: 'synthetic-other-user', memberId: 'synthetic-other-member', role: 'member' };
    f.users.push(other); f.care.confirm(other, space);
  }
  const after = f.care.context(f.user).spaces.find(row => row.spaceId === space);
  assert.ok(after.revision > before);
  assert.equal(after.status, kind === 'conflict' ? 'ambiguous' : kind === 'withdrawn' ? 'unknown' : 'confirmed');
  return after;
}

test('identity changes across initial memory read, asynchronous authorization and final real runtime dispatch cannot reuse stale work', async t => {
  for (const phase of ['initial', 'authorize', 'dispatch']) for (const change of ['same', 'withdrawn', 'different', 'conflict'])
    await t.test(phase + '-' + change, async child => {
      const f = authorizedRecheckFixture(child), definition = structuredClone(f.definitions.get(f.definition().id));
      const gate = await gateTick(child, f, phase);
      changeIdentity(f, change); gate.release(); await gate.task;
      assert.equal(f.calls(), 0, 'old identity work must not reach the synthetic device adapter');
      assert.equal(f.frames(), 0);
      assert.deepEqual(f.definitions.get(definition.id), definition, 'identity never edits or extends an execution grant');
      assert.ok(f.care.list(f.user).sessions.every(s => s.verified !== true));
      if (phase === 'initial') assert.equal(f.care.list(f.user).sessions.length, 0, 'stale first read cannot create a session');
      if (phase === 'initial' && change === 'same') {
        await f.care.tick(); assert.equal(f.calls(), 1, 'a new evaluation may use freshly confirmed identity and the unchanged grant');
        const session = f.care.list(f.user).sessions[0];
        assert.equal(session.verified, true);assert.equal(session.brightness, f.memory.value);
        const run = f.runtime.records().get(session.runId);
        assert.equal(run.context.entityId, 'light.synthetic_recheck');
        assert.deepEqual(f.definitions.get(definition.id), definition);
      } else {
        await f.care.tick(); assert.equal(f.calls(), 0, 'new identity cannot retry a claimed episode or borrow another member grant');
      }
    });
});

test('the final runtime microtask guard rechecks identity after target acquisition and before dispatch', async t => {
  const f = authorizedRecheckFixture(t), execute = f.runtime.execute;
  let guards = 0;
  f.runtime.execute = (...args) => {
    const authorized = args[4];
    args[4] = () => {
      const allowed = authorized();
      if (++guards === 2) queueMicrotask(() => changeIdentity(f, 'same'));
      return allowed;
    };
    return execute(...args);
  };
  await f.care.tick();
  assert.ok(guards >= 3, 'the real runtime reached its queued pre-dispatch guard');
  assert.equal(f.calls(), 0);
  assert.ok(f.care.list(f.user).sessions.every(s => s.verified !== true));
});

test('a delayed adapter permission check must invoke the identity fence immediately before its device side effect', async t => {
  for (const shared of [false, true]) await t.test('shared=' + shared, async child => {
    const entered = deferred(), release = deferred(); let commands = 0;
    child.after(() => release.resolve());
    const f = careIdentityFixture(child, { shared, executeServiceSafe: async action => {
      entered.resolve(); await release.promise;
      action.evidenceGuard?.(); commands++;
      return [{ ok: true, verified: true }];
    } });
    f.care.configure(f.user, f.plan);f.runtime?.start();f.care.start();f.care.confirm(f.user, 'room');
    const task = f.care.tick();await entered.promise;
    f.care.clearSpatialIdentity(f.user, 'room');f.care.confirm(f.user, 'room');
    release.resolve();await task;
    assert.equal(commands, 0);assert.equal(f.care.list(f.user).sessions[0].verified, false);
    await f.care.tick();assert.equal(commands, 0, 'already claimed work cannot be retried by later confirmation');
  });
});

test('identity correction during an already sent request cannot label its eventual response as verified personal care', async t => {
  const entered = deferred(), release = deferred();let commands = 0;
  t.after(() => release.resolve());
  const f = careIdentityFixture(t, { executeServiceSafe: async action => {
    action.evidenceGuard?.();commands++;entered.resolve();await release.promise;
    return [{ ok: true, verified: true }];
  } });
  f.care.configure(f.user, f.plan);f.care.start();f.care.confirm(f.user, 'room');
  const task = f.care.tick();await entered.promise;
  f.care.clearSpatialIdentity(f.user, 'room');f.care.confirm(f.user, 'room');release.resolve();await task;
  assert.equal(commands, 1, 'an already sent request is not falsely described as cancelled before dispatch');
  assert.equal(f.care.list(f.user).sessions[0].verified, false);
});

test('reconfirming identity cannot upgrade an old observing session, which still ends only after reliable vacancy', async t => {
  const f = authorizedRecheckFixture(t, { grant: false });
  await f.care.tick(); const original = structuredClone(f.care.list(f.user).sessions[0]);
  assert.equal(original.mode, 'observe'); assert.equal(original.observedProposal, true);
  f.grant(); changeIdentity(f, 'same'); await f.care.tick();
  assert.equal(f.calls(), 0);
  f.state.spaces[space].occupancy = { value: 'vacant', confidence: .95, since: f.now() - 59999, updatedAt: f.now(), expiresAt: f.now() + 90000 };
  await f.care.tick({ source: 'reconcile' });
  assert.equal(f.care.list(f.user).sessions[0].endedAt, undefined);
  f.state.spaces[space].occupancy.since = f.now() - 60000;
  await f.care.tick({ source: 'reconcile' });
  const ended = f.care.list(f.user).sessions.find(s => s.id === original.id);
  assert.equal(ended.endedAt, f.now()); assert.equal(ended.startedAt, original.startedAt);assert.equal(ended.planVersion, original.planVersion);
  const oldRun = f.runtime.records().get(original.runId);
  assert.equal(oldRun.mode, 'suggest'); assert.deepEqual(oldRun.actions, []);assert.equal(f.calls(), 0);
  f.definitions.invalidateSpaceGrants([space]); f.care.refreshDefinitions(); f.advance(20000);
  f.state.spaces[space].occupancy = { value: 'occupied', confidence: .95, since: f.now() - 15000, updatedAt: f.now(), expiresAt: f.now() + 90000 };
  f.care.confirm(f.user, space); await f.care.tick();
  assert.equal(f.calls(), 0, 'fresh identity is not renewed device authorization');
  assert.ok(f.care.list(f.user).sessions.every(s => s.mode === 'observe'));
});
