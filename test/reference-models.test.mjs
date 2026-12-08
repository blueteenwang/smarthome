import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as THREE from '../vendor/three/three.module.min.js';
import { inspectReferenceGLB, cloneReferenceModel, disposeReferenceModel, loadReferenceSofa, readReferenceResponse, requireReferenceTextures, REFERENCE_MODEL_LIMIT } from '../home3d/reference-models.mjs';

const bytes = await readFile(new URL('../vendor/models/reference-sofa.glb', import.meta.url));
const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
test('official reference binary is pinned, embedded and bounded', () => {
  assert.equal(bytes.length, 10107912);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '5349e042ad41e695e89f1110230c4ee0c75b2bc62ef830c7016be6ecf665bfb6');
  const result = inspectReferenceGLB(buffer);
  assert.equal(result.vertices, 139476);
  assert.equal(result.json.images.length, 13);
  assert.ok(result.pixels <= 32 * 1024 * 1024);
  assert.match(result.json.asset.copyright, /Fran Calvente/);
  assert.match(result.json.asset.copyright, /Darmstadt Graphics Group/);
});
test('license records authors, original source and unchanged binary', async () => {
  const text = await readFile(new URL('../vendor/models/REFERENCE_MODELS.md', import.meta.url), 'utf8');
  for (const expected of ['Fran Calvente', 'Eric Chadwick', 'Darmstadt Graphics Group', 'CC-BY-4.0', 'CC0', 'binary is unmodified', 'raw.githubusercontent.com/KhronosGroup']) assert.ok(text.includes(expected));
});
test('malformed GLB, external URI and oversized decoding fail before load', () => {
  assert.throws(() => inspectReferenceGLB(new ArrayBuffer(40)));
  assert.throws(() => inspectReferenceGLB(buffer.slice(0, 500)));
  const patched = buffer.slice(0), view = new DataView(patched);
  const source = JSON.parse(new TextDecoder().decode(new Uint8Array(patched, 20, view.getUint32(12, true))));
  // Replace a source field without changing the GLB chunk length.
  const json = new TextEncoder().encode(JSON.stringify({...source, buffers: [{uri: 'x', byteLength: 1}]}));
  assert.ok(json.length <= view.getUint32(12, true));
  new Uint8Array(patched, 20, view.getUint32(12, true)).fill(32);
  new Uint8Array(patched, 20, json.length).set(json);
  assert.throws(() => inspectReferenceGLB(patched), /External resources/);
  const hugeImage = buffer.slice(0), original = inspectReferenceGLB(buffer).json;
  const firstImage = original.bufferViews[original.images[0].bufferView];
  const imageOffset = 28 + new DataView(buffer).getUint32(12, true) + firstImage.byteOffset;
  new DataView(hugeImage).setUint16(imageOffset + 26, 8192, true);
  assert.throws(() => inspectReferenceGLB(hugeImage), /dimensions/);
  assert.throws(() => inspectReferenceGLB(new ArrayBuffer(12 * 1024 * 1024 + 1)));
});
test('normalization fits metre dimensions with floor base and independent resources', () => {
  const map = new THREE.Texture(), normalMap = new THREE.Texture();
  const original = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(3, 2, 1), new THREE.MeshPhysicalMaterial({map, normalMap, sheen: 0.5}));
  mesh.position.set(4, 8, 5); original.add(mesh);
  const a = cloneReferenceModel(original, {width: 2.4, depth: 0.8, height: 0.9});
  const b = cloneReferenceModel(original);
  const bounds = new THREE.Box3().setFromObject(a), size = bounds.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.x - 2.4) < 1e-6 && Math.abs(size.y - 0.9) < 1e-6 && Math.abs(size.z - 0.8) < 1e-6);
  assert.ok(Math.abs(bounds.min.y) < 1e-6 && Math.abs(bounds.min.x + bounds.max.x) < 1e-6 && Math.abs(bounds.min.z + bounds.max.z) < 1e-6);
  let am, bm; a.traverse(node => {if(node.isMesh) am = node;}); b.traverse(node => {if(node.isMesh) bm = node;});
  for (const other of [mesh, bm]) {
    assert.notEqual(am.geometry, other.geometry); assert.notEqual(am.material, other.material);
    assert.notEqual(am.material.map, other.material.map); assert.notEqual(am.material.normalMap, other.material.normalMap);
  }
  let owned = 0, untouched = 0;
  for (const resource of [am.geometry, am.material, am.material.map, am.material.normalMap]) resource.addEventListener('dispose', () => owned++);
  for (const resource of [mesh.geometry, mesh.material, map, normalMap, bm.geometry, bm.material, bm.material.map, bm.material.normalMap]) resource.addEventListener('dispose', () => untouched++);
  disposeReferenceModel(a); assert.equal(owned, 4); assert.equal(untouched, 0);
  disposeReferenceModel(b); disposeReferenceModel(original);
  assert.throws(() => cloneReferenceModel(new THREE.Group()), /Empty/);
  assert.throws(() => cloneReferenceModel(original, {width: Infinity}), /dimensions/);
});
test('pre-aborted subscribers do not fetch', async () => {
  const previous = globalThis.fetch; let requests = 0;
  globalThis.fetch = () => {requests++; throw new Error('unexpected fetch');};
  try {
    const controller = new AbortController(); controller.abort();
    await assert.rejects(loadReferenceSofa({signal: controller.signal}), {name: 'AbortError'});
    assert.equal(requests, 0);
  } finally {globalThis.fetch = previous;}
});

