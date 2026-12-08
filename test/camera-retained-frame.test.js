const test = require('node:test');
const assert = require('node:assert/strict');
const CameraPreview = require('../camera-preview');
const {cameraImage} = require('./helpers/camera-image');
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(t) {
  let clock = 10000, sequence = 0, body = {configured: true, source: 'rtsp', cameraName: '示例镜头', sourceGeneration: 'synthetic-source-a', completeFrames: 3, frameAgeMs: 25};
  const timers = new Map(), canvases = [], events = [], requests = [], label = {};
  const image = {naturalWidth: 3840, naturalHeight: 2160, style: {aspectRatio: 'auto'}, pixels: 'synthetic-frame-a', src: '',
    after(canvas) { canvas.attached = true; }, ownerDocument: {createElement(kind) {
      assert.equal(kind, 'canvas');
      const canvas = {style: {}, dataset: {}, hidden: false, attached: false, removed: false,
        setAttribute() {}, remove() { this.removed = true; this.attached = false; },
        getContext() { return {drawImage(source) {
          if (source.failDecode) throw Error('Synthetic undecodable pixels');
          canvas.pixels = source.pixels;
        }}; }};
      canvases.push(canvas); return canvas;
    }}};
  cameraImage(image, {width: 3840, height: 2160});
  const preview = new CameraPreview({image: () => image, label: () => label, cameraId: 'synthetic-camera-a',
    isVisible: () => true, now: () => clock, onStatus: event => events.push(event),
    schedule(fn, ms) { const id = ++sequence; timers.set(id, {fn, ms}); return id; }, cancel: id => timers.delete(id),
    request: async url => { requests.push(url); if (url.endsWith('/status')) return body instanceof Response ? body.clone() : new Response(JSON.stringify(body)); return new Response('', {status: 503}); },
  });
  t.after(() => preview.stop());
  return {preview, image, label, events, canvases, timers, requests,
    time: value => clock = value, status: value => body = value, current: () => events.at(-1)};
}

test('a decoded current camera frame is retained in bounded memory during recovery without extra capture requests', async t => {
  const f = fixture(t); f.preview.start(); await flush();
  const saved = f.preview.retainedCanvas;
  assert.equal(saved.pixels, 'synthetic-frame-a'); assert.equal(saved.width, 960); assert.equal(saved.height, 540);
  assert.equal(saved.hidden, true); assert.equal(f.preview.retainedFrameAt, 9975);
  assert.equal(f.image.style.aspectRatio, '3840 / 2160', 'failed replacement image URLs cannot collapse the paused canvas height');
  f.time(16000); f.status({configured: true, source: 'rtsp', cameraName: '示例镜头', sourceGeneration: 'synthetic-source-a', completeFrames: 3, frameAgeMs: 6025});
  await f.preview.pollStatus(); await flush();
  assert.equal(f.preview.retainedCanvas, saved); assert.equal(saved.hidden, false);
  assert.match(f.label.textContent, /画面已暂停 · 6 秒前/);
  assert.equal(f.current().retained, true); assert.equal(f.current().retainedFrameAt, 9975);
  assert.notEqual(f.current().kind, 'ready'); assert.equal(f.current().frameAt, undefined);
  assert.ok(f.requests.every(url => /\/(status|frame)$/.test(url)), 'retaining pixels does not call a separate camera capture or model');
  f.preview.beginLive(); assert.equal(saved.hidden, false, 'retrying the stream keeps the paused layer visible');
});

test('fresh frames replace retained pixels and remove the paused presentation', async t => {
  const f = fixture(t); f.preview.start(); await flush(); const first = f.preview.retainedCanvas;
  f.time(15000); f.preview.recovering(); assert.equal(first.hidden, false);
  f.image.pixels = 'synthetic-frame-b'; f.time(20000); await f.preview.pollStatus();
  assert.equal(first.removed, true); assert.equal(f.preview.retainedCanvas.pixels, 'synthetic-frame-b');
  assert.equal(f.preview.retainedCanvas.hidden, true); assert.equal(f.current().kind, 'ready');
  assert.equal(f.current().retained, false);
  assert.equal(f.canvases.filter(canvas => canvas.attached).length, 1, 'there is only one owned retained layer');
});

test('undecodable new pixels cannot erase the prior successfully decoded frame', async t => {
  const f = fixture(t); f.preview.start(); await flush(); const previous = f.preview.retainedCanvas;
  f.image.failDecode = true; f.time(20000); await f.preview.pollStatus();
  assert.equal(f.preview.retainedCanvas, previous); assert.equal(previous.pixels, 'synthetic-frame-a');
  f.preview.recovering(); assert.equal(previous.hidden, false); assert.equal(f.current().retainedFrameAt, 9975);
});

test('no decoded frame means no retained pixels or misleading paused timestamp', async t => {
  const f = fixture(t); f.image.canDecodeLive = false; f.image.naturalWidth = 0; f.image.naturalHeight = 0;
  f.preview.start(); await flush(); f.preview.recovering();
  assert.equal(f.preview.retainedCanvas, null); assert.equal(f.current().retained, false);
  assert.equal(f.current().retainedFrameAt, null); assert.doesNotMatch(f.label.textContent, /画面已暂停/);
});

