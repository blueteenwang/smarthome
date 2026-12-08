import test from 'node:test';
import assert from 'node:assert/strict';
import CameraPreview from '../camera-preview.js';
import cameraImageHelpers from './helpers/camera-image.js';
import { RoomLiveView } from '../home3d/room-live.mjs';
import { RoomOverlayEditor } from '../home3d/room-overlay-editor.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
function node() {
  const controls = new Map();
  return { hidden: false, dataset: {}, style: {}, textContent: '', children: [],
    removeAttribute() {}, replaceChildren(...items) { this.children = items; },
    querySelector(selector) { if (!controls.has(selector)) controls.set(selector, node()); return controls.get(selector); } };
}
function fixture(t, { metadataError, lowQuality = false } = {}) {
  let clock = 10000, timerId = 0, mediaPolls = 0;
  const timers = new Map(), root = node(), label = node(), image = cameraImageHelpers.cameraImage({ ...node(), naturalWidth: 640, naturalHeight: 360 }), pins = [], statuses = [];
  const previous = { document: globalThis.document, HomeCameraPreview: globalThis.HomeCameraPreview };
  const schedule = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; };
  t.mock.method(globalThis, 'setTimeout', schedule); t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  t.mock.method(Date, 'now', () => clock);
  globalThis.document = { hidden: false };
  globalThis.HomeCameraPreview = class extends CameraPreview {
    constructor(options) { super({ ...options, onStatus: status => { statuses.push(status); options.onStatus(status); }, now: () => clock, schedule, cancel: id => timers.delete(id),
      request: async () => { mediaPolls++; return new Response(JSON.stringify({ configured: true, source: 'rtsp', completeFrames: 100, frameAgeMs: 0, observedFps: 20 })); } }); }
  };
  const host = { active: true, mode: 'live', roomId: 'synthetic-room', cameraId: 'synthetic-camera', pressed: false,
    stage: {}, app: { api: async () => {
      if (metadataError) throw Object.assign(Error('Synthetic overlay metadata unavailable'), metadataError);
      return { status: lowQuality ? 'waiting' : 'ready', captureReady: !lowQuality, frameAt: clock, checkedAt: clock,
        overlayToken: lowQuality ? null : 'synthetic-overlay-token', markerRevision: 0, anchors: [], reason: 'Synthetic alignment state' };
    } }, q: selector => selector === '.rx-live' ? root : label,
    path: suffix => '/api/home3d/rooms/synthetic-room/experience' + suffix,
    renderPins: (_element, anchors) => pins.push(anchors), render() {} };
  const view = Object.create(RoomLiveView.prototype);
  Object.assign(view, { host, generation: 0, running: false, image, stage: node(), fallback: node(), pins: node(), popover: node(), toolbar: node(),
    fallbackView: () => ({ photo: { id: 'synthetic-reference' } }), renderFallback() {}, restoreScene() {}, fit() {}, renderControls() {}, renderPopover() {} });
  host.video = view;
  view.start({ id: 'synthetic-camera', primary: true });
  t.after(() => { view.stop(); Object.assign(globalThis, previous); });
  return { view, host, root, image, pins, statuses, clock: () => clock, advance: ms => { clock += ms; }, polls: () => mediaPolls };
}
for (const [label, options] of [
  ['404', { metadataError: { status: 404 } }], ['503', { metadataError: { status: 503 } }],
  ['timeout', { metadataError: { name: 'AbortError' } }], ['low-quality alignment frame', { lowQuality: true }],
]) test(`continuous video remains visible when optional overlay metadata reports ${label}`, async t => {
  const f = fixture(t, options); await flush(); await f.view.player.pollStatus(); await flush();
  assert.equal(f.view.player.mode, 'live'); assert.ok(f.statuses.filter(status => status.kind === 'ready').length >= 2);
  assert.match(f.image.src, /^\/api\/cameras\/synthetic-camera\/live/);
  assert.equal(f.view.showingLive, true, 'alignment availability must not classify a healthy playing stream as offline');
  assert.equal(f.root.dataset.presentation, 'live');
  assert.ok(f.pins.every(anchors => anchors.length === 0), 'unavailable calibration cannot supply actionable positions');
});
test('the actual preview emits ready on successive status polls without relying on repeated image load events', async t => {
  const f = fixture(t); await flush();
  assert.equal(f.statuses.filter(status => status.kind === 'ready').length, 1);
  await f.view.player.pollStatus(); await flush();
  assert.equal(f.statuses.filter(status => status.kind === 'ready').length, 2); assert.equal(f.polls(), 2);
});
test('an old overlay save response cannot renew the freshness of an otherwise unobserved video', async t => {
  const f = fixture(t); await flush(); await f.view.player.pollStatus(); await flush();
  assert.equal(f.view.showingLive, true);
  let resolve;
  f.host.app.api = async () => new Promise(done => { resolve = done; });
  const editor = Object.create(RoomOverlayEditor.prototype);
  Object.assign(editor, { host: f.host, active: true, epoch: 1, video: true, roomId: f.host.roomId, cameraId: f.host.cameraId,
    videoGeneration: f.view.generation, token: 'synthetic-overlay-token', markerRevision: 0, entityId: 'light.synthetic',
    point: { x: .4, y: .5 }, dirty: true, manualIds: new Set(), path: f.host.path('/video/anchor'), select: node(), bar: node(), message: node(), paint() {},
    close() { this.active = false; } });
  const saving = editor.save();
  f.advance(10000); f.view.present(); assert.equal(f.view.showingLive, false);
  resolve({ captureReady: true, status: 'ready', frameAt: 10000, checkedAt: 10000, markerRevision: 1, anchors: [] }); await saving;
  assert.equal(f.view.showingLive, false, 'a local marker receipt is not a new playback-frame observation');
});

