const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { EventEmitter } = require("node:events");
const Plan = require("../lib/household-observation-plan");
const {
  createHouseholdObservationPlan,
} = require("../lib/services/household-observation-plan");
const {
  createHouseholdAgentContext,
} = require("../lib/services/household-agent-context");
const { createHome3dRoutes } = require("../lib/routes/home3d");
function fixture() {
  const clock = new Date();
  clock.setHours(20, 0, 0, 0);
  const now = clock.getTime(),
    id = "light.synthetic_primary";
  const packet = {
    schemaVersion: 1,
    mode: "observe",
    executable: false,
    scope: { roomId: "synthetic-room", spaceId: "synthetic-area" },
    contextId: "synthetic-context",
    generatedAt: now,
    expiresAt: now + 15000,
    facts: {
      occupancy: {
        value: "occupied",
        kind: "inference",
        confidence: 0.95,
        observedAt: now,
      },
      devices: [
        {
          entityId: id,
          domain: "light",
          state: "off",
          certainty: "observed",
          observedAt: now,
          attributes: { brightness: 0 },
        },
      ],
      environment: [
        {
          metric: "illuminance",
          value: 20,
          unit: "lx",
          certainty: "observed",
          observedAt: now,
        },
      ],
      activities: [],
      furnishings: [],
      geometry: null,
    },
    identity: {
      isCurrentUser: true,
      status: "confirmed-self",
      canonicalSpaceId: "演示空间",
    },
    memory: {
      status: "available",
      items: [
        {
          kind: "approved-preference",
          scene: "evening-lighting",
          attribute: "brightness",
          spaceId: "synthetic-area",
          value: 45,
          updatedAt: now - 1000,
          expiresAt: now + 15000,
        },
      ],
    },
    history: [],
    knowledge: {
      version: "household-context-v1",
      constraints: [
        "observe-only",
        "unknown-is-not-fact",
        "own-approved-memory",
      ].map((code) => ({ code })),
    },
    system: { connection: "online", perceptionEnabled: false },
    readiness: { status: "incomplete", gaps: [] },
    budget: { omitted: { devices: 0 } },
  };
  const catalog = {
    devices: [
      {
        entity_id: id,
        state: "off",
        attributes: {
          friendly_name: "演示主灯",
          supported_color_modes: ["brightness"],
        },
      },
    ],
  };
  return {
    packet,
    catalog,
    now,
    user: {
      id: "synthetic-admin",
      memberId: "synthetic-member",
      role: "admin",
    },
  };
}
function action(input) {
  return Plan.lightingCandidates(input).candidates.find((step) => step.action)
    ?.action;
}
test("registered lighting skill proposes only a bounded typed brightness description, never an executable service", () => {
  const input = fixture(),
    before = JSON.stringify(input),
    plan = Plan.buildObservationPlan(input);
  assert.equal(plan.skill.id, "contextual-lighting");
  assert.equal(plan.skill.version, 1);
  assert.equal(plan.executable, false);
  assert.equal(plan.mode, "observe");
  assert.equal(plan.provider.modelEligible, false);
  assert.equal(plan.budget.modelCalls, 0);
  assert.deepEqual(plan.steps[0].action, {
    type: "lighting.brightness",
    targetEntityId: "light.synthetic_primary",
    brightness: 45,
  });
  assert.equal(plan.steps[0].executable, false);
  assert.equal(plan.knowledge.version, "household-context-v1");
  assert.equal(JSON.stringify(input), before);
  assert.equal(JSON.stringify(plan).includes("turn_on"), false);
});
test("unknown, other and ambiguous identity produce generic light-on proposals without personal preference", () => {
  for (const status of ["unknown", "ambiguous", "confirmed-other"]) {
    const input = fixture();
    input.packet.identity = { isCurrentUser: false, status };
    assert.equal(action(input).type, "lighting.on");
    assert.equal(action(input).brightness, undefined);
    assert.equal(Plan.lightingCandidates(input).preferenceUsed, false);
    assert.match(
      Plan.lightingCandidates(input).candidates[0].reason,
      /未使用个人偏好/,
    );
  }
});
test("evening preference is not used at other times, after expiry, outside scope, or without dimming support", () => {
  for (const variant of ["daytime", "expired", "other-space", "no-dimming"]) {
    const input = fixture();
    if (variant === "daytime") {
      const d = new Date(input.now);
      d.setHours(12);
      const delta = d.getTime() - input.now;
      input.now += delta;
      input.packet.generatedAt += delta;
      input.packet.expiresAt += delta;
      input.packet.facts.occupancy.observedAt += delta;
      input.packet.facts.devices[0].observedAt += delta;
      input.packet.facts.environment[0].observedAt += delta;
      input.packet.memory.items[0].updatedAt += delta;
      input.packet.memory.items[0].expiresAt += delta;
    }
    if (variant === "expired")
      input.packet.memory.items[0].expiresAt = input.now;
    if (variant === "other-space")
      input.packet.memory.items[0].spaceId = "other-area";
    if (variant === "no-dimming")
      input.catalog.devices[0].attributes.supported_color_modes = ["onoff"];
    assert.equal(action(input).type, "lighting.on", variant);
  }
});
test("stale, future, weak or unknown occupancy cannot yield a device-adjustment proposal", () => {
  for (const variant of [
    "stale",
    "future",
    "low-confidence",
    "vacant",
    "unknown",
  ]) {
    const input = fixture(),
      occupancy = input.packet.facts.occupancy;
    if (variant === "stale") occupancy.observedAt = input.now - 60001;
    if (variant === "future") occupancy.observedAt = input.now + 1;
    if (variant === "low-confidence") occupancy.confidence = 0.2;
    if (variant === "vacant") occupancy.value = "vacant";
    if (variant === "unknown") occupancy.value = "unknown";
    assert.equal(action(input), undefined, variant);
  }
});
test("only fresh observed numerical lux below the shared threshold can support lighting advice", () => {
  for (const variant of [
    "inference",
    "stale",
    "future",
    "string",
    "negative",
    "wrong-unit",
    "bright",
  ]) {
    const input = fixture(),
      lux = input.packet.facts.environment[0];
    if (variant === "inference") lux.certainty = "inference";
    if (variant === "stale") lux.observedAt = input.now - 60001;
    if (variant === "future") lux.observedAt = input.now + 1;
    if (variant === "string") lux.value = "20";
    if (variant === "negative") lux.value = -1;
    if (variant === "wrong-unit") lux.unit = "%";
    if (variant === "bright") lux.value = 80;
    assert.equal(action(input), undefined, variant);
  }
});
test("offline, ambiguous target, auxiliary light, partial coverage or unknown capability remains a hold proposal", () => {
  for (const variant of [
    "offline",
    "two-lights",
    "auxiliary",
    "truncated",
    "unknown",
    "knowledge",
  ]) {
    const input = fixture();
    if (variant === "offline") input.packet.system.connection = "offline";
    if (variant === "two-lights") {
      input.packet.facts.devices.push({
        ...input.packet.facts.devices[0],
        entityId: "light.synthetic_second",
      });
      input.catalog.devices.push({
        ...input.catalog.devices[0],
        entity_id: "light.synthetic_second",
      });
    }
    if (variant === "auxiliary")
      input.catalog.devices[0].attributes.friendly_name = "演示指示灯";
    if (variant === "truncated") input.packet.budget.omitted.devices = 1;
    if (variant === "unknown") input.packet.facts.devices[0].state = "unknown";
    if (variant === "knowledge")
      input.packet.knowledge.version = "untrusted-version";
    assert.equal(action(input), undefined, variant);
  }
});
test("manual or unattributed changes defer only the relevant light, not sensors or other room controls", () => {
  for (const entityId of ["sensor.synthetic_lux", "cover.synthetic_other"]) {
    const input = fixture();
    input.packet.history = [
      {
        id: "event",
        entityId,
        type: "device.state.changed",
        occurredAt: input.now,
        actor: "unknown",
      },
    ];
    assert.ok(action(input));
  }
  const input = fixture();
  input.packet.history = [
    {
      id: "event",
      entityId: "light.synthetic_primary",
      type: "device.state.changed",
      occurredAt: input.now,
      actor: "unknown",
    },
  ];
  assert.equal(action(input), undefined);
  input.packet.history[0].actor = "system";
  assert.ok(action(input));
});
test("service keeps local and one-candidate model requests completely disconnected from settings, provider and usage", async () => {
  const input = fixture();
  let settings = 0,
    models = 0,
    usage = 0;
  const service = createHouseholdObservationPlan({
    readModelSettings: () => {
      settings++;
      throw Error("must not read");
    },
    recordUsage: () => usage++,
    requestModel: () => models++,
    now: () => input.now,
  });
  for (const provider of ["local", "model"]) {
    const result = await service.preview({
      ...input,
      provider,
      consent: provider === "model",
      requestId: "synthetic-plan-request",
    });
    assert.equal(result.budget.modelCalls, 0);
    assert.equal(result.provider.kind, "local");
    assert.equal(
      result.provider.status,
      provider === "model" ? "not-needed" : "local",
    );
  }
  assert.deepEqual(
    { settings, models, usage },
    { settings: 0, models: 0, usage: 0 },
  );
});
function routeFixture() {
  const now = Date.now(),
    id = "light.synthetic_primary",
    canonical = "演示空间",
    state = {
      revision: 1,
      devices: {
        [id]: {
          entityId: id,
          state: { value: "off", updatedAt: now },
          observedAt: now,
          available: true,
          attributes: { brightness: 0, supported_color_modes: ["brightness"] },
        },
      },
      spaces: {
        [canonical]: {
          id: canonical,
          occupancy: {
            value: "occupied",
            kind: "fact",
            confidence: 0.95,
            updatedAt: now,
            sources: [{ adapter: "ha" }],
          },
          environment: {
            illuminance: {
              value: 10,
              kind: "fact",
              updatedAt: now,
              unit: "lx",
              sources: [{ adapter: "ha" }],
            },
          },
        },
      },
      activities: {},
    };
  const user = {
      id: "synthetic-admin",
      memberId: "synthetic-member",
      role: "admin",
    },
    layout = {
      version: 1,
      revision: 1,
      rooms: [
        {
          id: "synthetic-room",
          spaceId: "synthetic-area",
          name: canonical,
          x: 0,
          z: 0,
          height: 2.7,
          rotation: 0,
          points: [
            { x: 0, z: 0 },
            { x: 4, z: 0 },
            { x: 4, z: 3 },
          ],
          decor: { kind: "none", items: [] },
        },
      ],
      devices: [],
    };
  let modelCalls = 0,
    usageCalls = 0,
    source = true;
  const agent = createHouseholdAgentContext({
    readIdentity: () => ({ spaces: [] }),
    readPreferences: () => {
      throw Error("must not read unknown member preference");
    },
    readSystem: () => ({ perceptionEnabled: false }),
  });
  const plan = createHouseholdObservationPlan({
    readModelSettings: () => {
      throw Error("no model settings read");
    },
    requestModel: () => {
      modelCalls++;
    },
    recordUsage: () => usageCalls++,
  });
  const client = {
      status: { connected: true, authenticated: true },
      snapshot() {
        return { ...this.status };
      },
    },
    rooms = [{ id: "synthetic-area", name: canonical }];
  const route = createHome3dRoutes({
    store: { get: () => structuredClone(layout) },
    HomeState: {
      snapshot: () => structuredClone(state),
      recentEvents: () => [],
    },
    SpatialRegistry: {
      rooms,
      allRooms: () => rooms,
      haBindings: new Map(),
      resolveSpace: (id) => rooms.find((r) => r.id === id),
      resolve: () => ({
        id: canonical,
        registryId: "synthetic-area",
        provenance: "ha-registry",
      }),
    },
    AgentContext: agent,
    ObservationPlan: plan,
    haRequest: async (method) => {
      assert.equal(method, "GET");
      return [
        {
          entity_id: id,
          state: "off",
          attributes: {
            friendly_name: "演示主灯",
            supported_color_modes: ["brightness"],
          },
        },
      ];
    },
    getHaRealtime: () => client,
    sourceReady: () => source,
    authorizeAdmin: (req) => req.account?.role === "admin",
  })[0];
  async function request(
    body = {
      roomId: "synthetic-room",
      provider: "local",
      consent: false,
      requestId: "synthetic-route-request",
    },
    query = "",
    account = user,
  ) {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(req, {
      method: "POST",
      url: "/api/home3d/agent-plan" + query,
      account,
    });
    const res = Object.assign(new EventEmitter(), {
      writableEnded: false,
      writeHead(status) {
        this.status = status;
      },
      end(raw) {
        this.writableEnded = true;
        this.body = JSON.parse(raw);
      },
    });
    await route.handle(req, res, new URL(req.url, "http://localhost"));
    return res;
  }
  return {
    request,
    state,
    layout,
    counts: () => ({ modelCalls, usageCalls }),
    disconnect: () => (source = false),
  };
}
test("production observation route compiles canonical room facts and proposes without any model or device call", async () => {
  const f = routeFixture(),
    before = JSON.stringify(f.state);
  const response = await f.request();
  assert.equal(response.status, 200);
  assert.equal(response.body.scope.roomId, "synthetic-room");
  assert.equal(response.body.steps[0].action.type, "lighting.on");
  assert.equal(response.body.executable, false);
  assert.equal(response.body.budget.modelCalls, 0);
  assert.deepEqual(f.counts(), { modelCalls: 0, usageCalls: 0 });
  assert.equal(JSON.stringify(f.state), before);
});
test("production observation route rejects extra query/body data and non-consented model use", async () => {
  const normal = {
    roomId: "synthetic-room",
    provider: "local",
    consent: false,
    requestId: "synthetic-route-request",
  };
  for (const [body, query] of [
    [{ ...normal, action: { service: "turn_on" } }, ""],
    [{ ...normal, roomId: "../bad" }, ""],
    [{ ...normal, provider: "model" }, ""],
    [normal, "?roomId=synthetic-room"],
  ]) {
    const f = routeFixture();
    assert.equal((await f.request(body, query)).status, 400);
    assert.deepEqual(f.counts(), { modelCalls: 0, usageCalls: 0 });
  }
  const f = routeFixture();
  assert.equal(
    (await f.request(normal, "", { id: "synthetic-member", role: "member" }))
      .status,
    403,
  );
});
