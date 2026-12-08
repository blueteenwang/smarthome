/** Read-only aliases bridge old HA references to canonical family spaces. */
function projectCameras(registry, cameras) {
  return cameras.map(camera => {
    const space = registry.resolveSpace(camera.spaceId);
    const resolved=new Map();
    for(const reference of Array.isArray(camera.coverageSpaceIds)?camera.coverageSpaceIds.slice(0,12):[]){
      const covered=typeof reference==='string'&&registry.resolveSpace(reference);
      if(covered&&covered.id!==space?.id&&!resolved.has(covered.id))resolved.set(covered.id,{space:covered,reference});
    }
    const coverageSpaceIds=[...resolved.keys()],references=space?[space.id,space.name,camera.spaceId]:[];
    for(const {space:covered,reference}of resolved.values())references.push(covered.id,covered.name,reference);
    return { ...camera, spaceId: space?.id || null,coverageSpaceIds,
      spaceReferences:[...new Set(references.filter(Boolean))] };
  });
}
module.exports = { projectCameras };
