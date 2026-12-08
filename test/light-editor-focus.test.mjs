import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {frameCamera} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const context=vm.createContext({THREE,HomeLayout:Layout,performance,frameCamera});
vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',context);
test('focusing a lamp preview changes the camera without changing selected lamp; ordinary focus still selects room',()=>{
  const selections=[],room={id:'synthetic-room',x:0,z:0,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
  const scene=Object.assign(Object.create(context.Scene.prototype),{layout:{rooms:[room]},controls:{target:new THREE.Vector3()},camera:new THREE.PerspectiveCamera(38,1,.05,220),top:true,cb:{select:value=>selections.push(value)}});
  scene.camera.position.set(0,10,10);
  context.Scene.prototype.focusRoom.call(scene,room.id,{select:false});
  assert.equal(selections.length,0);assert.ok(scene.tween);assert.equal(scene.tween.toTarget.x,0);
  context.Scene.prototype.focusRoom.call(scene,room.id);assert.equal(selections.length,1);assert.equal(selections[0].type,'room');
});
test('the actual light preview path explicitly preserves the selected device while focusing',()=>{
  const app=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
  assert.match(app,/focusRoom\?\.\(placement\.roomId,\{select:false\}\)/);
});
