import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {OrbitControls} from '../vendor/three/OrbitControls.js';
const require=createRequire(import.meta.url),{validateRoomScan}=require('../lib/room-scan-model');
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'capture-scene-'));
let source=fs.readFileSync(new URL('../home3d/scan-scene.mjs',import.meta.url),'utf8');
for(const [from,to] of [["'./capture-view.mjs'",'home3d/capture-view.mjs'],["'/vendor/three/GLTFLoader.js'",'vendor/three/GLTFLoader.js'],["'/vendor/three/three.module.min.js'",'vendor/three/three.module.min.js'],["'/vendor/three/OrbitControls.js'",'vendor/three/OrbitControls.js']]) source=source.replaceAll(from,JSON.stringify(pathToFileURL(path.join(root,to)).href));
fs.writeFileSync(path.join(dir,'scan-scene.mjs'),source);
const {ScanScene}=await import(pathToFileURL(path.join(dir,'scan-scene.mjs')).href);
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
function fixture({orientation=new THREE.Quaternion(),position=new THREE.Vector3(),aspect=16/9}={}) {
  const dom={style:{},addEventListener(){},removeEventListener(){},setAttribute(){},getRootNode(){return this;}};
  const camera=new THREE.PerspectiveCamera(45,aspect,.01,100),controls=new OrbitControls(camera,dom);
  const direction=new THREE.Vector3(0,0,-1).applyQuaternion(orientation),center=position.clone().addScaledVector(direction,4);
  const host={clientWidth:1600,clientHeight:900},dimensions=[];
  const view=Object.assign(Object.create(ScanScene.prototype),{THREE,camera,controls,renderer:{domElement:dom,setSize:(...args)=>dimensions.push(args)},host,
    model:{},bounds:new THREE.Box3(center.clone().addScalar(-1),center.clone().addScalar(1)),
    capture:{position:position.toArray(),quaternion:orientation.toArray(),aspect:16/9,fovY:40,near:.01,far:100,parallaxDegrees:2},
    invalidations:0,invalidate(){this.invalidations++;}});
  return {view,host,dimensions,camera,controls,position,orientation};
}
test('capture fit preserves the source camera and restricts controls to small angular parallax',()=>{
  const {view,camera}=fixture();view.fit();const controls=view.controls;
  assert.ok(camera.position.length()<1e-8);assert.ok(camera.quaternion.angleTo(new THREE.Quaternion())<1e-8);
  assert.equal(controls.enablePan,false);assert.equal(controls.enableZoom,false);
  assert.equal(controls.minDistance,controls.maxDistance);
  assert.ok(Math.abs(controls.maxAzimuthAngle-controls.minAzimuthAngle-4*Math.PI/180)<1e-8);
});
test('pitched and rolled source camera remains at the source pose with real OrbitControls',()=>{
  const orientation=new THREE.Quaternion().setFromEuler(new THREE.Euler(.4,0,.3)),position=new THREE.Vector3(1,2,3);
  const {view,camera}=fixture({orientation,position});view.fitCapture();
  assert.ok(camera.position.distanceTo(position)<1e-7,'controls must not move the original source camera');
  assert.ok(camera.quaternion.angleTo(orientation)<1e-7,'controls must not tilt the original source camera');
});
test('narrow viewport contains source image width without changing source pose or allowing zoom/pan',()=>{
  const {view,host,camera,dimensions}=fixture();view.fitCapture();const controls=view.controls;
  const position=camera.position.clone(),quaternion=camera.quaternion.clone();
  host.clientWidth=390;host.clientHeight=844;view.resizeView();
  assert.equal(camera.aspect,390/844);assert.ok(camera.fov>40);
  const sourceHorizontal=Math.tan(40*Math.PI/360)*(16/9),actualHorizontal=Math.tan(camera.fov*Math.PI/360)*camera.aspect;
  assert.ok(Math.abs(sourceHorizontal-actualHorizontal)<1e-10);
  assert.ok(camera.position.distanceTo(position)<1e-9);assert.ok(camera.quaternion.angleTo(quaternion)<1e-7);
  assert.equal(controls.enableZoom,false);assert.equal(controls.enablePan,false);assert.deepEqual(dimensions.at(-1),[390,844,false]);
});
test('ordinary scans regain the regular orbit, world up and field of view after a capture',()=>{
  const orientation=new THREE.Quaternion().setFromEuler(new THREE.Euler(.3,.1,.2));
  const {view,camera}=fixture({orientation});view.fitCapture();view.capture=null;view.fit();const controls=view.controls;
  assert.equal(camera.fov,45);assert.deepEqual(camera.up.toArray(),[0,1,0]);
  assert.equal(controls.enableZoom,true);assert.equal(controls.enablePan,true);
  const direction=camera.getWorldDirection(new THREE.Vector3()),expected=view.bounds.getCenter(new THREE.Vector3()).sub(camera.position).normalize();
  assert.ok(direction.angleTo(expected)<1e-7);assert.ok(controls.maxDistance>controls.minDistance);
});
function binaryFixture(change=()=>{}) {
  const data=Buffer.alloc(36);[-1,-1,-3,1,-1,-3,0,1,-3].forEach((value,i)=>data.writeFloatLE(value,i*4));
  const json={asset:{version:'2.0'},buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,-1,-3],max:[1,1,-3]}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{mesh:0},{camera:0,name:'HomeSense Source View'}],scenes:[{nodes:[0,1]}],scene:0,
    extras:{homesenseCapture:{version:1,kind:'single-view-depth',cameraIndex:0,sourceAspect:16/9}},cameras:[{name:'HomeSense Source View',type:'perspective',perspective:{yfov:40*Math.PI/180,aspectRatio:16/9,znear:.01,zfar:100}}]};
  change(json);const text=Buffer.from(JSON.stringify(json)),padding=Buffer.alloc(Math.ceil(text.length/4)*4,32);text.copy(padding);
  const buffer=Buffer.alloc(28+padding.length+data.length);buffer.writeUInt32LE(0x46546c67,0);buffer.writeUInt32LE(2,4);buffer.writeUInt32LE(buffer.length,8);buffer.writeUInt32LE(padding.length,12);buffer.writeUInt32LE(0x4e4f534a,16);padding.copy(buffer,20);buffer.writeUInt32LE(data.length,20+padding.length);buffer.writeUInt32LE(0x004e4942,24+padding.length);data.copy(buffer,28+padding.length);return buffer;
}
test('full backend validator admits only bounded camera profiles and keeps original ordinary mesh support',()=>{
  assert.equal(validateRoomScan(binaryFixture()).triangles,1);
  const ordinary=binaryFixture(g=>{delete g.extras;delete g.cameras;g.nodes=[{mesh:0}];g.scenes=[{nodes:[0]}];});assert.equal(validateRoomScan(ordinary).triangles,1);
  for(const change of [g=>delete g.extras,g=>g.extras.homesenseCapture.version=2,g=>g.cameras.push(structuredClone(g.cameras[0])),g=>g.nodes[1].camera=1,g=>g.nodes[1].mesh=0,g=>g.scenes[0].nodes=[0],g=>g.buffers[0].uri='https://example.invalid/model.bin',g=>g.nodes[1].matrix=Array(16).fill(0)]) assert.throws(()=>validateRoomScan(binaryFixture(change)));
});
test('claimed capture with invalid metadata rejects before replacing the previous displayed scan',async t=>{
  const oldFetch=globalThis.fetch;t.after(()=>globalThis.fetch=oldFetch);
  const bytes=binaryFixture(g=>g.extras.homesenseCapture.version=2);
  globalThis.fetch=async()=>new Response(bytes,{headers:{'content-length':String(bytes.length)}});
  const scene=new THREE.Scene(),old=new THREE.Group();scene.add(old);
  const view=Object.assign(Object.create(ScanScene.prototype),{THREE,active:false,disposed:false,epoch:0,assetScenes:[old],model:old,scene,renderer:{},initialize:async()=>{}});
  await assert.rejects(view.load('/api/home3d/scans/00000000-0000-4000-8000-000000000001.glb'),/拍摄视角无效/);
  assert.equal(view.model,old);assert.equal(old.parent,scene);assert.deepEqual(view.assetScenes,[old]);
});
test('validly encoded source camera facing away from mesh rejects before replacing current model',async t=>{
  const oldFetch=globalThis.fetch;t.after(()=>globalThis.fetch=oldFetch);
  const bytes=binaryFixture(g=>g.nodes[1].rotation=[0,1,0,0]);
  assert.equal(validateRoomScan(bytes).triangles,1);
  globalThis.fetch=async()=>new Response(bytes,{headers:{'content-length':String(bytes.length)}});
  const {view}=fixture(),scene=new THREE.Scene(),old=new THREE.Group();scene.add(old);
  Object.assign(view,{active:false,disposed:false,epoch:0,assetScenes:[old],model:old,scene,initialize:async()=>{}});
  await assert.rejects(view.load('/api/home3d/scans/00000000-0000-4000-8000-000000000001.glb'),/拍摄视角与几何范围不匹配/);
  assert.equal(view.model,old);assert.equal(old.parent,scene);assert.deepEqual(view.assetScenes,[old]);
});
