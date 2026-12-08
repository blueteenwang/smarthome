const {
  compileHouseholdAgentContext,
  resolveIdentityScope,
} = require("../household-agent-context");
// Orchestration only: reads existing identity and preference providers on explicit request.
function createHouseholdAgentContext({
  readIdentity,
  readPreferences,
  readSystem = () => ({}),
  readKnowledge,
  now = Date.now,
  timeoutMs = 1200,
} = {}) {
  if (
    typeof readIdentity !== "function" ||
    typeof readPreferences !== "function"
  )
    throw Error("上下文读取依赖不完整");
  const limit = Math.max(10, Math.min(3000, Number(timeoutMs) || 1200));
  async function inspect({
    context,
    layout,
    roomId,
    spaceRef,
    spaceRefs,
    user,
    system,
    assertAuthorized = () => {},
  }) {
    const actor = Object.freeze({
        id: user?.id,
        memberId: user?.memberId,
        role: user?.role,
      }),
      issues = [];
    const check = () => {
      assertAuthorized();
      if (actor.role !== "admin" || typeof actor.id !== "string" || !actor.id)
        throw Object.assign(Error("仅管理员可查看空间理解依据"), {
          status: 403,
        });
      if (
        user?.id !== actor.id ||
        user?.memberId !== actor.memberId ||
        user?.role !== actor.role
      )
        throw Object.assign(Error("当前管理员会话已变化"), { status: 403 });
    };
    async function read(operation, code) {
      check();
      let timer;
      try {
        return await Promise.race([
          Promise.resolve().then(operation),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(Error("bounded_read_timeout")),
              limit,
            );
          }),
        ]);
      } catch (error) {
        if (error.status === 403 || error.statusCode === 403) throw error;
        issues.push(code);
        return null;
      } finally {
        clearTimeout(timer);
        check();
      }
    }
    check();
    const initialIdentity = await read(
      () => readIdentity(actor),
      "identity_unavailable",
    );
    let identity = initialIdentity,
      memories = [];
    const scope = resolveIdentityScope({
      context,
      layout,
      roomId,
      spaceRef,
      user: actor,
      identity,
      now: now(),
    });
    if (scope.isCurrentUser) {
      const result = await read(
        () => readPreferences(actor),
        "memory_unavailable",
      );
      if (Array.isArray(result)) memories = result;
      else issues.push("memory_unavailable");
      identity = await read(() => readIdentity(actor), "identity_unavailable");
      const current = resolveIdentityScope({
        context,
        layout,
        roomId,
        spaceRef,
        user: actor,
        identity,
        now: now(),
      });
      if (!current.isCurrentUser || current.spaceId !== scope.spaceId || current.revision !== scope.revision) {
        memories = [];
        issues.push("identity_changed");
      }
    }
    let currentSystem = system;
    if (currentSystem === undefined)
      currentSystem = await read(() => readSystem(), "system");
    const localKnowledge = typeof readKnowledge === "function"
      ? await read(() => readKnowledge({context, layout, roomId, spaceRef, spaceRefs, user: actor, assertAuthorized: check}), "knowledge_unavailable")
      : undefined;
    // Identity may be corrected while any of the other providers are awaiting.
    // Read it last and reject even clear→reconfirm of the same member.
    if (scope.isCurrentUser) {
      identity = await read(() => readIdentity(actor), "identity_unavailable");
      const finalScope = resolveIdentityScope({context, layout, roomId, spaceRef,
        user: actor, identity, now: now()});
      if (!finalScope.isCurrentUser || finalScope.spaceId !== scope.spaceId ||
          finalScope.revision !== scope.revision) {
        memories = [];
        issues.push("identity_changed");
      }
    }
    check();
    return compileHouseholdAgentContext({
      context,
      layout,
      roomId,
      spaceRef,
      user: actor,
      identity,
      memories,
      system: currentSystem || {},
      issues,
      localKnowledge,
      now: now(),
    });
  }
  return { inspect };
}
module.exports = { createHouseholdAgentContext };
