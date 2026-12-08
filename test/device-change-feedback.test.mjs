import test from 'node:test';
import assert from 'node:assert/strict';
import {DeviceChangeFeedback, CHANGE_HINT_MS} from '../home3d/device-change-feedback.mjs';

const start = 100000;
const device = (state, at = start, extra = {}) => ({entity_id:'light.synthetic',state,
  available:true,stateObservation:{status:'fresh',confirmedAt:at},attributes:{},...extra});
const catalog = (devices, sourceRevision = 'synthetic-source') => ({devices,sourceRevision});

test('initial load and stable refresh stay quiet; an externally reported change identifies its location', () => {
  const tracker = new DeviceChangeFeedback();
  assert.equal(tracker.update(catalog([device('off')]),{now:start}).size,0);
  const snapshot = catalog([device('on',start+100)]), before = structuredClone(snapshot);
  const hint = tracker.update(snapshot,{now:start+100}).get('light.synthetic');
  assert.ok(hint); assert.deepEqual(snapshot,before);
  assert.equal(tracker.update(snapshot,{now:start+200}).get('light.synthetic').token,hint.token);
  assert.equal(tracker.update(snapshot,{now:start+100+CHANGE_HINT_MS}).size,0);
});
test('stale, unavailable, future and uncertain readings never announce a completed change; recovery starts silently', () => {
  for (const invalid of [device('unknown'),device('unavailable'),device('on',start+999),
    device('on',start-60001),device('on',start,{available:false}),
    device('on',start,{stateObservation:{status:'stale',confirmedAt:start}})]) {
    const tracker = new DeviceChangeFeedback();
    tracker.update(catalog([device('off')]),{now:start});
    assert.equal(tracker.update(catalog([invalid]),{now:start}).size,0);
    assert.equal(tracker.update(catalog([device('on')]),{now:start}).size,0);
  }
});
test('cover position telemetry and router metrics do not cause repeated attention pulses', () => {
  const tracker = new DeviceChangeFeedback();
  const cover = position => device('opening',start,{entity_id:'cover.synthetic',attributes:{current_position:position}});
  tracker.update(catalog([cover(0)]),{now:start});
  assert.equal(tracker.update(catalog([cover(24),device('600',start,{entity_id:'sensor.synthetic_packets'})]),{now:start+100}).size,0);
  const rows = catalog([device('closed',start+200,{entity_id:'cover.synthetic'})]);
  assert.equal(tracker.update(rows,{now:start+200}).size,1);
});
test('inactive views, source replacement, reset and removed devices clear hints without replaying history', () => {
  const tracker = new DeviceChangeFeedback();
  tracker.update(catalog([device('off')]),{now:start});
  assert.equal(tracker.update(catalog([device('on')]),{now:start+100}).size,1);
  assert.equal(tracker.update(catalog([device('off')]),{now:start+200,active:false}).size,0);
  assert.equal(tracker.update(catalog([device('off')]),{now:start+300}).size,0);
  assert.equal(tracker.update(catalog([device('on')],'synthetic-replacement'),{now:start+400}).size,0);
  tracker.reset();
  assert.equal(tracker.update(catalog([device('off')],'synthetic-replacement'),{now:start+500}).size,0);
  tracker.update(catalog([],'synthetic-replacement'),{now:start+600});
  assert.equal(tracker.previous.size,0);
});
test('bursts remain bounded instead of restarting animation for every event', () => {
  const tracker = new DeviceChangeFeedback();
  tracker.update(catalog([device('off')]),{now:start});
  const token = tracker.update(catalog([device('on')]),{now:start+100}).get('light.synthetic').token;
  tracker.update(catalog([device('off')]),{now:start+200});
  assert.equal(tracker.update(catalog([device('on')]),{now:start+300}).get('light.synthetic').token,token);
  assert.equal(tracker.update(catalog([device('on')]),{now:NaN}).size,0);
});
