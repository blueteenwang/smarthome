import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import {planOverviewLabels} from '../home3d/overview-label-policy.mjs';
import {pinState} from '../home3d/display-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {frameCamera} from '../home3d/display-policy.mjs';
import {RoomLighting} from '../home3d/lighting.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const realm=vm.createContext({LabelPlanCache,THREE,HomeLayout:Layout,frameCamera,performance});vm.runInContext(source+'\nthis.Scene=HomeScene;',realm);
const near=(a,b)=>assert.ok(a.distanceTo(b)<1e-10);
function lightingFixture(t){
 const rooms=['synthetic-a','synthetic-b'].map((id,i)=>({id,spaceId:id,x:i*6,z:0,height:2.7,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]}));
 const geometry=new THREE.BoxGeometry(.5,.1,.5),base=new THREE.MeshStandardMaterial({color:'#ad9983'}),accent=new THREE.MeshStandardMaterial({color:'#364455'}),scene=new THREE.Scene(),nodes=new Map();
 for(const room of rooms){const group=new THREE.Group();group.position.x=room.x;scene.add(group);nodes.set(room.id,group);}
 const floors=rooms.map(room=>{const mesh=new THREE.Mesh(geometry,[base,accent]);mesh.userData.roomSurface=true;nodes.get(room.id).add(mesh);return mesh;});
 const deviceRoot=new THREE.Group(),device=new THREE.Mesh(geometry,base);deviceRoot.userData.type='device';deviceRoot.add(device);nodes.get(rooms[1].id).add(deviceRoot);
 const layout={rooms,devices:[{entityId:'light.synthetic-only',roomId:rooms[0].id,x:0,z:0,y:2.4}]},catalog={devices:[{entity_id:'light.synthetic-only',state:'on',attributes:{brightness:180,color_temp_kelvin:3000},available:true,stateObservation:{status:'fresh'}}]};
 const effect=new RoomLighting(THREE,scene,Layout,{reduced:true,realLights:true,lowPower:true});effect.sync(layout,catalog,nodes);effect.tick(.1);
 t.after(()=>{effect.dispose();geometry.dispose();base.dispose();accent.dispose();});
 return {effect,rooms,geometry,base,accent,nodes,floors,layout,catalog,device};
}
test('focus preserves shared material arrays, lamp energy and device materials across many selections',t=>{
 const f=lightingFixture(t),originals=[f.base.color.clone(),f.accent.color.clone()],before=f.floors.map(m=>m.material.map(mat=>mat.color.clone())),clones=f.floors.map(m=>m.material);
 const light=f.effect.spotSlots[0],energy=light.intensity,source=f.effect.channels.get('light.synthetic-only').current;
 for(let i=0;i<60;i++){f.effect.setFocusRoom(f.rooms[i%2].id);f.effect.tick(.016);assert.equal(light.intensity,energy);assert.equal(f.effect.channels.get('light.synthetic-only').current,source);}
 f.effect.setFocusRoom(null);f.effect.tick(.016);
 f.floors.forEach((m,i)=>{assert.equal(m.material,clones[i]);m.material.forEach((mat,j)=>assert.ok(mat.color.equals(before[i][j])));});
 assert.ok(f.base.color.equals(originals[0]));assert.ok(f.accent.color.equals(originals[1]));assert.equal(f.device.material,f.base);assert.equal(f.catalog.devices[0].state,'on');
});
test('stale or unknown lamp facts remove physical light independently of selected-room emphasis',t=>{
 const f=lightingFixture(t);f.effect.setFocusRoom(f.rooms[0].id);f.effect.tick(.1);assert.ok(f.effect.spotSlots[0].intensity>0);
 const d=f.catalog.devices[0];d.stateObservation.status='stale';f.effect.sync(f.layout,f.catalog,f.nodes);f.effect.tick(.1);
 assert.equal(f.effect.spotSlots[0].intensity,0);assert.equal(f.effect.channels.size,0);assert.equal(f.floors[0].material[0].emissiveIntensity,0);
 d.stateObservation.status='fresh';d.state='unknown';f.effect.sync(f.layout,f.catalog,f.nodes);f.effect.tick(.1);assert.equal(f.effect.spotSlots[0].intensity,0);assert.equal(d.state,'unknown');
 f.effect.setFocusRoom('missing-synthetic-room');f.effect.tick(.1);assert.equal(f.effect.selectionRoomId,null);
});
test('rebuild disposes only owned material clones and keeps an unchanged focus without accumulating tint',t=>{
 const f=lightingFixture(t);f.effect.setFocusRoom(f.rooms[0].id);f.effect.tick(.1);const colors=f.floors.map(m=>m.material.map(mat=>mat.color.clone()));let ownedDisposals=0,originalDisposals=0;
 f.floors.flatMap(m=>m.material).forEach(mat=>mat.addEventListener('dispose',()=>ownedDisposals++));f.base.addEventListener('dispose',()=>originalDisposals++);f.accent.addEventListener('dispose',()=>originalDisposals++);
 f.effect.prepareRebuild();assert.equal(ownedDisposals,4);assert.equal(originalDisposals,0);f.floors.forEach(m=>assert.equal(m.material[0],f.base));
 f.effect.sync(f.layout,f.catalog,f.nodes);f.effect.tick(.1);f.floors.forEach((m,i)=>m.material.forEach((mat,j)=>assert.ok(mat.color.equals(colors[i][j]))));
 f.effect.setFocusRoom(null);f.effect.tick(.1);assert.equal(originalDisposals,0);
});
test('selection updates never traverse stable room meshes after the lighting cache is built',t=>{
 const f=lightingFixture(t);let traversals=0;for(const group of f.nodes.values()){const original=group.traverse.bind(group);group.traverse=fn=>{traversals++;return original(fn);};}
 for(let i=0;i<120;i++){f.effect.setFocusRoom(i%2?f.rooms[0].id:f.rooms[1].id);f.effect.tick(.016);}
 assert.equal(traversals,0);assert.equal(f.effect.spotSlots.length,1);assert.equal(f.effect.slots.length,3);
});
function cameraFixture(){
 const room={id:'synthetic-room',x:0,z:0,height:2.7,rotation:0,points:[{x:-3,z:-6},{x:3,z:-6},{x:3,z:6},{x:-3,z:6}]},camera=new THREE.PerspectiveCamera(38,1,.05,220);camera.position.set(12,18,22);
 const scene=Object.assign(Object.create(realm.Scene.prototype),{layout:{rooms:[room],devices:[]},camera,edit:false,presentation:true,viewportWidth:1000,viewportHeight:1000,renderer:{setSize(){}},controls:{target:new THREE.Vector3(),update(){}},cb:{select(){throw Error('reframe must not trigger a new selection');}}});return{scene,room};
}
test('a delayed panel resize cannot override a gesture that interrupted automatic entry',()=>{
 const {scene,room}=cameraFixture();scene.focusRoom(room.id,{select:false});assert.ok(scene.tween);scene.beginCameraInteraction();scene.camera.position.add(new THREE.Vector3(2,0,1));scene.controls.target.add(new THREE.Vector3(1,0,1));
 const position=scene.camera.position.clone(),target=scene.controls.target.clone();
 for(const [width,height]of[[390,270],[768,500],[1024,610]])scene.resizeViewport({width,height},{reframe:true,smooth:true});
 near(scene.camera.position,position);near(scene.controls.target,target);assert.equal(scene.tween,null);assert.equal(scene.viewFraming,'manual');
 scene.interacting=false;scene.focusRoom(room.id,{select:false});assert.equal(scene.viewFraming,'room');assert.ok(scene.tween,'an explicit later room choice may animate again');
});
test('room emphasis is only requested by a browse room selection; device, edit and clear release it',()=>{
 for(const [edit,selection,wanted]of[[false,{type:'room',id:'a'},'a'],[false,{type:'device',id:'light.synthetic'},null],[true,{type:'room',id:'a'},null],[false,null,null]]){
  const calls=[],scene=Object.assign(Object.create(realm.Scene.prototype),{edit,layout:{rooms:[],devices:[]},outline:new THREE.Group(),roomLighting:{setFocusRoom:id=>calls.push(id)},openingManipulator:{clear(){}}});
  scene.setSelection(selection);assert.deepEqual(calls,[wanted]);assert.equal(scene.renderDirty,true);
 }
});

