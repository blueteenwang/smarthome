import {registerHooks} from 'node:module';registerHooks({resolve(s,c,n){return n(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url).href:s,c)}});
import test from 'node:test';import assert from 'node:assert/strict';import * as T from '../vendor/three/three.module.min.js';import G from '../home-layout-model.js';import A from '../home-appearance-model.js';import {CEILING_BULKHEAD,createCeilingBulkhead,overheadStructureWall,updateOverheadStructureVisibility} from '../home3d/architectural-details.mjs';import {createPhotoFurniture} from '../home3d/photo-furnishings.mjs';
globalThis.HomeLayout=G;const {furnishingObject,disposeTree}=await import('../home3d/objects.mjs');const {HomeScene}=await import('../home3d/scene.mjs');const {placementForModel,placementForModelAt}=await import('../home3d/model-placement.mjs');const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);
function fixture({y=2.28,axisY=1,cabinet=false,hidden=false}={}){const layout=G.validate({...G.empty(),rooms:[{id:'synthetic_room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#667788',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'default_wallpanel',appearance:{type:'wallpanel',style:'bulkhead'},x:0,z:0,y,rotation:0,axisScale:{x:1,y:axisY,z:1},hidden},...(cabinet?[{id:'synthetic_cabinet',appearance:{type:'wardrobe',style:'flat_doors'},x:1.4,z:0,rotation:0}]:[])]}}]}),room=layout.rooms[0],group=furnishingObject(room);group.updateMatrixWorld(true);const node=group.children.find(n=>n.userData.key==='default_wallpanel');const context={layout,furnitureNodes:new Map(group.children.map(n=>[n.userData.id,n])),roomNodes:new Map(),overheadStructures:[{room,node,wall:overheadStructureWall(room,node)}],camera:{position:new T.Vector3(0,4,5)},controls:{target:new T.Vector3()},architectureWallBase:.1,cutaway:true,edit:false,interiorView:null};context.furnitureData=id=>HomeScene.prototype.furnitureData.call(context,id);return{layout,room,group,node,context};}
test('bulkhead is one floor-anchored editable architectural mesh with no light, texture or device surface',()=>{const root=createCeilingBulkhead(T);try{root.updateMatrixWorld(true);const box=new T.Box3().setFromObject(root),size=box.getSize(new T.Vector3());near(size.x,CEILING_BULKHEAD.width);near(size.y,.3);near(size.z,.4);near(box.min.y,0);assert.equal(root.userData.overheadStructure,true);let meshes=0,triangles=0;root.traverse(n=>{assert.ok(!n.isLight);assert.ok(!n.userData.roomSurface);if(n.isMesh){meshes++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;assert.equal(n.material.userData.furnitureFinish,true);assert.equal(n.material.emissive.getHex(),0);assert.ok(!Object.values(n.material).some(v=>v?.isTexture));}});assert.equal(meshes,1);assert.equal(triangles,12);}finally{disposeTree(root)}});
test('canonical style, alias, elevation and independent dimensions roundtrip through the ordinary furniture model',()=>{assert.equal(A.furnitureModel({appearance:{type:'wallpanel',style:'bulkhead'}}),'ceiling_bulkhead');assert.equal(A.furnitureModel({model:'ceiling_bulkhead'}),'ceiling_bulkhead');const f=fixture();try{const b=new T.Box3().setFromObject(f.node);near(b.min.y,2.4);near(b.max.y,2.7);assert.deepEqual(G.validate(JSON.parse(JSON.stringify(f.layout))),f.layout);assert.equal(f.node.userData.overheadStructure,true);assert.equal(f.node.userData.defaultColor,'#eeece5');assert.equal(f.node.userData.color,null);const photo=createPhotoFurniture(T,'ceiling_bulkhead');assert.equal(photo.userData.overheadStructure,true);disposeTree(photo);}finally{disposeTree(f.group)}});
test('section hides high overheads even during edit or selection and restores them only outside section',()=>{const f=fixture();try{const plain=new T.Group();plain.userData={};plain.visible=true;f.context.overheadStructures.push({room:f.room,node:plain,wall:0});for(const mode of['browse','edit','selection','interiorFlag']){f.context.cutaway=true;f.context.edit=mode==='edit';f.context.selected=mode==='selection'?{type:'furniture',id:f.node.userData.id}:null;f.context.interiorView=mode==='interiorFlag'?{roomId:f.room.id}:null;HomeScene.prototype.updateOverheadStructures.call(f.context);assert.equal(f.node.visible,false,mode);assert.equal(f.node.userData.overheadCutawayHidden,true);assert.equal(plain.visible,true);assert.equal(f.context.furnitureData(f.node.userData.id).hidden,false);}f.context.cutaway=false;for(const edit of[false,true]){f.context.edit=edit;HomeScene.prototype.updateOverheadStructures.call(f.context);assert.equal(f.node.visible,true);}f.room.decor.items[0].hidden=true;HomeScene.prototype.updateOverheadStructures.call(f.context);assert.equal(f.node.visible,false);assert.equal(f.context.furnitureData(f.node.userData.id).hidden,true);}finally{disposeTree(f.group)}});
test('a broad thin ceiling cannot be revived by full-height back walls or selecting it in section',()=>{const f=fixture({y:2.55,axisY:.1});try{f.node.scale.x=3;f.node.scale.z=8;f.node.updateWorldMatrix(true,true);for(const clipHeight of[.3,2.5,2.8,Infinity])for(const mode of[{}, {edit:true},{selected:true},{interior:true}]){updateOverheadStructureVisibility(f.node,{cutaway:true,clipHeight,...mode});assert.equal(f.node.visible,false);assert.equal(f.node.userData.overheadCutawayHidden,true);}updateOverheadStructureVisibility(f.node,{cutaway:false,interior:true});assert.equal(f.node.visible,true);assert.equal(f.room.decor.items[0].hidden,false);}finally{disposeTree(f.group)}});

