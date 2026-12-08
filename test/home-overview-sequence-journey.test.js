const test = require('node:test');
const assert = require('node:assert/strict');
const Overview = require('../home-overview-state');

function batch({ kind = 'live', revision = 10, requestSequence = 5,
  sourceRevision = 'source-a', epoch = 0, name = 'New' } = {}) {
  return {
    kind, revision, requestSequence, sourceRevision, epoch,
    spaces: [{ id: 'room-a', name, occupancy: { value: 'occupied', observedAt: 123, expiresAt: 456 } }],
  };
}

test('a delayed same-revision catalog cannot overwrite a newer live room mapping', () => {
  const live = batch();
  const delayedCatalog = batch({ kind: 'catalog', requestSequence: 4, name: 'Old' });
  const before = JSON.stringify([live, delayedCatalog]);
  assert.equal(Overview.select(live, delayedCatalog), live);
  assert.equal(JSON.stringify([live, delayedCatalog]), before);
  const nextCatalog = batch({ kind: 'catalog', requestSequence: 6, name: 'Newest' });
  assert.equal(Overview.select(live, nextCatalog), nextCatalog);
});

test('higher household revision remains authoritative even when its request began earlier', () => {
  const live = batch();
  const authoritative = batch({ kind: 'catalog', revision: 11, requestSequence: 4 });
  assert.equal(Overview.select(live, authoritative), authoritative);
  assert.equal(Overview.select(authoritative, batch({ revision: 10, requestSequence: 99 })), authoritative);
});

test('request ordering does not relax source replacement or epoch isolation', () => {
  const current = batch({ epoch: 2 });
  const oldEpoch = batch({ revision: 99, requestSequence: 99, epoch: 1 });
  assert.equal(Overview.select(current, oldEpoch), current);
  const oldSource = batch({ sourceRevision: 'retired', revision: 99, requestSequence: 4, epoch: 2 });
  assert.equal(Overview.select(current, oldSource), current);
  const nextSource = batch({ sourceRevision: 'source-b', revision: 0, requestSequence: 6, epoch: 2 });
  assert.equal(Overview.select(current, nextSource), nextSource);
});

test('same-revision legacy batches without request sequence retain compatibility and original evidence', () => {
  const current = batch(), legacy = batch({ kind: 'catalog', name: 'Legacy' });
  delete legacy.requestSequence;
  assert.equal(Overview.select(current, legacy), legacy);
  const prior = batch();
  delete prior.requestSequence;
  const incoming = batch({ requestSequence: 1 });
  assert.equal(Overview.select(prior, incoming), incoming);
  assert.equal(legacy.spaces[0].occupancy.observedAt, 123);
  assert.equal(legacy.spaces[0].occupancy.expiresAt, 456);
});
