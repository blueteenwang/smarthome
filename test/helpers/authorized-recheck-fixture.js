const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const {
  createAutomationDefinitionStore,
} = require("../../lib/automation-definition-store");
const {
  createAutomationDefinitionService,
} = require("../../lib/automation-definition-service");
const {
  createAutomationDispatchAuthority,
} = require("../../lib/automation-dispatch-authority");
const {
  createAutomationScope,
} = require("../../lib/services/automation-scope");
const {
  createAutomationRuntime,
} = require("../../lib/lifecycle/automation-runtime");
const { createHouseholdCare } = require("../../lib/services/household-care");
function authorizedRecheckFixture(t, options = {}) {
  const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "synthetic-authorized-lighting-"),
    ),
    configPath = path.join(dir, "config.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({ automation: { enabled: false, rules: [] } }),
  );
  let at = new Date(2026, 0, 1, 20).getTime(),
    calls = 0,
    frames = 0,
    source = true,
    memoryReads = 0,
    reader,
    entityReader;
  const user = {
      id: "synthetic-owner",
      memberId: "synthetic-member",
      role: "admin",
    },
    users = [user];
  const value = (v) => ({
    value: v,
    updatedAt: at,
    since: at - 20000,
    confidence: 0.95,
    kind: "fact",
  });
  const state = {
    revision: 1,
    spaces: {
      "synthetic-room": {
        id: "synthetic-room",
        occupancy: value("occupied"),
        environment: { illuminance: value(20) },
      },
    },
    devices: {
      "light.synthetic_recheck": {
        entityId: "light.synthetic_recheck",
        domain: "light",
        spaceId: "synthetic-room",
        name: "演示主灯",
        available: true,
        state: value("off"),
        attributes: { supported_color_modes: ["brightness"], brightness: 0 },
      },
    },
  };
  const memory = {
    id: "synthetic-approved-preference",
    kind: "preference",
    status: "active",
    predicate: "preference.approved",
    scopeId: user.memberId,
    value: 40,
    updatedAt: at - 1000,
    metadata: {
      context: {
        spaceId: "synthetic-room",
        scene: "evening-lighting",
        attribute: "brightness",
        timeWindow: "evening",
      },
    },
  };
  const owner = createAutomationDefinitionStore({
    dataDir: dir,
    configPath,
    now: () => at,
  });
  owner.open();
  const scope = createAutomationScope({
    snapshot: () => structuredClone(state),
    users: () => users,
    resolveSpace: (device) => ({
      id: device.spaceId,
      provenance: "user-binding",
    }),
    spaces: () => [{ id: "synthetic-room", name: "演示空间" }],
    strictSpaces: true,
  });
  const definitions = createAutomationDefinitionService({
    store: owner.aggregateStore(),
    validateScope: scope.validateScope,
    validateAuthority: scope.validateAuthority,
    executionSourceReady: () => source,
    now: () => at,
  });
  let definition = definitions.create(user, {
    requestId: "synthetic-create-lighting",
    mode: "suggest",
    draft: {
      name: "演示已授权照明",
      scope: { spaceIds: ["synthetic-room"], memberIds: [user.memberId] },
      policy: { type: "lighting", config: {} },
      actions: [
        {
          entityId: "light.synthetic_recheck",
          domain: "light",
          service: "turn_on",
          params: {},
          parameterConstraints: { brightness: { min: 20, max: 80 } },
        },
      ],
      preferenceUse: {
        scene: "evening-lighting",
        attribute: "brightness",
        timeWindow: "evening",
      },
      constraints: { cooldownSec: 300, reserved: false },
    },
  });
  const runtime = createAutomationRuntime({
    now: () => at,
    journal: owner.executionStore(),
  });
  runtime.start();
  const authority = createAutomationDispatchAuthority({
    definitions,
    records: () => runtime.records(),
  });
  const care = createHouseholdCare({
    dataDir: dir,
    definitionStore: owner,
    definitionService: definitions,
    runtime,
    getUsers: () => users,
    snapshot: () => structuredClone(state),
    resolveSpace: (d) => d.spaceId,
    now: () => at,
    isPerceptionEnabled: () => false,
    getFrame: () => {
      frames++;
      throw Error("No frame reads allowed");
    },
    readMemories: async (actor) => {
      memoryReads++;
      return reader ? reader(actor) : [structuredClone(memory)];
    },
    getEntity: async (id) =>
      entityReader
        ? entityReader(id)
        : {
            entity_id: id,
            state: state.devices[id].state.value,
            attributes: structuredClone(state.devices[id].attributes),
          },
    executeServiceSafe: async (action, entity) => {
      authority(action, entity);
      action.evidenceGuard?.();
      calls++;
      state.devices[entity.entity_id].state.value = "on";
      state.devices[entity.entity_id].attributes.brightness = Math.round(
        (action.params.brightness_pct * 255) / 100,
      );
      return [{ ok: true, verified: true }];
    },
    biometrics: {
      status: () => ({ face: false, voice: false }),
      count: () => 0,
      recognize: async () => {
        throw Error("No biometric reads allowed");
      },
    },
  });
  care.start();
  care.confirm(user, "synthetic-room");
  function grant() {
    definition = definitions.update(user, definition.id, {
      requestId: "synthetic-grant-" + definition.revision,
      expectedRevision: definition.revision,
      mode: "auto",
      authorization: { confirmed: true },
    });
    care.list(user);
    return definition;
  }
  if (options.grant !== false) grant();
  t.after(() => {
    care.stop();
    runtime.stop();
    owner.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const versions = () => ({
    generation: definitions.meta().generation,
    revision: definition.revision,
    authorizationRevision: definition.authorization.revision,
  });
  return {
    care,
    runtime,
    definitions,
    user,
    users,
    state,
    memory,
    grant,
    versions,
    definition: () => definition,
    request: (extra) =>
      care.requestAuthorizedRecheck({
        user,
        definitionId: definition.id,
        versions: versions(),
        expectedBrightness: memory.value,
        expectedMemoryUpdatedAt: memory.updatedAt,
        ...extra,
      }),
    calls: () => calls,
    frames: () => frames,
    memoryReads: () => memoryReads,
    setMemoryReader: (fn) => (reader = fn),
    setEntityReader: (fn) => (entityReader = fn),
    sourceOff: () => (source = false),
    advance: (ms) => {
      at += ms;
      state.spaces["synthetic-room"].occupancy.updatedAt = at;
      state.spaces["synthetic-room"].environment.illuminance.updatedAt = at;
      state.devices["light.synthetic_recheck"].state.updatedAt = at;
      state.revision++;
    },
    now: () => at,
  };
}
module.exports = { authorizedRecheckFixture };
