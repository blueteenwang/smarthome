const { projectHouseholdContext } = require("../household-context");
// Shared evidence read; owns no household state and never grants execution.
function createHome3dAgentEvidence({
  store,
  HomeState,
  AgentContext,
  readCatalog,
  fallbackCatalog,
  projectRegistry,
  getHaRealtime,
  sourceReady,
  spaceStamp,
  snapshotVerifiedAt,
}) {
  const semanticProjectionStamp = (context, roomId) =>
    JSON.stringify(
      {
        room: context.rooms?.find((room) => room.id === roomId),
        connection: context.connection,
      },
      (key, value) =>
        [
          "revision",
          "generatedAt",
          "updatedAt",
          "observedAt",
          "receivedAt",
          "eventId",
        ].includes(key)
          ? undefined
          : value,
    );
  async function readAgentEvidence({
    roomId,
    user,
    assertAuthorized,
    heartbeat = false,
  }) {
    assertAuthorized();
    const actor = Object.freeze({
      id: user?.id,
      memberId: user?.memberId,
      role: user?.role,
    });
    const layout = store.get(),
      selected = layout.rooms?.filter((room) => room.id === roomId);
    if (selected?.length !== 1)
      throw Object.assign(Error("请选择一个已保存的空间"), { status: 404 });
    const layoutStamp = JSON.stringify(layout),
      client = getHaRealtime?.(),
      spaces = spaceStamp();
    const sourceStamp = () =>
      JSON.stringify([
        sourceReady(),
        getHaRealtime?.()?.status?.connected,
        getHaRealtime?.()?.status?.authenticated,
      ]);
    const source = sourceStamp();
    const checkBase = () => {
      assertAuthorized();
      if (
        user?.id !== actor.id ||
        user?.memberId !== actor.memberId ||
        user?.role !== actor.role
      )
        throw Object.assign(Error("当前管理员会话已变化"), { status: 403 });
      if (
        client !== getHaRealtime?.() ||
        source !== sourceStamp() ||
        spaces !== spaceStamp() ||
        layoutStamp !== JSON.stringify(store.get())
      )
        throw Object.assign(Error("家庭来源或布局已变化，请重新读取"), {
          status: 409,
        });
    };
    let currentCatalog,
      snapshotAvailable = true;
    try {
      currentCatalog = await readCatalog({
        fresh: heartbeat,
        assertAuthorized: checkBase,
      });
    } catch (error) {
      if ([403, 409].includes(error.status)) throw error;
      snapshotAvailable = false;
      currentCatalog = fallbackCatalog();
    }
    checkBase();
    const household = HomeState.snapshot(),
      revision = household.revision;
    const project = (state) => {
      const projection = projectRegistry(
        layout,
        state,
        HomeState.recentEvents?.({ limit: 500 }) || [],
      );
      return {
        spaceRef: projection.spaceRefs.get(roomId) || null,
        spaceRefs: projection.spaceRefs,
        context: projectHouseholdContext({
          layout,
          catalog: currentCatalog,
          household: projection.household,
          events: projection.events,
          realtime: {
            ...client?.snapshot?.(),
            sourceReady: sourceReady(),
            snapshotAvailable,
            snapshotVerifiedAt: snapshotAvailable ? snapshotVerifiedAt() : null,
          },
        }),
      };
    };
    const initial = project(household),
      stamp = semanticProjectionStamp(initial.context, roomId);
    const selectedIds = new Set(
      initial.context.rooms
        .find((room) => room.id === roomId)
        ?.devices.map((device) => device.entityId) || [],
    );
    const capabilityStamp = (state) =>
      JSON.stringify(
        [...selectedIds].sort().map((id) => {
          const item = state.devices?.[id],
            attributes = item?.attributes || {};
          return {
            id,
            name: item?.name,
            capabilities: Object.fromEntries(
              [
                "supported_features",
                "supported_color_modes",
                "entity_category",
                "friendly_name",
                "min_temp",
                "max_temp",
                "target_temp_step",
                "hvac_modes",
              ]
                .filter((key) => Object.hasOwn(attributes, key))
                .map((key) => [key, attributes[key]]),
            ),
          };
        }),
      );
    const capabilities = capabilityStamp(household);
    const check = () => {
      checkBase();
      const latest = HomeState.snapshot();
      if (
        capabilityStamp(latest) !== capabilities ||
        (revision !== latest.revision &&
          (!heartbeat ||
            semanticProjectionStamp(project(latest).context, roomId) !== stamp))
      )
        throw Object.assign(Error("家庭状态已变化，请重新读取理解依据"), {
          status: 409,
        });
    };
    check();
    const packet = await AgentContext.inspect({
      context: initial.context,
      layout,
      roomId,
      spaceRef: initial.spaceRef,
      spaceRefs: initial.spaceRefs,
      user: actor,
      assertAuthorized: check,
    });
    check();
    return { packet, catalog: currentCatalog, canonicalSpaceId: initial.spaceRef?.canonicalId, assertCurrent: check, assertBoundary: checkBase };
  }

  return readAgentEvidence;
}
module.exports = { createHome3dAgentEvidence };
