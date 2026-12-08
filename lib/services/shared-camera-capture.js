const { captureJpeg } = require('../camera-matrix');
const { inspectFrame } = require('../frame-quality');

/** Settings/matrix snapshots must not open a second connection to the primary. */
function createSharedCameraCapture({ getHub, getPrimaryUrl, getCaptureById, fallback = captureJpeg,
  checkFrameQuality = inspectFrame, now = Date.now,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  return async (url, signal, camera) => {
    if(camera?.id&&getCaptureById)return getCaptureById(camera.id,signal);
    if (url !== getPrimaryUrl()) return fallback(url, signal);
    const hub = getHub(), started = now();
    hub.ensureStarted();
    while (now() - started < 10000) {
      if (signal?.aborted || url !== getPrimaryUrl()) throw Error('capture_cancelled');
      const latest = hub.snapshot();
      if (latest && now() - latest.at < 3000 && hub.status().healthy &&
          now() - (hub.lastCorruptFrameAt || 0) > 5000) {
        if (!(await checkFrameQuality(latest.jpeg))?.usable) throw Error('capture_failed');
        if (signal?.aborted || url !== getPrimaryUrl()) throw Error('capture_cancelled');
        return latest.jpeg;
      }
      await wait(100);
    }
    throw Error('capture_timeout');
  };
}
module.exports = { createSharedCameraCapture };
