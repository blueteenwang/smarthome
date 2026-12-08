/** Fence asynchronous evidence before clearing/persisting spatial projections. */
function invalidateSpatialContext({ HouseholdCare, Vision, HomeState, SpatialEngine }) {
  HouseholdCare.invalidateSpatialContext();
  Vision.invalidateSpatialContext();
  SpatialEngine.contexts.clear();
  SpatialEngine.sourceHealth.clear();
  HomeState.invalidateSpatialProjection();
}
module.exports = { invalidateSpatialContext };
