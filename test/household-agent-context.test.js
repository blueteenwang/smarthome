const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createHouseholdAgentContext,
} = require("../lib/services/household-agent-context");
const {
  compileHouseholdAgentContext,
} = require("../lib/household-agent-context");
const { createHome3dRoutes } = require("../lib/routes/home3d");
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}
function fixture() {
  const now = Date.now(),
    canonical = "演示起居室",
    roomId = "synthetic-room",
    spaceId = "synthetic-area";
  const user = {
    id: "synthetic-admin",
    memberId: "synthetic-member",
    role: "admin",
  };
  const layout = {
    version: 1,
    revision: 1,
    rooms: [
      {
        id: roomId,
        spaceId,
        name: canonical,
        x: 0,
        z: 0,
        height: 2.7,
        rotation: 0,
        points: [
          { x: 0, z: 0 },
          { x: 4, z: 0 },
          { x: 4, z: 3 },
          { x: 0, z: 3 },
        ],
        decor: { kind: "none", items: [] },
      },
    ],
    devices: [],
  };
  const state = {
    revision: 1,
    devices: {
      "light.synthetic_context": {
        state: { value: "on", updatedAt: now },
        observedAt: now,
        available: true,
        attributes: { brightness: 128 },
      },
    },
    spaces: {
      [canonical]: {
        id: canonical,
        name: canonical,
        occupancy: {
          value: "occupied",
          kind: "fact",
          updatedAt: now,
          confidence: 1,
          sources: [{ adapter: "ha" }],
        },
        environment: {},
      },
    },
    activities: {},
  };
  const identity = {
    spaces: [
      {
        spaceId: canonical,
        status: "confirmed",
        memberId: user.memberId,
        sources: ["manual"],
        expiresAt: now + 15000,
      },
    ],
  };
  const memory = {
    kind: "preference",
    status: "active",
    predicate: "preference.approved",
    scopeId: user.memberId,
    value: 45,
    updatedAt: now - 1000,
    metadata: {
      context: {
        spaceId: canonical,
        scene: "evening-lighting",
        attribute: "brightness",
        timeWindow: "evening",
      },
    },
  };
  const client = {
    status: { authenticated: true, connected: true },
    snapshot() {
      return { ...this.status };
    },
  };
  let sourceReady = true,
    authorized = true,
    preferences = async () => [memory],
    identityReads = 0,
    memoryReads = 0,
    currentClient = client;
  const service = createHouseholdAgentContext({
    readIdentity: () => {
      identityReads++;
      return identity;
    },
    readPreferences: (user) => {
      memoryReads++;
      assert.equal(user.memberId, "synthetic-member");
      return preferences();
    },
    readSystem: () => ({ perceptionEnabled: false }),
    timeoutMs: 30,
  });
  const registry = {
    rooms: [],
    haBindings: new Map(),
    allRooms: () => [{ id: spaceId, name: canonical }],
    resolveSpace: (id) =>
      id === spaceId
        ? { id: spaceId, registryId: spaceId, name: canonical }
        : null,
    resolve: () => ({
      id: canonical,
      registryId: spaceId,
      provenance: "ha-registry",
    }),
  };
  const route = createHome3dRoutes({
    store: { get: () => structuredClone(layout) },
    SpatialRegistry: registry,
    HomeState: {
      snapshot: () => structuredClone(state),
      recentEvents: () => [],
    },
    AgentContext: service,
    haRequest: async () => [
      {
        entity_id: "light.synthetic_context",
        state: "on",
        attributes: { friendly_name: "演示主灯" },
      },
    ],
    getHaRealtime: () => currentClient,
    sourceReady: () => sourceReady,
    authorizeAdmin: () => authorized,
  })[0];
  async function request(
    query = "?roomId=" + roomId,
    actor = user,
    endpoint = "agent-context",
  ) {
    const url = new URL("http://localhost/api/home3d/" + endpoint + query),
      res = {
        writeHead(status) {
          this.status = status;
        },
        end(body) {
          this.body = JSON.parse(body);
        },
      };
    await route.handle(
      { url: url.pathname + url.search, method: "GET", account: actor },
      res,
      url,
    );
    return res;
  }
  return {
    now,
    user,
    layout,
    state,
    identity,
    memory,
    client,
    registry,
    request,
    service,
    reads: () => ({ identity: identityReads, memory: memoryReads }),
    setPreferences: (fn) => (preferences = fn),
    revoke: () => (authorized = false),
    sourceOff: () => (sourceReady = false),
    replaceClient: () => (currentClient = { ...client }),
  };
}
test("agent-context HTTP joins exact registry ID to canonical Unicode space without changing stored state", async () => {
  const f = fixture(),
    before = JSON.stringify(f.state),
    res = await f.request();
  assert.equal(res.status, 200);
  assert.equal(res.body.scope.spaceId, "synthetic-area");
  assert.equal(res.body.identity.canonicalSpaceId, "演示起居室");
  assert.equal(res.body.facts.occupancy.value, "occupied");
  assert.equal(res.body.memory.items[0].value, 45);
  assert.equal(res.body.executable, false);
  assert.equal(res.body.mode, "observe");
  assert.equal(res.body.system.perceptionEnabled, false);
  assert.equal(JSON.stringify(f.state), before);
  assert.deepEqual(f.reads(), { identity: 3, memory: 1 });
});
test("agent-context rejects missing, duplicate and extra query parameters before any private reads", async () => {
  for (const query of [
    "",
    "?roomId=synthetic-room&roomId=synthetic-room",
    "?roomId=synthetic-room&token=synthetic",
    "?roomId=%2Fbad",
  ]) {
    const f = fixture(),
      res = await f.request(query);
    assert.equal(res.status, 400, query);
    assert.deepEqual(f.reads(), { identity: 0, memory: 0 });
  }
  const missing = fixture();
  assert.equal((await missing.request("?roomId=missing")).status, 404);
  assert.deepEqual(missing.reads(), { identity: 0, memory: 0 });
});
test("agent-context rechecks authorization, source, layout and household revision after a private read", async () => {
  for (const change of [
    "auth",
    "source",
    "connection",
    "client",
    "layout",
    "household",
  ]) {
    const f = fixture(),
      entered = deferred(),
      release = deferred();
    f.setPreferences(() => {
      entered.resolve();
      return release.promise;
    });
    const pending = f.request();
    await entered.promise;
    if (change === "auth") f.revoke();
    if (change === "source") f.sourceOff();
    if (change === "connection") f.client.status.connected = false;
    if (change === "client") f.replaceClient();
    if (change === "layout") f.layout.revision++;
    if (change === "household") f.state.revision++;
    release.resolve([f.memory]);
    const res = await pending;
    assert.equal(res.status, change === "auth" ? 403 : 409, change);
    assert.equal(res.body.memory, undefined);
    assert.equal(res.body.error.includes("synthetic-member"), false);
  }
});
test("ambiguous canonical names and wrong identity never read the current user preference", async () => {
  for (const change of [
    "duplicate-name",
    "duplicate-keys",
    "wrong-member",
    "conflict",
    "future-occupancy",
  ]) {
    const f = fixture();
    if (change === "duplicate-name")
      f.registry.allRooms = () => [
        { id: "synthetic-area", name: "演示起居室" },
        { id: "different-area", name: "演示起居室" },
      ];
    if (change === "duplicate-keys")
      f.state.spaces["synthetic-area"] = {
        occupancy: { value: "vacant", updatedAt: Date.now() },
      };
    if (change === "wrong-member")
      f.identity.spaces[0].memberId = "other-member";
    if (change === "conflict")
      f.state.spaces["演示起居室"].occupancy.conflicts = [{ value: "vacant" }];
    if (change === "future-occupancy")
      f.state.spaces["演示起居室"].occupancy.updatedAt = Date.now() + 100000;
    const res = await f.request();
    assert.equal(res.status, 200, change);
    assert.equal(res.body.memory.items.length, 0);
    assert.equal(f.reads().memory, 0, change);
    assert.notEqual(res.body.readiness.status, "ready");
  }
});
test("memory timeout and provider errors return explicit sanitized gaps rather than blocking or leaking", async () => {
  for (const mode of ["timeout", "error"]) {
    const f = fixture();
    f.setPreferences(() =>
      mode === "timeout"
        ? new Promise(() => {})
        : Promise.reject(Error("synthetic-never-project-secret")),
    );
    const started = Date.now(),
      res = await f.request();
    assert.equal(res.status, 200);
    assert.ok(Date.now() - started < 1000);
    assert.equal(res.body.memory.items.length, 0);
    assert.ok(
      res.body.readiness.gaps.some((g) => g.code === "memory_unavailable"),
    );
    assert.equal(
      JSON.stringify(res.body).includes("synthetic-never-project-secret"),
      false,
    );
  }
});
test("non-admin service callers cannot read any identity or preference dependency", async () => {
  let calls = 0;
  const service = createHouseholdAgentContext({
    readIdentity: () => {
      calls++;
      return {};
    },
    readPreferences: () => {
      calls++;
      return [];
    },
  });
  await assert.rejects(
    service.inspect({
      user: {
        id: "synthetic-member",
        role: "member",
        memberId: "synthetic-member",
      },
    }),
    (error) => error.status === 403,
  );
  assert.equal(calls, 0);
});

