const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto');
const Layout=require('../home-layout-model'),{createHomeLayoutStore}=require('../lib/services/home-layout-store'),{createRoomPhotos}=require('../lib/services/room-photos'),{createRoomExperience}=require('../lib/services/room-experience'),{createRoomGeneration}=require('../lib/services/room-generation');
const gate=()=>{let resolve;return {promise:new Promise(done=>resolve=done),resolve:value=>resolve(value)}};
async function until(check){for(let i=0;i<200;i++){if(check())return;await new Promise(resolve=>setImmediate(resolve));}throw Error('Synthetic confirmed-link deadline');}
const response=(devices=[])=>new Response(JSON.stringify({usage:{prompt_tokens:9,completion_tokens:3},choices:[{finish_reason:'stop',message:{content:JSON.stringify({items:[],devices})}}]}));
async function fixture(t,respond){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-confirmed-links-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const store=createHomeLayoutStore({dataDir});store.load();let layout=Layout.schematic([{id:'synthetic-space',name:'合成空间私有名称'}]);const roomId=layout.rooms[0].id;
 layout.rooms[0].points=[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}];
 layout.rooms[0].decor={kind:'living',reconstruction:{items:[{kind:'tvwall',name:'合成电视私有名称',x:1,z:1,y:0,width:1,depth:.4,height:1,rotation:0,color:'#abcdef'}]}};
 const catalog={devices:[{entity_id:'media_player.synthetic_private',attributes:{friendly_name:'合成设备私有名称'},space:{registryId:'synthetic-space',provenance:'ha-registry'}}]};
 layout=Layout.autoPlace(layout,catalog).layout;store.save(layout,0);
 const photos=createRoomPhotos({dataDir,store,normalize:async bytes=>bytes});await photos.upload(roomId,Buffer.from('synthetic-only-photo'));const photoId=photos.list(roomId)[0].id;
 const config={ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/chat',apiKey:'synthetic-private-key'}},requests=[],usage=[];
 const experience=createRoomExperience({dataDir,store,photos,config,TokenUsage:{recordFromResponse(){}},request:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({views:[{photoId:'photo-1',quality:{usable:true},anchors:[{objectId:'object-1',entityId:'device-1',x:.25,y:.35,visible:true,confidence:.9}]}]})}}]}))});
 const options={dataDir,store,photos,config,TokenUsage:{recordFromResponse(...args){usage.push(args);}},request:async(url,input)=>{requests.push(JSON.parse(input.body));return respond?respond(url,input):response();}};
 const service=createRoomGeneration(options);t.after(()=>{service.stop();experience.stop();});
 const state=()=>service.get(roomId,catalog);
 const mark=(x=.2,y=.3)=>{const current=experience.get(roomId,catalog);return experience.anchor(roomId,{photoId,entityId:catalog.devices[0].entity_id,x,y,contextToken:current.contextToken,markerRevision:current.markerRevision},catalog);};
 const start=(extra={})=>service.start(roomId,{revision:store.get().revision,requestId:randomUUID(),catalog,consent:true,contextToken:state().contextToken,...extra});
 const jobFile=()=>path.join(dataDir,'home3d-data',fs.readdirSync(path.join(dataDir,'home3d-data')).find(file=>file.startsWith('room-generation-')));
 return {dataDir,store,photos,photoId,roomId,catalog,config,experience,service,requests,usage,state,mark,start,options,jobFile,record:()=>JSON.parse(fs.readFileSync(jobFile(),'utf8'))};
}
const payload=f=>{const text=f.requests[0].messages[0].content[0].text;return JSON.parse(text.slice(text.indexOf('空间约束与设备目录：')+'空间约束与设备目录：'.length));};

 test('manual photo identity links are counted and sent only as temporary 2D evidence, never directly placed in 3D',async t=>{
 const f=await fixture(t);assert.equal(f.state().confirmedPhotoLinkCount,0);f.mark();assert.equal(f.state().confirmedPhotoLinkCount,1);assert.equal(f.requests.length,0);
 const before=f.store.get(),job=f.start();await until(()=>f.state().job.status==='ready');
 const data=payload(f);assert.deepEqual(data.confirmedPhotoLinks,[{photoId:'photo-1',entityId:'device-1',photo2d:{x:.2,y:.3},source:'user-confirmed'}]);
 const body=JSON.stringify(f.requests[0]);for(const privateValue of ['media_player.synthetic_private','合成空间私有名称','合成设备私有名称','合成电视私有名称',f.photoId,'synthetic-private-key'])assert.equal(body.includes(privateValue),false,privateValue);
 assert.match(f.requests[0].messages[0].content[0].text,/photo2d是照片二维坐标，不是3D位置/);
 const applied=f.service.apply(f.roomId,job.id,f.catalog);assert.deepEqual(applied.layout.devices,before.devices);assert.equal(f.requests.length,1);
});

 test('an explicitly confirmed object contributes a photo-local device link without persisting observed-object identity',async t=>{
 const f=await fixture(t);const state=f.experience.get(f.roomId,f.catalog);f.experience.start(f.roomId,{requestId:randomUUID(),catalog:f.catalog,consent:true,contextToken:state.contextToken});await until(()=>f.experience.get(f.roomId,f.catalog).job.status==='ready');
 assert.equal(f.state().confirmedPhotoLinkCount,0);const current=f.experience.get(f.roomId,f.catalog);
 f.experience.bind(f.roomId,{objectId:f.roomId+'::observed_0',entityId:f.catalog.devices[0].entity_id,contextToken:current.contextToken},f.catalog);
 assert.equal(f.state().confirmedPhotoLinkCount,1);f.start();await until(()=>f.state().job.status==='ready');
 assert.deepEqual(payload(f).confirmedPhotoLinks,[{photoId:'photo-1',entityId:'device-1',photo2d:{x:.25,y:.35},source:'user-confirmed'}]);
});

 test('link changes fence old consent and same-ID replay without a second model request; view preferences do not invalidate evidence',async t=>{
 const f=await fixture(t);f.mark();const before=f.state();f.experience.preferences(f.roomId,{mode:'photo'});assert.equal(f.state().contextToken,before.contextToken);
 f.mark(.4,.5);assert.throws(()=>f.start({contextToken:before.contextToken}),error=>error.status===409);assert.equal(f.requests.length,0);
 const job=f.start();await until(()=>f.state().job.status==='ready');f.mark(.6,.7);assert.throws(()=>f.start({requestId:job.id}),error=>error.status===409);assert.equal(f.requests.length,1);
});

