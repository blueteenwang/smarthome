const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateHomePlan } = require('../lib/home-plan-evaluation');
const box = (id, x, y, width, height, name = 'Synthetic room') => ({ id, name,
  polygon: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]] });
function rectangleIoU(a, b) {
  const [left, right] = [a, b].map(region => {
    const xs = region.polygon.map(point => point[0]), ys = region.polygon.map(point => point[1]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  const intersection = Math.max(0, Math.min(left.x1, right.x1) - Math.max(left.x0, right.x0)) *
    Math.max(0, Math.min(left.y1, right.y1) - Math.max(left.y0, right.y0));
  const union = (left.x1 - left.x0) * (left.y1 - left.y0) + (right.x1 - right.x0) * (right.y1 - right.y0) - intersection;
  return union ? intersection / union : 0;
}
function exhaustiveMatching(refs, preds, threshold) {
  let best = { count: 0, total: 0 };
  function visit(row, used, count, total) {
    if (row === refs.length) {
      if (count > best.count || count === best.count && total > best.total) best = { count, total };
      return;
    }
    visit(row + 1, used, count, total);
    for (let col = 0; col < preds.length; col++) if (!used.has(col)) {
      const overlap = rectangleIoU(refs[row], preds[col]);
      if (overlap < threshold) continue;
      used.add(col); visit(row + 1, used, count + 1, total + overlap); used.delete(col);
    }
  }
  visit(0, new Set(), 0, 0); return best;
}

test('name compatibility and unrelated extra contours never conceal geometric false positives or missed rooms', () => {
  const ref = box('reference', 0, 0, 200, 200), wrong = box('same-name-wrong-place', 600, 600, 200, 200);
  const result = evaluateHomePlan({ regions: [ref] }, [wrong, box('extra', 800, 0, 100, 100, 'Other label')], { size: 100 });
  assert.equal(result.matchedNames, 1, 'the compatible legacy naming field retains its existing meaning');
  assert.deepEqual([result.geometryMetrics.tp, result.geometryMetrics.fp, result.geometryMetrics.fn], [0, 2, 1]);
  assert.deepEqual(new Set(result.geometryMetrics.unmatchedPredictionIds), new Set(['same-name-wrong-place', 'extra']));
  const correctShape = evaluateHomePlan({ regions: [ref] }, [{ ...ref, id: 'different-label', name: 'Entirely different' }], { size: 100 });
  assert.equal(correctShape.matchedNames, 0); assert.equal(correctShape.geometryMetrics.tp, 1);
});

test('thresholded Hungarian results agree with independent exhaustive assignments on grid-aligned competing rectangles', () => {
  let seed = 90125;
  const random = max => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % max; };
  for (let trial = 0; trial < 24; trial++) {
    const make = (prefix, i) => box(prefix + i, random(5) * 100, random(5) * 100,
      (random(4) + 1) * 100, (random(4) + 1) * 100, prefix + random(3));
    const refs = Array.from({ length: 4 }, (_, i) => make('ref-', i)), preds = Array.from({ length: 4 }, (_, i) => make('pred-', i));
    const threshold = trial % 2 ? 0.3 : 0.6, expected = exhaustiveMatching(refs, preds, threshold);
    const actual = evaluateHomePlan({ regions: refs }, preds, { size: 100, minIoU: threshold }).geometryMetrics;
    assert.equal(actual.tp, expected.count); assert.equal(actual.fp, preds.length - expected.count); assert.equal(actual.fn, refs.length - expected.count);
    assert.ok(Math.abs(actual.pairs.reduce((sum, pair) => sum + pair.iou, 0) - expected.total) < 1e-10);
    assert.equal(new Set(actual.pairs.map(pair => pair.referenceId)).size, actual.tp);
    assert.equal(new Set(actual.pairs.map(pair => pair.predictionId)).size, actual.tp);
    assert.ok(actual.pairs.every(pair => pair.iou >= threshold));
  }
});

test('uncertain labels are audit markers while every annotated room remains in the geometry denominator', () => {
  const refs = [box('certain', 0, 0, 200, 200), box('uncertain', 600, 600, 200, 200)];
  const result = evaluateHomePlan({ regions: refs, uncertain: ['uncertain', 'missing-id'] }, [{ ...refs[0], id: 'only-prediction' }], { size: 100 }).geometryMetrics;
  assert.equal(result.tp, 1); assert.equal(result.fn, 1); assert.equal(result.recall, 0.5);
  assert.deepEqual(result.unmatchedReferenceIds, ['uncertain']); assert.deepEqual(result.uncertainReferenceIds, ['uncertain']);
});

test('zero-area raster candidates remain false positives and empty cases never claim a perfect score', () => {
  const line = { id: 'line', name: 'Synthetic room', polygon: [[100, 100], [200, 100], [300, 100]] };
  const result = evaluateHomePlan({ regions: [box('reference', 0, 0, 300, 300)] }, [line], { size: 100 }).geometryMetrics;
  assert.deepEqual([result.tp, result.fp, result.fn], [0, 1, 1]);
  const empty = evaluateHomePlan({ regions: [] }, [], { size: 100 }).geometryMetrics;
  assert.deepEqual([empty.precision, empty.recall, empty.f1], [null, null, null]);
});

test('explicit audit identities and geometric scores survive reordering and arbitrary semantic renaming without input mutation', () => {
  const refs = [box('ref-a', 100, 100, 300, 300), box('ref-b', 500, 500, 300, 300)];
  const preds = [{ ...refs[1], id: 'prediction-b' }, { ...refs[0], id: 'prediction-a' }];
  const original = JSON.stringify({ refs, preds });
  const forward = evaluateHomePlan({ regions: refs }, preds, { size: 100 }).geometryMetrics;
  const reverse = evaluateHomePlan({ regions: [...refs].reverse().map(region => ({ ...region, name: 'Changed name' })) },
    [...preds].reverse().map(region => ({ ...region, name: 'Unrelated model label' })), { size: 100 }).geometryMetrics;
  const pairs = value => value.pairs.map(pair => [pair.referenceId, pair.predictionId, pair.iou]).sort();
  assert.deepEqual(pairs(forward), pairs(reverse)); assert.equal(reverse.f1, 1);
  assert.equal(JSON.stringify({ refs, preds }), original);
});

test('invalid thresholds cannot turn disconnected same-name contours into geometric true positives', () => {
  const reference = { regions: [box('ref', 0, 0, 100, 100)] }, predictions = [box('pred', 800, 800, 100, 100)];
  for (const minIoU of [0, -1, NaN, Infinity, '0.6', null, false]) {
    assert.throws(() => evaluateHomePlan(reference, predictions, { size: 100, minIoU }), /阈值/);
  }
  const result = evaluateHomePlan(reference, predictions, { size: 100, minIoU: 1, meanIoU: 0 });
  assert.equal(result.geometryMetrics.tp, 0); assert.equal(result.geometryMetrics.fp, 1); assert.equal(result.geometryMetrics.fn, 1);
});
