import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {frameCamera} from '../home3d/display-policy.mjs';
function load(file,name,extra={}) {
 const text=fs.readFileSync(new URL('../home3d/'+file,import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class '+name,'class '+name);
 const realm=vm.createContext({THREE,HomeLayout:Layout,frameCamera,performance,...extra});vm.runInContext(text+'\nthis.Scene='+name,realm);return realm.Scene;
}
const Home=load('scene.mjs','HomeScene');
function homeFixture(){
 const room={id:'synthetic-study',x:0,z:0,rotation:0,height:2.7,points:[{x:-2,z:-3},{x:2,z:-3},{x:2,z:3},{x:-2,z:3}]},calls=[];
 const scene=Object.assign(Object.create(Home.prototype),{layout:{rooms:[room],devices:[]},active:true,edit:false,cb:{enterRoom:id=>calls.push(['room',id]),positionFocus:()=>calls.push(['position']),select:value=>calls.push(['select',value?.type]),control:()=>calls.push(['control'])},point:()=>({x:1,z:1})});
 return {scene,room,calls};
}
const event={pointerId:1,button:0,clientX:50,clientY:50,isPrimary:true};
function tap(scene,{hit,age=0,moved=false,roomId=hit?.type==='room'?hit.id:null}={}){
 scene.pick=()=>hit;scene.pointer={id:1,x:50,y:50,at:performance.now()-age,roomId,moved};scene.up(event);
}
test('normal floor selection and desktop double click share room framing, never exact-position focus',()=>{
 const {scene,calls,room}=homeFixture();
 tap(scene,{hit:{type:'room',id:room.id,roomFloor:true}});
 assert.deepEqual(calls,[['room',room.id]]);
 scene.lastPositionPickAt=-Infinity;scene.doubleClick(event);
 assert.deepEqual(calls,[['room',room.id],['room',room.id]]);
});
test('wall selection stays a room selection; repeated furniture selection frames the containing room',()=>{
 const {scene,calls,room}=homeFixture();tap(scene,{hit:{type:'room',id:room.id,roomFloor:false,wall:1}});
 assert.deepEqual(calls,[['select','room']]);calls.length=0;
 const hit={type:'furniture',id:'synthetic-chair'};tap(scene,{hit});tap(scene,{hit});
 assert.deepEqual(calls,[['select','furniture'],['room',room.id]]);
 assert.ok(!calls.some(([kind])=>kind==='position'||kind==='control'));
});
test('door and opaque wall faces select their existing room without starting automatic navigation',()=>{
 for(const walkPortal of [false,true]){
  const {scene,calls,room}=homeFixture();
  tap(scene,{hit:{type:'room',id:room.id,roomFloor:false,wall:0,walkPortal}});
  assert.deepEqual(calls,[['select','room']]);
 }
});
test('drag, stale release and room mismatch cannot start automatic framing',()=>{
 for(const change of [{moved:true},{age:700},{roomId:'synthetic-other'}]){
  const {scene,room,calls}=homeFixture();tap(scene,{hit:{type:'room',id:room.id,roomFloor:true},...change});assert.equal(calls.length,0);
 }
});
test('explicit destination mode retains exact-position focus and never routes through room entry',()=>{
 const {scene,calls,room}=homeFixture();scene.positionPicking=true;
 tap(scene,{hit:{type:'device',id:'light.synthetic'},roomId:room.id});
 assert.deepEqual(calls,[['position']]);assert.equal(scene.positionPicking,false);
});
test('room entry without app callback still uses whole-room fitting, while manual resize remains stable',()=>{
 const {scene,room}=homeFixture();scene.cb={select(){}};scene.camera=new THREE.PerspectiveCamera(38,390/300,.05,220);scene.camera.position.set(15,18,22);
 scene.controls={target:new THREE.Vector3(),update(){scene.camera.lookAt(this.target);scene.camera.updateMatrixWorld(true);}};scene.viewportWidth=390;scene.viewportHeight=300;scene.renderer={setSize(){}};scene.presentation=true;
 assert.equal(scene.navigateRoom(room.id),true);assert.equal(scene.viewFraming,'room');
 scene.camera.position.copy(scene.tween.toCamera);scene.controls.target.copy(scene.tween.toTarget);scene.tween=null;scene.controls.update();
 for(const p of room.points)for(const y of [0,room.height]){const v=new THREE.Vector3(p.x,y,p.z).project(scene.camera);assert.ok(Math.abs(v.x)<1&&Math.abs(v.y)<1);}
 scene.beginCameraInteraction();scene.camera.position.x+=2;const before=scene.camera.position.toArray();scene.resizeViewport({width:834,height:680},{reframe:true});assert.deepEqual(scene.camera.position.toArray(),before);assert.equal(scene.viewFraming,'manual');
});
test('flat fallback uses room entry for normal floor and double click, explicit picking stays positional',()=>{
 const listeners=new Map(),canvas={setAttribute(){},getContext:()=>({}),addEventListener:(name,cb)=>listeners.set(name,cb),setPointerCapture(){}};
 const Flat=load('flat-scene.mjs','FlatScene',{document:{createElement:()=>canvas},ResizeObserver:class{observe(){}},DEFAULT_MAX_AGE_MS:60000});
 const calls=[],s=new Flat({append(){},clientWidth:390,clientHeight:600},{enterRoom:id=>calls.push(['room',id]),positionFocus:()=>calls.push(['position']),select:()=>calls.push(['select'])});
 s.layout={rooms:[{id:'synthetic-study',x:0,z:0,rotation:0,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]}]};s.point=()=>({x:1,z:1});s.pick=()=>({type:'room',id:'synthetic-study'});
 const tap=()=>{s.start={id:1,button:0,moved:false,at:performance.now(),roomId:'synthetic-study',client:{x:50,y:50}};listeners.get('pointerup')(event);};
 tap();listeners.get('dblclick')(event);assert.deepEqual(calls,[['room','synthetic-study'],['room','synthetic-study']]);
 s.lastPositionPickAt=-Infinity;s.positionPicking=true;tap();assert.deepEqual(calls.at(-1),['position']);
});
