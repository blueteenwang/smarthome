import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {buildInteriorRoomVisibility,visibleInteriorRoomIds} from '../home3d/interior-room-visibility.mjs';
import {isInDecorativeLightFixture} from '../home3d/decorative-light-fixtures.mjs';
import {projectSharedWallOpenings,buildSharedWallPlan} from '../home3d/shared-wall-model.mjs';
import {wallSectionMeshes,sharedOpeningShift} from '../home3d/shared-wall-render.mjs';
import {cutawayWallHeight,openingCutawayHeight} from '../home3d/owlnest-scene.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {createWaypointNavigation} from '../home3d/spatial-waypoints.mjs';
const strip=s=>s.replace(/^import[\s\S]*?;\n/gm,'').replaceAll('export ','');
function fixture(rotation=0){
 const context=vm.createContext({ApplianceModelScene,buildInteriorRoomVisibility,visibleInteriorRoomIds,isInDecorativeLightFixture,THREE,HomeLayout:Model,projectSharedWallOpenings,buildSharedWallPlan,wallSectionMeshes,sharedOpeningShift,cutawayWallHeight,openingCutawayHeight,createWaypointNavigation,performance,document:{hidden:false},disposeTree(){},furnishingObject:()=>null,createRoomTrim:()=>null,devicePresentations:()=>new Map()});
 vm.runInContext(strip(fs.readFileSync(new URL('../home3d/model-placement.mjs',import.meta.url),'utf8')),context);
 vm.runInContext(strip(fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'))+'\nthis.Scene=HomeScene;',context);
 const room={id:'synthetic-room',name:'Synthetic room',spaceId:null,openings:[],x:8,z:-3,rotation,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],navigation:{points:[],exclusions:[]}},scene=new THREE.Scene();scene.background=new THREE.Color();scene.fog=new THREE.Fog(0,1,100);
 const view=Object.assign(Object.create(context.Scene.prototype),{layout:{...Model.empty(),rooms:[room],devices:[]},catalog:{devices:[]},scene,world:new THREE.Group(),host:{dataset:{}},active:true,edit:false,camera:new THREE.PerspectiveCamera(38,1,.05,100),controls:{target:new THREE.Vector3(2,0,0),update(){},enabled:true},renderer:{domElement:{style:{},setAttribute(){},getAttribute:()=>''}},furnitureNodes:new Map(),deviceNodes:new Map(),roomNodes:new Map(),updateCutaway(){},cb:{},details:{beginLayout(){},pending:[]},openScene:{clearRetired(){},prepare:()=>({attach(){}}),status:{engine:'synthetic'},pending:[]},roomLighting:{sync(){}},loadPlan(){},updateSceneShadows(){},updateCameraAtmosphere(){},setSelection(){},updateDaylight(){}});
 view.scene.add(view.world);view.camera.position.set(2,3,8);
 const roomNode=new THREE.Group();roomNode.position.set(room.x,0,room.z);roomNode.rotation.y=-rotation*Math.PI/180;view.world.add(roomNode);view.roomNodes.set(room.id,roomNode);
 const stand=p=>Model.localToWorld(room,p),enter=(p={x:.7,z:2})=>view.enterInterior(room.id,{point:stand(p)});
 const save=(id,p,extra={})=>({id,name:'演示导航点',position:{...p},heading:.3,pitch:.2,fov:65,height:1.4,source:'manual',...extra});
 function furniture(p){const node=new THREE.Group();node.userData={roomId:room.id,key:'desk'};const mesh=new THREE.Mesh(new THREE.BoxGeometry(.8,.8,.8),new THREE.MeshBasicMaterial());mesh.position.set(p.x,.4,p.z);node.add(mesh);roomNode.add(node);view.furnitureNodes.set('desk',node);return node;}
 return {view,room,enter,save,stand,furniture};
}
test('capture saves room-local position and yaw while rejecting outside/interrupted or blocked views',()=>{
 const f=fixture(45),s=f.view;assert.throws(()=>s.captureNavigationPoint(),/进入/);assert.equal(f.enter(),true);
 s.interiorView.yaw=Math.PI/4+.3;s.interiorView.pitch=.4;s.camera.fov=68;s.applyInteriorLook();
 const value=s.captureNavigationPoint();assert.ok(Math.abs(value.position.x-.7)<1e-8);assert.ok(Math.abs(value.position.z-2)<1e-8);assert.ok(Math.abs(value.heading-.3)<1e-8);assert.equal(value.pitch,.4);assert.equal(value.fov,68);assert.equal(value.height,1.6);
 s.interiorView.route={};assert.throws(()=>s.captureNavigationPoint(),/停止/);s.interiorView.route=null;
 f.furniture({x:.7,z:2});assert.throws(()=>s.captureNavigationPoint(),/阻挡/);
});
test('manual arrival restores saved local orientation, pitch, FOV and height through a collision-safe path',()=>{
 const f=fixture(35),s=f.view;f.room.navigation.points=[f.save('nav_demo',{x:3.2,z:2})];assert.equal(f.enter(),true);
 const waypoint=s.getNavigationSnapshot().points.find(p=>p.persistedId==='nav_demo');assert.equal(waypoint.valid,true);assert.equal(s.navigateToWaypoint(waypoint.id),true);
 let frames=0;while(s.interiorView.route&&frames++<500)s.tickWaypointNavigation(.1);
 assert.ok(frames<500);assert.ok(Math.abs(s.interiorView.yaw-(.3+35*Math.PI/180))<1e-8);assert.equal(s.interiorView.pitch,.2);assert.equal(s.camera.fov,65);assert.equal(s.camera.position.y,1.4);
 const local=Model.worldToLocal(f.room,s.camera.position);assert.ok(Math.hypot(local.x-3.2,local.z-2)<1e-5);
});
test('invalid stored points remain unchanged and editable but render no circle or route',()=>{
 const f=fixture(),s=f.view;f.room.navigation.points=[f.save('nav_blocked',{x:2,z:2}),f.save('nav_outside',{x:8,z:8}),f.save('nav_high',{x:3,z:3},{height:5})];
 const before=JSON.stringify(f.room.navigation);f.furniture({x:2,z:2});assert.equal(f.enter(),true);
 const rows=s.getNavigationSnapshot().points.filter(p=>p.persisted);assert.equal(rows.length,3);assert.ok(rows.every(p=>p.valid===false&&p.reason));
 for(const row of rows){assert.equal(s.waypointGroup.children.some(node=>node.userData.id===row.id),false);assert.equal(s.navigateToWaypoint(row.id),false);}
 assert.equal(JSON.stringify(f.room.navigation),before);
});
test('manual priority and auto exclusions survive nav-only layout refresh without moving the current camera',()=>{
 const f=fixture(),s=f.view;assert.equal(f.enter(),true);const automatic=s.getNavigationSnapshot().waypoints[0],eye=s.camera.position.clone(),yaw=s.interiorView.yaw,fov=s.camera.fov;
 const next={...s.layout,rooms:[{...f.room,navigation:{points:[f.save('nav_saved',automatic.position)],exclusions:[{...automatic.position,radius:.3}]}}]};
 s.setLayout(next,s.catalog);assert.ok(s.interiorView);assert.ok(s.camera.position.equals(eye));assert.equal(s.interiorView.yaw,yaw);assert.equal(s.camera.fov,fov);
 s.rebuildWaypoints();const rows=s.getNavigationSnapshot().points;assert.equal(rows[0].persistedId,'nav_saved');assert.equal(rows[0].valid,true);
 assert.ok(rows.filter(p=>p.source==='auto').every(p=>Math.hypot(p.position.x-automatic.position.x,p.position.z-automatic.position.z)>=.45));
 const old=rows[0].id;s.invalidateWaypoints();s.rebuildWaypoints();assert.equal(s.navigateToWaypoint(old),false);assert.equal(s.getNavigationSnapshot().points[0].persistedId,'nav_saved');
});
test('arbitrary saved destination routes around furniture and never crosses a disconnected wall',()=>{
 const points=[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],clear=p=>p.x>.18&&p.x<3.82&&p.z>.18&&p.z<3.82&&!(p.x>1.5&&p.x<2.5&&p.z>.7&&p.z<3.3);
 const graph=createWaypointNavigation({points,start:{x:.7,z:2},clear}),target={x:3.21,z:2.03},path=graph.pathToPoint({x:.7,z:2},target);assert.ok(path?.length>1);assert.equal(graph.canReach(target),true);
 let from={x:.7,z:2};for(const end of path){const n=Math.ceil(Math.hypot(end.x-from.x,end.z-from.z)/.02);for(let i=0;i<=n;i++)assert.equal(clear({x:from.x+(end.x-from.x)*i/n,z:from.z+(end.z-from.z)*i/n}),true);from=end;}
 const closed=createWaypointNavigation({points,start:{x:.7,z:2},clear:p=>p.x>.18&&p.x<3.82&&p.z>.18&&p.z<3.82&&!(p.x>1.5&&p.x<2.5)});assert.equal(closed.canReach(target),false);assert.equal(closed.pathToPoint({x:.7,z:2},target),null);
});
