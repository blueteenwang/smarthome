// A single-view estimate must start at its source camera, not a whole-room orbit.
// This module has no rendering, IO, model calls or household-layout mutations.
const CAMERA_NAME = 'HomeSense Source View';
const finite = value => typeof value === 'number' && Number.isFinite(value);
const ratio = value => finite(value) && value >= .1 && value <= 10;
const close = (a,b) => Math.abs(a-b) <= 1e-4*Math.max(1,Math.abs(a),Math.abs(b));
const projection = (fov,near,far) => finite(fov) && fov >= 1 && fov <= 170 &&
  finite(near) && near >= .000001 && near <= 10 && finite(far) && far > near && far <= 100000;

/** Read only the explicit, versioned capture contract. Missing/invalid = ordinary scan. */
export function captureMetadata(json) {
  const meta = json?.extras?.homesenseCapture;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta) || meta.version !== 1 ||
      meta.kind !== 'single-view-depth' || !Number.isInteger(meta.cameraIndex) ||
      meta.cameraIndex < 0 || meta.cameraIndex >= 32 || !ratio(meta.sourceAspect)) return null;
  const camera = json?.cameras?.[meta.cameraIndex], p = camera?.perspective;
  if (camera?.name !== CAMERA_NAME || camera.type !== 'perspective' || !p ||
      !finite(p.yfov) || !projection(p.yfov*180/Math.PI,p.znear,p.zfar) ||
      !ratio(p.aspectRatio) || !close(p.aspectRatio,meta.sourceAspect)) return null;
  return Object.freeze({version:1,kind:'single-view-depth',cameraIndex:meta.cameraIndex,sourceAspect:meta.sourceAspect});
}

/**
 * Return source pose/projection without changing the loaded camera or scene.
 * The caller updates scene.matrixWorld first, then independently checks the
 * camera against mesh bounds before selecting this view. This is not proof
 * that the estimated geometry or real-world scale is accurate.
 */
export function readCaptureView(gltf,{maxDimension=10000}={}) {
  if (!finite(maxDimension) || maxDimension <= 0 || maxDimension > 10000) return null;
  // GLTFLoader sanitizes/uniquifies runtime node names. Identity comes from the
  // validated JSON camera index and projection, never an unstable display name.
  const meta = captureMetadata(gltf?.parser?.json);
  if (!meta) return null;
  const camera = gltf.cameras?.[meta.cameraIndex], p = gltf.parser.json.cameras[meta.cameraIndex].perspective;
  if (!camera?.isPerspectiveCamera ||
      !projection(camera.fov,camera.near,camera.far) || camera.zoom !== 1 ||
      !close(camera.fov,p.yfov*180/Math.PI) || !ratio(camera.aspect) || !close(camera.aspect,meta.sourceAspect) ||
      !close(camera.near,p.znear) || !close(camera.far,p.zfar)) return null;
  try {
    const matrix = camera.matrixWorld, elements = matrix?.elements;
    if (!elements || elements.length !== 16 || !elements.every(finite) ||
        ![3,7,11,15].every((index,i)=>close(elements[index],i===3?1:0))) return null;
    const position = camera.position.clone(), quaternion = camera.quaternion.clone(), scale = camera.scale.clone();
    matrix.decompose(position,quaternion,scale);
    const pos = position.toArray(), quat = quaternion.toArray(), sizes = scale.toArray();
    if (!pos.every(n=>finite(n)&&Math.abs(n)<=maxDimension) ||
        !quat.every(finite) || !close(Math.hypot(...quat),1) ||
        !sizes.every(n=>finite(n)&&n>.000001&&n<=maxDimension)) return null;
    // Reject sheared camera bases; decomposing them is not a reliable pose.
    const axes = [0,4,8].map((offset,i)=>[0,1,2].map(j=>elements[offset+j]/sizes[i]));
    const dot = (a,b)=>a.reduce((sum,n,i)=>sum+n*b[i],0);
    if (Math.abs(dot(axes[0],axes[1]))>1e-4 || Math.abs(dot(axes[0],axes[2]))>1e-4 || Math.abs(dot(axes[1],axes[2]))>1e-4) return null;
    return {camera,position:pos,quaternion:quat,aspect:meta.sourceAspect,fovY:camera.fov,near:camera.near,far:camera.far,
      parallaxDegrees:2,allowPan:false,kind:meta.kind};
  } catch { return null; }
}

/** Keep the entire source frustum visible on narrow screens; never crop image edges. */
export function containCaptureFovY(fovY,sourceAspect,viewportAspect) {
  if (!finite(fovY) || fovY < 1 || fovY > 170 || !ratio(sourceAspect) || !ratio(viewportAspect)) return null;
  if (viewportAspect >= sourceAspect) return fovY;
  const tangent = Math.tan(fovY*Math.PI/360)*(sourceAspect/viewportAspect);
  return 2*Math.atan(tangent)*180/Math.PI;
}
