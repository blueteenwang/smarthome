const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const Layout=require('../home-layout-model'),{createHomeLayoutStore}=require('../lib/services/home-layout-store'),{createRoomPhotos,normalizePhoto}=require('../lib/services/room-photos'),{createRoomGeneration}=require('../lib/services/room-generation');
async function until(check){for(let i=0;i<200;i++){if(check())return;await new Promise(r=>setTimeout(r,5))}throw Error('fixture deadline')}
async function fixture(t,respond){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'room-generation-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const store=createHomeLayoutStore({dataDir});store.load();const layout=Layout.schematic([{id:'fixture-living',name:'演示客厅'},{id:'fixture-study',name:'演示书房'}]);store.save(layout,0);const roomId=store.get().rooms[0].id;
 const photos=createRoomPhotos({dataDir,store,normalize:async b=>b});await photos.upload(roomId,Buffer.from('synthetic-photo-one'));await photos.upload(roomId,Buffer.from('synthetic-photo-two'));
 const records=[],requests=[];const config={ai:{model:'fixture-configured-vision',baseUrl:'https://model.example.invalid/v1/chat/completions',apiKey:'fixture-secret'}};
 const service=createRoomGeneration({dataDir,store,photos,config,TokenUsage:{recordFromResponse(...args){records.push(args)}},request:async(url,options)=>{requests.push(JSON.parse(options.body));return respond?respond(options):new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({summary:'fixture scene',items:[{kind:'sofa',name:'演示沙发',u:.3,v:.4,width:2,depth:.8,height:.8,color:'#ccddee'}],devices:[{entityId:'device-1',u:.7,v:.5},{entityId:'light.invented',u:.5,v:.5}]})}}]}),{status:200})}});
 const catalog={devices:[{entity_id:'light.fixture',attributes:{friendly_name:'演示灯'},space:{id:'fixture-living'}},{entity_id:'climate.fixture',attributes:{friendly_name:'演示空调'},space:{id:'fixture-living'}},{entity_id:'fan.inferred',attributes:{friendly_name:'演示风扇'},space:{id:'fixture-living',provenance:'name-inference'}}]};
 return {service,store,photos,roomId,catalog,records,requests,dataDir,config,start(){return service.start(roomId,{revision:store.get().revision,requestId:randomUUID(),catalog,consent:true,contextToken:service.get(roomId,catalog).contextToken})}};
}
test('configured model fuses multiple photos; application is persistent, scoped to one room and undoable',async t=>{
 const f=await fixture(t);const before=f.store.get(),job=f.start();await until(()=>f.service.get(f.roomId).job.status==='ready');
 assert.deepEqual(f.store.get(),before,'generation cannot silently overwrite layout');assert.equal(f.requests.length,1);assert.equal(f.requests[0].model,f.config.ai.model);assert.equal(f.requests[0].messages[0].content.filter(v=>v.type==='image_url').length,2);assert.equal(f.records[0][1],'room_reconstruction');
 const result=f.service.apply(f.roomId,job.id,f.catalog,{furnitureIds:['furniture-1']});assert.equal(result.layout.rooms[0].decor.reconstruction.items.length,1);assert.deepEqual(result.layout.rooms[1],before.rooms[1]);assert.equal(result.layout.devices.some(d=>d.entityId==='light.invented'),false);assert.equal(result.layout.devices.some(d=>d.entityId==='fan.inferred'),false);assert.equal(result.layout.devices.some(d=>d.entityId==='climate.fixture'),false,'missing model coordinates must not synthesize a device position');assert.equal(result.job.preview.review.needsReview.devices,1);
 const reloaded=createHomeLayoutStore({dataDir:f.dataDir});reloaded.load();assert.deepEqual(reloaded.get(),result.layout);
 const reverted=f.service.undo(f.roomId,job.id);assert.deepEqual(reverted.layout.rooms,before.rooms);assert.deepEqual(reverted.layout.devices,before.devices);
});
test('photo changes and concurrent layout edits reject stale proposals without losing user changes',async t=>{
 const f=await fixture(t);let job=f.start();await until(()=>f.service.get(f.roomId).job.status==='ready');await f.photos.upload(f.roomId,Buffer.from('synthetic-new'));assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),/照片或模型已改变/);
 job=f.start();await until(()=>f.service.get(f.roomId).job.status==='ready');const current=f.store.get();current.name='Changed fixture';f.store.save(current,current.revision);assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),/空间、照片或模型已改变/);assert.equal(f.store.get().name,'Changed fixture');
});
test('invalid model output fails without changing layout; cancellation stops an in-flight job',async t=>{
 const f=await fixture(t,async()=>new Response(JSON.stringify({choices:[{message:{content:'not JSON'}}]})));const before=f.store.get();f.start();await until(()=>f.service.get(f.roomId).job.status==='failed');assert.deepEqual(f.store.get(),before);
 const c=await fixture(t,options=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('aborted')))));c.start();c.service.cancel(c.roomId);await until(()=>c.service.get(c.roomId).job.status==='cancelled');assert.equal(c.service.get(c.roomId).job.preview,null);
});
test('photo groups survive reload; remove supports undo and invalid image bytes are rejected',async t=>{
 const f=await fixture(t);const list=f.photos.list(f.roomId);assert.equal(list.length,2);f.photos.remove(f.roomId,list[0].id);assert.equal(f.photos.list(f.roomId).length,1);assert.throws(()=>f.photos.image(list[0].id));f.photos.restore(f.roomId,list[0].id);assert.equal(f.photos.list(f.roomId).length,2);
 const second=createRoomPhotos({dataDir:f.dataDir,store:f.store});assert.deepEqual(second.list(f.roomId),f.photos.list(f.roomId));assert.equal(second.list(f.store.get().rooms[1].id).length,0);await assert.rejects(normalizePhoto(Buffer.from('not an image')));
});
test('generation requires exact explicit consent; ordinary photo upload and GET do not invoke a model',async t=>{
 const f=await fixture(t);const state=f.service.get(f.roomId,f.catalog);assert.equal(state.consentRequired,true);assert.equal(state.sendPhotoCount,2);assert.equal(f.requests.length,0);
 const input={revision:f.store.get().revision,requestId:randomUUID(),catalog:f.catalog};
 assert.throws(()=>f.service.start(f.roomId,input),error=>error.status===403);
 assert.throws(()=>f.service.start(f.roomId,{...input,consent:true,contextToken:'forged'}),error=>error.status===409);
 await f.photos.upload(f.roomId,Buffer.from('synthetic-later-photo'));
 assert.throws(()=>f.service.start(f.roomId,{...input,consent:true,contextToken:state.contextToken}),error=>error.status===409);assert.equal(f.requests.length,0);
});
test('generation sends temporary references instead of HA identifiers, names or credentials',async t=>{
 const f=await fixture(t);f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');
 const payload=JSON.stringify(f.requests[0]);for(const secret of ['light.fixture','climate.fixture','fixture-secret','演示客厅','演示灯',...f.photos.list(f.roomId).map(p=>p.id)])assert.equal(payload.includes(secret),false,secret);
 assert.equal(payload.includes('device-1'),true);
});
for(const change of ['photos','layout','model','catalog','cancel'])test(`generation rejects late ${change} results without changing the saved layout`,async t=>{
 let release;const f=await fixture(t,async()=>{await new Promise(resolve=>release=resolve);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({items:[{kind:'sofa',name:'Synthetic sofa',u:.3,v:.4}]})}}]}))});const before=f.store.get();
 const input={revision:before.revision,requestId:randomUUID(),catalog:f.catalog,consent:true,contextToken:f.service.get(f.roomId,f.catalog).contextToken,readCatalog:async()=>f.catalog};f.service.start(f.roomId,input);
 if(change==='photos')await f.photos.upload(f.roomId,Buffer.from('synthetic-changed-photo'));
 if(change==='layout'){const next=f.store.get();next.name='Synthetic newer layout';f.store.save(next,next.revision)}
 if(change==='model')f.config.ai.model='synthetic-new-model';
 if(change==='catalog')f.catalog.devices=[];
 if(change==='cancel')f.service.cancel(f.roomId);
 const expected=f.store.get();release();await until(()=>f.service.get(f.roomId,f.catalog).job.status!=='running');const state=f.service.get(f.roomId,f.catalog);assert.equal(state.job.status,change==='cancel'?'cancelled':'failed');assert.equal(state.job.preview,null);assert.deepEqual(f.store.get(),expected);
});
test('same-asset generation has unique cancellation identity and old cancel cannot revoke the new task',async t=>{
 const f=await fixture(t);const first=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');const second=f.start();assert.notEqual(first.contextToken,second.contextToken);assert.equal(f.service.cancel(f.roomId,{contextToken:first.contextToken}),null);await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');assert.equal(f.service.get(f.roomId,f.catalog).job.id,second.id);
});
function receiptFailure(t){
 const rename=fs.renameSync;let writes=0,enabled=true;
 t.mock.method(fs,'renameSync',(from,to)=>{if(enabled&&path.basename(String(to)).startsWith('room-generation-')&&++writes===2)throw Object.assign(Error('Synthetic final receipt failure'),{code:'EIO'});return rename(from,to)});
 return ()=>enabled=false;
}
for(const action of ['apply','undo'])test(`${action} recovers an exact durable intent after restart without another layout revision`,async t=>{
 const f=await fixture(t);const job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');
 if(action==='undo')f.service.apply(f.roomId,job.id,f.catalog);
 const before=f.store.get(),clearFault=receiptFailure(t);
 assert.throws(()=>f.service[action](f.roomId,job.id,f.catalog),error=>error.status===503&&!error.message.includes('Synthetic'));
 const committed=f.store.get();assert.equal(committed.revision,before.revision+1);assert.equal(f.service.get(f.roomId,f.catalog).job.recoveryPending,true);clearFault();
 const restored=createRoomGeneration({dataDir:f.dataDir,store:f.store,photos:f.photos,config:f.config,TokenUsage:{}});
 const result=restored[action](f.roomId,job.id,f.catalog);assert.deepEqual(result.layout,committed);assert.equal(result.job.status,action==='apply'?'applied':'undone');assert.equal(result.job.recoveryPending,false);assert.equal(restored[action](f.roomId,job.id,f.catalog).layout.revision,committed.revision);
});
test('lost apply receipt cannot overwrite a later local edit',async t=>{
 const f=await fixture(t);const job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');const clearFault=receiptFailure(t);assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog));clearFault();
 const next=f.store.get();next.name='Synthetic independent edit';f.store.save(next,next.revision);const current=f.store.get();assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),error=>error.status===409);assert.deepEqual(f.store.get(),current);
});
test('damaged recovery intent returns 503 without declaring success or changing the layout',async t=>{
 const f=await fixture(t);const job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');const clearFault=receiptFailure(t);assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog));clearFault();
 const files=fs.readdirSync(path.join(f.dataDir,'home3d-data'));const file=path.join(f.dataDir,'home3d-data',files.find(name=>name.startsWith('room-generation-'))),record=JSON.parse(fs.readFileSync(file,'utf8'));record.intent.targetHash='corrupt';fs.writeFileSync(file,JSON.stringify(record));const before=f.store.get();
 assert.throws(()=>f.service.get(f.roomId,f.catalog),error=>error.status===503);assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),error=>error.status===503);assert.deepEqual(f.store.get(),before);
});

