// Exact registry joins only; room labels and device names never identify scope.
function resolveCareEventRooms(event, layout, resolveSpace, household = {}) {
  if (!event || !Array.isArray(layout?.rooms) || typeof resolveSpace !== 'function') return [];
  const entityId = event.payload?.entity_id || event.payload?.entityId;
  const refs = [...new Set([event.spaceId, event.payload?.spaceId,
    household.devices?.[entityId]?.spaceId].filter(value => typeof value === 'string' && value))];
  const ids = new Set();
  for (const ref of refs) {
    let space;
    try { space = resolveSpace(ref); } catch { continue; }
    const id = space?.registryId || space?.id;
    if (!id || space.sourceArea?.available === false) continue;
    const matches = layout.rooms.filter(room => room.spaceId === id);
    if (matches.length === 1) ids.add(matches[0].id);
  }
  return [...ids];
}
function resolveUniqueRegistrySpace(ref,registry) {
  const space=registry.resolveSpace(ref);
  if(!space||typeof space.name!=='string'||!space.name||space.sourceArea?.available===false)return null;
  return registry.allRooms().filter(room=>room.name===space.name).length===1?space:null;
}
module.exports = {resolveCareEventRooms,resolveUniqueRegistrySpace};
