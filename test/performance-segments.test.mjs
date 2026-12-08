import test from 'node:test';
import assert from 'node:assert/strict';
import { markPerformancePhase as phase, markPerformanceDraw as draw } from '../home3d/performance-segments.mjs';
const frame = (capture, name, time, rendered = true) => { const sample = {}; phase(capture, sample, name, time); if (rendered) draw(capture, sample, time); return sample; };
test('continuous input measures real three-second stalls without clipping', () => {
  const c = { active: true }; frame(c, 'input', 10);
  const s = frame(c, 'input', 3010);
  assert.equal(s.activeFrameGapMs, 3000); assert.equal(s.inputFrameGapMs, 3000);
  assert.equal(s.activeRenderGapMs, 3000); assert.equal(s.inputRenderGapMs, 3000);
});
for (const pause of ['idle', 'modal', 'hidden', 'inactive']) test(`${pause} breaks frame and draw chains`, () => {
  const c = { active: true }; frame(c, 'input', 0); frame(c, pause, 100, false);
  const resumed = frame(c, 'input', 3100);
  for (const key of ['activeFrameGapMs', 'inputFrameGapMs', 'activeRenderGapMs', 'inputRenderGapMs']) assert.equal(resumed[key], undefined);
  assert.equal(frame(c, 'input', 3117).inputRenderGapMs, 17);
});
test('budget-skipped active RAFs preserve active and input draw timing', () => {
  const c = { active: true }; frame(c, 'input', 0); frame(c, 'input', 16, false);
  const s = frame(c, 'input', 32); assert.equal(s.inputFrameGapMs, 16); assert.equal(s.inputRenderGapMs, 32);
});
test('motion is active but interrupts input-only continuity even without a draw', () => {
  const c = { active: true }; frame(c, 'input', 0); const m = frame(c, 'motion', 16, false);
  assert.equal(m.activeFrameGapMs, 16); assert.equal(m.inputFrameGapMs, undefined);
  const s = frame(c, 'input', 32); assert.equal(s.activeRenderGapMs, 32); assert.equal(s.inputRenderGapMs, undefined);
});
test('captures are isolated and helpers are safe outside recorded samples', () => {
  assert.equal(phase(null, {}, 'input', 0), null); assert.equal(phase({ active: false }, {}, 'input', 0), null);
  const a = { active: true }, b = { active: true }; frame(a, 'input', 0);
  assert.equal(frame(b, 'input', 100).activeRenderGapMs, undefined);
  assert.equal(draw(a, {}, 100), null); assert.equal(draw(a, null, 100), null);
  assert.deepEqual(Object.keys(a), ['active']);
});
test('invalid or backwards clocks reset continuity; stale or duplicate draw cannot corrupt it', () => {
  const c = { active: true }; const old = frame(c, 'input', 100); frame(c, 'input', NaN, false);
  assert.equal(frame(c, 'input', 200).activeFrameGapMs, undefined);
  assert.equal(frame(c, 'input', 150).activeRenderGapMs, undefined);
  assert.equal(draw(c, old, 100), null);
  const s = frame(c, 'input', 170); assert.equal(s.activeRenderGapMs, 20); assert.equal(draw(c, s, 170), null);
  assert.throws(() => phase(c, {}, 'unknown', 190), RangeError);
});
