// Small, pinned CC0 furniture references; no household reconstruction or arbitrary URLs.
import * as THREE from '../vendor/three/three.module.min.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { cloneReferenceModel, disposeReferenceModel } from './reference-models.mjs';
import { createSurfaceMaterial } from './surface-materials.mjs';

export const OWLNEST_MODEL_LIMIT = 1024 * 1024;
export const OWLNEST_MODEL_TIMEOUT_MS = 20000;
const hashes = Object.freeze({
  loungeDesignSofa: 'b4f4e6850118e409da301df678228c703b6ac02e94fbb9dbde61543af817fa53',
  loungeDesignChair: 'f0766a7d5698974b711adac18a2108f0e74e3a036fa4e4e0ccf91195b0ee5abf',
  tableCoffee: 'e38bea760fbd514efbb75528d09b4752c91af44677bbb97e6d4386c263525179',
  table: 'ff1a94498d023957f4bc3ff6f55a7a82977d336dbf01a573b3364f03afe5ff61',
  bedDouble: 'c49b33e7d797d2ba1111895587dba7ff63b17a712eb9b4ceeb40a598f73e476c',
  televisionModern: 'd89519ad0a5f28b5b0dccb0d83209dccf610cda959578238dd21bbf9e219cfc6',
  kitchenFridge: '8af4f4bbb1b5525ad8226e97926a5af60fa8fb20a3cb74dbda5328a9d320dbab',
  cabinetTelevision: '811719593d676ff76f7b5904d52c845ce0396af2bc9a6a2636c4818ead320b99',
});
export const OWLNEST_FURNITURE = Object.freeze({
  sofa: 'loungeDesignSofa', chair: 'loungeDesignChair', coffee: 'tableCoffee',
  dining: 'table', bed: 'bedDouble', tv: 'televisionModern', television: 'televisionModern',
  media_player: 'televisionModern', fridge: 'kitchenFridge', tvstand: 'cabinetTelevision',
});
const templates = new Map();

export function inspectOwlnestFurniture(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 28 || buffer.byteLength > OWLNEST_MODEL_LIMIT) throw Error('Invalid furniture size');
  const view = new DataView(buffer);
  if (view.getUint32(0,true) !== 0x46546c67 || view.getUint32(4,true) !== 2 || view.getUint32(8,true) !== buffer.byteLength || view.getUint32(16,true) !== 0x4e4f534a) throw Error('Invalid furniture GLB');
  const jsonBytes = view.getUint32(12,true), bin = 20 + jsonBytes;
  if (!jsonBytes || jsonBytes > 128 * 1024 || jsonBytes % 4 || bin + 8 > buffer.byteLength || view.getUint32(bin+4,true) !== 0x004e4942 || bin + 8 + view.getUint32(bin,true) !== buffer.byteLength) throw Error('Invalid furniture chunks');
  const json = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(buffer,20,jsonBytes)));
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    for (const [key,item] of Object.entries(value)) {
      if (key === 'uri') throw Error('External furniture resources forbidden');
      if (key === 'extensions' && item && Object.keys(item).some(name=>name !== 'KHR_materials_unlit')) throw Error('Unsupported furniture extension');
      visit(item);
    }
  };
  visit(json);
  if (json.asset?.version !== '2.0' || json.buffers?.length !== 1 || json.animations?.length || json.skins?.length || json.images?.length || json.textures?.length ||
      [...(json.extensionsUsed || []),...(json.extensionsRequired || [])].some(name=>name !== 'KHR_materials_unlit')) throw Error('Unsupported furniture data');
  const binBytes = view.getUint32(bin,true);
  if (!Number.isInteger(json.buffers[0].byteLength) || json.buffers[0].byteLength < 0 || json.buffers[0].byteLength > binBytes) throw Error('Invalid furniture buffer');
  for (const [key,max] of Object.entries({nodes:64,meshes:32,materials:32,accessors:128,bufferViews:128})) {
    if (!Array.isArray(json[key]) || json[key].length > max) throw Error('Furniture resource limit');
  }
  for (const part of json.bufferViews) {
    if (part.buffer !== 0 || !Number.isInteger(part.byteLength) || part.byteLength < 0 || !Number.isInteger(part.byteOffset || 0) || (part.byteOffset || 0) < 0 || (part.byteOffset || 0)+part.byteLength > binBytes) throw Error('Invalid furniture view');
  }
  for (const accessor of json.accessors) if (!Number.isInteger(accessor.count) || accessor.count < 0 || accessor.count > 100000) throw Error('Furniture accessor limit');
  let vertices = 0;
  for (const mesh of json.meshes) for (const primitive of mesh.primitives || []) {
    if (primitive.mode !== undefined && primitive.mode !== 4) throw Error('Unsupported furniture primitive');
    const count = json.accessors[primitive.attributes?.POSITION]?.count;
    if (!Number.isInteger(count)) throw Error('Missing furniture positions');
    vertices += count;
  }
  if (!vertices || vertices > 100000) throw Error('Furniture vertex limit');
  return {json,vertices};
}

