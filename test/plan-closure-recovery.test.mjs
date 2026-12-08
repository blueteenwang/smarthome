import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverSingleRegionClosure as recover } from '../home3d/plan-closure-recovery.mjs';
function fixture() {
  const width = 100, height = 100, originalMask = new Uint8Array(width * height);
  const line = (mask, x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mask[y * width + x] = 1; };
  const room = (x0, y0, x1, y1) => {
    line(originalMask, x0, y0, x1, y0); line(originalMask, x0, y1, x1, y1);
    line(originalMask, x0, y0, x0, y1); line(originalMask, x1, y0, x1, y1);
  };
  room(20, 20, 60, 60);
  return { width, height, originalMask, closedMask: originalMask.slice(), line, room };
}
test('recovers a small inward closing block adjacent to one enclosed free region', () => {
  const f = fixture(); f.line(f.closedMask, 21, 21, 24, 29);
  const before = f.originalMask.slice(), closed = f.closedMask.slice(), r = recover(f);
  assert.equal(r.stats.restoredComponents, 1); assert.equal(r.stats.restoredPixels, 36);
  assert.deepEqual(r.mask, f.originalMask); assert.deepEqual(f.originalMask, before); assert.deepEqual(f.closedMask, closed);
});
test('preserves a closure separating two interior free regions', () => {
  const f = fixture(); f.line(f.closedMask, 40, 21, 40, 59);
  const r = recover(f); assert.deepEqual(r.mask, f.closedMask); assert.equal(r.stats.rejected.multipleRegions, 1);
});
test('preserves additions adjacent to exterior even when they do not touch the image edge', () => {
  const f = fixture(); f.line(f.closedMask, 61, 21, 63, 25);
  const r = recover(f); assert.deepEqual(r.mask, f.closedMask); assert.equal(r.stats.rejected.exteriorRegion, 1);
});
test('preserves image-edge additions', () => {
  const f = fixture(); f.line(f.closedMask, 0, 40, 2, 41);
  const r = recover(f); assert.deepEqual(r.mask, f.closedMask); assert.equal(r.stats.rejected.boundary, 1);
});
test('preserves blocks exceeding one percent of the image', () => {
  const f = fixture(); f.line(f.closedMask, 21, 21, 31, 31);
  const r = recover(f); assert.deepEqual(r.mask, f.closedMask); assert.equal(r.stats.rejected.largeComponent, 1);
});
test('rejects huge enclosed free labels that may be a page or exterior enclosure', () => {
  const f = fixture(); f.originalMask.fill(0); f.room(1, 1, 98, 98); f.closedMask.set(f.originalMask); f.line(f.closedMask, 2, 2, 3, 4);
  const r = recover(f); assert.equal(r.stats.rejected.hugeRegion, 1); assert.deepEqual(r.mask, f.closedMask);
});
test('never erases original walls, including original walls missing from closing output', () => {
  const f = fixture(); f.closedMask.fill(0); const r = recover(f); assert.deepEqual(r.mask, f.originalMask);
});
test('multiple inward blocks recover without altering the frozen free-region labels', () => {
  const f = fixture(); f.line(f.closedMask, 21, 21, 22, 23); f.line(f.closedMask, 58, 55, 59, 59);
  const r = recover(f); assert.equal(r.stats.restoredComponents, 2); assert.deepEqual(r.mask, f.originalMask);
});
test('does not treat row wrapping as adjacency', () => {
  const originalMask = new Uint8Array(10000).fill(1), closedMask = originalMask.slice();
  originalMask[49 * 100 + 99] = 0; closedMask[49 * 100 + 99] = 1; originalMask[50 * 100] = 0; closedMask[50 * 100] = 0;
  const r = recover({ originalMask, closedMask, width: 100, height: 100 });
  assert.equal(r.stats.restoredPixels, 0); assert.equal(r.mask[49 * 100 + 99], 1);
});
test('rejects malformed dimensions and nonbinary masks', () => {
  assert.throws(() => recover({ width: 2, height: 2, originalMask: [0], closedMask: [0] }));
  const f = fixture(); f.closedMask[44] = 2; assert.throws(() => recover(f));
});

test('rejects masks exceeding detector resolution budget before allocating buffers', () => {
  for (const [width, height] of [[1537, 1], [1, 1537], [1537, 1537], [0x7fffffff, 1]]) {
    const length = width * height;
    assert.throws(() => recover({ width, height, originalMask: { length }, closedMask: { length } }), /dimensions/);
  }
});
