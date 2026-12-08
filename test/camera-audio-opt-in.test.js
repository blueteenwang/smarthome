const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createCameraRuntime } = require('../lib/services/camera-runtime');
test('a visual-only capture requests a snapshot without recording audio or calling the combined capture', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-visual-only-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const enabled of [undefined, false]) {
    let frames = 0, combined = 0;
    const audio = path.join(dir, 'synthetic-audio.wav'), snapshot = path.join(dir, 'synthetic-frame.jpg');
    const camera = { source: "ha", id: "synthetic" };
    const runtime = createCameraRuntime({ config: { camera: {}, ...(enabled === undefined ? {} : { audio: { enabled } }) },
      AUDIO_PATH: audio, SNAPSHOT_PATH: snapshot, primaryCameraUrl: () => '', getVoicePipeline: () => null,
      CameraRegistry: { primary: () => camera, frame: async () => { frames++; return Buffer.from([255, 216, 255, 217]); } },
      execFile: () => { combined++; throw Error('unexpected combined capture'); } });
    assert.deepEqual(await runtime.captureAll(), { video: true, audio: false });
    assert.equal(frames, 1); assert.equal(combined, 0); assert.equal(fs.existsSync(audio), false);
  }
});
