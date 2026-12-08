const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const Layout=require('../home-layout-model'),{createHomeLayoutStore}=require('../lib/services/home-layout-store'),{createRoomPhotos}=require('../lib/services/room-photos'),{createRoomGeneration}=require('../lib/services/room-generation');
async function until(check){for(let i=0;i<100;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,3))}throw Error('Synthetic fixture deadline')}
async function fixture(t){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-selection-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const store=createHomeLayoutStore({dataDir});store.load();const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),roomId=layout.rooms[0].id;
 layout.devices=[{entityId:'light.synthetic_inferred',roomId,x:0,z:0,y:.7,rotation:0,inferredPosition:true,appearance:{model:'light',color:'#abcdef'}},{entityId:'light.synthetic_manual',roomId,x:1,z:0,y:.7,rotation:0}];store.save(layout,0);
 const photos=createRoomPhotos({dataDir,store,normalize:async bytes=>bytes});await photos.upload(roomId,Buffer.from('synthetic-photo'));
 const catalog={devices:['new','inferred','manual','missing','hidden'].map(name=>({entity_id:'light.synthetic_'+name,attributes:{friendly_name:'Synthetic '+name},space:{registryId:'synthetic-space',provenance:'ha-registry'}}))};
 const next=store.get();next.hiddenDevices=['light.synthetic_hidden'];store.save(next,next.revision);
 const config={ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/v1/chat/completions'}};
 const options={dataDir,store,photos,config,TokenUsage:{recordFromResponse(){}},request:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({items:[{kind:'sofa',name:'Synthetic furniture',u:.4,v:.5}],devices:[{entityId:'device-1',u:.6,v:.6},{entityId:'device-2',u:.7,v:.7},{entityId:'device-3',u:.3,v:.3},{entityId:'device-5',u:.8,v:.8},{entityId:'synthetic-unknown-private',u:.2,v:.2}]})}}]}))};
 const service=createRoomGeneration(options),job=service.start(roomId,{revision:store.get().revision,requestId:randomUUID(),catalog,consent:true,contextToken:service.get(roomId,catalog).contextToken});
 await until(()=>service.get(roomId,catalog).job.status==='ready');
 const file=path.join(dataDir,'home3d-data',fs.readdirSync(path.join(dataDir,'home3d-data')).find(name=>name.startsWith('room-generation-')));
 return {dataDir,store,service,roomId,catalog,job,file,before:store.get(),restart:()=>createRoomGeneration(options),record:()=>JSON.parse(fs.readFileSync(file,'utf8'))};
}
function failReceipt(t){const original=fs.renameSync;let calls=0,enabled=true;t.mock.method(fs,'renameSync',(from,to)=>{if(enabled&&String(to).includes('room-generation-')&&++calls===2)throw Object.assign(Error('Synthetic receipt IO failure'),{code:'EIO'});return original(from,to)});return()=>{enabled=false}}
test('per-device review exposes only trusted candidates, labels and stable outcomes',async t=>{
 const f=await fixture(t),job=f.service.get(f.roomId,f.catalog).job,rows=job.preview.deviceReview;
 assert.deepEqual(rows.map(row=>[row.entityId,row.status,row.reason]),[['light.synthetic_new','added','suggested'],['light.synthetic_inferred','updated','suggested'],['light.synthetic_manual','manual','manual-preserved'],['light.synthetic_missing','unresolved','missing'],['light.synthetic_hidden','hidden','hidden-preserved']]);
 assert.equal(rows[0].label,'Synthetic new');assert.equal(JSON.stringify(job).includes('synthetic-unknown-private'),false);assert.equal(Object.hasOwn(job,'selectedDeviceIds'),false);
});
test('selecting a subset restores unchecked inferred devices while furniture remains adoptable and undo exact',async t=>{
 const f=await fixture(t),result=f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new'],furnitureIds:['furniture-1']});
 assert.deepEqual(result.job.selectedDeviceIds,['light.synthetic_new']);assert.equal(Object.hasOwn(result.job,'applicationTarget'),false);
 assert.deepEqual(result.layout.devices.find(d=>d.entityId==='light.synthetic_inferred'),f.before.devices.find(d=>d.entityId==='light.synthetic_inferred'));assert.ok(result.layout.devices.some(d=>d.entityId==='light.synthetic_new'));assert.equal(result.layout.rooms[0].decor.reconstruction.items.length,1);assert.deepEqual(result.layout.hiddenDevices,f.before.hiddenDevices);
 const undone=f.service.undo(f.roomId,f.job.id);assert.deepEqual(undone.layout.devices,f.before.devices);assert.deepEqual(undone.layout.rooms,f.before.rooms);
});
test('empty device selection applies furniture only, omission defaults to all suggestions',async t=>{
 for(const empty of [true,false]){const f=await fixture(t),result=f.service.apply(f.roomId,f.job.id,f.catalog,empty?{deviceIds:[],furnitureIds:['furniture-1']}:{furnitureIds:['furniture-1']});assert.equal(result.layout.devices.some(d=>d.entityId==='light.synthetic_new'),!empty);assert.equal(result.layout.rooms[0].decor.reconstruction.items.length,1);assert.equal(result.job.selectedDeviceIds.length,empty?0:2);if(empty)assert.deepEqual(result.layout.devices,f.before.devices)}
});
test('invalid, duplicate or non-suggested IDs fail before any chosen-target intent or layout write',async t=>{
 const f=await fixture(t),old=fs.readFileSync(f.file,'utf8');
 for(const options of [null,{unexpected:[]},{deviceIds:null},{deviceIds:['light.synthetic_new','light.synthetic_new']},{deviceIds:['light.synthetic_manual']},{deviceIds:['light.synthetic_hidden']},{deviceIds:['light.synthetic_missing']},{deviceIds:['light.synthetic_foreign']}])assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,options),error=>error.status===400);
 assert.deepEqual(f.store.get(),f.before);assert.equal(fs.readFileSync(f.file,'utf8'),old);
});
test('chosen target and selection survive lost receipt and restart; omission restores it and a different selection conflicts',async t=>{
 const f=await fixture(t),clear=failReceipt(t);assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:[]}),error=>error.status===503);clear();
 const persisted=f.record(),revision=f.store.get().revision;assert.equal(revision,f.before.revision+1);assert.deepEqual(persisted.selectedDeviceIds,[]);assert.equal(persisted.intent.action,'apply');assert.deepEqual(persisted.applicationTarget.devices,f.before.devices);
 const restarted=f.restart(),view=restarted.get(f.roomId,f.catalog).job;assert.equal(view.recoveryCommitted,true);assert.equal(view.recoveryPending,true);assert.deepEqual(view.selectedDeviceIds,[]);assert.equal(Object.hasOwn(view,'applicationTarget'),false);
 assert.throws(()=>restarted.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new']}),error=>error.status===409);
 const recovered=restarted.apply(f.roomId,f.job.id,f.catalog);assert.equal(recovered.layout.revision,revision);assert.equal(recovered.job.recoveryPending,false);assert.deepEqual(recovered.layout.devices,f.before.devices);
 assert.equal(restarted.apply(f.roomId,f.job.id,f.catalog,{deviceIds:[]}).layout.revision,revision);assert.throws(()=>restarted.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new']}),error=>error.status===409);
});
test('a stored choice cannot be overwritten by later independent layout edits or corrupt chosen target data',async t=>{
 const f=await fixture(t),clear=failReceipt(t);assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new']}));clear();
 const changed=f.store.get();changed.name='Synthetic independent edit';f.store.save(changed,changed.revision);const current=f.store.get();assert.throws(()=>f.restart().apply(f.roomId,f.job.id,f.catalog),error=>error.status===409);assert.deepEqual(f.store.get(),current);
 const record=f.record();record.applicationTarget.devices=[];fs.writeFileSync(f.file,JSON.stringify(record));assert.throws(()=>f.restart().get(f.roomId,f.catalog),error=>error.status===503);assert.deepEqual(f.store.get(),current);
});
test('chosen sets are order independent; legacy jobs without deviceReview retain default compatibility but reject explicit selection',async t=>{
 const f=await fixture(t),result=f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new','light.synthetic_inferred']});assert.equal(f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_inferred','light.synthetic_new']}).layout.revision,result.layout.revision);
 const legacy=await fixture(t),record=legacy.record();delete record.proposal.deviceReview;fs.writeFileSync(legacy.file,JSON.stringify(record));assert.throws(()=>legacy.service.apply(legacy.roomId,legacy.job.id,legacy.catalog,{deviceIds:[]}),error=>error.status===409);const applied=legacy.service.apply(legacy.roomId,legacy.job.id,legacy.catalog);assert.equal(applied.layout.devices.some(d=>d.entityId==='light.synthetic_new'),true);assert.equal(Object.hasOwn(applied.job,'selectedDeviceIds'),false);
});