export async function readOwlnestResponse(response) {
  if (!response.ok || Number(response.headers.get('content-length')) > OWLNEST_MODEL_LIMIT || !response.body?.getReader) {
    await response.body?.cancel(); throw Error('Furniture download unavailable or oversized');
  }
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > OWLNEST_MODEL_LIMIT) throw Error('Furniture download oversized');
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(()=>{}); throw error; }
  finally { reader.releaseLock(); }
  const result = new Uint8Array(size); let offset=0;
  for (const chunk of chunks) { result.set(chunk,offset); offset += chunk.byteLength; }
  return result.buffer;
}

// Kenney exports are unlit. Runtime lit copies preserve the colors and alpha,
// so household light state still affects furniture; the on-disk GLB stays unchanged.
export function useLitFurnitureMaterials(scene) {
  const replacements = new Map();
  scene.traverse(node=>{
    if (!node.isMesh) return;
    const material = original => {
      if (!original.isMeshBasicMaterial) return original;
      if (!replacements.has(original)) replacements.set(original,new THREE.MeshStandardMaterial({
        name: original.name, color: original.color, opacity: original.opacity,
        transparent: original.transparent, alphaTest: original.alphaTest,
        side: original.side, depthWrite: original.depthWrite, vertexColors: original.vertexColors,
        roughness: /metal/i.test(original.name) ? .45 : .78, metalness: /metal/i.test(original.name) ? .15 : 0,
      }));
      return replacements.get(original);
    };
    node.material = Array.isArray(node.material) ? node.material.map(material) : material(node.material);
  });
  for (const original of replacements.keys()) original.dispose();
  return scene;
}

