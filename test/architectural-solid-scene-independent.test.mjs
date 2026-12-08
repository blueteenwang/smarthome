import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';import * as T from '../vendor/three/three.module.min.js';import G from '../home-layout-model.js';
const hook=registerHooks({resolve(s,c,n){return n(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url).href:s,c)}});
globalThis.HomeLayout=G;
const {HomeScene}=await import('../home3d/scene.mjs'),{furnishingObject,disposeTree}=await import('../home3d/objects.mjs'),{objectFootprint,objectPartFootprints}=await import('../home3d/model-placement.mjs');hook.deregister();globalThis.HomeLayout=G;
const rounded=value=>JSON.parse(JSON.stringify(value,(_,v)=>typeof v==='number'?Math.round(v*1e9)/1e9:v));
function fixture(){
 const room=(id,x)=>({id,name:'Synthetic room',spaceId:null,x,z:2,rotation:37,height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[{wall:0,type:'passage',offset:.5,width:1.2}],decor:{kind:'none',items:[{id:'pillar',appearance:{type:'pillar',style:'metal_wrapped',material:'metal'},x:2,z:1,y:0,rotation:37,scale:1,axisScale:{x:.9,y:.95,z:1.1}},{id:'chair',appearance:{type:'chair',style:'standard',material:'default'},x:-2,z:1,y:0,rotation:0,scale:1},{id:'cabinet',appearance:{type:'wardrobe',style:'flat_doors',material:'default'},x:0,z:0,y:0,rotation:23,scale:1.1,axisScale:{x:1.1,y:.8,z:1},decorativeLights:[{id:'accent',name:'Synthetic accent',style:'strip',x:0,y:.4,z:.32,width:.6,height:.012,depth:.012,rotation:0,tilt:0,color:'#ffcc88',lightEntityId:'switch.synthetic_strip'}]},{id:'beam',appearance:{type:'wallpanel',style:'bulkhead',material:'wood'},x:0,z:-2,y:2.5,rotation:0,scale:1}]}});
 const layout=G.validate({...G.empty(),rooms:[room('synthetic_a',1),room('synthetic_b',14)],devices:[{entityId:'light.synthetic_ceiling',roomId:'synthetic_b',x:0,z:0,y:2.8,rotation:0,appearance:{type:'light',style:'downlight',material:'default'}}]});
 const catalog={sourceReady:true,devices:[{entity_id:'light.synthetic_ceiling',state:'on',available:true,attributes:{brightness:100}},{entity_id:'switch.synthetic_strip',state:'on',available:true,attributes:{friendly_name:'Synthetic strip'}}]};
 const scene=Object.assign(Object.create(HomeScene.prototype),{active:true,edit:false,presentation:true,cutaway:false,renderBudget:{phone:true,lowPower:true},host:{dataset:{}},cb:{},scene:{background:new T.Color(),fog:{color:new T.Color()}},world:new T.Group(),outline:new T.Group(),roomNodes:new Map(),deviceNodes:new Map(),furnitureNodes:new Map(),camera:new T.PerspectiveCamera(72,1,.04,100),controls:{target:new T.Vector3()},renderer:{domElement:{setAttribute(){}}},details:{pending:[],beginLayout(){},furniture(){}},openScene:{pending:[],status:{engine:'synthetic'},clearRetired(){},prepare(){return{attach(){}}},furniture(){}},roomLighting:{prepareRebuild(){},sync(){}}});
 for(const name of ['updateOverheadStructures','updateDaylight','loadPlan','updateSceneShadows','updateCameraAtmosphere','setSelection','rebuildEntryWaypoints'])scene[name]=()=>{};
 scene.wall=(group)=>{const mesh=new T.Mesh(new T.BoxGeometry(.1,.1,.1),new T.MeshStandardMaterial());mesh.position.y=5;mesh.userData.roomSurface=true;group.add(mesh)};
 scene.setLayout(layout,catalog);scene.world.updateMatrixWorld(true);return{scene,layout,catalog,dispose:()=>disposeTree(scene.world)};
}

test('architectural solid remains outside remote room content masks while its world and nonuniform envelope remain editable',()=>{
 const f=fixture();try{const s=f.scene;const closed=G.validate({...f.layout,rooms:f.layout.rooms.map(r=>({...r,openings:[]}))});s.setLayout(closed,f.catalog);const node=[...s.furnitureNodes.values()].find(n=>n.userData.roomId==='synthetic_b'&&n.userData.key==='pillar');assert.equal(node.userData.architecturalSolid,true);assert.notEqual(node.parent.userData.interiorContent,true);const footprint=objectFootprint(node);assert.ok(Math.abs(footprint.width-.24*.9)<1e-6);assert.ok(Math.abs(footprint.depth-.6*1.1)<1e-6);assert.ok(Math.abs(footprint.top-footprint.bottom-2.55*.95)<1e-6);
 s.interiorView={roomId:'synthetic_a'};s.camera.position.set(1,1.6,2);s.camera.lookAt(1,1.6,0);s.updateInteriorContentVisibility();assert.equal(s.roomContentRoots.get('synthetic_b')[0].visible,false);assert.equal(node.visible,true);for(let p=node;p;p=p.parent)assert.equal(p.visible,true);s.edit=true;s.updateInteriorContentVisibility();assert.equal(node.visible,true);
 }finally{f.dispose()}
});

test('actual furnitureFits rejects solid relocation, rotation or width expansion into reserved doorway without changing ordinary furniture rules',()=>{
 const f=fixture();try{const s=f.scene,find=key=>[...s.furnitureNodes.values()].find(n=>n.userData.roomId==='synthetic_a'&&n.userData.key===key),pillar=find('pillar'),chair=find('chair');assert.equal(s.furnitureFits(pillar.userData.id,{}),true);assert.equal(s.furnitureFits(pillar.userData.id,{x:0,z:-3.5,rotation:0}),false);assert.equal(s.furnitureFits(pillar.userData.id,{x:.65,z:-3.5,rotation:90,axisScale:{x:3,y:.95,z:1.1}}),false);assert.equal(s.furnitureFits(chair.userData.id,{x:0,z:-3.5,rotation:0}),true);assert.equal(s.furnitureFits(chair.userData.id,{appearance:{type:'pillar',style:'metal_wrapped',material:'metal'},x:0,z:-3.5,rotation:0}),false);
 const original=pillar.position.clone();assert.equal(s.furnitureFits(pillar.userData.id,{x:0,z:-3.5}),false);assert.equal(pillar.position.distanceTo(original),0);
 }finally{f.dispose()}
});

test('structural solids remain real human collision obstacles even with a render mask on other room contents',()=>{
 const f=fixture();try{const s=f.scene,room=f.layout.rooms[0],obstacles=s.interiorObstacles(room);assert.equal(s.interiorPointClear(room,{x:2,z:1},obstacles),false);assert.equal(s.interiorPointClear(room,{x:2,z:2},obstacles),true);
 const before=rounded(obstacles);s.interiorView={roomId:'synthetic_b'};s.camera.position.set(14,1.6,2);s.camera.lookAt(14,1.6,0);s.updateInteriorContentVisibility();assert.deepEqual(rounded(s.interiorObstacles(room)),before);assert.equal(s.interiorPointClear(room,{x:2,z:1},s.interiorObstacles(room)),false);
 }finally{f.dispose()}
});
