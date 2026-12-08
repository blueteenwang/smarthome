const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Layout=require('../home-layout-model');
const {createHomeLayoutStore}=require('../lib/services/home-layout-store');
const {createRoomExperience}=require('../lib/services/room-experience');
const {createRoomVideo}=require('../lib/services/room-video');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const {roomContext}=require('../lib/room-view-model');
const {evidence}=require('../lib/services/room-experience-evidence');
const pixels=Array.from({length:768},(_,i)=>30+(i*17)%180);
function fixture(t,{respond}={}){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-manual-overlay-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
  const store=createHomeLayoutStore({dataDir});store.load();store.save(Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),0);const roomId=store.get().rooms[0].id;
  const photos={list:()=>[{id:'synthetic-photo-one'},{id:'synthetic-photo-two'}],image:()=>{if(respond)return Buffer.from('synthetic-photo');throw Error('Manual placement must not read photo bytes')}};
  const states=[{entity_id:'light.synthetic',state:'off',attributes:{friendly_name:'Synthetic light'}},{entity_id:'light.synthetic_foreign',state:'off',attributes:{}},{entity_id:'light.synthetic_inferred',state:'off',attributes:{}}];
  const catalog={devices:states.map(d=>({...d,space:{id:d.entity_id==='light.synthetic_foreign'?'synthetic-other':'synthetic-space',provenance:d.entity_id==='light.synthetic_inferred'?'name-inference':'ha-area'}}))};
  let cameraSource='rtsp';
  let time=10000,quality=true,currentPixels=pixels,sourceUrl='rtsp://synthetic.invalid/one',cloudCalls=0,haWrites=0;
  let frame={jpeg:Buffer.from('synthetic-frame'),healthy:true,at:time};
  const config=respond?{ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/chat'}}:{};
  const getCameras=()=>[{id:'synthetic-camera',source:cameraSource,haEntityId:cameraSource==='ha'?'camera.synthetic':undefined,url:sourceUrl,primary:true,spaceId:'synthetic-space'}];
  const request=async(url,options)=>{cloudCalls++;if(respond)return respond(options);throw Error('Manual placement must not call a model')};
  const experience=createRoomExperience({dataDir,store,photos,config,getCameras,request,TokenUsage:{recordFromResponse(){}}});
  const video=createRoomVideo({dataDir,store,photos,config,getCameras,readFrame:()=>frame,checkQuality:async()=>({usable:quality}),signature:async()=>currentPixels,request,TokenUsage:{recordFromResponse(){}},now:()=>time});t.after(()=>video.stop());
  const route=createHome3dRoutes({store,RoomPhotos:photos,RoomExperience:experience,RoomVideo:video,SpatialRegistry:{allRooms:()=>[],resolve:d=>catalog.devices.find(v=>v.entity_id===d.entity_id).space},HomeState:{snapshot:()=>({})},haRequest:async(method)=>{if(method!=='GET')haWrites++;return states},getHaRealtime:()=>null})[0];
  const base=`/api/home3d/rooms/${encodeURIComponent(roomId)}/experience`;
  async function http(suffix='',input,role='admin'){
    let status,body;const req={method:input===undefined?'GET':'POST',account:{role},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(input))}};
    await route.handle(req,{writeHead:code=>status=code,end:value=>body=JSON.parse(value)},new URL('http://synthetic.invalid'+base+suffix));return {status,body};
  }
  return {dataDir,store,roomId,photos,catalog,config,experience,video,http,recreateVideo:()=>createRoomVideo({dataDir,store,photos,config,getCameras,readFrame:()=>frame,checkQuality:async()=>({usable:quality}),signature:async()=>currentPixels,request,TokenUsage:{recordFromResponse(){}},now:()=>time}),getCalls:()=>({cloudCalls,haWrites}),advance:(delta=1)=>{time+=delta;frame={...frame,at:time,jpeg:Buffer.from('synthetic-frame-'+time)}},setQuality:value=>quality=value,setPixels:value=>currentPixels=value,setSource:value=>sourceUrl=value,setCameraSource:value=>cameraSource=value};
}
const point=(state,extra={})=>({entityId:'light.synthetic',x:.2,y:.3,contextToken:state.overlayToken||state.contextToken,markerRevision:state.markerRevision,...extra});
test('photo manual markers need no AI and support scoped unique upsert and remove through the real route',async t=>{
  const f=fixture(t);let state=(await f.http()).body;
  let result=await f.http('/anchor',point(state,{photoId:'synthetic-photo-one'}));assert.equal(result.status,200);state=result.body;
  assert.deepEqual(state.views[0].anchors,[{objectId:null,entityId:'light.synthetic',x:.2,y:.3,verified:true,origin:'user',manual:true}]);assert.deepEqual(state.views[0].manualEntityIds,['light.synthetic']);
  result=await f.http('/anchor',point(state,{photoId:'synthetic-photo-one',x:.8}));state=result.body;assert.equal(state.manualAnchorCount,1);assert.equal(state.views[0].anchors[0].x,.8);
  state=(await f.http('/anchor',point(state,{photoId:'synthetic-photo-two'}))).body;assert.equal(state.manualAnchorCount,2);
  state=(await f.http('/anchor',{photoId:'synthetic-photo-one',entityId:'light.synthetic',remove:true,contextToken:'stale',markerRevision:state.markerRevision})).body;assert.equal(state.manualAnchorCount,1);assert.equal(state.views.some(view=>view.photoId==='synthetic-photo-one'),false);assert.deepEqual(state.views[0].manualEntityIds,['light.synthetic']);assert.deepEqual(f.getCalls(),{cloudCalls:0,haWrites:0});
});
test('photo writes reject forged scope, coordinates, client verification and stale context; non-admin cannot write',async t=>{
  const f=fixture(t),state=(await f.http()).body,base=point(state,{photoId:'synthetic-photo-one'});
  for(const input of [{...base,entityId:'light.synthetic_foreign'},{...base,entityId:'light.synthetic_inferred'},{...base,x:1.01},{...base,y:'0.2'},{...base,verified:true},{...base,cameraId:'forged'}])assert.equal((await f.http('/anchor',input)).status,400);
  assert.equal((await f.http('/anchor',{...base,contextToken:'forged'})).status,409);assert.equal((await f.http('/anchor',base,'member')).status,403);assert.deepEqual(f.getCalls(),{cloudCalls:0,haWrites:0});
});
test('photo context changes hide old markers but retain per-photo removal metadata',async t=>{
  const f=fixture(t),state=(await f.http()).body;await f.http('/anchor',point(state,{photoId:'synthetic-photo-one'}));const layout=f.store.get();layout.rooms[0].name='Synthetic changed room';f.store.save(layout,layout.revision);
  const hidden=(await f.http()).body;assert.equal(hidden.manualAnchorCount,0);assert.equal(hidden.hiddenManualAnchorCount,1);assert.deepEqual(hidden.views[0].manualEntityIds,['light.synthetic']);assert.equal(hidden.views[0].anchors.length,0);
  assert.equal((await f.http('/anchor',{photoId:'synthetic-photo-one',entityId:'light.synthetic',remove:true,markerRevision:hidden.markerRevision})).body.hiddenManualAnchorCount,0);
});
test('video ordinary GET supplies only a local overlay token and manual markers survive a restart',async t=>{
  const f=fixture(t),state=(await f.http('/video')).body;assert.ok(state.overlayToken);assert.equal(state.contextToken,null);assert.equal(state.model,null);
  const marked=await f.http('/video/anchor',point(state));assert.equal(marked.status,200);assert.equal(marked.body.status,'ready');assert.equal(marked.body.anchors[0].manual,true);assert.equal(marked.body.anchors[0].verified,true);
  assert.deepEqual(f.getCalls(),{cloudCalls:0,haWrites:0});
  const restored=f.recreateVideo();assert.equal((await restored.get(f.roomId,'synthetic-camera',f.catalog)).anchors[0].manual,true);restored.stop();
  const clone=createRoomExperience({dataDir:f.dataDir,store:f.store,photos:f.photos,config:f.config});assert.equal(clone.get(f.roomId,f.catalog).views.length,0,'video markers never become photo markers');
  assert.equal((await f.http('/video/anchor',point(marked.body,{x:.7}))).body.manualAnchorCount,1);
});
test('video viewpoint mismatch temporarily hides markers while source changes remain permanently fenced',async t=>{
  const f=fixture(t);let state=(await f.http('/video')).body;state=(await f.http('/video/anchor',point(state))).body;
  f.setPixels(pixels.map(value=>255-value));f.advance();let hidden=(await f.http('/video')).body;assert.equal(hidden.anchors.length,0);assert.deepEqual(hidden.manualEntityIds,['light.synthetic']);
  f.setPixels(pixels);f.advance();hidden=(await f.http('/video')).body;assert.equal(hidden.anchors.length,1);assert.equal(hidden.hiddenManualAnchorCount,0,'original source and original signature restore the same user mapping');
  state=(await f.http('/video/anchor',point(hidden))).body;assert.equal(state.anchors.length,1);
  f.setSource('rtsp://synthetic.invalid/two');f.advance();assert.equal((await f.http('/video')).body.anchors.length,0);
  f.setSource('rtsp://synthetic.invalid/one');f.advance();assert.equal((await f.http('/video')).body.anchors.length,0);
  const removed=await f.http('/video/anchor',{entityId:'light.synthetic',remove:true,contextToken:'stale',markerRevision:(await f.http('/video')).body.markerRevision});assert.equal(removed.status,200);assert.deepEqual(removed.body.manualEntityIds,[]);
});
test('video new placement rejects low quality, stale frames, wrong room scope and cloud-consent tokens',async t=>{
  const f=fixture(t);let state=(await f.http('/video')).body;
  assert.equal((await f.http('/video/anchor',point(state,{entityId:'light.synthetic_foreign'}))).status,400);
  assert.equal((await f.http('/video/anchor',point(state,{verified:true}))).status,400);
  const consent=(await f.http('/video?prepare=1')).body;assert.equal((await f.http('/video/anchor',point(consent,{contextToken:consent.contextToken}))).status,409);
  f.setQuality(false);f.advance();assert.equal((await f.http('/video/anchor',point(state))).status,409);assert.equal((await f.http('/video')).body.overlayToken,null);
  f.setQuality(true);f.advance();state=(await f.http('/video')).body;f.advance(4000);f.setQuality(false);assert.equal((await f.http('/video/anchor',point(state))).status,409);assert.deepEqual(f.getCalls(),{cloudCalls:0,haWrites:0});
});
test('manual write failures return safe 503 and preserve the previous photo and video positions',async t=>{
  const f=fixture(t),photo=(await f.http()).body,video=(await f.http('/video')).body;await f.http('/anchor',point(photo,{photoId:'synthetic-photo-one'}));await f.http('/video/anchor',point(video));
  const photoNow=(await f.http()).body,videoNow=(await f.http('/video')).body,rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{if(/room-(view|video)-/.test(path.basename(String(to))))throw Object.assign(Error('Synthetic private '+f.dataDir),{code:'EIO'});return rename(from,to)});
  for(const [suffix,input] of [['/anchor',point(photoNow,{photoId:'synthetic-photo-one',x:.8})],['/video/anchor',point(videoNow,{x:.8})]]){const result=await f.http(suffix,input);assert.equal(result.status,503);assert.equal(result.body.error.includes(f.dataDir),false)}
  assert.equal((await f.http()).body.views[0].anchors[0].x,.2);assert.equal((await f.http('/video')).body.anchors[0].x,.2);
});
test('manual points override model anchors and object bindings deduplicate by real entity',async t=>{
  const f=fixture(t),layout=f.store.get();layout.rooms[0].decor={reconstruction:{items:[{kind:'sofa',name:'Synthetic sofa',color:'#aabbcc',rotation:0,y:0,x:0,z:0,width:1,depth:1,height:1},{kind:'chair',name:'Synthetic chair',color:'#aabbcc',rotation:0,y:0,x:0,z:0,width:1,depth:1,height:1}]}};f.store.save(layout,layout.revision);
  const snap=evidence({store:f.store,photos:f.photos,config:f.config,roomId:f.roomId,catalog:f.catalog,record:{}}),context=roomContext(f.store.get(),f.roomId,f.catalog);
  // Create the normal record first, then simulate an existing model suggestion.
  f.experience.preferences(f.roomId,{mode:'photo'});const actual=path.join(f.dataDir,'home3d-data',fs.readdirSync(path.join(f.dataDir,'home3d-data')).find(name=>name.startsWith('room-view-')));
  const record=JSON.parse(fs.readFileSync(actual,'utf8'));record.analysis={context:snap.context.fingerprint,views:[{photoId:'synthetic-photo-one',quality:{usable:true},anchors:context.objects.map((object,index)=>({objectId:object.id,entityId:null,x:.1+index*.1,y:.1,verified:false,origin:'model'}))}]};record.bindings=Object.fromEntries(context.objects.map(object=>[object.id,{entityId:'light.synthetic',name:object.name,kind:object.kind,context:snap.context.fingerprint}]));fs.writeFileSync(actual,JSON.stringify(record));
  let state=(await f.http()).body;assert.equal(state.views[0].anchors.length,1);state=(await f.http('/anchor',point(state,{photoId:'synthetic-photo-one',x:.9}))).body;assert.equal(state.views[0].anchors.length,1);assert.equal(state.views[0].anchors[0].x,.9);assert.equal(state.views[0].anchors[0].manual,true);
  state=(await f.http('/anchor',{photoId:'synthetic-photo-one',entityId:'light.synthetic',remove:true,markerRevision:state.markerRevision})).body;
  assert.equal(state.views[0].anchors.length,0,'removal suppresses prior global bindings');
  const later=JSON.parse(fs.readFileSync(actual,'utf8'));later.analysis.views[0].anchors[0].entityId='light.synthetic';later.analysis.views[0].anchors[0].verified=true;fs.writeFileSync(actual,JSON.stringify(later));
  state=(await f.http()).body;assert.equal(state.views[0].anchors.length,0,'later model results cannot restore the removed point');
  state=(await f.http('/anchor',point(state,{photoId:'synthetic-photo-one',x:.6}))).body;assert.equal(state.views[0].anchors[0].x,.6);assert.equal(state.views[0].anchors[0].manual,true);
});
for(const video of [false,true])test(`${video?'video':'photo'} manual edits remain authoritative when an earlier model result arrives`,async t=>{
 let release;const f=fixture(t,{respond:async()=>{await new Promise(resolve=>release=resolve);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({views:[{photoId:video?'live':'photo-1',quality:{usable:true},anchors:[{entityId:'device-1',x:.8,y:.8,visible:true,confidence:1,evidence:'Synthetic model guess'}]}]})}}]}))}});
 const suffix=video?'/video':'',state=(await f.http(suffix+(video?'?prepare=1':''))).body;
 const {randomUUID}=require('node:crypto');const started=await f.http(video?'/video/calibrate':'/analyze',{requestId:randomUUID(),consent:true,contextToken:state.contextToken});assert.equal(started.status,202);
 const current=(await f.http(suffix)).body;const marked=await f.http(video?'/video/anchor':'/anchor',point(current,video?{}:{photoId:'synthetic-photo-one'}));assert.equal(marked.status,200);release();
 let final;for(let i=0;i<100;i++){final=(await f.http(suffix)).body;if(final.job.status!=='running')break;await new Promise(resolve=>setImmediate(resolve))}
 assert.equal(final.job.status,video?'ready':'failed');const anchors=video?final.anchors:final.views[0].anchors;assert.equal(anchors.length,1);assert.equal(anchors[0].x,.2);assert.equal(anchors[0].manual,true);
});
for(const video of [false,true])test(`${video?'video':'photo'} marker revisions reject stale edits and deletes from another tab`,async t=>{
 const f=fixture(t),suffix=video?'/video':'',endpoint=video?'/video/anchor':'/anchor';
 let state=(await f.http(suffix)).body;assert.equal(state.markerRevision,0);
 const extra=video?{}:{photoId:'synthetic-photo-one'};
 state=(await f.http(endpoint,point(state,extra))).body;assert.equal(state.markerRevision,1);
 const oldDelete={entityId:'light.synthetic',remove:true,markerRevision:state.markerRevision,...extra};
 const newer=(await f.http(endpoint,point(state,{...extra,x:.7}))).body;assert.equal(newer.markerRevision,2);
 assert.equal((await f.http(endpoint,oldDelete)).status,409);
 assert.equal((await f.http(endpoint,point(newer,{...extra,x:.9,markerRevision:1}))).status,409);
 const latest=(await f.http(suffix)).body,anchors=video?latest.anchors:latest.views[0].anchors;assert.equal(anchors[0].x,.7);assert.equal(latest.markerRevision,2);
 for(const markerRevision of [undefined,null,'2',-1,1.1]){
   assert.equal((await f.http(endpoint,{entityId:'light.synthetic',remove:true,markerRevision,...extra})).status,400);
   assert.equal((await f.http(endpoint,point(latest,{...extra,markerRevision}))).status,400);
 }
 if(video){f.setQuality(false);f.advance()}
 const removed=await f.http(endpoint,{entityId:'light.synthetic',remove:true,markerRevision:2,...extra});assert.equal(removed.status,200);assert.equal(removed.body.markerRevision,3);assert.deepEqual(removed.body.manualEntityIds,[]);
});
for(const video of [false,true])test(`${video?'video':'photo'} corrupted marker revisions fail closed without rewriting storage`,async t=>{
 const f=fixture(t),suffix=video?'/video':'',endpoint=video?'/video/anchor':'/anchor',state=(await f.http(suffix)).body;
 await f.http(endpoint,point(state,video?{}:{photoId:'synthetic-photo-one'}));
 const dir=path.join(f.dataDir,'home3d-data'),file=path.join(dir,fs.readdirSync(dir).find(name=>name.startsWith(video?'room-video-':'room-view-'))),record=JSON.parse(fs.readFileSync(file,'utf8'));record.markerRevision='corrupt';fs.writeFileSync(file,JSON.stringify(record));const original=fs.readFileSync(file,'utf8');
 assert.equal((await f.http(suffix)).status,503);assert.equal((await f.http(endpoint,{entityId:'light.synthetic',remove:true,markerRevision:1,...(video?{}:{photoId:'synthetic-photo-one'})})).status,503);assert.equal(fs.readFileSync(file,'utf8'),original);
});
test('a newer user confirmation advances the same marker version and rejects an older removal',async t=>{
 const f=fixture(t),layout=f.store.get();layout.rooms[0].decor={reconstruction:{items:[{kind:'sofa',name:'Synthetic sofa',color:'#aabbcc',rotation:0,y:0,x:0,z:0,width:1,depth:1,height:1}]}};f.store.save(layout,layout.revision);
 f.experience.preferences(f.roomId,{mode:'photo'});const snap=evidence({store:f.store,photos:f.photos,config:f.config,roomId:f.roomId,catalog:f.catalog,record:{}});
 const dir=path.join(f.dataDir,'home3d-data'),file=path.join(dir,fs.readdirSync(dir).find(name=>name.startsWith('room-view-'))),record=JSON.parse(fs.readFileSync(file,'utf8'));
 record.analysis={context:snap.context.fingerprint,views:[{photoId:'synthetic-photo-one',quality:{usable:true},anchors:[{objectId:snap.context.objects[0].id,entityId:'light.synthetic',x:.4,y:.4,verified:false,origin:'model'}]}]};fs.writeFileSync(file,JSON.stringify(record));
 const before=(await f.http()).body;assert.equal(before.markerRevision,0);
 const confirmed=await f.http('/bind',{photoId:'synthetic-photo-one',entityId:'light.synthetic',contextToken:before.contextToken});assert.equal(confirmed.status,200);assert.equal(confirmed.body.markerRevision,1);assert.equal(confirmed.body.views[0].anchors[0].verified,true);
 assert.equal((await f.http('/anchor',{photoId:'synthetic-photo-one',entityId:'light.synthetic',remove:true,markerRevision:before.markerRevision})).status,409);
 const latest=(await f.http()).body;assert.equal(latest.views[0].anchors[0].verified,true);assert.equal(latest.markerRevision,1);
 const bound=await f.http('/bind',{objectId:snap.context.objects[0].id,entityId:'light.synthetic',contextToken:latest.contextToken});assert.equal(bound.status,200);assert.equal(bound.body.markerRevision,2);
});
test('HA connection replacement invalidates same-entity similar-scene points and old overlay tokens',async t=>{
 const f=fixture(t);f.setCameraSource('ha');f.config.homeAssistant={url:'https://synthetic-ha-one.invalid',token:'synthetic-ha-one-secret'};
 let state=(await f.http('/video')).body;state=(await f.http('/video/anchor',point(state))).body;assert.equal(state.markerRevision,1);assert.equal(state.anchors.length,1);const oldToken=state.overlayToken;
 f.config.homeAssistant={url:'https://synthetic-ha-two.invalid',token:'synthetic-ha-two-secret'};f.advance();const changed=(await f.http('/video')).body;assert.equal(changed.anchors.length,0);assert.equal(changed.hiddenManualAnchorCount,1);assert.equal(changed.markerRevision,2);assert.notEqual(changed.overlayToken,oldToken);
 assert.equal((await f.http('/video/anchor',point(changed,{contextToken:oldToken}))).status,409);
 f.config.homeAssistant={url:'https://synthetic-ha-one.invalid',token:'synthetic-ha-one-secret'};f.advance();state=(await f.http('/video')).body;assert.equal(state.anchors.length,0,'returning to an old connection cannot restore invalidated points');
 const response=JSON.stringify(state);for(const secret of ['synthetic-ha-one.invalid','synthetic-ha-two.invalid','synthetic-ha-one-secret','synthetic-ha-two-secret'])assert.equal(response.includes(secret),false);
});
test('HA token edits on the same provider do not invalidate a RTSP source marker',async t=>{
 const f=fixture(t);f.config.homeAssistant={url:'https://synthetic-provider.invalid',token:'synthetic-before'};let state=(await f.http('/video')).body;state=(await f.http('/video/anchor',point(state))).body;f.config.homeAssistant.token='synthetic-after';f.advance();state=(await f.http('/video')).body;assert.equal(state.anchors.length,1);assert.equal(state.markerRevision,1);
});
test('changing the HA provider invalidates RTSP overlay identity even while the video source stays unchanged',async t=>{
 const f=fixture(t);f.config.homeAssistant={url:'https://synthetic-provider-one.invalid',token:'synthetic-before'};let state=(await f.http('/video')).body;state=(await f.http('/video/anchor',point(state))).body;const old=state.overlayToken;f.config.homeAssistant.url='https://synthetic-provider-two.invalid';f.advance();state=(await f.http('/video')).body;assert.equal(state.anchors.length,0);assert.equal(state.hiddenManualAnchorCount,1);assert.notEqual(state.overlayToken,old);assert.equal((await f.http('/video/anchor',point(state,{contextToken:old}))).status,409);
});
test('HA token rotation alone rejects prior prepared consent and hides an old calibration',async t=>{
 const f=fixture(t,{respond:async()=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({views:[{photoId:'live',quality:{usable:true},anchors:[{entityId:'device-1',x:.5,y:.5,visible:true,confidence:.9,evidence:'Synthetic old view'}]}]})}}]}))});
 f.setCameraSource('ha');f.config.homeAssistant={url:'https://synthetic-ha.invalid',token:'synthetic-before'};
 const prepared=(await f.http('/video?prepare=1')).body,{randomUUID}=require('node:crypto');assert.equal((await f.http('/video/calibrate',{consent:true,contextToken:prepared.contextToken,requestId:randomUUID()})).status,202);
 let current;for(let i=0;i<100;i++){current=(await f.http('/video')).body;if(current.job?.status==='ready')break;await new Promise(resolve=>setImmediate(resolve))}assert.equal(current.anchors.length,1);
 const unused=(await f.http('/video?prepare=1')).body;f.config.homeAssistant.token='synthetic-after';f.advance();assert.equal((await f.http('/video/calibrate',{consent:true,contextToken:unused.contextToken,requestId:randomUUID()})).status,409);
 current=(await f.http('/video')).body;assert.equal(current.anchors.length,0);assert.equal(current.model,null);
});