test('a lowered wallpanel-named beam remains visible and blocks walking, while the installed high beam does not',()=>{const high=fixture(),low=fixture({y:.7});try{HomeScene.prototype.updateOverheadStructures.call(high.context);assert.equal(HomeScene.prototype.interiorObstacles.call(high.context,high.room).length,0);assert.equal(updateOverheadStructureVisibility(low.node,{cutaway:true,clipHeight:.32}),true);assert.equal(low.node.visible,true);const obstacles=HomeScene.prototype.interiorObstacles.call(low.context,low.room);assert.equal(obstacles.length,1);assert.equal(HomeScene.prototype.interiorPointClear.call(low.context,low.room,{x:0,z:0},obstacles),false);assert.equal(HomeScene.prototype.interiorPointClear.call(low.context,low.room,{x:1.5,z:1.5},obstacles),true);}finally{disposeTree(high.group);disposeTree(low.group)}});
test('view-hidden beams remain physical for furniture placement instead of allowing tall wardrobes through them',()=>{const f=fixture({cabinet:true});try{HomeScene.prototype.updateOverheadStructures.call(f.context);assert.equal(f.node.visible,false);const cabinet=f.group.children.find(n=>n.userData.key==='synthetic_cabinet');assert.equal(HomeScene.prototype.furnitureFits.call(f.context,cabinet.userData.id,{x:0}),false);f.node.position.z=1;f.node.updateMatrixWorld(true);assert.equal(HomeScene.prototype.furnitureFits.call(f.context,cabinet.userData.id,{x:0}),true);}finally{disposeTree(f.group)}});
test('even a thin lowered bulkhead never becomes a standing floor for interior waypoint placement',()=>{const f=fixture({y:.1,axisY:.2});try{const roomRoot=new T.Group(),floor=new T.Mesh(new T.BoxGeometry(6,.1,6),new T.MeshStandardMaterial());floor.position.y=.06;floor.userData.roomSurface=true;roomRoot.add(floor,f.group);f.context.roomNodes.set(f.room.id,roomRoot);near(HomeScene.prototype.waypointFloorHeight.call(f.context,f.room.id),.11);disposeTree(floor);}finally{disposeTree(f.group)}});

test('automatic and exact-drop bulkheads start at ceiling elevation instead of the floor or wall-snapping path',()=>{const f=fixture();try{f.room.decor.items=[];for(const point of[null,{x:.2,z:.3}]){const at=point?placementForModelAt(f.layout,f.room.id,'ceiling_bulkhead',point):placementForModel(f.layout,f.room.id,'ceiling_bulkhead');assert.ok(at);near(at.y,2.28);if(point){near(at.x,point.x);near(at.z,point.z);}const room={...f.room,decor:{kind:'none',items:[{id:'added',model:'ceiling_bulkhead',...at}]}};const group=furnishingObject(room),bounds=new T.Box3().setFromObject(group);near(bounds.min.y,2.4);near(bounds.max.y,2.7);disposeTree(group);}}finally{disposeTree(f.group)}});
test('low rooms refuse a default bulkhead, while high doorways retain floor approach clearance below it',()=>{const f=fixture();try{f.room.decor.items=[];f.room.height=2.4;assert.equal(placementForModel(f.layout,f.room.id,'ceiling_bulkhead'),null);assert.equal(placementForModelAt(f.layout,f.room.id,'ceiling_bulkhead',{x:0,z:0}),null);f.room.height=2.7;f.room.openings=[{wall:0,type:'door',offset:.5,width:1}];const at=placementForModelAt(f.layout,f.room.id,'ceiling_bulkhead',{x:0,z:-2.6});assert.ok(at);near(at.y,2.28);}finally{disposeTree(f.group)}});
test('ceiling placement still refuses tall wardrobe intersections and leaves ordinary floor-model defaults unchanged',()=>{const f=fixture();try{f.room.decor.items=[{id:'cabinet',appearance:{type:'wardrobe',style:'flat_doors'},x:0,z:0,rotation:0,axisScale:{x:5,y:2.55/2.4,z:10}}];assert.equal(placementForModel(f.layout,f.room.id,'ceiling_bulkhead'),null);assert.equal(placementForModelAt(f.layout,f.room.id,'ceiling_bulkhead',{x:0,z:0}),null);f.room.decor.items=[];const chair=placementForModel(f.layout,f.room.id,'chair');assert.ok(chair);assert.equal(Object.hasOwn(chair,'y'),false);const wallpanel=placementForModel(f.layout,f.room.id,'wallpanel');assert.ok(wallpanel);assert.equal(wallpanel.y,0);}finally{disposeTree(f.group)}});