test("ordinary 3D context and understanding packet share canonical occupancy, environment and activity facts", async () => {
  const f = fixture(),
    at = Date.now();
  f.state.spaces["演示起居室"].environment = {
    temperature: {
      value: 25,
      updatedAt: at,
      unit: "°C",
      sources: [{ adapter: "ha" }],
    },
  };
  f.state.activities = {
    synthetic: {
      id: "synthetic-activity",
      spaceId: "演示起居室",
      label: { value: "阅读", updatedAt: at, sources: [{ adapter: "ha" }] },
    },
  };
  const before = JSON.stringify(f.state),
    ordinary = await f.request("", f.user, "context"),
    basis = await f.request();
  assert.equal(ordinary.status, 200);
  assert.equal(basis.status, 200);
  const room = ordinary.body.rooms[0];
  assert.equal(room.occupancy.value, "occupied");
  assert.equal(basis.body.facts.occupancy.value, room.occupancy.value);
  assert.equal(room.environment.temperature.value, 25);
  assert.equal(
    basis.body.facts.environment.find((e) => e.metric === "temperature").value,
    25,
  );
  assert.equal(room.activities[0].label, "阅读");
  assert.equal(basis.body.facts.activities[0].label, "阅读");
  assert.equal(JSON.stringify(f.state), before);
});
test("ambiguous registry names and duplicate canonical facts stay unknown in both 3D context consumers", async () => {
  for (const variant of ["names", "keys"]) {
    const f = fixture();
    if (variant === "names")
      f.registry.allRooms = () => [
        { id: "synthetic-area", name: "演示起居室" },
        { id: "different-area", name: "演示起居室" },
      ];
    else
      f.state.spaces["synthetic-area"] = {
        occupancy: { value: "vacant", updatedAt: Date.now() },
      };
    const before = JSON.stringify(f.state),
      ordinary = await f.request("", f.user, "context"),
      basis = await f.request();
    assert.equal(ordinary.body.rooms[0].occupancy.value, "unknown", variant);
    assert.equal(basis.body.facts.occupancy.value, "unknown", variant);
    assert.equal(basis.body.memory.items.length, 0);
    assert.equal(f.reads().memory, 0);
    assert.equal(JSON.stringify(f.state), before);
  }
});

