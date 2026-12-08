/** A task keeps the identity meaning it observed, rather than only a member ID. */
function createLightingIdentityFence({identity, snapshot, spaceId, memberId, revision}) {
  return () => {
    const current = identity.resolve(spaceId, snapshot().spaces?.[spaceId]?.occupancy);
    return current.status === 'confirmed' && current.memberId === memberId && current.revision === revision;
  };
}
module.exports = {createLightingIdentityFence};
