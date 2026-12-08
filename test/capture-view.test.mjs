import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {captureMetadata,readCaptureView,containCaptureFovY} from '../home3d/capture-view.mjs';
function fixture() {
  const aspect=16/9,fov=60,near=.01,far=100;
  const camera=new THREE.PerspectiveCamera(fov,aspect,near,far);camera.name='HomeSense Source View';
  const scene=new THREE.Scene(),parent=new THREE.Group();scene.add(parent);parent.add(camera);scene.updateMatrixWorld(true);
  return {camera,parent,scene,gltf:{cameras:[camera],parser:{json:{extras:{homesenseCapture:{version:1,kind:'single-view-depth',cameraIndex:0,sourceAspect:aspect}},cameras:[{name:camera.name,type:'perspective',perspective:{yfov:fov*Math.PI/180,aspectRatio:aspect,znear:near,zfar:far}}]}}}};
}
test('capture contract requires explicit versioned source camera and a finite matching projection',()=>{
  const {gltf}=fixture(),json=gltf.parser.json;
  assert.equal(captureMetadata(json).kind,'single-view-depth');
  assert.equal(captureMetadata({}),null);
  for(const patch of [{version:2},{kind:'full-room'},{cameraIndex:-1},{cameraIndex:32},{sourceAspect:NaN},{sourceAspect:20}]) {
    const changed=structuredClone(json);Object.assign(changed.extras.homesenseCapture,patch);assert.equal(captureMetadata(changed),null);
  }
  for(const [key,value] of [['yfov',NaN],['znear',0],['zfar',Infinity],['aspectRatio',1]]) {
    const changed=structuredClone(json);changed.cameras[0].perspective[key]=value;assert.equal(captureMetadata(changed),null);
  }
  const changed=structuredClone(json);changed.cameras[0].name='Unrelated camera';assert.equal(captureMetadata(changed),null);
});
test('source view returns world pose and does not modify the source scene or camera',()=>{
  const {gltf,parent,scene,camera}=fixture();parent.position.set(1,2,3);parent.rotation.y=.4;camera.position.set(.1,.2,.3);scene.updateMatrixWorld(true);
  const expectedPosition=camera.getWorldPosition(new THREE.Vector3()),expectedQuaternion=camera.getWorldQuaternion(new THREE.Quaternion());
  const position=camera.position.clone(),rotation=camera.quaternion.clone(),matrix=camera.matrixWorld.clone();
  const view=readCaptureView(gltf);
  assert.equal(view.camera,camera);assert.ok(expectedPosition.distanceTo(new THREE.Vector3(...view.position))<1e-9);
  assert.ok(expectedQuaternion.angleTo(new THREE.Quaternion(...view.quaternion))<1e-7);
  assert.deepEqual(camera.position,position);assert.deepEqual(camera.quaternion.toArray(),rotation.toArray());assert.deepEqual(camera.matrixWorld,matrix);
  assert.equal(view.parallaxDegrees,2);assert.equal(view.allowPan,false);
});
test('invalid loaded camera, bounds, singular or sheared pose cannot select capture view',()=>{
  for(const change of [f=>f.camera.isPerspectiveCamera=false,f=>f.camera.near=NaN,f=>f.camera.aspect=1,f=>f.camera.aspect=Infinity,f=>f.camera.zoom=2,
    f=>f.camera.matrixWorld.elements[12]=Infinity,f=>f.camera.matrixWorld.elements[0]=0,
    f=>f.camera.matrixWorld.elements[4]=.4,f=>f.camera.matrixWorld.elements[12]=10001]) {
    const f=fixture();change(f);assert.equal(readCaptureView(f.gltf),null);
  }
  const {gltf}=fixture();assert.equal(readCaptureView(gltf,{maxDimension:-1}),null);
});
test('portrait viewport expands vertical FOV to contain the full source image width',()=>{
  const source=60,sourceAspect=16/9,portrait=390/844;
  const contained=containCaptureFovY(source,sourceAspect,portrait);
  assert.ok(contained>source);
  const sourceHorizontalTangent=Math.tan(source*Math.PI/360)*sourceAspect;
  const actualHorizontalTangent=Math.tan(contained*Math.PI/360)*portrait;
  assert.ok(Math.abs(actualHorizontalTangent-sourceHorizontalTangent)<1e-12);
  assert.equal(containCaptureFovY(source,sourceAspect,2),source);
  for(const args of [[NaN,1,1],[180,1,1],[60,0,1],[60,1,Infinity]]) assert.equal(containCaptureFovY(...args),null);
});

test('real GLTFLoader name sanitization preserves a valid source capture camera',async()=>{
  const {GLTFLoader}=await import('../vendor/three/GLTFLoader.js');
  const {gltf}=fixture(),json=structuredClone(gltf.parser.json);
  const binary=new Uint8Array(36),data=new DataView(binary.buffer);
  [-1,-1,-3,1,-1,-3,0,1,-3].forEach((value,index)=>data.setFloat32(index*4,value,true));
  Object.assign(json,{asset:{version:'2.0'},buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,-1,-3],max:[1,1,-3]}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{mesh:0},{camera:0,name:'HomeSense Source View'}],scenes:[{nodes:[0,1]}],scene:0});
  const text=new TextEncoder().encode(JSON.stringify(json)),length=Math.ceil(text.length/4)*4;
  const buffer=new ArrayBuffer(20+length+8+36),view=new DataView(buffer),bytes=new Uint8Array(buffer);
  view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,buffer.byteLength,true);
  view.setUint32(12,length,true);view.setUint32(16,0x4e4f534a,true);bytes.fill(32,20,20+length);bytes.set(text,20);
  view.setUint32(20+length,36,true);view.setUint32(24+length,0x004e4942,true);bytes.set(binary,28+length);
  const parsed=await new GLTFLoader().parseAsync(buffer,'');parsed.scene.updateMatrixWorld(true);
  assert.notEqual(parsed.cameras[0].name,'HomeSense Source View');
  const capture=readCaptureView(parsed);assert.ok(capture);assert.deepEqual(capture.position,[0,0,0]);
  assert.equal(capture.camera,parsed.cameras[0]);assert.ok(Math.abs(capture.fovY-60)<1e-6);
});
