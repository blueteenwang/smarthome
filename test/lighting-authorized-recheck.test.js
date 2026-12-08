const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  authorizedRecheckFixture,
} = require("./helpers/authorized-recheck-fixture");
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
test("authorized handoff uses the existing real V2 grant, runtime lease and correlated lighting run once", async (t) => {
  const f = authorizedRecheckFixture(t),
    result = await f.request();
  assert.equal(result.status, "verified");
  assert.equal(result.verified, true);
  assert.equal(result.deviceAction, true);
  assert.equal(f.calls(), 1);
  assert.equal(f.frames(), 0);
  const run = f.runtime.records().get(result.runId);
  assert.equal(run.kind, "lighting");
  assert.equal(run.mode, "auto");
  assert.equal(run.definitionId, f.definition().id);
  assert.equal(run.status, "succeeded");
  assert.equal(run.actions[0].verified, true);
  assert.equal(run.context.definitionRevision, f.definition().revision);
  const repeat = await f.request();
  assert.notEqual(repeat.status, "verified");
  assert.equal(f.calls(), 1);
  f.state.devices["light.synthetic_recheck"].state.value = "off";
  const oldEpisode = await f.request();
  assert.equal(oldEpisode.status, "already-handled");
  assert.equal(oldEpisode.deviceAction, false);
  assert.equal(f.calls(), 1);
});
test("default suggestion mode, common pause, already-on state and insufficient stability never dispatch", async (t) => {
  const observed = authorizedRecheckFixture(t, { grant: false });
  assert.equal((await observed.request()).status, "blocked");
  assert.equal(observed.calls(), 0);
  const paused = authorizedRecheckFixture(t);
  const control = paused.runtime.records().control();
  paused.runtime.setPaused(true, control.revision);
  assert.equal((await paused.request()).status, "blocked");
  assert.equal(paused.calls(), 0);
  const on = authorizedRecheckFixture(t);
  on.state.devices["light.synthetic_recheck"].state.value = "on";
  assert.equal((await on.request()).status, "blocked");
  assert.equal(on.calls(), 0);
  const unstable = authorizedRecheckFixture(t);
  unstable.state.spaces["synthetic-room"].occupancy.since =
    unstable.now() - 5000;
  unstable.care.confirm(unstable.user, "synthetic-room");
  assert.equal((await unstable.request()).status, "waiting");
  assert.equal(unstable.calls(), 0);
  assert.equal(unstable.runtime.records().list().length, 0);
});
test("cached observing runner receives the transient restriction without keeping it in later normal operation", async (t) => {
  const f = authorizedRecheckFixture(t);
  f.state.spaces["synthetic-room"].occupancy.since = f.now() - 5000;
  f.care.confirm(f.user, "synthetic-room");
  await f.care.tick({ source: "event" });
  assert.equal(f.calls(), 0);
  f.advance(6000);
  const result = await f.request();
  assert.equal(result.status, "verified");
  assert.equal(f.calls(), 1);
  assert.equal(f.frames(), 0);
});
test("role revocation during an entity lookup prevents the actual guarded adapter call", async (t) => {
  const f = authorizedRecheckFixture(t),
    entered = deferred(),
    gate = deferred();
  f.setEntityReader((id) => {
    entered.resolve();
    return gate.promise;
  });
  const pending = f.request();
  await entered.promise;
  f.user.role = "member";
  gate.resolve({
    entity_id: "light.synthetic_recheck",
    state: "off",
    attributes: { supported_color_modes: ["brightness"] },
  });
  await assert.rejects(
    pending,
    (error) => error.status === 403 || error.statusCode === 403,
  );
  assert.equal(f.calls(), 0);
});
test("same-value preference version drift after preflight prevents a cached policy from dispatching stale advice", async (t) => {
  const f = authorizedRecheckFixture(t);
  let reads = 0;
  f.setMemoryReader(() => {
    reads++;
    if (reads >= 3) f.memory.updatedAt++;
    return [structuredClone(f.memory)];
  });
  const expected = f.memory.updatedAt;
  const result = await f.request({ expectedMemoryUpdatedAt: expected });
  assert.notEqual(result.status, "verified");
  assert.equal(f.calls(), 0);
});
test("changed grant or fresh source loss cannot be converted into a new authorization by handoff", async (t) => {
  const f = authorizedRecheckFixture(t);
  f.sourceOff();
  await assert.rejects(
    f.request(),
    (error) => error.statusCode === 409 || error.status === 409,
  );
  assert.equal(f.calls(), 0);
  const changed = authorizedRecheckFixture(t),
    versions = changed.versions(),
    def = changed.definition();
  changed.definitions.update(changed.user, def.id, {
    requestId: "synthetic-downgrade",
    expectedRevision: def.revision,
    mode: "suggest",
  });
  const result = await changed.request({ versions });
  assert.equal(result.status, "blocked");
  assert.equal(changed.calls(), 0);
});

test("H2 origin is frozen onto the existing canonical run without trusting mutable caller references", async (t) => {
  const f = authorizedRecheckFixture(t),
    entered = deferred(),
    gate = deferred(),
    provenance = {
      planId: "synthetic-origin-plan",
      contextId: "synthetic-origin-context",
    };
  f.setEntityReader((id) => {
    entered.resolve();
    return gate.promise;
  });
  const pending = f.request({ provenance });
  await entered.promise;
  provenance.planId = "changed-after-request";
  provenance.contextId = "changed-context";
  gate.resolve({
    entity_id: "light.synthetic_recheck",
    state: "off",
    attributes: { supported_color_modes: ["brightness"] },
  });
  const result = await pending;
  assert.equal(result.status, "verified");
  const context = f.runtime.records().get(result.runId).context;
  assert.equal(context.harnessPlanId, "synthetic-origin-plan");
  assert.equal(context.harnessContextId, "synthetic-origin-context");
  assert.equal(f.calls(), 1);
});
test("malformed optional provenance cannot start a new run, while legacy omission remains supported", async (t) => {
  for (const provenance of [
    null,
    [],
    { planId: "p" },
    { planId: "p", contextId: "c", extra: "unexpected" },
    { planId: "https://invalid.example/private", contextId: "c" },
    { planId: "p".repeat(81), contextId: "c" },
  ]) {
    const f = authorizedRecheckFixture(t),
      result = await f.request({ provenance });
    assert.equal(result.status, "blocked");
    assert.equal(f.calls(), 0);
    assert.equal(f.runtime.records().list().length, 0);
  }
  const old = authorizedRecheckFixture(t),
    result = await old.request();
  assert.equal(result.status, "verified");
  const context = old.runtime.records().get(result.runId).context;
  assert.equal(context.harnessPlanId, undefined);
  assert.equal(context.harnessContextId, undefined);
});
test("a waiting H2 request never leaks its origin into a later ordinary cached-runner evaluation", async (t) => {
  const f = authorizedRecheckFixture(t);
  f.state.spaces["synthetic-room"].occupancy.since = f.now() - 5000;
  f.care.confirm(f.user, "synthetic-room");
  await f.care.tick({ source: "event" });
  const waiting = await f.request({
    provenance: {
      planId: "synthetic-waiting-plan",
      contextId: "synthetic-waiting-context",
    },
  });
  assert.equal(waiting.status, "waiting");
  assert.equal(f.calls(), 0);
  f.advance(6000);
  await f.care.tick({ source: "event" });
  assert.equal(f.calls(), 1);
  const run = f.runtime.records().list()[0];
  assert.equal(run.status, "succeeded");
  assert.equal(run.context.harnessPlanId, undefined);
  assert.equal(run.context.harnessContextId, undefined);
});
