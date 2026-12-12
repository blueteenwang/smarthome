const test = require('node:test');
const assert = require('node:assert/strict');
const {createCameraHouseholdObservations} = require('../lib/adapters/camera-household-observations');

function fixture() {
  let clock = 100000, scope = 'synthetic-source-a';
  const events = [];
  const bridge = createCameraHouseholdObservations({now: () => clock,
    getSourceScope: () => scope, resolveSpace: id => id === 'synthetic-room' ? {name: 'synthetic-canonical-room', registryId: 'synthetic-room', sourceArea: {available: true}} : null,
    emit: event => events.push(event)});
  const snapshot = () => ({enabled: true, generatedAt: clock, sourceRevision: 'synthetic-camera-revision',
    detector: {state: 'ready'}, cameras: [{id: 'synthetic_camera', spaceId: 'synthetic-room',
      sourceRevision: 'synthetic-camera-revision', frameAt: clock - 100, status: 'ready', counts: {person: 1, cat: 0, dog: 0},
      identity: {memberId: 'synthetic-private-member'}, url: 'synthetic-private-url'}]});
  return {bridge, events, snapshot, advance: ms => clock += ms, source: value => scope = value};
}

test('bridges canonical metadata only, without identity, pixels, coordinates or vacancy claims', () => {
  const f = fixture(), input = f.snapshot();
  assert.equal(f.bridge.accept(input), 1);
  assert.equal(f.events[0].spaceId, 'synthetic-canonical-room');
  assert.equal(f.events[0].type, 'camera.targets.observed');
  assert.equal(f.events[0].payload.personCount, 1);
  assert.equal(f.events[0].payload.observationMode, 'on_demand');
  assert.doesNotMatch(JSON.stringify(f.events), /synthetic-private|bbox|"position":|jpeg|vacant|memberId/);
  f.advance(500); const zero = f.snapshot(); zero.cameras[0].counts.person = 0;
  assert.equal(f.bridge.accept(zero), 1);
  assert.equal(f.events.at(-1).payload.personCount, 0);
  assert.equal(f.events.at(-1).type, 'camera.targets.observed');
});

test('coalesces repeated frames and stable counts, while changes and bounded heartbeats survive', () => {
  const f = fixture(); f.bridge.accept(f.snapshot());
  assert.equal(f.bridge.accept(f.snapshot()), 0);
  f.advance(1000); assert.equal(f.bridge.accept(f.snapshot()), 0);
  f.advance(15000); assert.equal(f.bridge.accept(f.snapshot()), 1);
  assert.equal(f.events.length, 2);
  assert.notEqual(f.events[0].id, f.events[1].id);
});

test('disabled/unhealthy/stale/unknown/invalid sources never create observations', () => {
  for (const mutate of [s => s.enabled = false, s => s.detector.state = 'setup_required',
    s => s.cameras[0].status = 'idle', s => s.cameras[0].frameAt -= 5000,
    s => s.cameras[0].frameAt += 5000, s => s.cameras[0].spaceId = 'unknown-room',
    s => s.cameras[0].counts.person = NaN, s => s.generatedAt -= 6000]) {
    const f = fixture(), s = f.snapshot(); mutate(s); assert.equal(f.bridge.accept(s), 0);
    assert.equal(f.events.length, 0);
  }
  const f = fixture(); f.source(null); assert.equal(f.bridge.accept(f.snapshot()), 0);
});

test('source switch cannot deduplicate away new observations; failed writes can retry', () => {
  const f = fixture(); f.bridge.accept(f.snapshot()); f.source('synthetic-source-b');
  assert.equal(f.bridge.accept(f.snapshot()), 1);
  assert.notEqual(f.events[0].id, f.events[1].id);
  let fails = true, emitted = 0;
  const bridge = createCameraHouseholdObservations({now: () => 100000,
    getSourceScope: () => 'synthetic', resolveSpace: () => ({name: 'synthetic-canonical-room', registryId: 'synthetic-room', sourceArea: {available: true}}),
    emit: () => { if (fails) throw Error('synthetic-disk-error'); emitted++; }});
  assert.throws(() => bridge.accept(f.snapshot()), /synthetic-disk-error/);
  fails = false; assert.equal(bridge.accept(f.snapshot()), 1); assert.equal(emitted, 1);
});

test('changed view preserves count but explicitly loses positional evidence', () => {
  const f=fixture(); const s=f.snapshot(); s.cameras[0].projectionMethod='pose'; s.cameras[0].roomIds=['synthetic-saved-room'];
  s.tracks=[{cameraId:s.cameras[0].id,frameAt:s.cameras[0].frameAt,sourceRevision:s.sourceRevision,expiresAt:s.cameras[0].frameAt+3000,roomId:'synthetic-saved-room',position:{x:1,z:1}}];
  f.bridge.accept(s); assert.equal(f.events[0].payload.positionStatus,'mapped');
  f.advance(500); const changed=f.snapshot(); changed.cameras[0].status='view_changed';
  f.bridge.accept(changed); assert.equal(f.events[1].payload.positionStatus,'unknown');
  assert.equal(f.events[1].payload.personCount,1);
});
