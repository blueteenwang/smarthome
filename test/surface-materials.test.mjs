import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from '../vendor/three/three.module.min.js';
import { createSurfaceMaterial, surfacePixels } from '../home3d/surface-materials.mjs';

const hash = (pixels) => createHash('sha256').update(pixels).digest('hex');
test('surface pixels are deterministic, bounded and distinct', () => {
  const fingerprints = [];
  for (const surface of ['fabric', 'stone', 'wood']) {
    const a = surfacePixels(surface), b = surfacePixels(surface);
    assert.equal(a.width, 256);
    assert.equal(a.height, 256);
    assert.equal(a.color.length, 256 * 256 * 4);
    for (const channel of ['color', 'roughness', 'bump']) {
      assert.equal(hash(a[channel]), hash(b[channel]));
      assert.ok(new Set(a[channel]).size > 8);
    }
    fingerprints.push(hash(a.color));
  }
  assert.equal(new Set(fingerprints).size, 3);
});

test('CPU fallback preserves physical properties and meter-based scale', () => {
  assert.equal(typeof document, 'undefined');
  const a = createSurfaceMaterial(THREE, { surface: 'fabric', color: '#887766', widthMeters: 2, depthMeters: 0.8 });
  const b = createSurfaceMaterial(THREE, { surface: 'fabric', widthMeters: 4, depthMeters: 1.6 });
  assert.ok(a.isMeshPhysicalMaterial);
  assert.equal(a.color.getHexString(), '887766');
  assert.equal(a.metalness, 0);
  assert.ok(a.sheen > 0 && a.roughness > 0.8);
  assert.equal(a.map, null);
  assert.equal(b.userData.surface.repeat[0], a.userData.surface.repeat[0] * 2);
  assert.equal(b.userData.surface.repeat[1], a.userData.surface.repeat[1] * 2);
  const stone = createSurfaceMaterial(THREE, { surface: 'stone' });
  const wood = createSurfaceMaterial(THREE, { surface: 'wood' });
  assert.ok(stone.isMeshStandardMaterial);
  assert.ok(stone.roughness < wood.roughness);
  assert.ok(wood.roughness < a.roughness);
  for (const material of [a, b, stone, wood]) material.dispose();
});

test('browser textures carry color space, scale and bounded owned disposal', () => {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      }),
    }),
  };
  try {
    const material = createSurfaceMaterial(THREE, { surface: 'wood', widthMeters: 2.2, depthMeters: 3.6 });
    const maps = [material.map, material.roughnessMap, material.bumpMap];
    let disposed = 0;
    for (const map of maps) {
      assert.ok(map.isCanvasTexture);
      assert.equal(map.image.width, 256);
      assert.equal(map.wrapS, THREE.RepeatWrapping);
      assert.ok(Math.abs(map.repeat.x - 10) < 1e-9);
      assert.equal(map.repeat.y, 2);
      map.addEventListener('dispose', () => disposed++);
    }
    assert.equal(material.map.colorSpace, THREE.SRGBColorSpace);
    assert.equal(material.bumpMap.colorSpace, THREE.NoColorSpace);
    material.dispose();
    material.dispose();
    assert.equal(disposed, 3);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('invalid surface dimensions are rejected without making textures', () => {
  assert.throws(() => surfacePixels('unknown'), RangeError);
  assert.throws(() => createSurfaceMaterial(THREE, { surface: 'unknown' }), RangeError);
  for (const widthMeters of [0, -1, Infinity, NaN, '2', 1001]) {
    assert.throws(() => createSurfaceMaterial(THREE, { widthMeters }), RangeError);
  }
});