function jobRecord(f){const directory=path.join(f.dataDir,'home3d-data');const file=path.join(directory,fs.readdirSync(directory).find(name=>name.startsWith('room-generation-')));return {file,record:JSON.parse(fs.readFileSync(file,'utf8'))};}
test('public review exposes only validated classification counts, never private candidate IDs or raw model authority',async t=>{
 const f=await fixture(t);f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');
 const {file,record}=jobRecord(f);assert.equal(record.proposal.review.version,1);
 record.proposal.review.candidateIds=['light.synthetic_private'];record.proposal.review.preserved.deviceIds=['light.synthetic_private'];fs.writeFileSync(file,JSON.stringify(record));
 const publicJob=f.service.get(f.roomId,f.catalog).job;
 assert.equal(publicJob.preview.review.suggested.devicePositionsAdded,1);assert.equal(publicJob.preview.review.needsReview.devices,1);
 assert.equal(publicJob.preview.review.rejected.devices,1);assert.equal(publicJob.preview.review.candidateIds,undefined);assert.equal(publicJob.preview.review.preserved.deviceIds,undefined);
 assert.equal(JSON.stringify(publicJob).includes('light.synthetic_private'),false);assert.equal(publicJob.before,undefined);assert.equal(publicJob.proposal,undefined);
 assert.notEqual(publicJob.preview.summary,'fixture scene','model-provided prose cannot replace deterministic review facts');
 const prompt=f.requests[0].messages[0].content[0].text;assert.match(prompt,/临时编号/);assert.match(prompt,/未知位置不返回/);assert.match(prompt,/照片x\/y只是图像坐标/);
});
test('legacy ready jobs remain readable but cannot apply an unreviewed old proposal or lose their photos',async t=>{
 const f=await fixture(t),job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');const {file,record}=jobRecord(f);delete record.proposal.review;fs.writeFileSync(file,JSON.stringify(record));
 const before=f.store.get(),photos=f.photos.list(f.roomId);assert.equal(f.service.get(f.roomId,f.catalog).job.preview.review,undefined);
 assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),error=>error.status===409&&/重新生成/.test(error.message));
 assert.deepEqual(f.store.get(),before);assert.deepEqual(f.photos.list(f.roomId),photos);assert.equal(f.service.get(f.roomId,f.catalog).job.status,'ready');
});
test('legacy applied history retains exact undo even without classification review',async t=>{
 const f=await fixture(t),before=f.store.get(),job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');f.service.apply(f.roomId,job.id,f.catalog);
 const {file,record}=jobRecord(f);delete record.proposal.review;fs.writeFileSync(file,JSON.stringify(record));
 assert.equal(f.service.get(f.roomId,f.catalog).job.status,'applied');const result=f.service.undo(f.roomId,job.id);assert.equal(result.job.status,'undone');assert.deepEqual(result.layout.rooms,before.rooms);assert.deepEqual(result.layout.devices,before.devices);
});
test('an existing legacy durable apply intent recovers its original exact target before the new review requirement',async t=>{
 const f=await fixture(t),job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');const clearFault=receiptFailure(t);assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog));clearFault();
 const committed=f.store.get(),{file,record}=jobRecord(f);delete record.proposal.review;fs.writeFileSync(file,JSON.stringify(record));
 assert.equal(f.service.get(f.roomId,f.catalog).job.recoveryPending,true);const result=f.service.apply(f.roomId,job.id,f.catalog);assert.equal(result.layout.revision,committed.revision);assert.deepEqual(result.layout,committed);assert.equal(result.job.status,'applied');assert.equal(result.job.recoveryPending,false);
});

