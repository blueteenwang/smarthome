const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const Layout=require('../home-layout-model'),{buildRoomGeneration}=require('../lib/room-generation-model'),{createHomeLayoutStore}=require('../lib/services/home-layout-store'),{createRoomPhotos}=require('../lib/services/room-photos'),{createRoomGeneration}=require('../lib/services/room-generation');
const item=(name='Synthetic new furniture',extra={})=>({id:'model-forged-id',kind:'sofa',name,u:.5,v:.5,width:1,depth:.6,height:.8,...extra});
const observed=(name='Synthetic old furniture')=>({kind:'chair',name,x:2,z:2,y:0,width:.6,depth:.6,height:.8,rotation:0,color:'#aabbcc'});
async function fixture(t,{manual=false,none=false,dense=0}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-furniture-selection-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));const store=createHomeLayoutStore({dataDir});store.load();
 const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),room=layout.rooms[0];room.points=[{x:0,z:0},{x:8,z:0},{x:8,z:8},{x:0,z:8}];room.decor={kind:none?'none':'living',floor:'walnut',wallColor:'#123456',reconstruction:{items:Array.from({length:dense||1},()=>observed())}};
 if(manual)room.decor.items=[{id:'observed_0',hidden:true},{id:'manual_a',model:'desk',name:'Synthetic custom desk',x:1,z:1}];store.save(layout,0);
 const photos=createRoomPhotos({dataDir,store,normalize:async value=>value});await photos.upload(room.id,Buffer.from('synthetic-photo'));
 const catalog={devices:[{entity_id:'light.synthetic_new',space:{registryId:'synthetic-space',provenance:'ha-registry'}}]},config={ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/v1/chat/completions'}};
 const options={dataDir,store,photos,config,TokenUsage:{recordFromResponse(){}},request:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({floor:'tile',wallColor:'#ffffff',items:[item('Synthetic one'),item('Synthetic two',{u:.7})],devices:[{entityId:'device-1',u:.7,v:.7}]})}}]}))};
 const service=createRoomGeneration(options),job=service.start(room.id,{revision:store.get().revision,requestId:randomUUID(),catalog,consent:true,contextToken:service.get(room.id,catalog).contextToken});
 for(let i=0;i<100&&service.get(room.id,catalog).job.status!=='ready';i++)await new Promise(resolve=>setTimeout(resolve,3));assert.equal(service.get(room.id,catalog).job.status,'ready');
 const file=path.join(dataDir,'home3d-data',fs.readdirSync(path.join(dataDir,'home3d-data')).find(name=>name.startsWith('room-generation-')));
 return {store,service,catalog,job,roomId:room.id,file,before:store.get(),restart:()=>createRoomGeneration(options),record:()=>JSON.parse(fs.readFileSync(file,'utf8'))};
}
function failReceipt(t){const rename=fs.renameSync;let active=true,count=0;t.mock.method(fs,'renameSync',(from,to)=>{if(active&&String(to).includes('room-generation-')&&++count===2)throw Object.assign(Error('Synthetic final receipt failure'),{code:'EIO'});return rename(from,to)});return()=>{active=false}}
test('furniture review exposes only projected geometry and defaults every new placement to unconfirmed',async t=>{
 const f=await fixture(t),view=f.service.get(f.roomId,f.catalog).job.preview;assert.deepEqual(view.furnitureReview.map(row=>row.id),['furniture-1','furniture-2']);
 assert.ok(view.furnitureReview.every(row=>!row.defaultSelected&&row.placementStatus==='unconfirmed'&&row.mode==='replace-generated'));assert.deepEqual(Object.keys(view.furnitureReview[0]).sort(),['defaultSelected','geometry','id','kind','label','mode','placementStatus']);assert.equal(JSON.stringify(view).includes('model-forged-id'),false);
 const result=f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:['furniture-1','furniture-2']});assert.deepEqual(result.job.selectedFurnitureIds,['furniture-1','furniture-2']);assert.equal(result.layout.rooms[0].decor.reconstruction.items.length,2);assert.equal(result.layout.rooms[0].decor.floor,'walnut');
});
for(const mode of ['manual','none'])test(`${mode} furniture defaults are off; explicit selections append after preserved indices and undo exactly`,async t=>{
 const f=await fixture(t,{[mode]:true}),view=f.service.get(f.roomId,f.catalog).job.preview;assert.ok(view.furnitureReview.every(row=>!row.defaultSelected&&row.mode==='append-preserved'));
 const result=f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:[],furnitureIds:['furniture-2']});assert.deepEqual(result.layout.rooms[0].decor.reconstruction.items.slice(0,1),f.before.rooms[0].decor.reconstruction.items);assert.equal(result.layout.rooms[0].decor.reconstruction.items[1].name,'Synthetic two');assert.deepEqual(result.layout.rooms[0].decor.items,f.before.rooms[0].decor.items);assert.equal(result.layout.rooms[0].decor.kind,f.before.rooms[0].decor.kind);assert.deepEqual(result.job.selectedFurnitureIds,['furniture-2']);
 const undone=f.service.undo(f.roomId,f.job.id);assert.deepEqual(undone.layout.rooms,f.before.rooms);
});
test('an explicit empty furniture selection restores original furniture and style while selected devices still apply',async t=>{
 const f=await fixture(t),result=f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:[]});assert.deepEqual(result.layout.rooms[0].decor,f.before.rooms[0].decor);assert.deepEqual(result.job.selectedFurnitureIds,[]);assert.ok(result.layout.devices.some(device=>device.entityId==='light.synthetic_new'));
});
test('duplicate, unknown, nonarray or oversized furniture sets fail before intent or layout writes',async t=>{
 const f=await fixture(t),before=fs.readFileSync(f.file,'utf8');for(const furnitureIds of [null,'furniture-1',['model-forged-id'],['furniture-1','furniture-1'],Array(41).fill('furniture-1')])assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds}),error=>error.status===400);assert.equal(fs.readFileSync(f.file,'utf8'),before);assert.deepEqual(f.store.get(),f.before);
});
test('append capacity is old layer plus selected candidates; too many do not save a partial target',async t=>{
 const f=await fixture(t,{manual:true,dense:49});assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:['furniture-1','furniture-2']}),error=>error.status===400);assert.equal(Object.hasOwn(f.record(),'intent'),false);assert.deepEqual(f.store.get(),f.before);
 assert.equal(f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:['furniture-1']}).layout.rooms[0].decor.reconstruction.items.length,50);
});
test('two-group chosen target survives receipt failure and restart; changed either group conflicts and omitted retry is exact',async t=>{
 const f=await fixture(t,{manual:true}),clear=failReceipt(t);assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:[],furnitureIds:['furniture-2']}),error=>error.status===503);clear();const revision=f.store.get().revision,record=f.record();assert.equal(record.selectionVersion,2);assert.deepEqual(record.selectedFurnitureIds,['furniture-2']);assert.deepEqual(record.selectedDeviceIds,[]);assert.equal(record.intent.action,'apply');
 const restarted=f.restart();assert.throws(()=>restarted.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:['furniture-1']}),error=>error.status===409);assert.throws(()=>restarted.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new']}),error=>error.status===409);
 const recovered=restarted.apply(f.roomId,f.job.id,f.catalog);assert.equal(recovered.layout.revision,revision);assert.deepEqual(recovered.job.selectedFurnitureIds,['furniture-2']);assert.deepEqual(recovered.job.selectedDeviceIds,[]);assert.equal(Object.hasOwn(recovered.job,'applicationTarget'),false);
 const undoClear=failReceipt(t);assert.throws(()=>restarted.undo(f.roomId,f.job.id),error=>error.status===503);undoClear();const undone=f.restart().undo(f.roomId,f.job.id);assert.deepEqual(undone.layout.rooms,f.before.rooms);assert.deepEqual(undone.layout.devices,f.before.devices);
});
test('corrupt new furniture selection fields fail closed rather than being reinterpreted as legacy',async t=>{
 const f=await fixture(t);f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:[]});const record=f.record();delete record.selectedFurnitureIds;fs.writeFileSync(f.file,JSON.stringify(record));assert.throws(()=>f.restart().get(f.roomId,f.catalog),error=>error.status===503);
});
test('legacy device-only checkpoints and jobs without furniture review are not silently given furniture selection',async t=>{
 const f=await fixture(t),record=f.record();delete record.proposal.furnitureReview;fs.writeFileSync(f.file,JSON.stringify(record));assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{furnitureIds:[]}),error=>error.status===409);const applied=f.service.apply(f.roomId,f.job.id,f.catalog);assert.equal(Object.hasOwn(applied.job,'selectedFurnitureIds'),false);assert.equal(f.service.apply(f.roomId,f.job.id,f.catalog).layout.revision,applied.layout.revision);
});
test('invalid footprint, rotated corners and excessive vertical extent are unavailable rather than clamped into the room',()=>{
 const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),room=layout.rooms[0];room.points=[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}];
 const result=buildRoomGeneration(layout,room.id,{items:[item('Synthetic off edge',{u:.05,width:2}),item('Synthetic rotated',{u:.2,v:.2,width:2,depth:2,rotation:45}),item('Synthetic high',{y:2,height:2}),item('Synthetic valid')]},[]);
 assert.equal(result.furnitureReview.length,1);assert.equal(result.furnitureReview[0].id,'furniture-4');assert.equal(result.review.needsReview.furniture,3);assert.equal(result.review.suggested.furniture,1);
});

test('every shared whole-home reconstruction kind can become a local furniture candidate',()=>{
 const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),room=layout.rooms[0];
 room.points=[{x:0,z:0},{x:8,z:0},{x:8,z:8},{x:0,z:8}];
 // Check each type independently: combining all at one center is an invalid collision fixture.
 for(const kind of Layout.reconstructionKinds){const result=buildRoomGeneration(layout,room.id,{items:[item('Synthetic '+kind,{kind})]},[]);assert.equal(result.furnitureReview[0].kind,kind);assert.equal(result.items,1);}
});

test('a concave cutout cannot be bridged by a footprint whose four corners are inside, while exact wall-aligned edges are allowed',()=>{
 const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),room=layout.rooms[0];
 room.points=[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:3,z:4},{x:3,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];
 const result=buildRoomGeneration(layout,room.id,{items:[item('Synthetic bridge',{u:.5,v:.1875,width:3,depth:1.4}),item('Synthetic wall-aligned',{u:.5,v:.125,width:3,depth:1})]},[]);
 assert.deepEqual(result.furnitureReview.map(row=>row.label),['Synthetic wall-aligned']);assert.equal(result.review.needsReview.furniture,1);
});