// Applied only to an independently owned, metre-scaled instance. Templates and
// approved GLB bytes remain unchanged. One 128² finish set per named material.
export function finishFurnitureCopy(copy) {
  const replacements=new Map(),oldGeometry=new Set();
  copy.updateMatrixWorld(true);
  copy.traverse(node=>{
    if(!node.isMesh||node.userData.metricFinish)return;
    const materials=Array.isArray(node.material)?node.material:[node.material];
    if(!materials.some(m=>/^(carpet|cloth|fabric|wood)/i.test(m?.name||'')))return;
    const bounds=new THREE.Box3().setFromObject(node),alongX=materials.some(m=>/^wood/i.test(m?.name||''))&&bounds.max.x-bounds.min.x>bounds.max.z-bounds.min.z;
    const previous=node.geometry,geometry=previous.clone(),position=geometry.getAttribute('position');
    if(!position)return;
    if(!geometry.getAttribute('normal'))geometry.computeVertexNormals();
    const normal=geometry.getAttribute('normal'),uv=new Float32Array(position.count*2),p=new THREE.Vector3(),n=new THREE.Vector3(),normalMatrix=new THREE.Matrix3().getNormalMatrix(node.matrixWorld);
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i).applyMatrix4(node.matrixWorld);n.fromBufferAttribute(normal,i).applyMatrix3(normalMatrix);
      const x=Math.abs(n.x),y=Math.abs(n.y),z=Math.abs(n.z);
      const horizontal=y>=x&&y>=z;
      uv[i*2]=horizontal&&alongX?p.z:x>y&&x>z?p.z:p.x;uv[i*2+1]=horizontal?(alongX?p.x:p.z):p.y;
    }
    geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));node.geometry=geometry;oldGeometry.add(previous);
    const replace=original=>{
      const surface=/^(carpet|cloth|fabric)/i.test(original.name||'')?'fabric':/^wood/i.test(original.name||'')?'wood':null;
      if(!surface)return original;
      if(!replacements.has(original)){
        const material=createSurfaceMaterial(THREE,{surface,color:original.color,textureSize:128});
        for(const key of ['name','opacity','transparent','alphaTest','side','depthWrite','vertexColors'])material[key]=original[key];
        material.userData={...original.userData,...material.userData,metricProjection:true};
        replacements.set(original,material);
      }
      return replacements.get(original);
    };
    node.material=Array.isArray(node.material)?node.material.map(replace):replace(node.material);node.userData.metricFinish=true;
  });
  const retained=new Set();copy.traverse(node=>{if(node.isMesh)retained.add(node.geometry);});
  for(const geometry of oldGeometry)if(!retained.has(geometry))geometry.dispose();
  for(const material of replacements.keys())material.dispose();
  return copy;
}

async function loadTemplate(model) {
  const controller = new AbortController(), timer = setTimeout(()=>controller.abort(),OWLNEST_MODEL_TIMEOUT_MS);
  let buffer;
  try {
    const response = await fetch('/vendor/owlnest/models/'+model+'.glb',{credentials:'same-origin',redirect:'error',cache:'force-cache',signal:controller.signal});
    buffer = await readOwlnestResponse(response);
  } finally { clearTimeout(timer); }
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))].map(n=>n.toString(16).padStart(2,'0')).join('');
  if (digest !== hashes[model]) throw Error('Furniture provenance mismatch');
  inspectOwlnestFurniture(buffer);
  const gltf = await new GLTFLoader().parseAsync(buffer,'');
  return useLitFurnitureMaterials(gltf.scene);
}

export async function loadOwlnestFurniture({kind,width,depth,height,signal}={}) {
  const model = Object.hasOwn(OWLNEST_FURNITURE,kind) ? OWLNEST_FURNITURE[kind] : null;
  if (!model) return null;
  if ([width,depth,height].some(value=>!Number.isFinite(value) || value < .01 || value > 20)) throw Error('Invalid furniture dimensions');
  if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
  if (!templates.has(model)) templates.set(model,loadTemplate(model).catch(error=>{templates.delete(model);throw error;}));
  let abort;
  try {
    const promise = templates.get(model);
    const template = signal ? await Promise.race([promise,new Promise((_,reject)=>{
      abort=()=>reject(new DOMException('Cancelled','AbortError'));
      signal.addEventListener('abort',abort,{once:true});
    })]) : await promise;
    if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
    // cloneReferenceModel performs the one required +Z to -Z rotation.
    const copy = cloneReferenceModel(template,{width:Math.max(.1,width),depth:Math.max(.1,depth),height:Math.max(.1,height)});
    copy.scale.set(width/Math.max(.1,width),height/Math.max(.1,height),depth/Math.max(.1,depth));
    copy.updateMatrixWorld(true);
    return finishFurnitureCopy(copy);
  } finally { if (abort) signal.removeEventListener('abort',abort); }
}
export const disposeOwlnestFurniture = disposeReferenceModel;
