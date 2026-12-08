const path = require('node:path');
const {createCameraTargetIdentity}=require('../adapters/camera-target-identity');
const {createCameraHouseholdObservations}=require('../adapters/camera-household-observations');
const { createHash, randomUUID } = require('node:crypto');
const { createRoomVideo } = require('../services/room-video');
const { createRoomExperience } = require('../services/room-experience');
const { createCameraSpatial } = require('../services/camera-spatial');
const { createLocalObjectDetector } = require('../adapters/local-object-detector');
const { createCameraSpatialFrameBridge } = require('../adapters/camera-spatial-frame');
const { createCameraSpatialRoutes } = require('../routes/camera-spatial');

/** Named composition only. No work is started before start() is explicitly called. */
function createRoomMedia({ dataDir, store, photos, config, TokenUsage, getCameras,
  getRawCameras, readFrame, capture, captureHaFrame, getSourceClient, authorizeAdmin, recognizeCameraTarget, isCameraIdentityCurrent, cameraIdentityAvailable,
  recordObservation, resolveObservationSpace, observationScope, canRecordIdentity, env = process.env }) {
  const RoomVideo = createRoomVideo({ dataDir, store, photos, config, TokenUsage,
    getCameras: getRawCameras, readFrame });
  const RoomExperience = createRoomExperience({ dataDir, store, photos, config, TokenUsage, getCameras });
  const signature = camera => {
    const raw = (getRawCameras()||[]).find(row => row.id === camera.id);
    return createHash('sha256').update(JSON.stringify([camera.id, raw?.source || 'rtsp', raw?.url,
      raw?.haEntityId, raw?.source === 'ha' ? [config.homeAssistant?.url, config.homeAssistant?.token] : null,
      raw?.spaceId, raw?.spaceReferences, raw?.coverageSpaceIds, raw?.enabled !== false, raw?.pose, raw?.spatialPose, raw?.spatialPoseRevision, raw?.crop, raw?.viewRevision,
      camera.spaceId, camera.spaceReferences, camera.enabled !== false, camera.configured !== false])).digest('hex');
  };
  let sourceClient, sourceKey, sourceRevision;
  const revision = () => {
    const client = getSourceClient(), key = getCameras().map(row => [row.id, signature(row)]).sort((a,b)=>a[0].localeCompare(b[0]));
    const text = JSON.stringify(key);
    if (client !== sourceClient || text !== sourceKey || !sourceRevision) {
      sourceClient = client; sourceKey = text; sourceRevision = randomUUID();
    }
    return sourceRevision;
  };
  const detector = createLocalObjectDetector({ modelPath: env.HOMESENSE_DETECTOR_MODEL || path.join(dataDir, 'models', 'ssd_mobilenet_v1_12.onnx'), modulesPath: env.HOMESENSE_DETECTOR_MODULES, format: env.HOMESENSE_DETECTOR_FORMAT || 'ssd' });
  const frames = createCameraSpatialFrameBridge({ getCameras, getSourceRevision: revision,
    readLiveFrame: readFrame, captureLive: capture, captureHa: captureHaFrame });
  const targetIdentity=createCameraTargetIdentity({recognize:recognizeCameraTarget,isCurrent:isCameraIdentityCurrent,canRecognize:cameraIdentityAvailable,modulesPath:env.HOMESENSE_DETECTOR_MODULES});
  const CameraSpatial = createCameraSpatial({ getCameras, getLayout: () => store.get(),
    getSourceRevision: revision, getCameraSignature: (_id, camera) => signature(camera), readFrame: frames.readFrame, capture: frames.capture, detector,
    targetIdentity, storagePath: path.join(dataDir, 'home3d-data', 'camera-calibrations.json'),
    intervalMs: 500 });
  const routes = createCameraSpatialRoutes({ service: CameraSpatial, authorizeAdmin });
  const observationBridge = recordObservation && createCameraHouseholdObservations({
    emit: recordObservation, resolveSpace: resolveObservationSpace, getSourceScope: observationScope, canRecordIdentity });
  const unsubscribeObservations = observationBridge && CameraSpatial.subscribe(value => observationBridge.accept(value));
  return { RoomVideo, RoomExperience, CameraSpatial, routes, stop() { unsubscribeObservations?.(); observationBridge?.clear(); CameraSpatial.stop(); frames.stop(); void detector.close(); } };
}
module.exports = { createRoomMedia };
