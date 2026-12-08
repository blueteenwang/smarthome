import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
const raw=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const scope=vm.createContext({THREE,HomeLayout:G});
vm.runInContext(raw.replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nglobalThis.Scene=HomeScene;',scope);
for(const [label,x,z,size,rotation] of [['small',0,0,6,0],['translated',65,-58,9,37],['large',-30,40,90,123]])test('fixed-budget shadow volume includes full '+label+' house without changing layout',()=>{
 const room={id:'synthetic',x,z,rotation,height:3,points:[{x:0,z:0},{x:size,z:0},{x:size,z:size},{x:0,z:size}]};
 const sun=new THREE.DirectionalLight(),view=Object.assign(Object.create(scope.Scene.prototype),{layout:{rooms:[room]},sunLight:sun}),before=JSON.stringify(view.layout),mapSize=sun.shadow.mapSize.toArray();
 assert.equal(view.updateSceneShadows(),true);
 for(const point of room.points)for(const y of [0,3]){const p=G.localToWorld(room,point),projected=new THREE.Vector3(p.x,y,p.z).project(sun.shadow.camera);for(const axis of ['x','y','z'])assert.ok(Math.abs(projected[axis])<=1,axis+' clipped');}
 assert.deepEqual(sun.shadow.mapSize.toArray(),mapSize);assert.equal(JSON.stringify(view.layout),before);
 if(size===6)assert.ok(sun.shadow.camera.right-sun.shadow.camera.left<15);
});
test('empty scene shadow update is inert and missing light is safe',()=>{
 const sun=new THREE.DirectionalLight(),before=sun.position.toArray(),view=Object.assign(Object.create(scope.Scene.prototype),{layout:{rooms:[]},sunLight:sun});
 assert.equal(view.updateSceneShadows(),false);assert.deepEqual(sun.position.toArray(),before);delete view.sunLight;assert.equal(view.updateSceneShadows(),false);
});
