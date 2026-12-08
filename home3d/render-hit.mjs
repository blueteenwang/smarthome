// Three.js raycasting does not apply GPU clipping or ancestor visibility.
export function isRenderedHit(hit) {
  for (let node=hit.object;node;node=node.parent) if (!node.visible) return false;
  const material=Array.isArray(hit.object.material)?hit.object.material[hit.face?.materialIndex || 0]:hit.object.material;
  const parent=hit.object.parent;
  const deviceProxy=parent?.userData.type==='device' && parent.userData.hit===hit.object;
  if (material?.visible===false && !deviceProxy) return false;
  if (material?.transparent===true && material.opacity<=1e-6 && !deviceProxy) return false;
  const planes=material?.clippingPlanes;
  if (!planes?.length) return true;
  const clipped=plane=>plane.distanceToPoint(hit.point)<-1e-6;
  return !(material.clipIntersection?planes.every(clipped):planes.some(clipped));
}
