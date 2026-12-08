import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectScanBuffer,fetchScanBytes,MAX_SCAN_BYTES,ScanScene} from '../home3d/scan-scene.mjs';
function glb(patch={}) {
  const data={asset:{version:'2.0'},buffers:[{byteLength:4}],meshes:[{primitives:[]}],...patch};
  const text=new TextEncoder().encode(JSON.stringify(data)),length=Math.ceil(text.length/4)*4;
  const result=new ArrayBuffer(20+length+12),view=new DataView(result),bytes=new Uint8Array(result);
  view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,result.byteLength,true);
  view.setUint32(12,length,true);view.setUint32(16,0x4e4f534a,true);bytes.fill(32,20,20+length);bytes.set(text,20);
  view.setUint32(20+length,4,true);view.setUint32(24+length,0x004e4942,true);return result;
}
const url='/api/home3d/scans/00000000-0000-4000-8000-000000000001.glb';
test('scan reader only accepts static self-contained binary models with bounded metadata',()=>{
  assert.equal(inspectScanBuffer(glb()).asset.version,'2.0');
  for(const patch of [
    {buffers:[{byteLength:4,uri:'https://example.invalid/model.bin'}]},
    {images:[{uri:'data:image/png;base64,AA=='}]},
    {materials:[{extensions:{KHR_materials_transmission:{}}}]},
    {extensionsRequired:['EXT_meshopt_compression']},
    {meshes:[]},{skins:[{}]},{animations:[{}]},
    {accessors:[{count:4000001}]},{buffers:[{byteLength:1000}]},
  ])assert.throws(()=>inspectScanBuffer(glb(patch)));
  const wrong=glb();new DataView(wrong).setUint32(8,wrong.byteLength+4,true);assert.throws(()=>inspectScanBuffer(wrong));
  assert.throws(()=>inspectScanBuffer(new ArrayBuffer(MAX_SCAN_BYTES+1)));
});
test('asset fetch is same-origin only, cannot redirect and assembles bounded chunks before validation',async()=>{
  const bytes=new Uint8Array(glb());let calls=0,options;
  const request=async(path,input)=>{calls++;assert.equal(path,url);options=input;return new Response(new ReadableStream({start(c){c.enqueue(bytes.subarray(0,21));c.enqueue(bytes.subarray(21));c.close();}}));};
  const result=await fetchScanBytes(url,{request});assert.equal(result.byteLength,bytes.byteLength);assert.equal(calls,1);
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'same-origin');
  for(const invalid of ['https://example.invalid/model.glb',url+'?token=synthetic','/api/home3d/scans/../image/test',url.replace('.glb','.gltf')])
    await assert.rejects(fetchScanBytes(invalid,{request}));
  assert.equal(calls,1);
});
test('oversized content is rejected before reading or cancelled while streaming',async()=>{
  let reads=0,cancelled=0;
  await assert.rejects(fetchScanBytes(url,{request:async()=>({ok:true,headers:new Headers({'content-length':String(MAX_SCAN_BYTES+1)}),body:{getReader(){reads++;}}})}));
  assert.equal(reads,0);
  await assert.rejects(fetchScanBytes(url,{request:async()=>({ok:true,headers:new Headers(),body:{getReader(){return {async read(){reads++;return {done:false,value:new Uint8Array(MAX_SCAN_BYTES+1)};},async cancel(){cancelled++;},releaseLock(){}};}}})}));
  assert.equal(cancelled,1);assert.equal(reads,1);
});
test('deactivation fences loading, aborts the request and cancels scheduled rendering',t=>{
  const old=globalThis.cancelAnimationFrame;t.after(()=>globalThis.cancelAnimationFrame=old);
  const cancelled=[];globalThis.cancelAnimationFrame=id=>cancelled.push(id);
  const view=Object.assign(Object.create(ScanScene.prototype),{active:true,disposed:false,epoch:7,controller:new AbortController(),frame:19,controls:{enabled:true}});
  view.setActive(false);assert.equal(view.active,false);assert.equal(view.epoch,8);assert.equal(view.controller.signal.aborted,true);assert.equal(view.controls.enabled,false);assert.deepEqual(cancelled,[19]);
});
test('dispose releases shared geometry/material/texture once and removes the renderer and observers',t=>{
  const old=globalThis.document;t.after(()=>globalThis.document=old);const counts={};
  const inc=name=>()=>counts[name]=(counts[name]||0)+1;
  globalThis.document={removeEventListener:inc('listener')};
  const texture={isTexture:true,dispose:inc('texture'),image:{close:inc('bitmap')}},material={map:texture,dispose:inc('material')},geometry={dispose:inc('geometry')};
  const scene={traverse(callback){callback({material,geometry});callback({material,geometry});}};
  const view=Object.assign(Object.create(ScanScene.prototype),{disposed:false,epoch:0,assetScenes:[scene],controls:{dispose:inc('controls')},resize:{disconnect:inc('observer')},renderer:{dispose:inc('renderer'),forceContextLoss:inc('context'),domElement:{remove:inc('canvas')}}});
  view.dispose();view.dispose();assert.equal(view.disposed,true);assert.deepEqual(counts,{observer:1,listener:1,controls:1,geometry:1,texture:1,material:1,bitmap:1,renderer:1,context:1,canvas:1});
});
