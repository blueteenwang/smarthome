const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const Layout=require('../home-layout-model'),{createHomeLayoutStore}=require('../lib/services/home-layout-store'),{createRoomPhotos}=require('../lib/services/room-photos'),{createRoomGeneration}=require('../lib/services/room-generation');
async function fixture(t,{items}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-placement-review-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const store=createHomeLayoutStore({dataDir});store.load();const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic living room'}]),roomId=layout.rooms[0].id;
 layout.rooms[0].points=[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}];layout.devices=[{entityId:'media_player.synthetic_tv',roomId,x:1,z:1,y:.35,rotation:0,inferredPosition:true}];store.save(layout,0);
 const photos=createRoomPhotos({dataDir,store,normalize:async bytes=>bytes});await photos.upload(roomId,Buffer.from('synthetic-image'));
 let requests=0;const config={ai:{model:'synthetic-vision',baseUrl:'https://synthetic.invalid/v1/chat/completions'}},catalog={devices:[{entity_id:'media_player.synthetic_tv',attributes:{friendly_name:'Synthetic TV'},space:{id:'synthetic-space'}}]};
 const options={dataDir,store,photos,config,TokenUsage:{recordFromResponse(){}},request:async()=>{requests++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({items:items||[{kind:'tvwall',name:'Synthetic television wall',u:.7,v:.25,y:0,width:2,depth:.3,height:1.8,rotation:0}],devices:[]})}}]}));}};
 const service=createRoomGeneration(options),job=service.start(roomId,{revision:store.get().revision,requestId:randomUUID(),catalog,consent:true,contextToken:service.get(roomId,catalog).contextToken});
 for(let i=0;i<100&&service.get(roomId,catalog).job.status==='running';i++)await new Promise(r=>setTimeout(r,3));
 assert.equal(service.get(roomId,catalog).job.status,'ready');
 const file=path.join(dataDir,'home3d-data','room-generation-'+createHash('sha256').update(roomId).digest('hex').slice(0,20)+'.json');
 return {dataDir,store,roomId,catalog,job,service,options,file,requests:()=>requests,before:store.get()};
}
test('new photo television placement remains unconfirmed and implicit apply keeps old geometry and HA television position',async t=>{
 const f=await fixture(t),preview=f.service.get(f.roomId,f.catalog).job.preview,row=preview.furnitureReview[0];
 assert.equal(row.placementStatus,'unconfirmed');assert.equal(row.defaultSelected,false);assert.deepEqual(Object.keys(row.geometry).sort(),['depth','height','rotation','width','x','y','z']);
 const result=f.service.apply(f.roomId,f.job.id,f.catalog);
 assert.deepEqual(result.layout.rooms[0],f.before.rooms[0]);assert.deepEqual(result.layout.devices,f.before.devices);assert.deepEqual(result.job.selectedFurnitureIds,[]);assert.equal(f.requests(),1);
});
test('explicit furniture selection confirms only the shown candidate; receipt replay and restart do not duplicate or move HA devices',async t=>{
 const f=await fixture(t),row=f.service.get(f.roomId,f.catalog).job.preview.furnitureReview[0],result=f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:[],furnitureIds:[row.id]});
 assert.equal(result.layout.rooms[0].decor.reconstruction.items[0].kind,'tvwall');assert.deepEqual(result.layout.devices,f.before.devices);
 const restored=createRoomGeneration(f.options),replayed=restored.apply(f.roomId,f.job.id,f.catalog);
 assert.deepEqual(replayed.layout,result.layout);assert.equal(replayed.layout.revision,result.layout.revision);assert.equal(f.requests(),1);
 assert.deepEqual(restored.undo(f.roomId,f.job.id).layout.rooms,f.before.rooms);
});
test('missing sofa coordinates remain a safe diagnostic and cannot expose raw fields as authority',async t=>{
 const f=await fixture(t,{items:[{kind:'sofa',name:'Synthetic sofa',width:2,depth:.8,height:.8,token:'synthetic-not-public',geometry:{x:0,z:0},confidence:1}]}),preview=f.service.get(f.roomId,f.catalog).job.preview;
 assert.equal(preview.furnitureDiagnosticsVersion,1);assert.equal(preview.furnitureDiagnostics.length,1);assert.equal(preview.furnitureDiagnostics[0].kind,'sofa');assert.equal(preview.furnitureDiagnostics[0].status,'unlocated');assert.equal(preview.furnitureDiagnostics[0].reason,'invalid-position');
 assert.equal(preview.furnitureReview.length,0);assert.doesNotMatch(JSON.stringify(preview),/synthetic-not-public|confidence/);
});
test('uncommitted legacy ready proposals are projected unconfirmed and omitted choice cannot adopt them',async t=>{
 const f=await fixture(t),record=JSON.parse(fs.readFileSync(f.file));const row=record.proposal.furnitureReview[0];delete row.placementStatus;row.defaultSelected=true;
 record.proposal.layout.rooms[0].decor={kind:'auto',reconstruction:{items:[row.item]}};delete record.proposal.furnitureDiagnostics;delete record.proposal.furnitureDiagnosticsVersion;
 fs.writeFileSync(f.file,JSON.stringify(record));const restored=createRoomGeneration(f.options),preview=restored.get(f.roomId,f.catalog).job.preview;
 assert.equal(preview.furnitureReview[0].placementStatus,'unconfirmed');assert.equal(preview.furnitureReview[0].defaultSelected,false);
 const result=restored.apply(f.roomId,f.job.id,f.catalog);assert.deepEqual(result.layout.rooms,f.before.rooms);assert.equal(f.requests(),1);
});


test('already committed legacy intent keeps its exact furniture target and completes receipt without a new write',async t=>{
 const f=await fixture(t),record=JSON.parse(fs.readFileSync(f.file));const row=record.proposal.furnitureReview[0];delete row.placementStatus;row.defaultSelected=true;
 record.proposal.layout.rooms[0].decor={kind:'auto',reconstruction:{items:[row.item]}};
 const target=Layout.validate(record.proposal.layout),targetHash=createHash('sha256').update(JSON.stringify({...target,revision:0})).digest('hex');
 record.intent={action:'apply',expectedRevision:record.revision,targetHash};fs.writeFileSync(f.file,JSON.stringify(record));
 const written=f.store.save(target,record.revision),restored=createRoomGeneration(f.options),result=restored.apply(f.roomId,f.job.id,f.catalog);
 assert.deepEqual(result.layout,written);assert.equal(result.layout.revision,written.revision);assert.equal(result.job.recoveryPending,false);assert.equal(f.requests(),1);
});
