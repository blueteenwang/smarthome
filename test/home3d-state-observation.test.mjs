import test from 'node:test';
import assert from 'node:assert/strict';
import { observeCatalog, observeDevice, failObservation, displayCatalog, observationLabel } from '../home3d/state-observation.mjs';
const catalog = () => ({ spaces: [{ id: 'synthetic-room', occupancy: 'occupied' }], devices: [
  { entity_id: 'light.synthetic_a', state: 'on', last_updated: '2000-01-01T00:00:00Z' },
  { entity_id: 'light.synthetic_b', state: 'off' },
] });
test('stable HA states stay current after a fresh read and age without mutating the source', () => {
  const source = observeCatalog(catalog(), { receivedAt: 1000 });
  assert.equal(displayCatalog(source, { now: 1100 }).devices[0].state, 'on');
  const old = displayCatalog(source, { now: 61001 });
  assert.equal(old.devices[0].state, 'unknown'); assert.equal(old.devices[0].stateObservation.lastKnownState, 'on');
  assert.equal(old.spaces[0].occupancy, 'unknown'); assert.equal(source.devices[0].state, 'on');
  assert.match(observationLabel(old), /状态待确认/);
});
test('failed reads invalidate old states immediately; one event only restores its own device', () => {
  const failed = failObservation(observeCatalog(catalog(), { receivedAt: 1000 }), { at: 1200 });
  assert.ok(displayCatalog(failed, { now: 1200 }).devices.every(d => d.state === 'unknown'));
  const event = observeDevice(failed, { entity_id: 'light.synthetic_a', state: 'off' }, { receivedAt: 1300 });
  const partial = displayCatalog(event, { now: 1350 });
  assert.equal(partial.devices[0].state, 'off'); assert.equal(partial.devices[1].state, 'unknown');
  assert.equal(partial.spaces[0].occupancy, 'unknown'); assert.equal(partial.stateObservation.status, 'partial');
  const restored = displayCatalog(observeCatalog(catalog(), { receivedAt: 1400 }), { now: 1450 });
  assert.equal(restored.stateObservation.status, 'fresh'); assert.equal(restored.devices[0].state, 'on');
});
test('missing or future observation clocks never make a cached light look currently on', () => {
  for (const source of [catalog(), observeCatalog(catalog(), { receivedAt: 2000 })])
    assert.equal(displayCatalog(source, { now: 1000 }).devices[0].state, 'unknown');
});
