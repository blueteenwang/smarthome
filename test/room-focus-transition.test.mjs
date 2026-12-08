import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {frameCamera} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const context=vm.createContext({THREE,HomeLayout:Layout,frameCamera,performance});vm.runInContext(source+'\nthis.Scene=HomeScene;',context);
function fixture({reduced=false}={}) {
 const room={id:'synthetic-room',x:0,z:0,rotation:0,height:2.7,points:[{x:-3,z:-4},{x:3,z:-4},{x:3,z:4},{x:-3,z:4}]};
 const camera=new THREE.PerspectiveCamera(38,1.4,.05,220);camera.position.set(18,20,24);
 const scene=Object.assign(Object.create(context.Scene.prototype),{layout:{rooms:[room],devices:[]},edit:false,presentation:true,top:false,reduced,viewportWidth:1400,viewportHeight:1000,viewFraming:'overview',camera,renderer:{setSize(){}},cb:{select(){throw Error('resize must not select');}}});
 scene.controls={target:new THREE.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld(true);}};
 return {scene,room};
}
function settle(scene){const tween=scene.tween;assert.ok(tween);scene.camera.position.copy(tween.toCamera);scene.controls.target.copy(tween.toTarget);scene.tween=null;scene.controls.update();}
function visible(scene,room){for(const p of room.points)for(const y of [0,room.height]){const n=new THREE.Vector3(p.x,y,p.z).project(scene.camera);assert.ok(Math.abs(n.x)<1&&Math.abs(n.y)<1&&n.z<1);}}
test('settled panel resize animates from current camera and coalesces a repeated final frame',()=>{
 const {scene,room}=fixture();scene.focusRoom(room.id,{select:false,immediate:true});const before=scene.camera.position.toArray();
 scene.resizeViewport({width:390,height:300},{reframe:true,smooth:true});assert.deepEqual(scene.camera.position.toArray(),before);assert.equal(scene.viewFraming,'room');
 const transition=scene.tween;scene.resizeViewport({width:390,height:300},{reframe:true,smooth:true});assert.equal(scene.tween,transition);
 settle(scene);visible(scene,room);
});
test('a geometry observer during room entry retargets the transition instead of snapping to its end',()=>{
 const {scene,room}=fixture();const before=scene.camera.position.toArray();scene.focusRoom(room.id,{select:false});
 scene.resizeViewport({width:600,height:500});assert.ok(scene.tween);assert.deepEqual(scene.camera.position.toArray(),before);settle(scene);visible(scene,room);
});
test('manual touch interrupts movement before its first change and later panel or viewport updates preserve it',()=>{
 const {scene,room}=fixture();scene.focusRoom(room.id,{select:false});scene.beginCameraInteraction();assert.equal(scene.tween,null);assert.equal(scene.viewFraming,'manual');
 const camera=scene.camera.position.toArray(),target=scene.controls.target.toArray();
 scene.resizeViewport({width:390,height:300},{reframe:true,smooth:true});scene.interacting=false;scene.resizeViewport({width:1024,height:768},{reframe:true,smooth:true});
 assert.deepEqual(scene.camera.position.toArray(),camera);assert.deepEqual(scene.controls.target.toArray(),target);assert.equal(scene.viewFraming,'manual');
});
test('reduced motion uses the final valid room frame without a tween',()=>{
 const {scene,room}=fixture({reduced:true});scene.focusRoom(room.id,{select:false});assert.equal(scene.tween,null);
 scene.resizeViewport({width:390,height:300},{reframe:true,smooth:true});assert.equal(scene.tween,null);visible(scene,room);
});
