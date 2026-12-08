/** Resolve existing household options, never infer additional execution targets. */
function createAutomationScope({ snapshot, users, resolveSpace, spaces = () => [], strictSpaces = false }) {
  function options() {
    const state = snapshot();
    const currentSpaces = spaces();
    const unambiguous = strictSpaces ? currentSpaces.filter(space => currentSpaces.filter(other => other.id === space.id).length === 1) : currentSpaces;
    return {
      spaces: [...new Map([...unambiguous, ...(strictSpaces ? [] : Object.values(state.spaces || {}).map(s => ({ id: s.id, name: s.name })))].map(s => [s.id, s])).values()],
      devices: Object.values(state.devices || {}).map(d => ({
        entityId: d.entityId || d.entity_id, name: d.name, domain: d.domain,
        spaceId: deviceSpace(d), available: d.available !== false,
        attributes: { supported_color_modes: d.attributes?.supported_color_modes },
      })),
      members: users().filter(u => !u.disabled && ['admin', 'member'].includes(u.role))
        .map(u => ({ memberId: u.memberId || u.id, displayName: u.displayName || u.username })),
      policies: ['structured', 'lighting'],
    };
  }
  function deviceSpace(device) {
    const resolved = resolveSpace(device);
    if (!strictSpaces) return typeof resolved === 'string' ? resolved : resolved?.id;
    if (!resolved || typeof resolved !== 'object' || !['user-binding', 'ha-registry', 'ha-area'].includes(resolved.provenance)) return null;
    if (resolved.provenance !== 'user-binding' && resolved.sourceArea?.available !== true) return null;
    return resolved.id;
  }
  function validateAuthority(memberId) {
    const approver = users().find(u => (u.memberId || u.id) === memberId);
    if (!approver || approver.disabled || approver.role !== "admin")
      throw Object.assign(Error("Invalid authorizer"), { statusCode: 403, code: "AUTOMATION_AUTHORITY_REVOKED" });
    return true;
  }
  function validateScope(definition, actor) {
    validateAuthority(actor?.memberId);
    const available = options(), scope = definition.scope;
    if (!scope || !scope.spaceIds?.length || !Array.isArray(scope.memberIds) ||
        (definition.policy?.type === "lighting" ? !scope.memberIds.length : scope.memberIds.length !== 0) ||
        scope.spaceIds.some(id => !available.spaces.some(s => s.id === id)) ||
        scope.memberIds.some(id => !available.members.some(u => u.memberId === id)))
      throw Object.assign(Error('Invalid household scope'), { statusCode: 400, code: 'AUTOMATION_SCOPE_INVALID' });
    for (const action of definition.actions || []) {
      const device = available.devices.find(d => d.entityId === action.entityId);
      if (!device || !device.available || device.domain !== action.domain || !scope.spaceIds.includes(device.spaceId))
        throw Object.assign(Error('Invalid target scope'), { statusCode: 400, code: 'AUTOMATION_TARGET_INVALID' });
    }
    return true;
  }
  return { options, validateScope, validateAuthority };
}
module.exports = { createAutomationScope };