test("agent-context labels furniture coverage rather than claiming that presets or observed arrangements are fully included", async () => {
  for (const variant of ["preset", "default", "photo", "explicit"]) {
    const f = fixture();
    if (variant === "preset") f.layout.rooms[0].decor.kind = "living";
    if (variant === "default") delete f.layout.rooms[0].decor;
    if (variant === "photo")
      f.layout.rooms[0].decor.reconstruction = {
        items: [
          {
            kind: "sofa",
            name: "演示照片沙发",
            x: 1,
            z: 1,
            width: 2,
            depth: 0.8,
            height: 0.8,
            rotation: 0,
            color: "#abcdef",
          },
        ],
      };
    if (variant === "explicit")
      f.layout.rooms[0].decor.items = [
        {
          id: "synthetic_sofa",
          model: "sofa",
          x: 1,
          z: 1,
          rotation: 0,
          scale: 1,
        },
      ];
    const response = await f.request(),
      packet = response.body;
    assert.equal(response.status, 200);
    assert.equal(
      packet.facts.furnishingsCoverage.source,
      "explicit-saved-only",
    );
    assert.equal(
      packet.facts.furnishingsCoverage.included,
      variant === "explicit" ? 1 : 0,
    );
    assert.equal(
      packet.readiness.gaps.some((gap) => gap.code === "furnishings_partial"),
      variant !== "explicit",
    );
    if (variant === "photo")
      assert.equal(packet.facts.furnishingsCoverage.unexpandedPhotoItems, 1);
    assert.ok(Buffer.byteLength(JSON.stringify(packet)) <= 16384);
  }
});

test("fresh environmental inferences remain inferences in the agent packet", async () => {
  const f = fixture(),
    at = Date.now();
  f.state.spaces["演示起居室"].environment = {
    temperature: {
      value: 24,
      kind: "inference",
      updatedAt: at,
      unit: "°C",
      sources: [{ adapter: "ha" }],
    },
    humidity: {
      value: 50,
      kind: "fact",
      updatedAt: at,
      unit: "%",
      sources: [{ adapter: "ha" }],
    },
  };
  const result = await f.request();
  assert.equal(result.status, 200);
  assert.equal(
    result.body.facts.environment.find((row) => row.metric === "temperature")
      .certainty,
    "inference",
  );
  assert.equal(
    result.body.facts.environment.find((row) => row.metric === "humidity")
      .certainty,
    "observed",
  );
});
