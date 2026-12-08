import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
function load(file,name,extras={}){
  const source=fs.readFileSync(new URL('../home3d/'+file,import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class '+name,'class '+name);
  const context=vm.createContext({THREE,HomeLayout:Layout,performance,...extras});
  vm.runInContext(source+'\nglobalThis.Scene='+name,context);return context.Scene;
}
const Home=load('scene.mjs','HomeScene'),Flat=load('flat-scene.mjs','FlatScene');
function fixture(Scene){
  const room={id:'room',x:8,z:-3,rotation:35,height:2.7,points:[{x:0,z:0},{x:5,z:0},{x:5,z:4},{x:0,z:4}]};
  const s=Object.assign(Object.create(Scene.prototype),{layout:{rooms:[room]},cb:{},draw(){},updateCameraAtmosphere(){}});
  s.camera=new THREE.PerspectiveCamera(38,1.5,.05,220);s.camera.position.set(20,19,25);s.controls={target:new THREE.Vector3(),minDistance:3};
  return {s,room};
}
test('position focus preserves chosen rotated floor target and zooms above furniture and walls',()=>{
  const {s,room}=fixture(Home),p=Layout.localToWorld(room,{x:2,z:1});
  assert.equal(s.focusPosition(p),true);
  assert.ok(s.tween.toTarget.distanceTo(new THREE.Vector3(p.x,0,p.z))<1e-8);
  assert.ok(s.tween.toCamera.y>=room.height+.4);
  assert.ok(s.tween.toCamera.distanceTo(s.tween.toTarget)<=5);
  assert.equal(s.viewFraming,'position');assert.equal(s.focusedRoomId,'room');
  s.top=true;assert.equal(s.focusPosition(p),true);
  assert.ok(Math.hypot(s.tween.toCamera.x-p.x,s.tween.toCamera.z-p.z)<.01);
});
test('both views bound direct room targets, reject invalid floors and preserve edit gestures',()=>{
  for(const Scene of [Home,Flat]){
    const {s,room}=fixture(Scene),outside=Layout.localToWorld(room,{x:50,z:50});
    assert.equal(s.focusPosition(outside),false);
    assert.equal(s.focusPosition(outside,{roomId:'room'}),true);
    const target=Scene===Home?s.tween.toTarget:s.center;
    assert.ok(Layout.inside(Layout.worldToLocal(room,target),room.points));
    assert.equal(s.focusPosition({x:NaN,z:0}),false);
    assert.equal(s.focusPosition({x:0,z:0},{roomId:'absent'}),false);
    s.edit=true;assert.equal(s.setPositionPicking(true),false);assert.equal(s.focusPosition(outside,{roomId:'room'}),false);
  }
});
test('destination picking reaches floor beneath devices and furniture without controlling them',()=>{
  const {s,room}=fixture(Home),p=Layout.localToWorld(room,{x:2,z:2});
  let focused=0,controlled=0,selected=0;
  s.cb={positionFocus(point,id){focused++;assert.equal(id,'room');assert.ok(Math.hypot(point.x-p.x,point.z-p.z)<1e-8);},control(){controlled++;},select(){selected++;}};
  const event={pointerId:1,button:0,clientX:10,clientY:10,isPrimary:true};
  let hit={type:'device',id:'light'};s.pick=()=>hit;s.point=()=>p;
  const click=(age=0,moved=false,roomId='room')=>{s.pointer={id:1,x:10,y:10,at:performance.now()-age,roomId,moved};s.up(event);};
  s.setPositionPicking(true);click(700);click(0,true);click(0,false,'other');
  assert.equal(focused,0);assert.equal(controlled,0);assert.equal(selected,0);assert.equal(s.positionPicking,true);
  click();assert.equal(focused,1);assert.equal(controlled,0);assert.equal(s.positionPicking,false);
  // A double click's second release must not operate what lies beneath the new view.
  click();assert.equal(controlled,0);
  s.lastPositionPickAt=-Infinity;s.setPositionPicking(true);hit={type:'furniture',id:'sofa'};click();
  assert.equal(focused,2);assert.equal(selected,0);
  s.lastPositionPickAt=-Infinity;s.setPositionPicking(true);s.point=()=>({x:-100,z:-100});click();
  assert.equal(focused,2);assert.equal(controlled,0);assert.equal(s.positionPicking,true);
});
test('destination pointerdown derives room from ground, not the foreground device',()=>{
  const {s,room}=fixture(Home),p=Layout.localToWorld(room,{x:2,z:2});
  s.renderer={domElement:{setPointerCapture(){}}};s.point=()=>p;s.pick=()=>({type:'device',id:'lamp'});
  s.setPositionPicking(true);s.down({pointerId:1,button:0,clientX:10,clientY:10,isPrimary:true});
  assert.equal(s.pointer.roomId,'room');
});

test('normal floor tap enters the whole room instead of the close destination view',()=>{
  const {s,room}=fixture(Home),p=Layout.localToWorld(room,{x:1,z:1});
  let focused=0,controlled=0,entered=0;
  s.cb={enterRoom(id){entered++;assert.equal(id,'room');},positionFocus(){focused++;},control(){controlled++;},select(){}};
  s.point=()=>p;s.pick=()=>({type:'room',id:'room',roomFloor:true});
  const e={pointerId:1,button:0,clientX:20,clientY:20,isPrimary:true};
  s.pointer={id:1,x:20,y:20,at:performance.now(),roomId:'room'};s.up(e);
  assert.equal(entered,1);assert.equal(focused,0);assert.equal(controlled,0);
});
test('double tap furniture enters its whole room while a device tap remains a device action',()=>{
  const {s,room}=fixture(Home),p=Layout.localToWorld(room,{x:1,z:1});let focused=0,controlled=0,entered=0;
  s.cb={enterRoom(id){entered++;assert.equal(id,'room');},positionFocus(){focused++;},control(){controlled++;},select(){}};s.point=()=>p;
  let hit={type:'furniture',id:'sofa'};s.pick=()=>hit;
  const e={pointerId:1,button:0,clientX:20,clientY:20,isPrimary:true};
  const tap=()=>{s.pointer={id:1,x:20,y:20,at:performance.now(),roomId:null};s.up(e);};
  tap();assert.equal(focused,0);tap();assert.equal(entered,1);assert.equal(focused,0);
  s.lastPositionPickAt=-Infinity;hit={type:'device',id:'lamp'};tap();assert.equal(controlled,1);assert.equal(entered,1);assert.equal(focused,0);
  s.edit=true;s.doubleClick(e);assert.equal(entered,1);
});


test('normal wall selection stays still while desktop double click requests whole-room framing',()=>{
  const {s,room}=fixture(Home),p=Layout.localToWorld(room,{x:1,z:1});
  let entered=0,focused=0;
  s.cb={select(selection){assert.equal(selection.id,room.id);},enterRoom(id){assert.equal(id,room.id);entered++;},positionFocus(){focused++;}};
  s.point=()=>p;s.pick=()=>({type:'room',id:room.id,wall:1});
  const e={pointerId:1,button:0,clientX:20,clientY:20,isPrimary:true};
  s.pointer={id:1,x:20,y:20,at:performance.now(),roomId:room.id};s.up(e);s.doubleClick(e);
  assert.equal(entered,1);assert.equal(focused,0);
});

test('fallback canvas ordinary floor selection and double click enter a room, explicit picking stays close',()=>{
  const listeners=new Map(),canvas={style:{},setAttribute(){},getContext(){return null;},addEventListener(name,fn){listeners.set(name,fn);},setPointerCapture(){}};
  const Scene=load('flat-scene.mjs','FlatScene',{document:{createElement:()=>canvas},ResizeObserver:class{observe(){}},DEFAULT_MAX_AGE_MS:60000});
  let entered=0,focused=0,controlled=0;
  const s=new Scene({append(){},clientWidth:390,clientHeight:420},{enterRoom(id){assert.equal(id,'room');entered++;},positionFocus(){focused++;},control(){controlled++;}});
  s.layout={rooms:[{id:'room',x:0,z:0,rotation:0,points:[{x:0,z:0},{x:12,z:0},{x:12,z:10},{x:0,z:10}]}]};
  s.point=()=>({x:2,z:2});s.pick=()=>({type:'room',id:'room'});
  const e={pointerId:1,button:0,clientX:20,clientY:20,isPrimary:true};
  const tap=()=>{listeners.get('pointerdown')(e);listeners.get('pointerup')(e);};
  tap();listeners.get('dblclick')(e);assert.equal(entered,2);assert.equal(focused,0);
  s.setPositionPicking(true);tap();assert.equal(entered,2);assert.equal(focused,1);assert.equal(controlled,0);
});

test('fallback room fitting contains every rotated floor corner across desktop and tablet and phone',()=>{
  for(const [width,height] of [[1440,900],[700,768],[834,700],[390,330]])for(const rotation of [0,37,90]){
    const {s,room}=fixture(Flat);room.points=[{x:0,z:0},{x:12,z:0},{x:12,z:10},{x:0,z:10}];room.rotation=rotation;
    s.host={clientWidth:width,clientHeight:height};s.cb={select(){throw Error('select:false');}};
    assert.equal(s.focusRoom(room.id,{select:false}),true);
    for(const point of room.points){const projected=s.project(Layout.localToWorld(room,point));assert.ok(projected.x>=width*.1&&projected.x<=width*.9);assert.ok(projected.y>=height*.1&&projected.y<=height*.9);}
  }
});