test('decluttering keeps busy and recently changed devices visible outside the selected room',async()=>{
 const policy=await import('../home3d/display-policy.mjs');
 const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const appRealm=vm.createContext({LabelPlanCache,pinState,planOverviewLabels,matchMedia:()=>({matches:false}),arrangeDevicePins:policy.arrangeDevicePins,arrangeRoomLabels:policy.arrangeRoomLabels,unclutterLabels:policy.unclutterLabels,HomeLayout:{localToWorld:(_room,p)=>p}});vm.runInContext(appSource+'\nthis.App=Home3DApp;',appRealm);
 const rows=[['same','a'],['unrelated','b'],['pending','b'],['changed','b']].map(([key,roomId],i)=>({placement:{entityId:'light.synthetic_'+key,roomId,x:100+i*170,z:0},room:{id:roomId},node:{dataset:{physical:'false',selected:'false',recentChange:String(key==='changed')},style:{},hidden:false,querySelector(){return null;}}}));
 const app=Object.assign(Object.create(appRealm.App.prototype),{edit:false,labels:false,selected:{type:'room',id:'a'},controlBusy:new Set(['light.synthetic_pending']),pinNodes:rows,labelNodes:[],layout:{devices:rows.map(r=>r.placement)},root:{querySelector:()=>null},el:()=>({clientWidth:800,clientHeight:600}),catalog:{devices:rows.map(r=>({entity_id:r.placement.entityId,state:'off',available:true,attributes:{}}))},scene:{focusedRoomId:'a',viewFraming:'room',project:p=>({x:p.x,y:250,visible:true}),labelVisibility:()=>({deviceVisible:()=>true})}});
 app.projectLabels();assert.equal(rows[1].node.hidden,true);for(const i of[0,2,3])assert.equal(rows[i].node.hidden,false);
 app.selected=null;app.labels=true;app.projectLabels();assert.ok(rows.every(r=>!r.node.hidden),'the explicit device-marker view must remain available');
});
