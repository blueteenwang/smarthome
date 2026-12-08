import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';import * as T from '../vendor/three/three.module.min.js';import G from '../home-layout-model.js';
const hook=registerHooks({resolve(s,c,n){return n(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url).href:s,c)}});
globalThis.HomeLayout=G;
const {HomeScene}=await import('../home3d/scene.mjs'),{furnishingObject,disposeTree}=await import('../home3d/objects.mjs'),{objectFootprint,objectPartFootprints}=await import('../home3d/model-placement.mjs');hook.deregister();globalThis.HomeLayout=G;
const rounded=value=>JSON.parse(JSON.stringify(value,(_,v)=>typeof v==='number'?Math.round(v*1e9)/1e9:v));
function fixture(){
 const room=(id,x)=>({id,name:'Synthetic room',spaceId:null,x,z:2,rotation:37,height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[{id:'cabinet',appearance:{type:'wardrobe',style:'flat_doors',material:'default'},x:0,z:0,y:0,rotation:23,scale:1.1,axisScale:{x:1.1,y:.8,z:1},decorativeLights:[{id:'accent',name:'Synthetic accent',style:'strip',x:0,y:.4,z:.32,width:.6,height:.012,depth:.012,rotation:0,tilt:0,color:'#ffcc88',lightEntityId:'switch.synthetic_strip'}]},{id:'beam',appearance:{type:'wallpanel',style:'bulkhead',material:'wood'},x:0,z:-2,y:2.5,rotation:0,scale:1}]}});
 const layout=G.validate({...G.empty(),rooms:[room('synthetic_a',1),room('synthetic_b',14)],devices:[{entityId:'light.synthetic_ceiling',roomId:'synthetic_b',x:0,z:0,y:2.8,rotation:0,appearance:{type:'light',style:'downlight',material:'default'}}]});
 const catalog={sourceReady:true,devices:[{entity_id:'light.synthetic_ceiling',state:'on',available:true,attributes:{brightness:100}},{entity_id:'switch.synthetic_strip',state:'on',available:true,attributes:{friendly_name:'Synthetic strip'}}]};
 const scene=Object.assign(Object.create(HomeScene.prototype),{active:true,edit:false,presentation:true,cutaway:false,renderBudget:{phone:true,lowPower:true},host:{dataset:{}},cb:{},scene:{background:new T.Color(),fog:{color:new T.Color()}},world:new T.Group(),outline:new T.Group(),roomNodes:new Map(),deviceNodes:new Map(),furnitureNodes:new Map(),camera:new T.PerspectiveCamera(72,1,.04,100),controls:{target:new T.Vector3()},renderer:{domElement:{setAttribute(){}}},details:{pending:[],beginLayout(){},furniture(){}},openScene:{pending:[],status:{engine:'synthetic'},clearRetired(){},prepare(){return{attach(){}}},furniture(){}},roomLighting:{prepareRebuild(){},sync(){}}});
 for(const name of ['updateOverheadStructures','updateDaylight','loadPlan','updateSceneShadows','updateCameraAtmosphere','setSelection','rebuildEntryWaypoints'])scene[name]=()=>{};
 scene.wall=(group)=>{const mesh=new T.Mesh(new T.BoxGeometry(.1,.1,.1),new T.MeshStandardMaterial());mesh.position.y=5;mesh.userData.roomSurface=true;group.add(mesh)};
 scene.setLayout(layout,catalog);scene.world.updateMatrixWorld(true);return{scene,layout,catalog,dispose:()=>disposeTree(scene.world)};
}
test('actual setLayout identity wrappers preserve scaled rotated footprints, coordinates, furniture data and overhead architecture',()=>{
 const f=fixture();try{for(const room of f.layout.rooms){const baseline=furnishingObject(room);baseline.updateMatrixWorld(true);const expected=baseline.children.find(n=>n.userData.key==='cabinet'),actual=[...f.scene.furnitureNodes.values()].find(n=>n.userData.roomId===room.id&&n.userData.key==='cabinet');assert.ok(actual.parent.userData.interiorContent);assert.deepEqual(rounded(objectFootprint(actual)),rounded(objectFootprint(expected)));assert.deepEqual(rounded(objectPartFootprints(actual)),rounded(objectPartFootprints(expected)));const data=f.scene.furnitureData(actual.userData.id);assert.equal(data.x,0);assert.equal(data.z,0);assert.equal(data.rotation,23);assert.equal(data.decorativeLights.length,1);const beam=[...f.scene.furnitureNodes.values()].find(n=>n.userData.roomId===room.id&&n.userData.key==='beam');assert.ok(beam.userData.overheadStructure);assert.notEqual(beam.parent,actual.parent);disposeTree(baseline);}}finally{f.dispose()}
});
test('hidden remote content retains native light updates and rebuilt devices remain in the same mask wrapper',()=>{
 const f=fixture();try{f.scene.camera.position.set(1,1.6,2);f.scene.camera.lookAt(1,1.6,0);f.scene.interiorView={roomId:'synthetic_a'};f.scene.updateInteriorContentVisibility();const root=f.scene.roomDeviceRoots.get('synthetic_b');assert.equal(root.visible,false);const node=f.scene.deviceNodes.get('light.synthetic_ceiling');assert.equal(node.parent,root);f.scene.updateDevices({...f.catalog,devices:[{...f.catalog.devices[0],state:'off'},f.catalog.devices[1]]});assert.equal(f.scene.deviceNodes.get('light.synthetic_ceiling'),node);assert.equal(node.userData.lampDisplay.material.emissiveIntensity,0);f.scene.updateDevices({...f.catalog,devices:[{...f.catalog.devices[0],attributes:{...f.catalog.devices[0].attributes,friendly_name:'Changed synthetic'}},f.catalog.devices[1]]});const rebuilt=f.scene.deviceNodes.get('light.synthetic_ceiling');assert.notEqual(rebuilt,node);assert.equal(rebuilt.parent,root);assert.equal(root.visible,false);f.scene.edit=true;f.scene.updateInteriorContentVisibility();assert.equal(root.visible,true);}finally{f.dispose()}
});

