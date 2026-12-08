import {windowOpeningMetrics} from '../home3d/window-opening-metrics.mjs';
import {wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {OwlnestScene,cutawayWallHeight,openingCutawayHeight} from '../home3d/owlnest-scene.mjs';
globalThis.HomeLayout=Layout;
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const context=vm.createContext({windowOpeningMetrics,THREE,HomeLayout:Layout,wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps,cutawayWallHeight,openingCutawayHeight,performance});
vm.runInContext(source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nglobalThis.Scene=HomeScene;',context);
const room=()=>({id:'synthetic-navigation-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#445566',points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],openings:[{type:'window',wall:0,offset:.5,width:1.2},{type:'door',wall:1,offset:.5,width:.9}]});
function fixture(){
 const r=room(),scene=Object.assign(Object.create(context.Scene.prototype),{layout:{rooms:[r]},camera:new THREE.PerspectiveCamera(38,1,.05,220),controls:{target:new THREE.Vector3(),minDistance:3},renderer:{},edit:false,top:false,presentation:false,cutaway:true,compatibleClips:[]});
 scene.camera.position.set(8,8,8);return {scene,room:r};
}
test('finishing navigation keeps existing geometry and asynchronous model generation mounted',()=>{
 const listener=source.match(/this\.controls\.addEventListener\("end", \(\) => \{([\s\S]*?)\n    \}\);/);assert.ok(listener);
 const f=fixture(),held={},epoch=4;let rebuilt=0;
 f.scene.world=held;f.scene.openScene={epoch};f.scene.setLayout=()=>rebuilt++;
 const run=vm.runInContext('(function(){'+listener[1]+'})',context);run.call(f.scene);
 assert.equal(rebuilt,0);assert.equal(f.scene.world,held);assert.equal(f.scene.openScene.epoch,epoch);assert.equal(f.scene.interacting,false);
});
test('close low-angle browsing remains above geometry without moving target, layout or selection',()=>{
 for(const aspect of [390/844,1440/900])for(const height of [2.1,2.7,4.3])for(const y of [0,.7]){
  const f=fixture();f.room.height=height;f.scene.camera.aspect=aspect;f.scene.controls.target.set(11,y,-7);f.scene.camera.position.copy(f.scene.controls.target).add(new THREE.Vector3(.1,.1,2.9));
  f.scene.selected={type:'room',id:f.room.id};const before=JSON.stringify(f.scene.layout),target=f.scene.controls.target.clone(),selected=f.scene.selected;
  assert.equal(f.scene.constrainBrowseCamera(),true);
  assert.ok(f.scene.camera.position.y>=height+.3-1e-8);assert.ok(f.scene.camera.position.distanceTo(target)>=f.scene.controls.minDistance-1e-8);
  assert.deepEqual(f.scene.controls.target.toArray(),target.toArray());assert.equal(JSON.stringify(f.scene.layout),before);assert.equal(f.scene.selected,selected);
  assert.equal(f.scene.constrainBrowseCamera(),false,'settled navigation has no further camera drift');
 }
});
test('fit/focus tweens, top view and edit view retain their own camera framing',()=>{
 for(const mode of ['top','edit','tween']){
  const f=fixture();f.scene.camera.position.set(0,.2,2);f.scene[mode]=mode==='tween'?{}:true;const before=f.scene.camera.position.clone();
  assert.equal(f.scene.constrainBrowseCamera(),false);assert.deepEqual(f.scene.camera.position.toArray(),before.toArray());
 }
});
test('camera-facing cutaway heights remain continuous through the side boundary',()=>{
 const f=fixture();f.scene.controls.target.set(0,0,0);
 f.scene.camera.position.set(10,8,-.01);const a=cutawayWallHeight(f.scene,f.room,0);
 f.scene.camera.position.set(10,8,.01);const b=cutawayWallHeight(f.scene,f.room,0);
 assert.ok(Math.abs(a-b)<.02);assert.ok(a>.32&&a<1.75);assert.ok(b>.32&&b<1.75);
 f.scene.presentation=true;assert.equal(cutawayWallHeight(f.scene,f.room,0),.55);
 f.scene.edit=true;assert.equal(cutawayWallHeight(f.scene,f.room,0),.18);
});
test('upstream wall, opening and door clipping update in place without disposing surfaces or advancing model epoch',()=>{
 globalThis.HomeLayout=Layout;
 const f=fixture(),view=f.scene;view.world=new THREE.Group();const disposed=[];
 const adapter=new OwlnestScene(view,object=>disposed.push(object));const prepared=adapter.prepare({rooms:[f.room],devices:[],hiddenDevices:[],plan:null});assert.ok(prepared);
 const group=new THREE.Group();view.world.add(group);prepared.attach(new Map([[f.room.id,group]]));
 const epoch=adapter.epoch,nodes=[...group.children],planes=adapter.clips.map(r=>r.plane),before=planes.map(p=>p.constant);
 view.camera.position.set(-8,8,-8);assert.equal(adapter.updateCutaway(.03),true);
 const after=planes.map(p=>p.constant);assert.ok(after.some((v,i)=>Math.abs(v-before[i])>1e-6));
 const byWall=new Map();for(const {room,wall,plane,openingHeight}of adapter.clips){if(openingHeight!==undefined)continue;const key=room.id+'::'+wall;if(byWall.has(key))assert.ok(Math.abs(plane.constant-byWall.get(key))<1e-8);else byWall.set(key,plane.constant);}
 assert.deepEqual(group.children,nodes);assert.equal(adapter.epoch,epoch);assert.deepEqual(disposed,[]);assert.ok(adapter.clips.every((r,i)=>r.plane===planes[i]));
 view.reduced=true;adapter.updateCutaway(.01);for(const {plane,sharedSources,room,wall,openingHeight}of adapter.clips){const expected=openingHeight!==undefined?openingCutawayHeight(view,room,wall,openingHeight):Math.min(...sharedSources.map(({room,wall})=>cutawayWallHeight(view,room,wall)));assert.ok(Math.abs(plane.constant-expected-.11)<1e-8);}
});
test('compatibility renderer retains full wall and window geometry with shared mutable clipping planes',()=>{
 globalThis.HomeLayout=Layout;const f=fixture(),group=new THREE.Group();
 f.scene.wall(group,f.room,0,.32);assert.ok(group.children.length>=3);
 const record=f.scene.compatibleClips[0],before=[...group.children];
 for(const child of group.children){assert.equal(child.material.clippingPlanes[0],record.plane);assert.equal(child.material.clipShadows,true);}
 const box=new THREE.Box3().setFromObject(group);assert.ok(box.max.y>2.7,'wall geometry is retained above the current view cut');
 f.scene.camera.position.set(0,8,8);f.scene.reduced=true;f.scene.updateCutaway(.05);
 assert.deepEqual(group.children,before);assert.ok(Math.abs(record.plane.constant-cutawayWallHeight(f.scene,f.room,0)-.1)<1e-8);assert.equal(f.scene.renderer.localClippingEnabled,true);
});

test('shared wall faces retain one continuous cut while operating doors follow their own bounded plane',()=>{
 const f=fixture(),other={...room(),id:'synthetic-neighbor',x:4};f.scene.world=new THREE.Group();
 const adapter=new OwlnestScene(f.scene,()=>{}),prepared=adapter.prepare({rooms:[f.room,other],devices:[],hiddenDevices:[],plan:null});assert.ok(prepared);
 const nodes=new Map([f.room,other].map(r=>{const group=new THREE.Group();group.position.x=r.x;f.scene.world.add(group);return [r.id,group]}));prepared.attach(nodes);
 for(const x of [-8,8]){f.scene.camera.position.set(x,8,8);f.scene.reduced=true;adapter.updateCutaway(.1);const walls=new Map();for(const entry of adapter.clips){if(entry.openingHeight!==undefined){assert.ok(Math.abs(entry.plane.constant-openingCutawayHeight(f.scene,entry.room,entry.wall,entry.openingHeight)-.11)<1e-8);continue;}if(!walls.has(entry.wallId))walls.set(entry.wallId,[]);walls.get(entry.wallId).push(entry);}const shared=[...walls.values()].filter(entries=>new Set(entries.map(e=>e.room.id)).size>1);assert.ok(shared.length);for(const entries of shared)for(const entry of entries)assert.ok(Math.abs(entry.plane.constant-entries[0].plane.constant)<1e-8);}
});