function recoveryFixture(t, { delayOldStatus = false, firstFrameDelay = 100 } = {}) {
  let time = 0, id = 0, sourceRunning = true, connection = 0, streaming = false, frames = 0, lastFrameAt = null, sourceUrl = '', blobs = 0;
  const timers = new Map(), trace = [], events = [];
  const schedule = (fn, ms) => { const token = ++id; timers.set(token, { at: time + ms, fn }); return token; };
  const frame = epoch => { if (!streaming || epoch !== connection) return; if (sourceRunning) { frames++; lastFrameAt = time; } schedule(() => frame(epoch), 100); };
  const image = { naturalWidth: 640, naturalHeight: 360, onload: null, onerror: null,
    get src() { return sourceUrl; }, set src(value) {
      sourceUrl = value; trace.push({ at: time, source: value });
      if (value.startsWith('/api/media/live')) { streaming = true; frames = 0; lastFrameAt = null; const epoch = ++connection; schedule(() => frame(epoch), firstFrameDelay); }
      else { streaming = false; connection++; frames = 0; lastFrameAt = null; if (value.startsWith('blob:')) schedule(() => image.onload?.(), 0); }
    } };
  cameraImageHelpers.cameraImage(image);
  const preview = new CameraPreview({ image: () => image, label: () => ({}), isVisible: () => true,
    now: () => time, schedule, cancel: token => timers.delete(token), objectUrl: () => 'blob:synthetic-' + (++blobs), revoke() {}, onStatus: event => events.push({ at: time, ...event }),
    request: async (url, options) => {
      if (url === '/api/media/status') {
        const age = lastFrameAt === null ? null : time - lastFrameAt;
        const body = { configured: true, source: 'ha', running: streaming, healthy: streaming && age !== null && age < 3000,
          completeFrames: frames, frameAgeMs: age, observedFps: frames > 1 ? 10 : 0 };
        if (delayOldStatus && time === 6000) await new Promise((resolve, reject) => {
          schedule(resolve, 2100); options.signal.addEventListener('abort', () => reject(Object.assign(Error('Synthetic aborted request'), { name: 'AbortError' })), { once: true });
        });
        return new Response(JSON.stringify(body));
      }
      return sourceRunning ? new Response(Buffer.from([255, 216, 1, 1, 255, 217]), { headers: { 'Content-Type': 'image/jpeg' } }) : new Response('', { status: 503 });
    } });
  t.after(() => preview.stop());
  async function advance(ms) {
    const target = time + ms;
    for (let steps = 0; steps < 1000; steps++) {
      const next = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) { time = target; return; }
      time = next[1].at; timers.delete(next[0]); next[1].fn(); await flush();
    }
    throw Error('Synthetic timer sequence exceeded its bounded budget');
  }
  preview.start();
  return { preview, image, trace, events, advance, pause: () => { sourceRunning = false; }, resume: () => { sourceRunning = true; } };
}
test('complete scheduled playback recovers after stale media, snapshot 503, and decoded JPEG snapshots without age', async t => {
  const f = recoveryFixture(t); await flush(); await f.advance(1000); f.pause();
  await f.advance(5500); assert.equal(f.preview.mode, 'snapshot');
  f.resume(); await f.advance(10000);
  assert.equal(f.preview.mode, 'live'); assert.match(f.image.src, /^\/api\/media\/live/);
  assert.ok(f.events.some(event => event.at > 6500 && event.kind === 'ready' && Number.isFinite(event.frameAt)));
});
test('a stale status response from the snapshot epoch cannot terminate a newer live retry before its first frame', async t => {
  const f = recoveryFixture(t, { delayOldStatus: true }); await flush(); await f.advance(1000); f.pause();
  await f.advance(5500); assert.equal(f.preview.mode, 'snapshot'); f.resume();
  await f.advance(1550); assert.equal(f.preview.mode, 'live');
  await f.advance(150);
  assert.equal(f.preview.mode, 'live', 'the response captured before recovery must not switch the new connection back to snapshot');
  assert.match(f.image.src, /^\/api\/media\/live/);
});
test('a session older than sixty seconds still gives a new live attempt time to receive its first frame', async t => {
  const f = recoveryFixture(t, { firstFrameDelay: 80 }); await flush(); await f.advance(61000);
  f.pause(); f.preview.beginSnapshot(); await flush(); f.resume();
  f.preview.beginLive(); await f.preview.pollStatus();
  assert.equal(f.preview.mode, 'live', 'zero frames at the first poll of a new attempt must not immediately kill that connection');
  assert.doesNotMatch(f.events.at(-1).message, /正在等待摄像头首帧/);
  await f.advance(80); assert.match(f.image.src, /^\/api\/media\/live/);
  await f.advance(1920);
  assert.equal(f.preview.mode, 'live'); assert.equal(f.events.at(-1).kind, 'ready');
  assert.ok(f.events.at(-1).frameAt >= 61080);
});
test('a renewed attempt in a long session still falls back when its own fifteen-second first-frame budget expires', async t => {
  const f = recoveryFixture(t); await flush(); await f.advance(61000); f.pause();
  f.preview.beginLive(); await f.preview.pollStatus();
  assert.equal(f.preview.mode, 'live');
  await f.advance(14900); assert.equal(f.preview.mode, 'live');
  await f.advance(1100); assert.equal(f.preview.mode, 'snapshot');
});
