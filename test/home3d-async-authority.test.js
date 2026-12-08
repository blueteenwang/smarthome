const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const Layout=require('../home-layout-model');
const {createRoomPhotos}=require('../lib/services/room-photos');
const {createHomeLayoutStore}=require('../lib/services/home-layout-store');
const {createRoomGeneration}=require('../lib/services/room-generation');
const {createRoomExperience}=require('../lib/services/room-experience');
const {createRoomVideo}=require('../lib/services/room-video');
const {encodeReviewPng}=require('../lib/adapters/plan-review-png');
const {createHomePlanUnderstanding}=require('../lib/services/home-plan-understanding');
const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
const denied=()=>Object.assign(Error('synthetic authorization revoked'),{status:403,code:'SYNTHETIC_AUTHORITY_CHANGED'});
async function until(check){for(let i=0;i<200;i++){if(check())return;await new Promise(resolve=>setImmediate(resolve));}throw Error('synthetic asynchronous test deadline');}
function base(t){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-3d-authority-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const store=createHomeLayoutStore({dataDir});store.load();const layout=Layout.schematic([{id:'synthetic-space',name:'示例空间'}]);
 layout.devices=[{entityId:'light.synthetic',roomId:layout.rooms[0].id,x:0,z:0,y:1,rotation:0}];store.save(layout,0);
 let allowed=true;const assertAuthorized=()=>{if(!allowed)throw denied();};
 const catalog={devices:[{entity_id:'light.synthetic',state:'off',attributes:{friendly_name:'示例灯'},space:{id:'synthetic-space',registryId:'synthetic-space',provenance:'user-binding'}}]};
 return {dataDir,store,roomId:layout.rooms[0].id,catalog,assertAuthorized,revoke(){allowed=false;},allow(){allowed=true;}};
}
function files(f){const dir=path.join(f.dataDir,'home3d-data');return fs.existsSync(dir)?fs.readdirSync(dir).sort():[];}
function record(f,prefix){const file=files(f).find(name=>name.startsWith(prefix));return file?JSON.parse(fs.readFileSync(path.join(f.dataDir,'home3d-data',file),'utf8')):null;}
const response=raw=>new Response(JSON.stringify({usage:{prompt_tokens:10,completion_tokens:5},choices:[{finish_reason:'stop',message:{content:JSON.stringify(raw)}}]}));
const rawFor=kind=>kind==='generation'?{items:[{kind:'sofa',name:'示例沙发',u:.3,v:.4,width:2,depth:.8,height:.8}],devices:[]}:{views:[{photoId:kind==='video'?'live':'photo-1',quality:{usable:true},anchors:[{entityId:'device-1',x:.3,y:.4,visible:true,confidence:.9,evidence:'synthetic'}]}]};
function visual(t,kind,overrides={}){
 const f=base(t),calls=[],usage=[];let frameAt=10000;
 const photos={list:()=>[{id:'synthetic-photo',createdAt:1}],image:()=>Buffer.from('synthetic photo')};
 const cameras=[{id:'synthetic-camera',primary:true,enabled:true,url:'rtsp://synthetic.invalid/only'}];
 const options={dataDir:f.dataDir,store:f.store,photos,config:{ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/chat'}},TokenUsage:{recordFromResponse(...args){usage.push(args);}},
  getCameras:()=>cameras,readFrame:()=>({jpeg:Buffer.from('synthetic frame '+frameAt),healthy:true,at:frameAt}),now:()=>frameAt,
  checkQuality:async()=>({usable:true}),signature:async()=>Array.from({length:768},(_,i)=>30+i%170),
  request:async(url,input)=>{calls.push({url,input});return response(rawFor(kind));},...overrides};
 const service=kind==='generation'?createRoomGeneration(options):kind==='experience'?createRoomExperience(options):createRoomVideo(options);
 t.after(()=>service.stop());
 const prefix={generation:'room-generation-',experience:'room-view-',video:'room-video-'}[kind];
 const read=()=>record(f,prefix);
 const start=async(extra={})=>{
  const prepared=kind==='video'?await service.get(f.roomId,'synthetic-camera',f.catalog,{prepare:true,assertAuthorized:f.assertAuthorized}):service.get(f.roomId,f.catalog);
  return service.start(f.roomId,{revision:f.store.get().revision,requestId:randomUUID(),catalog:f.catalog,consent:true,contextToken:prepared.contextToken,assertAuthorized:f.assertAuthorized,...(kind==='video'?{cameraId:'synthetic-camera'}:{}),...extra});
 };
 return {...f,kind,photos,cameras,options,service,calls,usage,read,start,newFrame(){frameAt++;},job(){const value=read();return kind==='generation'?value:value?.job;}};
}

test('upload revoked while normalization is in flight writes neither image nor index and releases its writer',async t=>{
 const f=base(t),entered=gate(),release=gate();
 const photos=createRoomPhotos({dataDir:f.dataDir,store:f.store,normalize:async bytes=>{entered.resolve();await release.promise;return bytes;}});
 const pending=photos.upload(f.roomId,Buffer.from('synthetic'),{assertAuthorized:f.assertAuthorized});await entered.promise;f.revoke();release.resolve();
 await assert.rejects(pending,error=>error.status===403&&error.code==='SYNTHETIC_AUTHORITY_CHANGED');assert.deepEqual(photos.list(f.roomId),[]);assert.equal(fs.existsSync(path.join(f.dataDir,'home3d-data','room-photos')),false);
 f.allow();assert.equal((await photos.upload(f.roomId,Buffer.from('retry'),{assertAuthorized:f.assertAuthorized})).length,1);
});

test('a permission failure before index commit removes the just-written photo instead of retaining an orphan',async t=>{
 const f=base(t),photos=createRoomPhotos({dataDir:f.dataDir,store:f.store,normalize:async bytes=>bytes});
 const write=fs.writeFileSync;t.mock.method(fs,'writeFileSync',function(file,...args){const result=write.call(this,file,...args);if(String(file).endsWith('.jpg'))f.revoke();return result;});
 await assert.rejects(photos.upload(f.roomId,Buffer.from('synthetic'),{assertAuthorized:f.assertAuthorized}),error=>error.status===403);
 assert.deepEqual(photos.list(f.roomId),[]);assert.deepEqual(fs.readdirSync(path.join(f.dataDir,'home3d-data','room-photos')),[]);
});

for(const kind of ['generation','experience','video'])test(`${kind} refuses initially revoked authority before a model call or new private job`,async t=>{
 const f=visual(t,kind);f.revoke();
 await assert.rejects(f.start(),error=>error.status===403);assert.equal(f.calls.length,0);assert.equal(f.usage.length,0);assert.equal(f.read(),null);
});

for(const kind of ['generation','experience','video'])test(`${kind} rejects revocation during a response body without saving model facts, while retaining already-known usage`,async t=>{
 const entered=gate(),release=gate();let f;
 f=visual(t,kind,{request:async()=>({ok:true,status:200,text:async()=>{entered.resolve();await release.promise;return JSON.stringify({usage:{prompt_tokens:10},choices:[{message:{content:JSON.stringify(rawFor(kind))}}]});}})});
 const before=f.store.get();await f.start();await entered.promise;f.revoke();release.resolve();await until(()=>f.job()?.status==='failed');
 assert.equal(f.job().errorStatus,403);assert.match(f.job().error,/操作权限已失效/);assert.equal(f.usage.length,1);
 const value=f.read();assert.equal(value.proposal,undefined);assert.equal(value.analysis,undefined);assert.equal(value.calibration,undefined);assert.deepEqual(f.store.get(),before);
});

for(const kind of ['generation','experience','video'])test(`${kind} rechecks authority after a late catalog refresh before persisting its result`,async t=>{
 const f=visual(t,kind),entered=gate(),release=gate();
 await f.start({readCatalog:async()=>{entered.resolve();return release.promise;}});await entered.promise;f.revoke();release.resolve(f.catalog);await until(()=>f.job()?.status==='failed');
 assert.equal(f.job().errorStatus,403);assert.equal(f.usage.length,1);const value=f.read();assert.equal(value.proposal,undefined);assert.equal(value.analysis,undefined);assert.equal(value.calibration,undefined);
});

test('video GET quality work cannot persist an invalidation or mint a new prepare result after revocation',async t=>{
 const entered=gate(),release=gate();let delay=false;
 const f=visual(t,'video',{checkQuality:async()=>{if(delay){entered.resolve();await release.promise;}return {usable:true};}});
 const first=await f.service.get(f.roomId,'synthetic-camera',f.catalog,{prepare:true,assertAuthorized:f.assertAuthorized});
 await f.service.anchor(f.roomId,{entityId:'light.synthetic',x:.3,y:.4,contextToken:first.overlayToken,markerRevision:first.markerRevision},{cameraId:'synthetic-camera',catalog:f.catalog,assertAuthorized:f.assertAuthorized});
 const before=f.read();delay=true;f.newFrame();f.cameras[0].url='rtsp://synthetic.invalid/changed';
 const pending=f.service.get(f.roomId,'synthetic-camera',f.catalog,{prepare:true,assertAuthorized:f.assertAuthorized});await entered.promise;f.revoke();release.resolve();
 await assert.rejects(pending,error=>error.status===403);assert.deepEqual(f.read(),before);assert.equal(f.calls.length,0);
});

test('video anchor rejects a revocation during readCatalog without persisting a manual point',async t=>{
 const f=visual(t,'video'),entered=gate(),release=gate();
 const prepared=await f.service.get(f.roomId,'synthetic-camera',f.catalog,{assertAuthorized:f.assertAuthorized});
 const before=f.read();const pending=f.service.anchor(f.roomId,{entityId:'light.synthetic',x:.4,y:.3,contextToken:prepared.overlayToken,markerRevision:prepared.markerRevision},{cameraId:'synthetic-camera',catalog:f.catalog,assertAuthorized:f.assertAuthorized,readCatalog:async()=>{entered.resolve();return release.promise;}});
 await entered.promise;f.revoke();release.resolve(f.catalog);await assert.rejects(pending,error=>error.status===403);assert.deepEqual(f.read(),before);assert.equal(f.calls.length,0);
});

const plan={imageId:'00000000-0000-0000-0000-000000000000',x:0,z:0,width:10,depth:8,rotation:0,opacity:.7};
function semantic(t,request){
 const f=base(t),usage=[],calls=[];const bytes=encodeReviewPng({width:100,height:80,rgba:Buffer.alloc(100*80*4,255)});
 const store={get:()=>({...Layout.empty(),revision:2,plan}),image:()=>bytes};
 const value={rooms:[{name:'示例空间',polygon:[[100,100],[900,100],[900,900],[100,900]],kind:'living',confidence:.8}]};
 const service=createHomePlanUnderstanding({dataDir:f.dataDir,store,config:{ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/chat'}},TokenUsage:{recordFromResponse(...args){usage.push(args);}},request:async(...args)=>{calls.push(args);return request?request():response(value);}});
 return {...f,service,calls,usage,input:{plan,revision:2,consent:true,assertAuthorized:f.assertAuthorized}};
}

test('semantic pre-send revocation remains 403 and writes neither source nor proposal',async t=>{
 const f=semantic(t);await assert.rejects(f.service.analyze({...f.input,onPhase:phase=>{if(phase==='waiting_model')f.revoke();}}),error=>error.status===403);
 assert.equal(f.calls.length,0);assert.equal(f.usage.length,0);assert.equal(files(f).some(name=>name.startsWith('semantic-')),false);
});

test('semantic stream revocation cannot be transformed into a provider 502 or persist private model output',async t=>{
 const entered=gate(),release=gate();const f=semantic(t,async()=>({ok:true,status:200,body:{async *[Symbol.asyncIterator](){entered.resolve();await release.promise;yield Buffer.from('{}');}}}));
 const pending=f.service.analyze(f.input);await entered.promise;f.revoke();release.resolve();await assert.rejects(pending,error=>error.status===403);
 assert.equal(files(f).some(name=>name.startsWith('semantic-')),false);assert.equal(f.service.get().proposal,null);assert.equal(f.usage.length,1);assert.equal(f.usage[0][2],null);assert.equal(f.usage[0][3].statusCode,499);
});

test('semantic validation-phase revocation preserves known model usage without writing either private artifact',async t=>{
 const f=semantic(t);await assert.rejects(f.service.analyze({...f.input,onPhase:phase=>{if(phase==='validating')f.revoke();}}),error=>error.status===403);
 assert.equal(f.usage.length,1);assert.equal(files(f).some(name=>name.startsWith('semantic-')),false);assert.equal(f.service.get().running,false);
});

for(const kind of ['generation','experience','video'])test(`${kind} records one unknown-usage local cancellation when authority expires at response headers`,async t=>{
 const entered=gate(),release=gate();let bodyReads=0,signal;
 const f=visual(t,kind,{request:async(_url,input)=>{signal=input.signal;entered.resolve();await release.promise;return {ok:true,status:200,text:async()=>{bodyReads++;return '{}';}};}});
 await f.start();await entered.promise;f.revoke();release.resolve();await until(()=>f.job()?.status==='failed');
 assert.equal(f.job().errorStatus,403);assert.equal(bodyReads,0);assert.equal(signal.aborted,true);
 assert.equal(f.usage.length,1);assert.equal(f.usage[0][2],null);assert.equal(f.usage[0][3].statusCode,499);
 assert.equal(f.read().proposal,undefined);assert.equal(f.read().analysis,undefined);assert.equal(f.read().calibration,undefined);
});

test('semantic response-header revocation records unknown usage once and never reads its body',async t=>{
 const entered=gate(),release=gate();let bodyReads=0;
 const f=semantic(t,async()=>{entered.resolve();await release.promise;return {ok:true,status:200,get body(){bodyReads++;throw Error('must not read');}};});
 const pending=f.service.analyze(f.input);await entered.promise;f.revoke();release.resolve();await assert.rejects(pending,error=>error.status===403);
 assert.equal(bodyReads,0);assert.equal(f.usage.length,1);assert.equal(f.usage[0][2],null);assert.equal(f.usage[0][3].statusCode,499);
 assert.equal(files(f).some(name=>name.startsWith('semantic-')),false);
});
