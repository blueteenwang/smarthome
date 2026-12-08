// Capture-local timing only: no scene, device, or household data is retained.
const phases = new Set(['input', 'motion', 'idle', 'modal', 'hidden', 'inactive']);
const active = phase => phase === 'input' || phase === 'motion';
const captures = new WeakMap();
const samples = new WeakMap();
const valid = (capture, sample) => capture && typeof capture === 'object' && capture.active === true && sample && typeof sample === 'object';

/** Call once for every recorded RAF, including RAFs which skip drawing. */
export function markPerformancePhase(capture, sample, phase, time) {
  if (!valid(capture, sample)) return null;
  if (!phases.has(phase)) throw new RangeError('Unknown performance phase');
  if (samples.has(sample)) return sample;
  let state = captures.get(capture);
  if (!state) captures.set(capture, state = { epoch: 0, inputEpoch: 0, frame: null, draw: null });
  sample.phase = phase;
  if (phase !== 'input') state.inputEpoch++;
  const previous = state.frame;
  const finite = Number.isFinite(time);
  if (!finite || previous && time < previous.time) {
    state.epoch++;
    state.frame = null;
    state.draw = null;
  } else {
    if (!active(phase)) { state.epoch++; state.draw = null; }
    if (previous && active(previous.phase) && active(phase)) {
      sample.activeFrameGapMs = time - previous.time;
      if (previous.phase === 'input' && phase === 'input') sample.inputFrameGapMs = time - previous.time;
    }
  }
  state.frame = finite ? { phase, time } : null;
  samples.set(sample, { capture, phase, time, epoch: state.epoch, drawn: false });
  return sample;
}

/** Call only after renderer.render. Budget-skipped active RAFs retain the draw chain. */
export function markPerformanceDraw(capture, sample, time) {
  if (!valid(capture, sample)) return null;
  const mark = samples.get(sample), state = captures.get(capture);
  if (!mark || mark.capture !== capture || mark.drawn || !state || mark.epoch !== state.epoch || !Number.isFinite(time) || time !== state.frame?.time || time !== mark.time) return null;
  mark.drawn = true;
  const previous = state.draw;
  if (active(mark.phase) && previous && previous.epoch === state.epoch && time >= previous.time) {
    sample.activeRenderGapMs = time - previous.time;
    // A motion RAF between input draws breaks the input-only chain.
    if (mark.phase === 'input' && previous.phase === 'input' && previous.inputEpoch === state.inputEpoch) sample.inputRenderGapMs = time - previous.time;
  }
  state.draw = active(mark.phase) ? { phase: mark.phase, time, epoch: state.epoch, inputEpoch: state.inputEpoch } : null;
  return sample;
}
