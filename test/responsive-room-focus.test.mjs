import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {frameCamera} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const context=vm.createContext({THREE,HomeLayout:Layout,frameCamera,performance});vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',context);const Scene=context.Scene;
const polygon=(width,depth)=>[{x:-width/2,z:-depth/2},{x:width/2,z:-depth/2},{x:width/2,z:depth/2},{x:-width/2,z:depth/2}];
function fixture({width=1440,height=900,roomWidth=5,depth=4,rotation=0,top=false,presentation=true}={}){
 const room={id:'synthetic-focus-room',x:11,z:-8,rotation,height:2.7,points:polygon(roomWidth,depth)},other={id:'synthetic-other-room',x:44,z:20,rotation:0,height:2.7,points:polygon(10,8)};
 const layout={rooms:[room,other],devices:[{entityId:'light.synthetic_focus',roomId:room.id,x:0,z:0,y:2}]},camera=new THREE.PerspectiveCamera(38,width/height,.05,220);camera.position.set(18,20,24);
 const selections=[],sizes=[],scene=Object.assign(Object.create(Scene.prototype),{layout,catalog:{devices:[]},edit:false,presentation,top,cutaway:true,focusedRoomId:null,viewFraming:'overview',host:{clientWidth:width,clientHeight:height},viewportWidth:width,viewportHeight:height,camera,
  renderer:{setSize:(...args)=>sizes.push(args),domElement:{setAttribute(){}}},cb:{select:value=>selections.push(value)}});
 scene.controls={target:new THREE.Vector3(),minDistance:3,mouseButtons:{},touches:{},update(){camera.lookAt(this.target);camera.updateMatrixWorld(true);}};
 scene.setLayout=(next,catalog)=>{scene.layout=next;scene.catalog=catalog;};
 return {scene,layout,room,other,selections,sizes};
}
function settle(scene){if(scene.tween){scene.camera.position.copy(scene.tween.toCamera);scene.controls.target.copy(scene.tween.toTarget);scene.tween=null;scene.controls.update();}}
function assertRoomInside(scene,room){
 for(const point of room.points)for(const y of [0,room.height]){
  const world=Layout.localToWorld(room,point),projected=new THREE.Vector3(world.x,y,world.z).project(scene.camera);
  assert.ok(Math.abs(projected.x)<=1.00001&&Math.abs(projected.y)<=1.00001&&projected.z<1,'room corner must remain in camera frustum');
 }
}
test('desktop-to-phone resize frames the selected room instead of the whole layout, with no selection or layout write',()=>{
 const f=fixture(),before=JSON.stringify(f.layout);f.scene.fit();const wholeDistance=f.scene.camera.position.distanceTo(f.scene.controls.target);
 assert.equal(f.scene.focusRoom(f.room.id,{select:false}),true);settle(f.scene);assertRoomInside(f.scene,f.room);
 f.scene.resizeViewport({width:390,height:844});assertRoomInside(f.scene,f.room);
 assert.equal(f.scene.focusedRoomId,f.room.id);assert.equal(f.scene.viewFraming,'room');assert.equal(f.selections.length,0);assert.equal(JSON.stringify(f.layout),before);
 const focusedDistance=f.scene.camera.position.distanceTo(f.scene.controls.target);f.scene.fit();
 assert.ok(focusedDistance<f.scene.camera.position.distanceTo(f.scene.controls.target)*.7);assert.ok(wholeDistance>0);
});
test('room framing fits rotated, concave, tall and differently sized rooms across phone and desktop aspects',()=>{
 for(const [roomWidth,depth] of [[1.2,1.5],[5,4],[15,9]])for(const rotation of [0,37,90])for(const [width,height] of [[390,844],[1440,900]])for(const top of [false,true]){
  const f=fixture({width,height,roomWidth,depth,rotation,top});assert.equal(f.scene.focusRoom(f.room.id,{select:false,immediate:true}),true);assertRoomInside(f.scene,f.room);
 }
 const f=fixture({width:390,height:844,rotation:41});f.room.height=4.3;f.room.points=[{x:0,z:0},{x:8,z:0},{x:8,z:2},{x:2,z:2},{x:2,z:6},{x:0,z:6}];f.scene.focusRoom(f.room.id,{select:false,immediate:true});assertRoomInside(f.scene,f.room);
});
test('small resize preserves the current view, cumulative large resize still reframes the same room',()=>{
 const f=fixture();f.scene.focusRoom(f.room.id,{select:false,immediate:true});const initial=f.scene.camera.position.clone();
 f.scene.resizeViewport({width:1320,height:900});assert.deepEqual(f.scene.camera.position.toArray(),initial.toArray());
 f.scene.resizeViewport({width:1200,height:900});assert.deepEqual(f.scene.camera.position.toArray(),initial.toArray());
 f.scene.resizeViewport({width:1100,height:900});assert.notDeepEqual(f.scene.camera.position.toArray(),initial.toArray());assertRoomInside(f.scene,f.room);assert.equal(f.scene.focusedRoomId,f.room.id);
});
test('manual orbit and existing device focus are not replaced by resize auto-fit',()=>{
 const f=fixture();f.scene.focusRoom(f.room.id,{select:false,immediate:true});f.scene.viewFraming='manual';
 f.scene.camera.position.add(new THREE.Vector3(3,1,-2));const manualCamera=f.scene.camera.position.clone(),manualTarget=f.scene.controls.target.clone();
 f.scene.resizeViewport({width:390,height:844});assert.deepEqual(f.scene.camera.position.toArray(),manualCamera.toArray());assert.deepEqual(f.scene.controls.target.toArray(),manualTarget.toArray());
 f.scene.host.clientWidth=390;f.scene.host.clientHeight=844;assert.equal(f.scene.focusDevice('light.synthetic_focus'),true);settle(f.scene);const deviceCamera=f.scene.camera.position.clone(),deviceTarget=f.scene.controls.target.clone();
 f.scene.resizeViewport({width:1440,height:900});assert.equal(f.scene.viewFraming,'device');assert.deepEqual(f.scene.camera.position.toArray(),deviceCamera.toArray());assert.deepEqual(f.scene.controls.target.toArray(),deviceTarget.toArray());
});
test('explicit overview clears room focus, while viewport view-mode switches keep the current room',()=>{
 const f=fixture({width:390,height:844});f.scene.focusRoom(f.room.id,{select:false,immediate:true});
 f.scene.setPresentation(false);assert.equal(f.scene.focusedRoomId,f.room.id);assertRoomInside(f.scene,f.room);
 f.scene.setTop(true);assert.equal(f.scene.focusedRoomId,f.room.id);assertRoomInside(f.scene,f.room);
 f.scene.setPresentation(true);assert.equal(f.scene.focusedRoomId,f.room.id);assertRoomInside(f.scene,f.room);
 f.scene.fit();assert.equal(f.scene.focusedRoomId,null);assert.equal(f.scene.viewFraming,'overview');
});
test('resize never selects or executes, rejects invalid sizes and safely loses a removed room focus',()=>{
 const f=fixture();f.scene.focusRoom(f.room.id);assert.equal(f.selections.length,1);settle(f.scene);const previous=f.scene.camera.position.clone();
 for(const rect of [{width:0,height:100},{width:NaN,height:100},{width:Infinity,height:100},{width:100,height:-1}])assert.equal(f.scene.resizeViewport(rect),false);
 assert.deepEqual(f.scene.camera.position.toArray(),previous.toArray());f.scene.resizeViewport({width:390,height:844});assert.equal(f.selections.length,1);
 f.scene.layout={...f.layout,rooms:[f.other]};f.scene.resizeViewport({width:900,height:800});assert.equal(f.scene.focusedRoomId,null);assert.equal(f.scene.viewFraming,'overview');assert.equal(f.selections.length,1);
});
test('settled immersive resize explicitly reframes overview and room even below the browser-resize threshold',()=>{
 for(const mode of ['overview','room']){
  const f=fixture({width:390,height:700});
  if(mode==='room')f.scene.focusRoom(f.room.id,{select:false,immediate:true});else f.scene.fit();
  const initial=f.scene.camera.position.clone();
  f.scene.resizeViewport({width:390,height:620});assert.deepEqual(f.scene.camera.position.toArray(),initial.toArray());
  f.scene.resizeViewport({width:390,height:620},{reframe:true});
  assert.notDeepEqual(f.scene.camera.position.toArray(),initial.toArray());assert.equal(f.scene.viewFraming,mode);
  if(mode==='room')assertRoomInside(f.scene,f.room);else for(const room of f.layout.rooms)assertRoomInside(f.scene,room);
  assert.equal(f.selections.length,0);
 }
});
test('settled immersive resize preserves intentional manual, device and position views',()=>{
 for(const mode of ['manual','device','position']){
  const f=fixture({width:390,height:700});f.scene.fit();f.scene.viewFraming=mode;
  f.scene.camera.position.add(new THREE.Vector3(2,1,3));const camera=f.scene.camera.position.toArray(),target=f.scene.controls.target.toArray();
  f.scene.resizeViewport({width:390,height:620},{reframe:true});
  assert.deepEqual(f.scene.camera.position.toArray(),camera);assert.deepEqual(f.scene.controls.target.toArray(),target);assert.equal(f.scene.viewFraming,mode);
 }
});
