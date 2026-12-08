import * as THREE from '../vendor/three/three.module.min.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';

export const REFERENCE_SOFA_URL = '/vendor/models/reference-sofa.glb';
export const REFERENCE_MODEL_LIMIT = 12 * 1024 * 1024;
let templatePromise;

// Validate before decoding. This loader never follows a model-provided URL.
export function inspectReferenceGLB(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 28 || view.byteLength > REFERENCE_MODEL_LIMIT ||
      view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== view.byteLength || view.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('Invalid reference model');
  }
  const jsonLength = view.getUint32(12, true), binaryStart = 20 + jsonLength;
  if (jsonLength > 256 * 1024 || binaryStart + 8 > view.byteLength ||
      view.getUint32(binaryStart + 4, true) !== 0x004e4942 ||
      binaryStart + 8 + view.getUint32(binaryStart, true) !== view.byteLength) throw new Error('Invalid reference chunks');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const allowed = new Set(['KHR_texture_transform', 'EXT_texture_webp', 'KHR_materials_specular', 'KHR_materials_sheen']);
  if (json.asset?.version !== '2.0' || json.animations?.length || json.skins?.length ||
      json.buffers?.length !== 1 || (json.extensionsUsed || []).some(name => !allowed.has(name)) ||
      (json.extensionsRequired || []).some(name => !allowed.has(name))) throw new Error('Unsupported reference model');
  const rejectURI = value => {
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (key === 'uri') throw new Error('External resources are forbidden');
      rejectURI(item);
    }
  };
  rejectURI(json);
  for (const [key, max] of Object.entries({nodes: 32, meshes: 16, materials: 16, textures: 32, images: 16, accessors: 128, bufferViews: 128})) {
    if (!Array.isArray(json[key]) || json[key].length > max) throw new Error('Reference resource limit');
  }
  const binaryLength = view.getUint32(binaryStart, true);
  for (const item of json.bufferViews) {
    if (item.buffer !== 0 || !Number.isInteger(item.byteLength) || item.byteLength < 0 ||
        !Number.isInteger(item.byteOffset || 0) || (item.byteOffset || 0) < 0 ||
        (item.byteOffset || 0) + item.byteLength > binaryLength) throw new Error('Invalid reference buffer');
  }
  for (const accessor of json.accessors) {
    if (!Number.isInteger(accessor.count) || accessor.count < 0 || accessor.count > 500000) throw new Error('Reference accessor limit');
  }
  let vertices = 0;
  for (const mesh of json.meshes) for (const primitive of mesh.primitives || []) {
    if (primitive.mode !== undefined && primitive.mode !== 4) throw new Error('Unsupported reference primitive');
    const count = json.accessors[primitive.attributes?.POSITION]?.count;
    if (!Number.isInteger(count)) throw new Error('Missing reference positions');
    vertices += count;
  }
  if (vertices > 250000) throw new Error('Reference vertex limit');
  let pixels = 0;
  for (const item of json.images) {
    const part = json.bufferViews[item.bufferView];
    if (item.mimeType !== 'image/webp' || !part || part.byteLength > 4 * 1024 * 1024) throw new Error('Reference image limit');
    const offset = binaryStart + 8 + (part.byteOffset || 0);
    const bytes = new Uint8Array(buffer, offset, part.byteLength);
    const word = at => String.fromCharCode(...bytes.subarray(at, at + 4));
    if (bytes.length < 30 || word(0) !== 'RIFF' || word(8) !== 'WEBP') throw new Error('Invalid reference image');
    let width, height;
    if (word(12) === 'VP8 ') { width = view.getUint16(offset + 26, true) & 0x3fff; height = view.getUint16(offset + 28, true) & 0x3fff; }
    else if (word(12) === 'VP8X') {
      width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
      height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    } else if (word(12) === 'VP8L') {
      const bits = view.getUint32(offset + 21, true);
      width = 1 + (bits & 0x3fff); height = 1 + ((bits >>> 14) & 0x3fff);
    }
    if (!width || !height || width > 4096 || height > 4096) throw new Error('Reference image dimensions');
    pixels += width * height;
  }
  if (pixels > 32 * 1024 * 1024) throw new Error('Reference decoded image limit');
  return { json, vertices, pixels, bytes: buffer.byteLength };
}