test('gesture obstacle caching refreshes on explicit invalidation and preserves blocked movement',()=>{
 const f=fixture();try{const s=f.scene,room=f.layout.rooms[0],world=G.localToWorld(room,{x:0,z:0});s.renderer.domElement.setPointerCapture=()=>{};s.interiorView={roomId:room.id,eye:new T.Vector3(world.x,1.6,world.z),yaw:0,pitch:0,touchPoints:new Map(),obstacles:s.interiorObstacles(room)};s.interiorObstaclesDirty=false;
 let reads=0;const original=s.interiorObstacles;s.interiorObstacles=function(...a){reads++;return original.apply(this,a)};
 const event={pointerId:1,pointerType:'touch',button:0,isPrimary:true,clientX:20,clientY:20};s.down(event);s.cancelDrag();s.down(event);s.cancelDrag();assert.equal(reads,0);
 s.interiorObstaclesDirty=true;s.down(event);s.cancelDrag();assert.equal(reads,1);assert.equal(s.interiorObstaclesDirty,false);assert.equal(s.moveInterior({right:.2}),false);assert.equal(s.interiorView.movementBlocked,true);assert.equal(reads,1);
 }finally{f.dispose()}
});

test('async model settlement retains wrapper identity and invalidates collision/navigation caches',async()=>{
 const f=fixture();try{const s=f.scene;let complete;const promise=new Promise(resolve=>complete=resolve);s.details.pending=[promise];s.setLayout(f.layout,f.catalog);const node=[...s.furnitureNodes.values()].find(n=>n.userData.key==='cabinet'),parent=node.parent;s.interiorObstaclesDirty=false;s.entryWaypointsDirty=false;let invalidated=0;s.invalidateWaypoints=()=>{invalidated++};
 complete();await promise;await Promise.resolve();assert.equal(node.parent,parent);assert.equal(parent.userData.interiorContent,true);assert.equal(s.interiorObstaclesDirty,true);assert.equal(s.entryWaypointsDirty,true);assert.equal(invalidated,1);
 }finally{f.dispose()}
});

test('wrapped furniture remains the actual browse pick target and hidden-room custom lights keep live source authority',()=>{
 const f=fixture();try{const s=f.scene,node=[...s.furnitureNodes.values()].find(n=>n.userData.roomId==='synthetic_a'&&n.userData.key==='cabinet');s.world.updateMatrixWorld(true);
 const box=new T.Box3().setFromObject(node),target=box.getCenter(new T.Vector3()),front=new T.Vector3(0,0,1).applyQuaternion(node.getWorldQuaternion(new T.Quaternion()));s.camera.position.copy(target).addScaledVector(front,3);s.camera.lookAt(target);s.camera.updateMatrixWorld(true);s.ray=new T.Raycaster();s.ndc=new T.Vector2();s.ground=new T.Plane(new T.Vector3(0,1,0),0);s.renderer.domElement.getBoundingClientRect=()=>({left:0,top:0,width:400,height:400});
 const hit=s.pick({clientX:200,clientY:200});assert.equal(hit.type,'furniture');assert.equal(hit.id,node.userData.id);
 s.interiorView={roomId:'synthetic_a'};s.updateInteriorContentVisibility();const remote=[...s.furnitureNodes.values()].find(n=>n.userData.roomId==='synthetic_b'&&n.userData.key==='cabinet');assert.equal(remote.parent.visible,false);
 const materials=[];remote.traverse(n=>{if(n.material?.userData?.decorativeLightId)materials.push(n.material)});assert.ok(materials.length>0);assert.ok(materials.some(m=>m.emissiveIntensity>0));
 s.updateDevices({...f.catalog,devices:[f.catalog.devices[0],{...f.catalog.devices[1],state:'off'}]});assert.ok(materials.every(m=>m.emissiveIntensity===0));assert.equal(remote.parent.visible,false);s.interiorView=null;s.updateInteriorContentVisibility();assert.equal(remote.parent.visible,true);assert.ok(materials.every(m=>m.emissiveIntensity===0));
 }finally{f.dispose()}
});
