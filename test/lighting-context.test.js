const test = require("node:test"),
  assert = require("node:assert/strict");
const {
  assessLightingContext,
  selectLightingPreference,
} = require("../lib/lighting-context");
const { LightingObserver } = require("../lib/lighting-observer");
function fixture() {
  const now = new Date(2026, 0, 1, 20).getTime(),
    value = (v) => ({ value: v, updatedAt: now, since: now - 20000 });
  return {
    now,
    snapshot: {
      revision: 1,
      spaces: {
        fixture: {
          occupancy: value("occupied"),
          environment: { illuminance: value(20) },
        },
      },
      devices: {
        "light.fixture": {
          domain: "light",
          spaceId: "fixture",
          available: true,
          state: value("off"),
          attributes: { supported_color_modes: ["brightness"] },
        },
      },
    },
    spaceId: "fixture",
    entityId: "light.fixture",
    memberId: "fixture-member",
    useMyPreference: true,
    memories: [
      {
        id: "fixture-memory",
        kind: "preference",
        predicate: "preference.approved",
        status: "active",
        scopeId: "fixture-member",
        value: 40,
        metadata: {
          context: {
            spaceId: "fixture",
            scene: "evening-lighting",
            attribute: "brightness",
            timeWindow: "evening",
          },
        },
      },
    ],
  };
}
test("scene readiness is not execution authorization and preserves approved preference provenance", () => {
  const x = fixture(),
    r = assessLightingContext(x);
  assert.equal(r.ready, true);
  assert.equal(r.deviceAction, false);
  assert.equal(r.executionEnabled, false);
  assert.equal(r.memory.id, "fixture-memory");
  assert.equal(r.memory.brightness, 40);
});
test("readiness diagnoses stale, conflicting, invalid and unsupported evidence independently", () => {
  for (const [name, mutate, key] of [
    [
      "stale occupancy",
      (x) => (x.snapshot.spaces.fixture.occupancy.updatedAt = 0),
      "occupancy",
    ],
    [
      "conflicting lux",
      (x) =>
        (x.snapshot.spaces.fixture.environment.illuminance.conflicts = [
          "synthetic",
        ]),
      "illuminance",
    ],
    [
      "invalid lux",
      (x) => (x.snapshot.spaces.fixture.environment.illuminance.value = "20"),
      "illuminance",
    ],
    [
      "low confidence",
      (x) => (x.snapshot.spaces.fixture.occupancy.confidence = 0.2),
      "occupancy",
    ],
    [
      "unavailable light",
      (x) => (x.snapshot.devices["light.fixture"].available = false),
      "light",
    ],
    [
      "missing dimming",
      (x) =>
        (x.snapshot.devices["light.fixture"].attributes.supported_color_modes =
          ["onoff"]),
      "dimming",
    ],
    [
      "future timestamp",
      (x) =>
        (x.snapshot.devices["light.fixture"].state.updatedAt = x.now + 1000),
      "light-state",
    ],
    [
      "unknown light state",
      (x) => (x.snapshot.devices["light.fixture"].state.value = "unknown"),
      "light-state",
    ],
  ]) {
    const x = fixture();
    mutate(x);
    const r = assessLightingContext(x);
    assert.equal(r.ready, false, name);
    assert.ok(r.blockers.includes(key), name);
    assert.equal(r.complete, false, name);
  }
});
test("expired, pending, invalid and other-member preferences never become current personal memory", () => {
  const x = fixture();
  for (const patch of [
    { scopeId: "other-member" },
    { status: "pending" },
    { predicate: "preference.candidate" },
    { expiresAt: x.now - 1 },
    { value: NaN },
    { value: 101 },
  ])
    assert.equal(
      selectLightingPreference(
        [{ ...x.memories[0], ...patch }],
        x.memberId,
        x.spaceId,
        x.now,
      ),
      null,
    );
});
function previewRuntime(t, now) {
  const { DatabaseSync } = require('node:sqlite');
  const { createAutomationRunStore } = require('../lib/automation-run-store');
  const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return createAutomationRuntime({ journal: createAutomationRunStore({ db, now }) });
}
test("logging in alone does not opt into personal brightness and a later explicit opt-in can be evaluated", async (t) => {
  const x = fixture(),
    observer = new LightingObserver({
      automationRuntime: previewRuntime(t, () => x.now),
      now: () => x.now,
      readMemories: async () => x.memories,
    });
  const input = {
    snapshot: x.snapshot,
    user: { role: "admin", memberId: x.memberId },
    spaceId: x.spaceId,
    entityId: x.entityId,
  };
  const first = await observer.observe(input);
  assert.equal(first.effects.length, 0);
  assert.equal(first.identity, "unconfirmed");
  assert.equal(first.evidence.memoryId, null);
  const confirmed = await observer.observe({ ...input, useMyPreference: true });
  assert.equal(confirmed.effects[0].brightness, 40);
  assert.equal(confirmed.identity, "explicit-current-account");
  const revoked = await observer.observe({ ...input, useMyPreference: false });
  assert.equal(revoked.effects.length, 0);
  assert.equal(revoked.evidence.memoryId, null);
});
test("memory failure is visible and produces no personalized effect", async (t) => {
  const x = fixture(),
    observer = new LightingObserver({
      automationRuntime: previewRuntime(t, () => x.now),
      now: () => x.now,
      readMemories: async () => {
        throw Error("synthetic-unavailable");
      },
    });
  const r = await observer.observe({
    snapshot: x.snapshot,
    user: { role: "admin", memberId: x.memberId },
    spaceId: x.spaceId,
    entityId: x.entityId,
    useMyPreference: true,
  });
  assert.equal(r.readiness.memoryAvailable, false);
  assert.ok(r.readiness.blockers.includes("memory"));
  assert.deepEqual(r.effects, []);
});
test("inspect creates no session or observation record, while non-dimmable devices never yield a brightness action", async (t) => {
  const x = fixture(),
    observer = new LightingObserver({
      automationRuntime: previewRuntime(t, () => x.now),
      now: () => x.now,
      readMemories: async () => x.memories,
    }),
    input = {
      snapshot: x.snapshot,
      user: { role: "admin", memberId: x.memberId },
      spaceId: x.spaceId,
      entityId: x.entityId,
      useMyPreference: true,
    };
  await observer.inspect(input);
  assert.equal(observer.sessions, undefined);
  assert.equal(observer.automationRuntime.records().list().length, 0);
  x.snapshot.devices["light.fixture"].attributes.supported_color_modes = [
    "onoff",
  ];
  assert.deepEqual((await observer.observe(input)).effects, []);
});
