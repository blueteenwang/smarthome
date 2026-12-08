import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import {isRenderedHit} from '../home3d/render-hit.mjs';
import {openingAtWorld} from '../home3d/opening-model.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const start=source.indexOf('  pick(event) {'),end=source.indexOf('  doubleClick(e)',start);
const context=vm.createContext({isRenderedHit,openingAtWorld});vm.runInContext('globalThis.Scene=class {'+source.slice(start,end)+'}',context);
function fixture(){
 const pane=new THREE.Mesh(new THREE.BoxGeometry(2,2,.02),new THREE.MeshStandardMaterial({transparent:true,opacity:.2}));
 pane.userData={type:'room',id:'room',wall:0,roomSurface:true,openingGlass:true};
 const machine=new THREE.Mesh(new THREE.BoxGeometry(.65,.9,.68),new THREE.MeshStandardMaterial());
 machine.position.z=-1;machine.userData={type:'device',id:'switch.example_washer'};
 const world=new THREE.Group();world.add(pane,machine);world.updateMatrixWorld(true);
 const ray=new THREE.Raycaster(new THREE.Vector3(.1,.1,2),new THREE.Vector3(0,0,-1));
 return {pane,machine,s:Object.assign(new context.Scene(),{world,outline:new THREE.Group(),ray,point(){},edit:false,layout:{rooms:[{id:'room',x:0,z:0,rotation:0,height:2.7,points:[{x:-1,z:0},{x:1,z:0},{x:1,z:2},{x:-1,z:2}],openings:[{type:'window',wall:0,offset:.5,width:1.2}]}]}})};
}
test('real rays select appliance through architectural glass but retain edit and opaque hits',()=>{
 const {s,pane}=fixture();assert.equal(s.pick({}).id,'switch.example_washer');
 s.edit=true;const editHit=s.pick({});assert.equal(editHit.type,'room');assert.equal(editHit.openingIndex,0,'edit ray selects the actual glass opening without reaching the appliance');
 s.edit=false;pane.material.transparent=false;assert.equal(s.pick({}).type,'room');
 pane.material.transparent=true;pane.material.opacity=.9;assert.equal(s.pick({}).type,'room');
 pane.material.opacity=.2;delete pane.userData.openingGlass;assert.equal(s.pick({}).type,'room');
});
test('device glass and opaque opening frames do not become click-through',()=>{
 const {s,pane}=fixture();pane.userData.type='device';pane.userData.id='cover.example';assert.equal(s.pick({}).id,'cover.example');
 pane.userData.type='room';pane.material.transparent=false;pane.name='frame';assert.equal(s.pick({}).type,'room');
});
