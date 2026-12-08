import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';import * as T from '../vendor/three/three.module.min.js';import G from '../home-layout-model.js';
const hook=registerHooks({resolve(s,c,n){return n(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url).href:s,c)}});
globalThis.HomeLayout=G;
const {HomeScene}=await import('../home3d/scene.mjs'),{furnishingObject,disposeTree}=await import('../home3d/objects.mjs'),{objectFootprint,objectPartFootprints}=await import('../home3d/model-placement.mjs');hook.deregister();globalThis.HomeLayout=G;
const rounded=value=>JSON.parse(JSON.stringify(value,(_,v)=>typeof v==='number'?Math.round(v*1e9)/1e9:v));
function fixture(){
 const room={id:'synthetic_room',name:'Synthetic laundry room',spaceId:null,x:2,z:-1,rotation:37,height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'sink',appearance:{type:'sideboard',style:'laundry_sink_robot',material:'default'},x:0,z:0,y:0,rotation:0,scale:1,axisScale:{x:.68,y:.980769230769,z:1}},{id:'station',appearance:{type:'vacuum_station',style:'plumbed_under_cabinet',material:'default'},x:0,z:0,y:0,rotation:0,scale:1}]}};
 const layout=G.validate({...G.empty(),rooms:[room]}),catalog={sourceReady:true,devices:[]};
 const scene=Object.assign(Object.create(HomeScene.prototype),{active:true,edit:false,presentation:true,cutaway:false,renderBudget:{phone:true,lowPower:true},host:{dataset:{}},cb:{},scene:{background:new T.Color(),fog:{color:new T.Color()}},world:new T.Group(),outline:new T.Group(),roomNodes:new Map(),deviceNodes:new Map(),furnitureNodes:new Map(),camera:new T.PerspectiveCamera(72,1,.04,100),controls:{target:new T.Vector3()},renderer:{domElement:{setAttribute(){}}},details:{pending:[],beginLayout(){},furniture(){}},openScene:{pending:[],status:{engine:'synthetic'},clearRetired(){},prepare(){return{attach(){}}},furniture(){}},roomLighting:{prepareRebuild(){},sync(){}}});
 for(const name of ['updateOverheadStructures','updateDaylight','loadPlan','updateSceneShadows','updateCameraAtmosphere','setSelection','rebuildEntryWaypoints'])scene[name]=()=>{};
 scene.wall=(group)=>{const mesh=new T.Mesh(new T.BoxGeometry(.1,.1,.1),new T.MeshStandardMaterial());mesh.position.y=5;mesh.userData.roomSurface=true;group.add(mesh)};
 scene.setLayout(layout,catalog);scene.world.updateMatrixWorld(true);return{scene,layout,catalog,dispose:()=>disposeTree(scene.world)};
}

test('canonical cabinet style calls the real short-upper/open-base factory and station fits with seventeen-millimetre headroom',()=>{
 const f=fixture();try{const s=f.scene,find=key=>[...s.furnitureNodes.values()].find(n=>n.userData.key===key),sink=find('sink'),station=find('station');assert.equal(sink.userData.laundryFurniture.robotClearance,true);assert.equal(sink.userData.laundryFurniture.upperHeight,.5);assert.equal(sink.userData.laundryFurniture.upperBottom,2.1);assert.equal(station.userData.vacuumStation.staticIllustration,true);assert.equal(s.furnitureFits(station.userData.id,{}),true);assert.equal(s.furnitureFits(sink.userData.id,{}),true);
 const parts=objectPartFootprints(sink),stationTop=objectFootprint(station).top,lower=parts.filter(p=>p.top>.6&&p.bottom>.2&&p.bottom<.3),underside=Math.min(...lower.map(p=>p.bottom));assert.ok(underside-stationTop>.016&&underside-stationTop<.018);assert.equal(s.layout.devices.length,0);assert.equal(s.furnitureData(station.userData.id).lightEntityId,'');
 // The free volume is geometry, rather than a dark panel hiding a solid case.
 const room=f.layout.rooms[0],point=G.localToWorld(room,{x:0,z:.4}),direction=new T.Vector3(0,0,-1).applyAxisAngle(new T.Vector3(0,1,0),-room.rotation*Math.PI/180);const ray=new T.Raycaster(new T.Vector3(point.x,.2,point.z),direction,0,.65);assert.equal(ray.intersectObject(sink,true).length,0);
 }finally{f.dispose()}
});

test('switching back to a closed lower cabinet rejects the station overlap and preserves both original nodes',()=>{
 const f=fixture();try{const s=f.scene,sink=[...s.furnitureNodes.values()].find(n=>n.userData.key==='sink'),station=[...s.furnitureNodes.values()].find(n=>n.userData.key==='station'),before=JSON.stringify(f.layout);
 assert.equal(s.furnitureFits(sink.userData.id,{appearance:{type:'sideboard',style:'laundry_sink',material:'default'}}),false);assert.equal(s.furnitureNodes.get(station.userData.id),station);assert.equal(s.furnitureNodes.get(sink.userData.id),sink);assert.equal(JSON.stringify(f.layout),before);
 }finally{f.dispose()}
});

test('too high deep or wide dock cannot be placed through cabinet parts while valid position and size edits stay usable',()=>{
 const f=fixture();try{const s=f.scene,sink=[...s.furnitureNodes.values()].find(n=>n.userData.key==='sink'),station=[...s.furnitureNodes.values()].find(n=>n.userData.key==='station');
 for(const axes of [{x:1,y:1.3,z:1},{x:1,y:1,z:2},{x:2,y:1,z:1}])assert.equal(s.furnitureFits(station.userData.id,{axisScale:axes}),false,JSON.stringify(axes));
 assert.equal(s.furnitureFits(station.userData.id,{axisScale:{x:.95,y:1,z:.95}}),true);assert.equal(s.furnitureFits(station.userData.id,{x:.02,z:.01}),true);assert.equal(s.furnitureFits(sink.userData.id,{axisScale:{x:.68,y:.8,z:1}}),false);assert.equal(s.furnitureFits(sink.userData.id,{axisScale:{x:.7,y:.98,z:1}}),true);
 }finally{f.dispose()}
});
