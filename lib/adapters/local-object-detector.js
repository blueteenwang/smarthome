const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

/** Lazy, local CPU detector. Construction/import do not load a model or start work. */
function createLocalObjectDetector({ modelPath, modulesPath = process.env.HOMESENSE_DETECTOR_MODULES,
  format = 'ssd', width = 640, threshold = .5, maxObjects = 32, loadModule, postureEstimator, viewSignatureFactory = input => require('../camera-view-guard').viewSignature(input) } = {}) {
  let session, ort, sharp, loading, failure = null, closed = false;
  const bodyPosture=postureEstimator||require('./local-body-posture').createLocalBodyPosture();
  const load = loadModule || (modulesPath ? createRequire(path.join(path.resolve(modulesPath), 'package.json')) : require);
  async function ready() {
    if (closed) return false;
    if (session) return true;
    if (loading) return loading;
    if (!modelPath || !fs.existsSync(modelPath)) { failure = 'model_missing'; return false; }
    loading = (async () => {
      try {
        ort = load('onnxruntime-node'); sharp = load('sharp');
        const next = await ort.InferenceSession.create(modelPath, { executionProviders: ['cpu'],
          intraOpNumThreads: 2, interOpNumThreads: 1, graphOptimizationLevel: 'extended' });
        if (closed) { await next.release?.(); return false; }
        session = next; failure = null; await bodyPosture.ready(); return !closed;
      } catch { failure = 'detector_unavailable'; return false; }
      finally { loading = null; }
    })();
    return loading;
  }
  async function detect(jpeg) {
    if (!await ready()) throw Object.assign(Error('本地检测器尚未就绪'), { code: failure || 'detector_unavailable' });
    const image = sharp(jpeg, { failOn: 'error', limitInputPixels: 32 * 1024 * 1024 }).rotate().removeAlpha().toColourspace('srgb');
    const metadata = await image.metadata();
    if (!(metadata.width > 0 && metadata.height > 0)) throw Error('invalid_image');
    const { data, info } = await image.resize({ width: Math.min(640, Math.max(160, width)), withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) throw Error('invalid_channels');
    const inputMetadata=session.inputMetadata?.[0];
    if(format==='yolox_raw')return bodyPosture.enrich(jpeg,await require('./local-yolox-detector').detectYolox({jpeg,metadata,sharp,ort,session,threshold,maxObjects,viewSignature:viewSignatureFactory({data,width:info.width,height:info.height,channels:info.channels})}));
    if(inputMetadata?.type&&inputMetadata.type!=='uint8')throw Error('unsupported_detector_input');
    const input = new ort.Tensor('uint8', new Uint8Array(data.buffer, data.byteOffset, data.byteLength), [1, info.height, info.width, 3]);
    const output = await session.run({ [session.inputNames[0]]: input });
    const find = name => output[Object.keys(output).find(key => key.split(':')[0] === name)]?.data;
    const boxes = find('detection_boxes'), scores = find('detection_scores'), classes = find('detection_classes'), count = find('num_detections');
    if (!boxes || !scores || !classes) throw Error('invalid_model_output');
    const kinds = { 1: 'person', 17: 'cat', 18: 'dog' }, objects = [];
    const n = Math.min(scores.length, classes.length, Math.floor(boxes.length / 4), Number(count?.[0] ?? scores.length));
    for (let i = 0; i < n && objects.length < maxObjects; i++) {
      const confidence = Number(scores[i]), kind = kinds[Math.round(Number(classes[i]))];
      const [y1, x1, y2, x2] = Array.from(boxes.slice(i * 4, i * 4 + 4), Number);
      if (!kind || !Number.isFinite(confidence) || confidence < threshold || ![x1,y1,x2,y2].every(Number.isFinite)) continue;
      const x = Math.max(0, Math.min(1, x1)), y = Math.max(0, Math.min(1, y1));
      const w = Math.max(0, Math.min(1, x2) - x), h = Math.max(0, Math.min(1, y2) - y);
      if (w > .005 && h > .005) objects.push({ kind, confidence, bbox: [x, y, w, h] });
    }
    const rotated=metadata.orientation>=5;
    return bodyPosture.enrich(jpeg,{ width: rotated?metadata.height:metadata.width, height:rotated?metadata.width:metadata.height, objects,
      viewSignature:viewSignatureFactory({data,width:info.width,height:info.height,channels:info.channels}) });
  }
  return { ready, detect, get status() { return { state: closed ? 'stopped' : session ? 'ready' : 'setup_required', code: failure,posture:bodyPosture.status||{state:'unknown'} }; },
    async close() { closed = true; const old = session; session = null; await old?.release?.(); await bodyPosture.close(); } };
}
module.exports = { createLocalObjectDetector };