test('selection intent must persist successfully before any layout write',async t=>{
 const f=await fixture(t),original=fs.renameSync;let fail=true;
 t.mock.method(fs,'renameSync',(from,to)=>{if(fail&&String(to).includes('room-generation-'))throw Object.assign(Error('Synthetic intent IO failure'),{code:'EIO'});return original(from,to)});
 assert.throws(()=>f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:[]}),error=>error.status===503);assert.deepEqual(f.store.get(),f.before);assert.equal(Object.hasOwn(f.record(),'selectedDeviceIds'),false);assert.equal(Object.hasOwn(f.record(),'applicationTarget'),false);assert.equal(Object.hasOwn(f.record(),'intent'),false);
 fail=false;const saved=f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new']});assert.equal(saved.layout.revision,f.before.revision+1);
});
test('undo of a chosen subset recovers its own lost receipt across restart without another revision',async t=>{
 const f=await fixture(t);const applied=f.service.apply(f.roomId,f.job.id,f.catalog,{deviceIds:['light.synthetic_new']}),clear=failReceipt(t);
 assert.throws(()=>f.service.undo(f.roomId,f.job.id),error=>error.status===503);clear();const revision=f.store.get().revision;assert.equal(revision,applied.layout.revision+1);assert.equal(f.record().intent.action,'undo');
 const recovered=f.restart().undo(f.roomId,f.job.id);assert.equal(recovered.layout.revision,revision);assert.deepEqual(recovered.layout.devices,f.before.devices);assert.deepEqual(recovered.layout.rooms,f.before.rooms);assert.deepEqual(recovered.job.selectedDeviceIds,['light.synthetic_new']);assert.equal(recovered.job.recoveryPending,false);
});
