import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomLiveView} from '../home3d/room-live.mjs';

function fixture(t) {
  const previous = globalThis.document; globalThis.document = {hidden: false}; t.after(() => globalThis.document = previous);
  const root = {dataset: {}}, label = {}, counts = {pins: 0, popover: 0, controls: 0};
  const view = Object.assign(Object.create(RoomLiveView.prototype), {running: true, generation: 1,
    camera: {id: 'synthetic-camera'}, frameKind: 'recovering', playbackAt: null, retained: true, retainedFrameAt: Date.now() - 10000,
    player: {mode: 'snapshot', retainedCanvas: {}}, playerMessage: '画面已暂停 · 10 秒前 · 正在自动重连',
    host: {active: true, mode: 'live', roomId: 'synthetic-room', app: {edit: false}, q: selector => selector === '.rx-live' ? root : label},
    stage: {}, fallback: {}, toolbar: {querySelector: () => ({})},
    pins: {replaceChildren() { counts.pins++; }}, controls: {replaceChildren() { counts.controls++; }}, popover: {},
    renderFallback() {}, renderPins() { counts.popover++; }, restoreScene() {}, fit() {},
  });
  return {view, root, label, counts};
}

test('a retained current-camera frame stays visible while all video-position actions are invalid', t => {
  const f = fixture(t), oldAction = f.view.operationGuard(); f.view.present();
  assert.equal(f.root.dataset.presentation, 'paused'); assert.equal(f.view.stage.hidden, false);
  assert.equal(f.view.fallback.hidden, true); assert.equal(f.view.showingLive, false);
  assert.equal(oldAction(), false); assert.equal(f.view.popover.hidden, true);
  assert.equal(f.counts.popover, 0); assert.ok(f.counts.pins > 0); assert.ok(f.counts.controls > 0);
  assert.match(f.label.textContent, /画面已暂停/);
});

test('no saved frame stays in the video waiting state and never silently substitutes a photo or 3D', t => {
  const f = fixture(t); f.view.retained = false; f.view.player.retainedCanvas = null; f.view.present();
  assert.equal(f.root.dataset.presentation, 'waiting'); assert.equal(f.view.stage.hidden, true);
  assert.equal(f.view.fallback.hidden, false); assert.equal(f.view.canControlScene(), false);
});

test('fresh live playback restores positions only after the normal real-time and calibration guards pass', t => {
  const f = fixture(t); f.view.present();
  f.view.retained = false; f.view.player.mode = 'live'; f.view.frameKind = 'ready'; f.view.playbackAt = Date.now(); f.view.present();
  assert.equal(f.root.dataset.presentation, 'live'); assert.equal(f.view.stage.hidden, false);
  assert.equal(f.view.canControlScene(), true); assert.equal(f.counts.popover, 1);
  f.view.player.mode = 'snapshot'; assert.equal(f.view.canControlScene(), false, 'a snapshot is not a continuous live-position proof');
});
