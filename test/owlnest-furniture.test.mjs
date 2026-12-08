import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as THREE from '../vendor/three/three.module.min.js';
import {OWLNEST_FURNITURE,OWLNEST_MODEL_LIMIT,OWLNEST_MODEL_TIMEOUT_MS,inspectOwlnestFurniture,readOwlnestResponse,useLitFurnitureMaterials,loadOwlnestFurniture,disposeOwlnestFurniture} from '../home3d/owlnest-furniture.mjs';
const base=new URL('../vendor/owlnest/models/',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('model-hashes.json',base),'utf8'));
const buffers=new Map();
for(const [model,entry] of Object.entries(manifest)){
 const bytes=await readFile(new URL(model+'.glb',base));buffers.set(model,bytes);
 assert.equal(bytes.length,entry.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);
}
const asBuffer=bytes=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
function patchJSON(bytes,update){
 const view=new DataView(asBuffer(bytes)),size=view.getUint32(12,true),json=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+size)));
 update(json);let encoded=new TextEncoder().encode(JSON.stringify(json));const length=Math.ceil(encoded.length/4)*4,bin=bytes.subarray(20+size),result=new Uint8Array(20+length+bin.length);
 result.set(bytes.subarray(0,20));result.fill(32,20,20+length);result.set(encoded,20);result.set(bin,20+length);const out=new DataView(result.buffer);out.setUint32(8,result.length,true);out.setUint32(12,length,true);return result.buffer;
}
test('small public furniture library is pinned, self-contained and fully attributed',async()=>{
 let total=0;for(const [model,bytes] of buffers){const result=inspectOwlnestFurniture(asBuffer(bytes));assert.ok(result.vertices>0&&result.vertices<=100000);assert.equal(result.json.images,undefined);total+=bytes.length;}
 assert.equal(total,95092);assert.ok(total<500000);assert.equal(buffers.size,8);
 const license=await readFile(new URL('LICENSE-Kenney.txt',base),'utf8'),readme=await readFile(new URL('README.md',base),'utf8');
 assert.match(license,/Creative Commons Zero, CC0/);assert.match(readme,/Kenney/);assert.match(readme,/c2985bd5995c9ca8bfedc35a6c0e820d96cad0f4/);assert.match(readme,/not recovered household furniture/);
});
test('unapproved resources, extensions, animation and decoding budgets are rejected',()=>{
 const original=buffers.get('loungeDesignSofa');
 assert.throws(()=>inspectOwlnestFurniture(new ArrayBuffer(OWLNEST_MODEL_LIMIT+1)),/size/);
 assert.throws(()=>inspectOwlnestFurniture(asBuffer(original.subarray(0,100))),/GLB/);
 for(const mutate of [j=>j.buffers[0].uri='https://invalid.example/model.bin',j=>j.images=[{uri:'data:image/png;base64,AAAA'}]])assert.throws(()=>inspectOwlnestFurniture(patchJSON(original,mutate)),/External/);
 for(const mutate of [j=>j.extensionsUsed=['EXT_mesh_gpu_instancing'],j=>j.animations=[{}],j=>j.images=[{bufferView:0,mimeType:'image/png'}]])assert.throws(()=>inspectOwlnestFurniture(patchJSON(original,mutate)),/Unsupported/);
 assert.throws(()=>inspectOwlnestFurniture(patchJSON(original,j=>j.accessors[0].count=100001)),/accessor/);
 assert.throws(()=>inspectOwlnestFurniture(patchJSON(original,j=>j.bufferViews[0].byteOffset=OWLNEST_MODEL_LIMIT)),/view/);
});
test('unlit source materials become independently lit materials and preserve alpha',()=>{
 const root=new THREE.Group(),material=new THREE.MeshBasicMaterial({name:'carpetBlue',color:'#8e959a',transparent:true,opacity:.8,side:THREE.DoubleSide});
 let disposed=0;material.addEventListener('dispose',()=>disposed++);
 const a=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),material),b=new THREE.Mesh(a.geometry,material);root.add(a,b);
 useLitFurnitureMaterials(root);assert.equal(a.material,b.material);assert.equal(disposed,1);assert.equal(a.material.type,'MeshStandardMaterial');assert.equal(a.material.opacity,.8);assert.equal(a.material.side,THREE.DoubleSide);assert.equal(a.material.color.getHexString(),'8e959a');
 disposeOwlnestFurniture(root);
});
test('only fixed local assets load, templates cache once, clones keep metre bounds and independent resources',async()=>{
 const previous=globalThis.fetch,requests=[];
 globalThis.fetch=async(url,options)=>{requests.push({url,options});const model=String(url).split('/').pop().replace('.glb','');return new Response(buffers.get(model),{status:200});};
 try{
  assert.equal(await loadOwlnestFurniture({kind:'https://invalid.example/private.glb'}),null);
  assert.equal(await loadOwlnestFurniture({kind:'tvwall'}),null);
  assert.equal(await loadOwlnestFurniture({kind:'__proto__'}),null);
  await assert.rejects(loadOwlnestFurniture({kind:'sofa',width:0,depth:1,height:1}),/dimensions/);
  const aborted=new AbortController();aborted.abort();await assert.rejects(loadOwlnestFurniture({kind:'sofa',width:2,depth:1,height:1,signal:aborted.signal}),{name:'AbortError'});assert.equal(requests.length,0);
  const loaded=[];
  for(const kind of ['sofa','chair','coffee','dining','bed','tv','fridge','tvstand']){
   const dimensions={width:2.4,depth:kind==='tv'?.045:.8,height:.9};
   const model=await loadOwlnestFurniture({kind,...dimensions});loaded.push(model);
   const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3());
   for(const [axis,value] of [['x',dimensions.width],['y',dimensions.height],['z',dimensions.depth]])assert.ok(Math.abs(size[axis]-value)<1e-5,kind+' '+axis);
   assert.ok(Math.abs(box.min.y)<1e-6);assert.ok(Math.abs(box.min.x+box.max.x)<1e-6);assert.ok(Math.abs(box.min.z+box.max.z)<1e-6);
   model.traverse(node=>{if(node.isMesh)for(const material of [node.material].flat())assert.equal(material.isMeshStandardMaterial,true);});
  }
  assert.equal(requests.length,8);for(const request of requests){assert.match(request.url,/^\/vendor\/owlnest\/models\/[A-Za-z]+\.glb$/);assert.equal(request.options.credentials,'same-origin');assert.equal(request.options.redirect,'error');}
  const second=await loadOwlnestFurniture({kind:'sofa',width:3,depth:1,height:1});assert.equal(requests.length,8);
  let firstMesh,secondMesh;loaded[0].traverse(n=>{if(n.isMesh)firstMesh=n});second.traverse(n=>{if(n.isMesh)secondMesh=n});assert.notEqual(firstMesh.geometry,secondMesh.geometry);assert.notEqual(firstMesh.material,secondMesh.material);
  let touched=0;secondMesh.geometry.addEventListener('dispose',()=>touched++);secondMesh.material.addEventListener('dispose',()=>touched++);disposeOwlnestFurniture(loaded[0]);assert.equal(touched,0);
  loaded.slice(1).forEach(disposeOwlnestFurniture);disposeOwlnestFurniture(second);
 }finally{globalThis.fetch=previous;}
});
test('streamed resource limit is enforced without content-length and cancels the source',async()=>{
 let cancelled=false,read=0,released=false;
 const response={ok:true,headers:{get:()=>null},body:{getReader:()=>({async read(){return ++read<=2?{done:false,value:new Uint8Array(600000)}:{done:true};},async cancel(){cancelled=true},releaseLock(){released=true}})}};
 await assert.rejects(readOwlnestResponse(response),/oversized/);assert.equal(cancelled,true);assert.equal(released,true);
});
test('provenance mismatch is not cached and a later valid asset can retry',async()=>{
 const module=await import('../home3d/owlnest-furniture.mjs?provenance-retry');
 const previous=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;const bytes=Buffer.from(buffers.get('tableCoffee'));if(calls===1)bytes[bytes.length-1]^=1;return new Response(bytes);};
 try{
  await assert.rejects(module.loadOwlnestFurniture({kind:'coffee',width:1,depth:.8,height:.4}),/provenance/);
  const model=await module.loadOwlnestFurniture({kind:'coffee',width:1,depth:.8,height:.4});assert.equal(calls,2);disposeOwlnestFurniture(model);
 }finally{globalThis.fetch=previous;}
});
test('cancelling one subscriber does not cancel another subscriber to the same template',async()=>{
 const module=await import('../home3d/owlnest-furniture.mjs?subscriber-cancel');
 const previous=globalThis.fetch;let resolve,calls=0;
 globalThis.fetch=()=>{calls++;return new Promise(done=>{resolve=done});};
 const controller=new AbortController(),dimensions={kind:'bed',width:2,depth:2,height:.8};
 try{
  const first=module.loadOwlnestFurniture({...dimensions,signal:controller.signal}),second=module.loadOwlnestFurniture(dimensions);
  controller.abort();await assert.rejects(first,{name:'AbortError'});resolve(new Response(buffers.get('bedDouble')));
  const model=await second;assert.equal(calls,1);disposeOwlnestFurniture(model);
 }finally{globalThis.fetch=previous;}
});
test('shared download has a twenty second abort deadline',async()=>{
 const module=await import('../home3d/owlnest-furniture.mjs?download-timeout');
 const previous={fetch:globalThis.fetch,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout};let expire,delay,cleared=false;
 globalThis.setTimeout=(callback,ms)=>{expire=callback;delay=ms;return 12345;};
 globalThis.clearTimeout=timer=>{assert.equal(timer,12345);cleared=true;};
 globalThis.fetch=(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Timed out','AbortError')),{once:true}));
 try{
  const promise=module.loadOwlnestFurniture({kind:'fridge',width:.7,depth:.7,height:1.8});assert.equal(delay,OWLNEST_MODEL_TIMEOUT_MS);assert.equal(delay,20000);expire();
  await assert.rejects(promise,{name:'AbortError'});assert.equal(cleared,true);
 }finally{globalThis.fetch=previous.fetch;globalThis.setTimeout=previous.setTimeout;globalThis.clearTimeout=previous.clearTimeout;}
});
