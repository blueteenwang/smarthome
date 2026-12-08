import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPlan } from '../home3d/plan-recognition.mjs';

// Entirely synthetic metric drawings; no image files, HA catalog or model calls.
// Width includes the surrounding paper, so padding/resolution changes preserve
// the physical scale supplied to the detector rather than changing its meaning.
function drawing({ ppm = 20, padding = [1, 1, 1, 1], wall = [20, 20, 20], floor = [255, 255, 255], scale = 1 } = {}) {
  const [left, top, right, bottom] = padding;
  const width = Math.round((12 * scale + left + right) * ppm);
  const height = Math.round((8 * scale + top + bottom) * ppm);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const rect = (x0, y0, x1, y1, color = wall) => {
    const bounds = [x0, y0, x1, y1].map((v, i) => Math.round((v * scale + (i % 2 ? top : left)) * ppm));
    for (let y = bounds[1]; y < bounds[3]; y++) for (let x = bounds[0]; x < bounds[2]; x++) data.set([...color, 255], (y * width + x) * 4);
  };
  const frame = (x0, y0, x1, y1, thickness = .2) => {
    rect(x0, y0, x1, y0 + thickness); rect(x0, y1 - thickness, x1, y1);
    rect(x0, y0, x0 + thickness, y1); rect(x1 - thickness, y0, x1, y1);
  };
  rect(.2, .2, 11.8, 7.8, floor);
  frame(0, 0, 12, 8);
  return { data, width, height, widthMeters: width / ppm, profile: 'light', rect, frame, ppm, scale };
}
function divided(options, gap = 0) {
  const image = drawing(options);
  image.rect(4.8, 0, 5, 4 - gap / 2);
  image.rect(4.8, 4 + gap / 2, 5, 8);
  return image;
}
function transform(image, operation) {
  const rotated = operation === 'rotate90';
  const width = rotated ? image.height : image.width;
  const height = rotated ? image.width : image.height;
  const data = new Uint8ClampedArray(image.data.length);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const nx = rotated ? image.height - 1 - y : image.width - 1 - x;
    const ny = rotated ? x : y;
    data.set(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4), (ny * width + nx) * 4);
  }
  return { ...image, data, width, height, widthMeters: width / image.ppm };
}
const areas = image => detectPlan(image).regions.map(r => r.area).sort((a, b) => a - b);
function nearAreas(actual, expected, relative = .05) {
  assert.equal(actual.length, expected.length, 'room count must survive the transformation');
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) <= expected[i] * relative, `area ${value.toFixed(3)} should approximate ${expected[i].toFixed(3)} m²`));
}
const expectedTwo = [4.6 * 7.6, 6.8 * 7.6];

test('synthetic two-room topology and metric area survive wall/floor styles', async t => {
  for (const [label, wall, floor] of [
    ['black ink on white', [20, 20, 20], [255, 255, 255]],
    ['light gray with ochre flooring', [160, 160, 160], [220, 125, 55]],
    ['slightly tinted gray with blue flooring', [150, 156, 160], [65, 135, 185]],
  ]) await t.test(label, () => nearAreas(areas(divided({ wall, floor })), expectedTwo));
});

test('paper whitespace, landscape/portrait aspect and raster resolution do not invent rooms', async t => {
  for (const padding of [[0, 0, 0, 0], [1, 1, 1, 1], [5, 1, 7, 1], [1, 7, 1, 9], [4, 3, 1, 6]]) {
    for (const ppm of [12, 20, 32]) await t.test(`padding ${padding.join('/')} at ${ppm} px/m`, () => nearAreas(areas(divided({ padding, ppm })), expectedTwo));
  }
});

test('90-degree rotation and horizontal mirror preserve room areas and transformed bounds', async t => {
  const image = divided({ padding: [2, 1, 4, 3] });
  const original = detectPlan(image);
  for (const operation of ['rotate90', 'mirror']) await t.test(operation, () => {
    const result = detectPlan(transform(image, operation));
    nearAreas(result.regions.map(r => r.area).sort((a, b) => a - b), expectedTwo);
    const bounds = points => [Math.min(...points.map(p => p.x)), Math.min(...points.map(p => p.z)), Math.max(...points.map(p => p.x)), Math.max(...points.map(p => p.z))];
    for (const region of original.regions) {
      const target = bounds(region.points.map(p => operation === 'rotate90' ? { x: image.height - p.z, z: p.x } : { x: image.width - p.x, z: p.z }));
      assert.ok(result.regions.some(candidate => bounds(candidate.points).every((v, i) => Math.abs(v - target[i]) <= 2)), 'a matching transformed room must exist, independently of output ordering');
    }
  });
});

test('uniform physical scale changes produce squared area changes without topology loss', async t => {
  for (const scale of [.75, 1.5, 2]) await t.test(`scale ${scale}`, () => nearAreas(areas(divided({ scale })), expectedTwo.map(a => a * scale * scale)));
});

test('concave enclosed space retains its missing corner under rotation and mirror', async t => {
  const image = drawing();
  // Replace the rectangular top-right corner by an L-shaped exterior boundary.
  image.rect(7, 0, 12, 4, [255, 255, 255]);
  image.rect(6.8, 0, 7, 4.2); image.rect(6.8, 4, 12, 4.2);
  const expected = 11.6 * 7.6 - 5 * 4;
  for (const variant of [image, transform(image, 'rotate90'), transform(image, 'mirror')]) await t.test(`${variant.width}x${variant.height}`, () => {
    const result = detectPlan(variant);
    nearAreas(result.regions.map(r => r.area), [expected]);
    assert.ok(result.regions[0].points.length >= 6, 'an L room must not be reduced to its enclosing rectangle');
  });
});

test('doorway closing has a bounded physical scope: narrow door separates, open living area remains joined', () => {
  nearAreas(areas(divided({}, .7)), expectedTwo);
  const open = areas(divided({}, 1.8));
  assert.equal(open.length, 1, 'a broad interior opening must remain one connected space');
  assert.ok(open[0] > 84 && open[0] < 90);
  const exterior = drawing();
  exterior.rect(0, 3, .2, 5, [255, 255, 255]);
  assert.equal(detectPlan(exterior).regions.length, 0, 'an exterior-open outline is not evidence of an enclosed room');
});

test('crop-edge handling preserves observed walls without inventing a missing exterior', () => {
  for (const ppm of [12, 20, 32]) {
    const image = drawing({ ppm, padding: [0, 0, 0, 0] });
    image.rect(0, 2, .2, 6, [255, 255, 255]);
    assert.equal(detectPlan(image).regions.length, 0, 'a wide opening at the crop boundary must remain open');
  }
});

test('small furniture outlines do not add rooms or consume the enclosing room', () => {
  const image = divided();
  image.frame(1, 2, 1.5, 2.6, .05);
  image.frame(7, 3, 7.5, 3.6, .05);
  nearAreas(areas(image), expectedTwo);
});

test('room-sized internal closed frames retain pre-closing ambiguity instead of automatic architectural recommendation', () => {
  const image = divided();
  image.frame(1, 2, 3.6, 4.2, .1);
  const result=detectPlan(image);
  assert.equal(result.regions.length,2,'an independent internal outline is not an automatic architectural recommendation');
  assert.equal(result.ambiguousRegions.length,1);assert.equal(result.rawRegions.length,3);assert.equal(result.candidateCount,3);assert.equal(result.ambiguousRegions[0].reason,'nested-outline');assert.ok(result.ambiguousRegions[0].parentId);
});