for(const window of ['request','body','catalog'])test(`a link changed during ${window} wait discards the old model proposal and preserves accurate dispatched usage`,async t=>{
 const entered=gate(),release=gate();let f;
 f=await fixture(t,async()=>{if(window==='request'){entered.resolve();await release.promise;}if(window==='body')return {ok:true,status:200,text:async()=>{entered.resolve();await release.promise;return await response([{entityId:'device-1',u:.8,v:.8}]).text();}};return response([{entityId:'device-1',u:.8,v:.8}]);});f.mark();const before=f.store.get();
 f.start(window==='catalog'?{readCatalog:async()=>{entered.resolve();await release.promise;return f.catalog;}}:{});await entered.promise;f.mark(.7,.6);release.resolve();await until(()=>f.state().job.status==='failed');assert.equal(f.state().job.preview,null);assert.equal(f.usage.length,1);assert.deepEqual(f.store.get(),before);assert.equal(f.requests.length,1);
});

 test('ready proposals cannot start an intent or change layout after a confirmed link changes',async t=>{
 const f=await fixture(t);f.mark();const job=f.start();await until(()=>f.state().job.status==='ready');const before=f.store.get();f.mark(.7,.6);
 assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),error=>error.status===409);assert.deepEqual(f.store.get(),before);assert.equal(f.record().intent,undefined);assert.equal(f.requests.length,1);
});

 test('an already committed target completes only its lost receipt after links change and service restart',async t=>{
 const f=await fixture(t);f.mark();const job=f.start();await until(()=>f.state().job.status==='ready');const original=fs.renameSync;let writes=0,fail=true;
 t.mock.method(fs,'renameSync',(from,to)=>{if(fail&&String(to).includes('room-generation-')&&++writes===2)throw Object.assign(Error('Synthetic lost receipt'),{code:'EIO'});return original(from,to);});
 assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),error=>error.status===503);fail=false;const committed=f.store.get();assert.equal(f.state().job.recoveryCommitted,true);assert.equal(f.state().job.canDiscardUncommitted,false);
 f.mark(.7,.6);const restart=createRoomGeneration(f.options);const recovered=restart.apply(f.roomId,job.id,f.catalog);assert.deepEqual(recovered.layout,committed);assert.equal(recovered.job.status,'applied');assert.equal(recovered.job.recoveryPending,false);assert.equal(f.requests.length,1);
});

 test('a stale uncommitted modern intent requires explicit exact-base discard before separately consenting to a new job',async t=>{
 const f=await fixture(t);f.mark();const job=f.start();await until(()=>f.state().job.status==='ready');const before=f.store.get(),create=f.store.createScheme;let fail=true;
 t.mock.method(f.store,'createScheme',(...args)=>{if(fail)throw Object.assign(Error('Synthetic layout write failure'),{code:'EIO'});return create(...args);});
 assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),error=>error.status===503);assert.equal(f.state().job.canDiscardUncommitted,true);f.mark(.7,.6);fail=false;
 assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog),error=>error.status===409);f.service.cancel(f.roomId,{contextToken:job.contextToken});assert.ok(f.record().intent);assert.throws(()=>f.start(),error=>error.status===409);
 const discarded=f.service.cancel(f.roomId,{contextToken:job.contextToken,jobId:job.id,discardUncommitted:true});assert.equal(discarded.status,'cancelled');assert.equal(discarded.discardedUncommitted,true);assert.equal(f.record().intent,undefined);assert.ok(f.record().proposal);assert.deepEqual(f.store.get(),before);
 f.start();await until(()=>f.state().job.status==='ready');assert.equal(f.requests.length,2);assert.deepEqual(f.store.get(),before);
});

 test('concurrent layout edits make an uncommitted intent non-discardable and retain its evidence for review',async t=>{
 const f=await fixture(t);f.mark();const job=f.start();await until(()=>f.state().job.status==='ready');const create=f.store.createScheme;let fail=true;
 t.mock.method(f.store,'createScheme',(...args)=>{if(fail)throw Object.assign(Error('Synthetic layout write failure'),{code:'EIO'});return create(...args);});assert.throws(()=>f.service.apply(f.roomId,job.id,f.catalog));fail=false;
 const next=f.store.get();next.name='Synthetic independent draft';f.store.save(next,next.revision);assert.equal(f.state().job.canDiscardUncommitted,false);const before=f.store.get();assert.throws(()=>f.service.cancel(f.roomId,{jobId:job.id,discardUncommitted:true}),error=>error.status===409);assert.deepEqual(f.store.get(),before);assert.ok(f.record().intent);
});

 test('a link changed while loading local image bytes is fenced before any model dispatch',async t=>{
 const f=await fixture(t);f.mark();const image=f.photos.image;let changed=false;
 t.mock.method(f.photos,'image',(...args)=>{if(!changed){changed=true;f.mark(.7,.6);}return image(...args);});
 const before=f.store.get();f.start();await until(()=>f.state().job.status==='failed');assert.equal(f.requests.length,0);assert.equal(f.usage.length,0);assert.equal(f.state().job.preview,null);assert.deepEqual(f.store.get(),before);
});
