// Pure opt-in exception for one source-view camera. Not a general glTF camera allowlist.
// Callers must still run the existing complete GLB, geometry and node-transform validation.
const finite = value => typeof value === 'number' && Number.isFinite(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const close = (a,b) => Math.abs(a-b) <= 1e-4*Math.max(1,Math.abs(a),Math.abs(b));
function validateScanCaptureProfile(gltf) {
  const meta=gltf?.extras?.homesenseCapture;
  if (!object(meta) || Object.keys(meta).length !== 4 ||
      !['version','kind','cameraIndex','sourceAspect'].every(key=>Object.hasOwn(meta,key)) ||
      meta.version !== 1 || meta.kind !== 'single-view-depth' || meta.cameraIndex !== 0 ||
      !finite(meta.sourceAspect) || meta.sourceAspect < .1 || meta.sourceAspect > 10) return false;
  if (!Array.isArray(gltf.cameras) || gltf.cameras.length !== 1) return false;
  const camera=gltf.cameras[0],p=camera?.perspective;
  if (!object(camera) || camera.name !== 'HomeSense Source View' || camera.type !== 'perspective' || !object(p) ||
      !finite(p.yfov) || p.yfov < Math.PI/180 || p.yfov > 170*Math.PI/180 ||
      !finite(p.aspectRatio) || !close(p.aspectRatio,meta.sourceAspect) ||
      !finite(p.znear) || p.znear < .000001 || p.znear > 10 ||
      !finite(p.zfar) || p.zfar <= p.znear || p.zfar > 100000) return false;
  if (!Array.isArray(gltf.nodes) || !gltf.nodes.length || gltf.nodes.length > 2000) return false;
  const references=[];
  for (let i=0;i<gltf.nodes.length;i++) {
    const node=gltf.nodes[i];if (!object(node)) return false;
    if (node.camera !== undefined) {
      if (node.camera !== 0 || node.mesh !== undefined || node.skin !== undefined) return false;
      references.push(i);
    }
  }
  if (references.length !== 1 || !Array.isArray(gltf.scenes) || gltf.scenes.length !== 1 ||
      (gltf.scene !== undefined && gltf.scene !== 0) || !object(gltf.scenes[0]) ||
      !Array.isArray(gltf.scenes[0].nodes) || gltf.scenes[0].nodes.length > 2000) return false;
  const pending=gltf.scenes[0].nodes.map(id=>[id,0]),seen=new Set();
  while (pending.length) {
    const [id,depth]=pending.pop();
    if (!Number.isInteger(id) || id < 0 || id >= gltf.nodes.length || seen.has(id) || depth > 64) return false;
    seen.add(id);
    const children=gltf.nodes[id].children;
    if (children !== undefined) {
      if (!Array.isArray(children) || children.length > 2000) return false;
      for (const child of children) pending.push([child,depth+1]);
    }
  }
  return seen.has(references[0]);
}
module.exports={validateScanCaptureProfile};
