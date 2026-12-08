import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
const source=fs.readFileSync(new URL('../home3d/objects.mjs',import.meta.url),'utf8');
const scope=vm.createContext({THREE});vm.runInContext(source.slice(source.indexOf('export function createCameraVisual'),source.indexOf('export function tickDeviceVisual')).replace('export function','function')+'\nthis.create=createCameraVisual;',scope);
function dimensions(root){root.updateMatrixWorld(true);const b=new THREE.Box3().setFromObject(root);return {width:b.max.x-b.min.x,depth:b.max.z-b.min.z,bottom:b.min.y,top:b.max.y};}
test('C6 default uses real 100mm rounded housing, center anchor and a forward layered glass lens',()=>{
 const r=scope.create(),d=dimensions(r);assert.ok(Math.abs(d.width-.1)<1e-6);assert.ok(Math.abs(d.depth-.1)<1e-6);assert.ok(Math.abs(d.top-.04825)<1e-6);assert.ok(Math.abs(d.bottom+.04825)<1e-6);assert.ok(r.getObjectByName('optical_glass').position.z>0);assert.ok(r.getObjectByName('c6_shell').geometry.type==='SphereGeometry');assert.equal(r.getObjectByName('optical_glass').material.roughness,.1);
});
test('all camera variants remain bounded, physically lit and independent from synthetic entity state',()=>{
 for(const style of ['standard','bullet','dome','compact']){const input={style,color:'#abcdef'},before=JSON.stringify(input),r=scope.create(input),d=dimensions(r);let meshes=0,lights=0;const mats=new Set();r.traverse(n=>{if(n.isMesh){meshes++;mats.add(n.material);assert.equal(n.castShadow,true);}if(n.isLight)lights++;});assert.equal(lights,0);assert.ok(meshes<40);assert.ok(d.width>.06&&d.width<.2);assert.ok(d.depth>.025&&d.depth<.2);assert.ok(d.top-d.bottom<.2);assert.equal(JSON.stringify(input),before);assert.ok([...mats].every(m=>m.emissiveIntensity===1&&m.emissive.getHex()===0));assert.ok([...mats].some(m=>m.color.getHexString()==='abcdef'));assert.notEqual(r.getObjectByName('optical_glass').material.color.getHexString(),'abcdef');}
});
test('camera instances own their materials and dispose without affecting another style',()=>{const a=scope.create(),b=scope.create();const ma=a.getObjectByName('optical_glass').material,mb=b.getObjectByName('optical_glass').material;assert.notEqual(ma,mb);ma.dispose();assert.equal(mb.color.getHexString(),'09212b');});
test('C6 black tilt face remains in front of white housing away from the lens',()=>{const r=scope.create();r.updateMatrixWorld(true);for(const [x,y] of [[.022,.025],[-.022,.025],[.025,-.005]]){const ray=new THREE.Raycaster(new THREE.Vector3(x,y,1),new THREE.Vector3(0,0,-1)),hits=ray.intersectObject(r,true);assert.equal(hits[0]?.object.name,'tilt_face');}});

test('dome cover stays beneath the white mounting plate with no upper black hemisphere',()=>{const r=scope.create({style:'dome'}),d=dimensions(r),cover=r.getObjectByName('dome_cover');assert.ok(Math.abs(d.top-.048)<1e-6);assert.ok(Math.abs(d.bottom+.03014)<1e-6);cover.geometry.computeBoundingBox();assert.ok(cover.geometry.boundingBox.max.y<1e-6);});
