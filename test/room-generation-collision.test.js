const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const Layout=require('../home-layout-model');
const {buildRoomGeneration,furnitureFits,furnitureOverlap,preservedFurniture,furnitureSelectionConflicts}=require('../lib/room-generation-model');
const {createHomeLayoutStore}=require('../lib/services/home-layout-store');
const {createRoomPhotos}=require('../lib/services/room-photos');
const {createRoomGeneration}=require('../lib/services/room-generation');
function fixture(){const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),room=layout.rooms[0];room.points=[{x:0,z:0},{x:8,z:0},{x:8,z:8},{x:0,z:8}];return {layout,room};}
const suggested=(name,patch={})=>({kind:'desk',name,u:.5,v:.5,width:1,depth:.6,height:.8,...patch});
const placed=(patch={})=>({kind:'desk',name:'Synthetic retained desk',x:4,z:4,y:0,width:1,depth:.6,height:.8,rotation:0,color:'#aabbcc',...patch});
test('positive rotated footprint intersection blocks defaults without silently moving either candidate',()=>{
 const {layout,room}=fixture(),raw={items:[suggested('Synthetic desk A',{rotation:35}),suggested('Synthetic desk B',{rotation:-35}),suggested('Synthetic plant',{kind:'plant',u:.8,v:.8,width:.3,depth:.3,height:.6})]},before=JSON.stringify(layout);
 const result=buildRoomGeneration(layout,room.id,raw,[]);
 assert.equal(JSON.stringify(layout),before);assert.equal(result.items,1);assert.equal(result.review.needsReview.furniture,2);
 assert.equal(result.furnitureReview.length,3);assert.equal(result.furnitureReview[0].defaultSelected,false);assert.deepEqual(result.furnitureReview[0].conflictsWith,['furniture-2']);assert.deepEqual(result.furnitureReview[1].conflictsWith,['furniture-1']);assert.equal(result.furnitureReview[0].item.x,4);
 assert.equal(result.layout.rooms[0].decor.reconstruction.items[0].kind,'plant');
});
test('vertical separation and exact contact are not collisions while broad overlapping boxes are',()=>{
 const a=placed();assert.equal(furnitureOverlap(a,placed({x:5})),false);assert.equal(furnitureOverlap(a,placed({y:.8})),false);assert.equal(furnitureOverlap(a,placed({y:.79})),true);
 for(const rotation of [-75,-45,0,35,90,150])assert.equal(furnitureOverlap({...a,rotation},placed({rotation})),true);
 const {layout,room}=fixture(),result=buildRoomGeneration(layout,room.id,{items:[suggested('Synthetic table'),suggested('Synthetic suspended vent',{kind:'vent',y:1.8,height:.2})]},[]);
 assert.equal(result.items,2);assert.equal(furnitureSelectionConflicts(room,result.furnitureReview.map(row=>row.item)).length,0);
});
test('visible preserved measured furniture and manual overrides are protected; hidden old items do not occupy space',()=>{
 const {layout,room}=fixture();room.decor={kind:'none',reconstruction:{items:[placed()]},items:[{id:'observed_0',x:5,z:4,scale:2}]};
 let result=buildRoomGeneration(layout,room.id,{items:[suggested('Synthetic colliding suggestion',{u:5/8})]},[]);
 assert.equal(result.furnitureReview[0].blockedReason,'overlap-preserved');assert.equal(result.furnitureReview[0].defaultSelected,false);assert.equal(furnitureSelectionConflicts(room,[result.furnitureReview[0].item],{preserveExisting:true}).length,1);
 assert.equal(preservedFurniture(room)[0].width,2);assert.equal(preservedFurniture(room)[0].x,5);
 room.decor.items[0].hidden=true;result=buildRoomGeneration(layout,room.id,{items:[suggested('Synthetic unoccupied suggestion',{u:5/8})]},[]);
 assert.equal(result.furnitureReview[0].blockedReason,undefined);assert.equal(preservedFurniture(room).length,0);
});
test('concave and rotated boundaries remain validated independently from collisions',()=>{
 const {room}=fixture();room.points=[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:3,z:4},{x:3,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];
 assert.equal(furnitureFits(placed({x:2,z:.75,width:3,depth:1.4}),room),false);
 assert.equal(furnitureFits(placed({x:2,z:.5,width:3,depth:1}),room),true);
});
test('unknown-size custom manual models are honestly marked for review, never given a fabricated footprint',()=>{
 const {layout,room}=fixture();room.decor={kind:'none',items:[{id:'manual_desk',model:'desk',x:1,z:1}]};
 const result=buildRoomGeneration(layout,room.id,{items:[suggested('Synthetic proposed desk')]},[]);
 assert.equal(result.furnitureReview[0].defaultSelected,false);assert.equal(result.furnitureReview[0].needsReviewReason,'manual-footprint-unverified');assert.deepEqual(preservedFurniture(room),[]);
});
async function serviceFixture(t,{preserved=false}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-furniture-collision-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const store=createHomeLayoutStore({dataDir});store.load();const {layout,room}=fixture();
 if(preserved)room.decor={kind:'none',reconstruction:{items:[placed()]}};
 store.save(layout,0);const photos=createRoomPhotos({dataDir,store,normalize:async b=>b});await photos.upload(room.id,Buffer.from('synthetic-image'));
 const catalog={devices:[]},service=createRoomGeneration({dataDir,store,photos,config:{ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/v1/chat/completions'}},TokenUsage:{recordFromResponse(){}},request:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({items:[suggested('Synthetic A'),suggested('Synthetic B',{rotation:35})],devices:[]})}}]}))});
 const job=service.start(room.id,{revision:store.get().revision,requestId:randomUUID(),catalog,consent:true,contextToken:service.get(room.id,catalog).contextToken});
 for(let i=0;i<100&&service.get(room.id,catalog).job.status==='running';i++)await new Promise(r=>setTimeout(r,3));
 assert.equal(service.get(room.id,catalog).job.status,'ready');return {service,store,catalog,roomId:room.id,job,before:store.get()};
}
test('actual apply rejects a conflicting explicit set before writing, but permits a single nonconflicting alternative',async t=>{
 const f=await serviceFixture(t),rows=f.service.get(f.roomId,f.catalog).job.preview.furnitureReview;
 assert.equal(rows.every(row=>!row.defaultSelected),true);assert.deepEqual(rows[0].conflictsWith,['furniture-2']);
 assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:['furniture-1','furniture-2']}),e=>e.status===400);
 assert.deepEqual(f.store.get(),f.before);
 const result=f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:['furniture-2']});assert.equal(result.layout.rooms[0].decor.reconstruction.items.length,1);assert.equal(result.layout.rooms[0].decor.reconstruction.items[0].name,'Synthetic B');
});
test('actual apply cannot bypass a preserved furniture collision by explicitly selecting one candidate',async t=>{
 const f=await serviceFixture(t,{preserved:true});assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:['furniture-1']}),e=>e.status===400);assert.deepEqual(f.store.get(),f.before);
 const result=f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:[]});assert.deepEqual(result.layout.rooms[0].decor,f.before.rooms[0].decor);
});