test('response stream is bounded even without content-length and cancels on overflow', async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(REFERENCE_MODEL_LIMIT));
      controller.enqueue(new Uint8Array(1));
    },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(readReferenceResponse(response), /resource limit/);
  assert.equal(cancelled, true);
  const accepted = await readReferenceResponse(new Response(new Uint8Array([1, 2, 3])));
  assert.deepEqual([...new Uint8Array(accepted)], [1, 2, 3]);
  await assert.rejects(readReferenceResponse(new Response(null, {headers: {'content-length': String(REFERENCE_MODEL_LIMIT + 1)}})), /resource limit/);
});

test('silently failed decoded textures reject and release partial resources once', async () => {
  const texture = new THREE.Texture({width: 1, height: 1}), unused = new THREE.Texture({width: 1, height: 1});
  const scene = new THREE.Group(), mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial({map: texture}));
  scene.add(mesh);
  let disposed = 0;
  for (const resource of [texture, unused, mesh.material, mesh.geometry]) resource.addEventListener('dispose', () => disposed++);
  const gltf = {scene, scenes: [scene], parser: {getDependencies: async kind => {assert.equal(kind, 'texture'); return [texture, null, unused];}}};
  await assert.rejects(requireReferenceTextures(gltf), /textures failed/);
  assert.equal(disposed, 4);
  const complete = {scene: new THREE.Group(), parser: {getDependencies: async () => [new THREE.Texture({width: 1, height: 1})]}};
  assert.equal(await requireReferenceTextures(complete), complete.scene);
});

test('fixed asset fetch failures release the template promise for retry', async () => {
  const previous = globalThis.fetch; let requests = 0;
  globalThis.fetch = async (url, options) => {
    requests++;
    assert.equal(url, '/vendor/models/reference-sofa.glb');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(null, {status: 404});
  };
  try {
    await assert.rejects(loadReferenceSofa(), /unavailable/);
    await assert.rejects(loadReferenceSofa(), /unavailable/);
    assert.equal(requests, 2);
  } finally {globalThis.fetch = previous;}
});

test('fixed asset fetch has a 20 second abort deadline', async () => {
  const previousFetch = globalThis.fetch, previousTimer = globalThis.setTimeout;
  let aborted = false;
  globalThis.setTimeout = (callback, delay) => {assert.equal(delay, 20000); queueMicrotask(callback); return 0;};
  globalThis.fetch = (_url, {signal}) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => {aborted = true; reject(new DOMException('Timed out', 'AbortError'));}, {once: true});
  });
  try {
    await assert.rejects(loadReferenceSofa(), {name: 'AbortError'});
    assert.equal(aborted, true);
  } finally {globalThis.fetch = previousFetch; globalThis.setTimeout = previousTimer;}
});