test('source changes and explicit camera switches cannot reuse a prior camera retained frame', async t => {
  const f = fixture(t); f.preview.start(); await flush(); const first = f.preview.retainedCanvas;
  f.status({configured: true, source: 'rtsp', cameraName: '示例镜头', sourceGeneration: 'synthetic-source-b', completeFrames: 0});
  await f.preview.pollStatus(); assert.equal(first.removed, true); assert.equal(f.current().retained, false);
  f.status({configured: true, source: 'rtsp', cameraName: '示例镜头', sourceGeneration: 'synthetic-source-b', completeFrames: 2, frameAgeMs: 10});
  await f.preview.pollStatus(); const second = f.preview.retainedCanvas; assert.ok(second);
  f.preview.cameraId = 'synthetic-camera-b'; f.preview.recovering();
  assert.equal(second.removed, true); assert.equal(f.current().retained, false);
});

for (const status of [401, 403]) test(`current ${status} clears all retained pixels and stops polling`, async t => {
  const f = fixture(t); f.preview.start(); await flush(); const saved = f.preview.retainedCanvas;
  f.status(new Response('', {status})); await f.preview.pollStatus();
  assert.equal(saved.removed, true); assert.equal(f.preview.retainedCanvas, null);
  assert.equal(f.preview.active, false); assert.equal(f.timers.size, 0);
  assert.equal(f.current().kind, status === 401 ? 'auth' : 'forbidden'); assert.equal(f.current().retained, false);
});

test('stopping or force-starting clears retained pixels rather than carrying them into another playback generation', async t => {
  const f = fixture(t); f.preview.start(); await flush(); const saved = f.preview.retainedCanvas;
  f.preview.start({force: true}); assert.equal(saved.removed, true); assert.equal(f.current().retained, false);
  assert.equal(f.image.style.aspectRatio, 'auto', 'new playback restores the image layout before it owns a decoded frame');
  await flush(); const latest = f.preview.retainedCanvas; f.preview.stop();
  assert.equal(latest.removed, true); assert.equal(f.preview.retainedCanvas, null); assert.equal(f.timers.size, 0);
  assert.equal(f.image.style.aspectRatio, 'auto');
});

test('healthy backend status cannot replace the paused frame until this attempt clears old pixels and decodes its own stream', async t => {
  const f = fixture(t); f.preview.start(); await flush(); const saved = f.preview.retainedCanvas;
  let resolveReset; f.image.pendingReset = new Promise(resolve => resolveReset = resolve);
  f.time(20000); f.preview.beginLive();
  // A browser can retain the prior current request while replacing src.
  f.image.naturalWidth = 3840; f.image.naturalHeight = 2160;
  await f.preview.pollStatus();
  assert.notEqual(f.current().kind, 'ready'); assert.equal(f.current().retainedFrameAt, 9975);
  assert.equal(f.preview.retainedCanvas, saved); assert.equal(saved.hidden, false);
  f.image.naturalWidth = 1; f.image.naturalHeight = 1; f.image.canDecodeLive = false;
  resolveReset(); await flush(); await f.preview.pollStatus();
  assert.equal(f.preview.liveResetReady, true); assert.notEqual(f.current().kind, 'ready', 'server frames do not prove local live pixels');
  f.image.naturalWidth = 3840; f.image.naturalHeight = 2160; f.image.pixels = 'synthetic-decoded-current-attempt';
  await f.preview.pollStatus();
  assert.equal(f.current().kind, 'ready'); assert.equal(f.preview.retainedCanvas.pixels, 'synthetic-decoded-current-attempt');
});

test('a delayed old empty-image decode cannot connect a retired camera generation', async t => {
  const f = fixture(t); let resolveReset;
  f.image.pendingReset = new Promise(resolve => resolveReset = resolve); f.preview.start();
  f.preview.stop(); f.preview.cameraId = 'synthetic-camera-b'; f.image.pendingReset = null;
  f.preview.start(); await flush(); const currentUrl = f.image.src;
  resolveReset(); await flush();
  assert.match(currentUrl, /synthetic-camera-b\/live/); assert.equal(f.image.src, currentUrl);
});

test('retained pixels preserve the actual image crop and object position', async t => {
  const f = fixture(t); f.image.ownerDocument.defaultView = {getComputedStyle: () => ({objectFit: 'cover', objectPosition: '20% 70%'})};
  f.preview.start(); await flush();
  assert.equal(f.preview.retainedCanvas.style.objectFit, 'cover');
  assert.equal(f.preview.retainedCanvas.style.objectPosition, '20% 70%');
});

test('snapshot transfer and decode time never renew the capture timestamp', async t => {
  const f = fixture(t); f.preview.start(); await flush(); const saved = f.preview.retainedCanvas;
  f.preview.request = async () => ({status: 200, ok: true, headers: new Headers({'Content-Type': 'image/jpeg', 'X-Frame-Age-Ms': '50'}),
    blob: async () => { f.time(20000); return new Blob(['Synthetic bytes']); }});
  f.preview.objectUrl = () => 'blob:synthetic-late-snapshot'; f.preview.beginSnapshot(); await flush(); f.image.onload();
  assert.notEqual(f.current().kind, 'ready'); assert.equal(f.current().retainedFrameAt, 9975); assert.equal(f.preview.retainedCanvas, saved);
  assert.equal(f.preview.snapshotFrameAt, 9950, 'capture time is fixed when headers arrive');
});