test('an explicitly discarded legacy uncommitted intent retains its proposal/photos and allows a newly consented generation',async t=>{
 const f=await fixture(t),job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');
 const {file,record}=jobRecord(f),before=f.store.get(),photos=f.photos.list(f.roomId);
 delete record.proposal.review;record.intent={action:'apply',expectedRevision:record.revision,targetHash:require('../lib/services/room-experience-evidence').hash({...Layout.validate(record.proposal.layout),revision:0})};fs.writeFileSync(file,JSON.stringify(record));
 assert.throws(()=>f.start(),error=>error.status===409);
 assert.throws(()=>f.service.cancel(f.roomId,{discardUncommitted:true,jobId:'wrong-job'}),error=>error.status===409);
 const input={discardUncommitted:true,jobId:job.id,contextToken:job.contextToken};
 const cancelled=f.service.cancel(f.roomId,input);assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.discardedUncommitted,true);assert.equal(cancelled.recoveryPending,false);
 assert.deepEqual(f.store.get(),before);assert.deepEqual(f.photos.list(f.roomId),photos);assert.deepEqual(jobRecord(f).record.proposal,record.proposal);assert.deepEqual(f.service.cancel(f.roomId,input),cancelled);
 const fresh=f.start();assert.notEqual(fresh.id,job.id);await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');assert.equal(f.requests.length,2);assert.equal(f.service.get(f.roomId,f.catalog).job.preview.review.version,1);
});
test('discard refuses an already committed or independently changed layout and leaves its intent intact',async t=>{
 for(const change of ['committed','independent']){
  const f=await fixture(t),job=f.start();await until(()=>f.service.get(f.roomId,f.catalog).job.status==='ready');
  if(change==='committed'){const clear=receiptFailure(t);assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog));clear();}
  const {file,record}=jobRecord(f);delete record.proposal.review;
  record.intent||={action:'apply',expectedRevision:record.revision,targetHash:require('../lib/services/room-experience-evidence').hash({...Layout.validate(record.proposal.layout),revision:0})};fs.writeFileSync(file,JSON.stringify(record));
  if(change==='independent'){const next=f.store.get();next.name='Synthetic independent edit';f.store.save(next,next.revision);}
  const before=f.store.get(),recordBefore=fs.readFileSync(file,'utf8');assert.throws(()=>f.service.cancel(f.roomId,{discardUncommitted:true,jobId:job.id,contextToken:job.contextToken}),error=>error.status===409);
  assert.deepEqual(f.store.get(),before);assert.equal(fs.readFileSync(file,'utf8'),recordBefore);
 }
});

test('unconfirmed plan scale blocks paid generation before any model request; explicit calibration unlocks it',async t=>{
 const f=await fixture(t),png=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);png.writeUInt32BE(100,16);png.writeUInt32BE(75,20);
 const image=f.store.upload(png),layout=f.store.get();layout.plan={imageId:image.id,x:0,z:0,width:16,depth:12,rotation:0,opacity:.7};f.store.save(layout,layout.revision);
 assert.throws(()=>f.start(),/校准户型尺寸/);assert.equal(f.requests.length,0);assert.equal(f.records.length,0);
 const calibrated=f.store.get();calibrated.plan.calibration={method:'segment',start:{u:.25,v:.5},end:{u:.75,v:.5},lengthMeters:8};f.store.save(calibrated,calibrated.revision);
 f.start();await until(()=>f.service.get(f.roomId).job.status==='ready');assert.equal(f.requests.length,1);
});
