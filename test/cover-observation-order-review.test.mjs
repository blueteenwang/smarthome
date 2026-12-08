import test from 'node:test';
import assert from 'node:assert/strict';
import {observeCatalog, observeDevice} from '../home3d/state-observation.mjs';

const device = (last_updated, position, extra = {}) => ({
  entity_id: 'cover.synthetic_precision', state: 'opening', last_updated,
  attributes: {current_position: position}, ...extra,
});
const initial = timestamp => observeCatalog({devices: [device(timestamp, 10)]}, {receivedAt: 1000});

test('a delayed catalog cannot replace a newer SSE cover position within the same millisecond', () => {
  let source = initial('2026-01-01T00:00:00.123100Z');
  source = observeDevice(source, device('2026-01-01T00:00:00.123900Z', 90), {receivedAt: 1100});
  source = observeCatalog({devices: [device('2026-01-01T00:00:00.123200Z', 20,
    {space: {id: 'synthetic-new-room'}})]}, {previous: source, receivedAt: 1200});
  assert.equal(source.devices[0].attributes.current_position, 90);
  assert.equal(source.devices[0].observationAt, 1100);
  assert.equal(source.devices[0].space.id, 'synthetic-new-room');
  const olderEvent = observeDevice(source, device('2026-01-01T00:00:00.123800Z', 80), {receivedAt: 1300});
  assert.equal(olderEvent.devices[0].attributes.current_position, 90);
  assert.equal(olderEvent.devices[0].observationAt, 1100);
});

test('fraction precision, timezone offsets and second rollover retain chronological ordering', () => {
  const cases = [
    ['2026-01-01T00:00:00.123900Z', '2026-01-01T08:00:00.123800+08:00', 10],
    ['2026-01-01T00:00:00.123800Z', '2026-01-01T08:00:00.123900+0800', 90],
    ['2026-01-01T00:00:00.1239Z', '2026-01-01T00:00:00.12389Z', 10],
    ['2026-01-01T00:00:00.123899Z', '2026-01-01T00:00:00.1239Z', 90],
    ['2026-01-01T00:00:01Z', '2026-01-01T00:00:00.999999Z', 10],
    ['2026-01-01T00:00:00.999999Z', '2026-01-01T00:00:01Z', 90],
  ];
  for (const [prior, incoming, expected] of cases) {
    const source = observeDevice(initial(prior), device(incoming, 90), {receivedAt: 1100});
    assert.equal(source.devices[0].attributes.current_position, expected, `${prior} -> ${incoming}`);
  }
});

test('equal instants and missing or invalid timestamps preserve the existing acceptance contract', () => {
  const cases = [
    ['2026-01-01T00:00:00.123900Z', '2026-01-01T08:00:00.1239+08:00'],
    ['2026-01-01T00:00:00Z', '2026-01-01T00:00:00.000000Z'],
    ['2026-01-01T00:00:00.123Z', '2026-01-01T00:00:00.123000Z'],
    ['invalid', '2026-01-01T00:00:00.123900Z'],
    ['2026-01-01T00:00:00.123900Z', 'invalid'],
    [null, null],
  ];
  for (const [prior, incoming] of cases) {
    for (const update of [
      source => observeDevice(source, device(incoming, 90), {receivedAt: 1100}),
      source => observeCatalog({devices: [device(incoming, 90)]}, {previous: source, receivedAt: 1100}),
    ]) {
      const result = update(initial(prior)).devices[0];
      assert.equal(result.attributes.current_position, 90, `${prior} -> ${incoming}`);
      assert.equal(result.observationAt, 1100);
    }
  }
});