test('explicit section exits interior before applying roof state and never restores the saved full view afterward',()=>{
 const calls=[],view={cutaway:false,interiorView:{saved:{cutaway:false}},cancelInteriorEntry(){calls.push('cancel')},exitInterior(){calls.push('exit');this.cutaway=false;this.interiorView=null},updateCutaway(delta){calls.push(['update',delta,this.cutaway])}};
 assert.equal(HomeScene.prototype.setCutaway.call(view,true),true);assert.equal(view.interiorView,null);assert.deepEqual(calls,['cancel','exit',['update',10,true]]);assert.equal(view.renderDirty,true);assert.equal(view.shadowDirty,true);
 calls.length=0;assert.equal(HomeScene.prototype.setCutaway.call(view,false),false);assert.deepEqual(calls,['cancel',['update',10,false]]);
});

test('whole-house overview, top and edit expose rooms regardless of wall section toggle or ceiling selection',()=>{
 const f=fixture({y:2.55,cabinet:true});
 try {
  // A broad central ceiling and a narrow perimeter beam share the same
  // generic architectural model; neither may become a roof in overview.
  f.node.scale.x=3;f.node.scale.z=10;f.node.updateMatrixWorld(true);
  const cabinet=f.group.children.find(n=>n.userData.key==='synthetic_cabinet');
  const original=JSON.stringify(f.layout);
  for(const cutaway of [false,true])for(const mode of ['overview','top','edit']){
   Object.assign(f.context,{cutaway,top:mode==='top',edit:mode==='edit',interiorView:null,selected:{type:'furniture',id:f.node.userData.id}});
   f.node.visible=true;
   HomeScene.prototype.updateOverheadStructures.call(f.context);
   assert.equal(f.node.visible,false,`${mode}, section ${cutaway}: ceiling must not cover room`);
   assert.equal(f.node.userData.overheadCutawayHidden,true);
   assert.equal(cabinet.visible,true,'ordinary cabinet body and its top stay visible');
   assert.equal(JSON.stringify(f.layout),original,'view masks never change saved objects');
  }
 } finally {disposeTree(f.group)}
});

test('only entering the corresponding room restores its ceiling, and leaving hides it immediately',()=>{
 const f=fixture(),other=fixture();other.room={...other.room,id:'synthetic_other'};
 try {
  f.context.overheadStructures.push({room:other.room,node:other.node,wall:0});
  f.context.cutaway=false;
  for(const entered of [f.room.id,other.room.id]){
   f.context.interiorView={roomId:entered};
   HomeScene.prototype.updateOverheadStructures.call(f.context);
   assert.equal(f.node.visible,entered===f.room.id);
   assert.equal(other.node.visible,entered===other.room.id);
  }
  f.context.interiorView=null;HomeScene.prototype.updateOverheadStructures.call(f.context);
  assert.equal(f.node.visible,false);assert.equal(other.node.visible,false);
  f.room.decor.items[0].hidden=true;f.context.interiorView={roomId:f.room.id};
  HomeScene.prototype.updateOverheadStructures.call(f.context);
  assert.equal(f.node.visible,false,'user-hidden ceilings remain hidden inside');
 } finally {disposeTree(f.group);disposeTree(other.group)}
});

test('outside ceiling masking leaves low beams visible and retains physical collision bounds',()=>{
 const high=fixture({cabinet:true}),low=fixture({y:.7});
 try {
  high.context.cutaway=false;HomeScene.prototype.updateOverheadStructures.call(high.context);
  const cabinet=high.group.children.find(n=>n.userData.key==='synthetic_cabinet');
  assert.equal(high.node.visible,false);
  assert.equal(HomeScene.prototype.furnitureFits.call(high.context,cabinet.userData.id,{x:0}),false,'hidden roof still blocks a tall cabinet');
  low.context.cutaway=false;HomeScene.prototype.updateOverheadStructures.call(low.context);
  assert.equal(low.node.visible,true,'low structures remain visible');
 } finally {disposeTree(high.group);disposeTree(low.group)}
});