export function cloneReferenceModel(template, { width = 2.4, depth = 0.95, height = 0.9 } = {}) {
  const dimensions = [width, height, depth];
  if (dimensions.some(value => !Number.isFinite(value) || value < 0.1 || value > 20)) throw new Error('Invalid reference dimensions');
  const copy = template.clone(true), geometries = new Map(), materials = new Map(), textures = new Map();
  const cloneMaterial = original => {
    if (!materials.has(original)) {
      const material = original.clone();
      for (const key of Object.keys(material)) if (original[key]?.isTexture) {
        if (!textures.has(original[key])) textures.set(original[key], original[key].clone());
        material[key] = textures.get(original[key]);
      }
      materials.set(original, material);
    }
    return materials.get(original);
  };
  copy.traverse(node => {
    if (node.geometry) {
      if (!geometries.has(node.geometry)) geometries.set(node.geometry, node.geometry.clone());
      node.geometry = geometries.get(node.geometry);
    }
    if (node.material) node.material = Array.isArray(node.material) ? node.material.map(cloneMaterial) : cloneMaterial(node.material);
    if (node.isMesh) { node.castShadow = true; node.receiveShadow = true; }
  });
  // Source back cushions face -Z; product furniture uses back +Z / front -Z.
  copy.rotation.y += Math.PI;
  copy.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(copy), size = box.getSize(new THREE.Vector3());
  if (![size.x, size.y, size.z].every(value => Number.isFinite(value) && value > 0)) {
    disposeReferenceModel(copy); throw new Error('Empty reference model');
  }
  const scaled = new THREE.Group();
  scaled.add(copy); scaled.scale.set(width / size.x, height / size.y, depth / size.z);
  scaled.updateMatrixWorld(true);
  const fitted = new THREE.Box3().setFromObject(scaled), center = fitted.getCenter(new THREE.Vector3());
  scaled.position.set(-center.x, -fitted.min.y, -center.z);
  const result = new THREE.Group(); result.add(scaled); result.updateMatrixWorld(true);
  return result;
}

function collectReferenceResources(object, resources) {
  object.traverse(node => {
    if (node.geometry) resources.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : node.material ? [node.material] : []) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
}

export function disposeReferenceModel(object) {
  const resources = new Set();
  collectReferenceResources(object, resources);
  for (const resource of resources) resource.dispose();
}

export async function readReferenceResponse(response) {
  if (!response.ok) throw new Error('Reference furniture is unavailable');
  const declared = Number(response.headers.get('content-length'));
  if (declared > REFERENCE_MODEL_LIMIT || !response.body?.getReader) {
    await response.body?.cancel(); throw new Error('Reference resource limit');
  }
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > REFERENCE_MODEL_LIMIT) throw new Error('Reference resource limit');
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  const result = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result.buffer;
}

// GLTFLoader intentionally swallows image decode errors and resolves null textures.
// A detailed model without its textures is a failed load, never a cacheable success.
export async function requireReferenceTextures(gltf) {
  let textures = [];
  try {
    textures = await gltf.parser.getDependencies('texture');
    if (!textures.length || textures.some(texture => !texture?.isTexture || !texture.image)) throw new Error('Reference furniture textures failed to decode');
    return gltf.scene;
  } catch (error) {
    const resources = new Set();
    for (const scene of new Set([gltf.scene, ...(gltf.scenes || [])].filter(Boolean))) collectReferenceResources(scene, resources);
    // Include textures that decoded but were not attached to a surviving material.
    for (const texture of textures.filter(Boolean)) resources.add(texture);
    for (const resource of resources) resource.dispose();
    throw error;
  }
}

async function loadTemplate() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let buffer;
  try {
    const response = await fetch(REFERENCE_SOFA_URL, { cache: 'force-cache', credentials: 'same-origin', signal: controller.signal });
    buffer = await readReferenceResponse(response);
  } finally { clearTimeout(timeout); }
  inspectReferenceGLB(buffer);
  return requireReferenceTextures(await new GLTFLoader().parseAsync(buffer, ''));
}

export async function loadReferenceSofa({ signal, ...dimensions } = {}) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  templatePromise ||= loadTemplate().catch(error => { templatePromise = undefined; throw error; });
  let onAbort;
  try {
    const template = signal ? await Promise.race([templatePromise, new Promise((_, reject) => {
      onAbort = () => reject(new DOMException('Cancelled', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
    })]) : await templatePromise;
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    return cloneReferenceModel(template, dimensions);
  } finally { if (onAbort) signal.removeEventListener('abort', onAbort); }
}
