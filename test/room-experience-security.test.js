const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {createRoomExperience}=require('../lib/services/room-experience');
const {createRoomVideo}=require('../lib/services/room-video');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,{video=false,pending=false}={}){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-room-consent-'));
  const layout={rooms:[{id:'synthetic-room',name:'Private synthetic room',points:[],decor:{reconstruction:{items:[{name:'Private synthetic furniture',kind:'sofa',x:1,z:1}]}}}],devices:[{entityId:'light.synthetic_private',roomId:'synthetic-room'}],plan:{imageId:'synthetic-plan'}};
  const catalog={devices:[{entity_id:'light.synthetic_private',state:'off',attributes:{friendly_name:'Private synthetic lamp'},address:'synthetic-secret'}]};
  const rows=[{id:'synthetic-private-photo',createdAt:1}];
  const config={ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/chat',apiKey:'synthetic-key'}};
  let time=10000,frame={jpeg:Buffer.from('synthetic-frame-one'),at:10000,healthy:true},release;
  const calls=[],reads=[];
  const options={dataDir,store:{get:()=>structuredClone(layout),image:id=>{reads.push(id);return Buffer.from('synthetic-plan')}},photos:{list:()=>structuredClone(rows),image:id=>{reads.push(id);return Buffer.from('synthetic-photo')}},config,TokenUsage:{recordFromResponse(){}},getCameras:()=>[{id:'synthetic-camera',url:'rtsp://synthetic.invalid/private',primary:true}],readFrame:()=>frame,checkQuality:async()=>({usable:true}),signature:async()=>Array.from({length:768},(_,i)=>30+(i*17)%180),now:()=>time,
    request:async(url,opts)=>{calls.push(JSON.parse(opts.body));if(pending)await new Promise(resolve=>release=resolve);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({views:[{photoId:video?'live':'photo-1',quality:{usable:true},anchors:[{objectId:'object-1',entityId:'device-1',x:.4,y:.5,visible:true,confidence:1,evidence:'Synthetic visible evidence'}]}]})}}]}))}};
  const service=video?createRoomVideo(options):createRoomExperience(options);
  t.after(()=>{service.stop();fs.rmSync(dataDir,{recursive:true,force:true})});
  const get=(prepare=false)=>video?service.get('synthetic-room','synthetic-camera',catalog,{prepare}):service.get('synthetic-room',catalog);
  const start=async(extra={})=>{const state=await get(true);return service.start('synthetic-room',{catalog,readCatalog:async()=>catalog,cameraId:'synthetic-camera',requestId:randomUUID(),consent:true,contextToken:state.contextToken,...extra})};
  const finish=async()=>{for(let i=0;i<100;i++){const state=await get();if(state.job&&state.job.status!=='running')return state;await tick()}throw Error('Synthetic task did not settle')};
  return {service,get,start,finish,layout,catalog,rows,config,dataDir,calls,reads,release:()=>release(),advance:(ms=1)=>{time+=ms;frame={...frame,at:time,jpeg:Buffer.from('synthetic-frame-'+time)}}};
}
for(const video of [false,true]){
  test(`${video?'video':'photo'}: opening and absent/forged consent never send images`,async t=>{
    const f=fixture(t,{video});await f.get();assert.equal(f.calls.length,0);assert.equal(f.reads.length,0);
    const input={catalog:f.catalog,cameraId:'synthetic-camera',requestId:randomUUID()};
    if(video)await assert.rejects(f.service.start('synthetic-room',input),error=>error.status===403);
    else assert.throws(()=>f.service.start('synthetic-room',input),error=>error.status===403);
    await assert.rejects(f.start({consent:'true'}),error=>error.status===403);
    await assert.rejects(f.start({contextToken:'forged'}),error=>error.status===409);
    assert.equal(f.calls.length,0);assert.equal(f.reads.length,0);
  });
  test(`${video?'video':'photo'}: model receives request-local IDs, never the local catalog`,async t=>{
    const f=fixture(t,{video});await f.start();const state=await f.finish();assert.equal(state.job.status,'ready');
    const payload=JSON.stringify(f.calls[0]);for(const forbidden of ['light.synthetic_private','Private synthetic','synthetic-secret','synthetic-key','synthetic-private-photo','synthetic-camera','rtsp://'])assert.equal(payload.includes(forbidden),false,forbidden);
    assert.ok(payload.includes('device-1'));const anchors=video?state.anchors:state.views[0].anchors;
    assert.equal(anchors[0].entityId,'light.synthetic_private');assert.equal(anchors[0].verified,false);
  });
  for(const change of ['position','photos','model','directory'])test(`${video?'video':'photo'}: in-flight ${change} change rejects a late result`,async t=>{
    const f=fixture(t,{video,pending:true});await f.start();
    if(change==='position')f.layout.rooms[0].decor.reconstruction.items[0].x=3;
    if(change==='photos')f.rows.push({id:'synthetic-new-photo',createdAt:2});
    if(change==='model')f.config.ai.model='synthetic-new-model';
    if(change==='directory')f.catalog.devices=[];
    f.release();const state=await f.finish();assert.equal(state.job.status,'failed');assert.equal(video?state.anchors.length:state.views.length,0);
  });
  test(`${video?'video':'photo'}: cancellation fences providers that ignore abort`,async t=>{
    const f=fixture(t,{video,pending:true});await f.start();f.service.cancel('synthetic-room');f.release();const state=await f.finish();assert.equal(state.job.status,'cancelled');assert.equal(video?state.anchors.length:state.views.length,0);
  });
  test(`${video?'video':'photo'}: corrupt storage fails closed and is preserved`,async t=>{
    const f=fixture(t,{video});const dir=path.join(f.dataDir,'home3d-data');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,`room-${video?'video':'view'}-${createHash('sha256').update('synthetic-room').digest('hex').slice(0,20)}.json`);fs.writeFileSync(file,'{broken synthetic');
    await assert.rejects(Promise.resolve().then(()=>f.get()),error=>error.status===503);await assert.rejects(f.start(),error=>error.status===503);assert.equal(fs.readFileSync(file,'utf8'),'{broken synthetic');assert.equal(f.calls.length,0);
  });
}
test('photo: bind requires current evidence and only explicit user confirmation enables an anchor',async t=>{
  const f=fixture(t);await f.start();const state=await f.finish(),token=state.contextToken;
  assert.throws(()=>f.service.bind('synthetic-room',{entityId:'light.synthetic_private',photoId:f.rows[0].id},f.catalog),error=>error.status===409);
  const confirmed=f.service.bind('synthetic-room',{entityId:'light.synthetic_private',photoId:f.rows[0].id,contextToken:token},f.catalog);assert.equal(confirmed.views[0].anchors[0].verified,true);
  await assert.rejects(f.start({contextToken:token}),error=>error.status===409);
  f.layout.rooms[0].decor.reconstruction.items[0].x=2;const changed=await f.get();assert.equal(changed.views.flatMap(view=>view.anchors).length,0);assert.equal(changed.hiddenManualAnchorCount,1,'the contextual fallback stays stored but cannot act after geometry changes');
});
test('video: prepare freezes one exact frame, ordinary polling cannot replace or consume consent',async t=>{
  const f=fixture(t,{video:true});assert.equal((await f.get()).contextToken,null);const prepared=await f.get(true);assert.equal(prepared.referencePhotoCount,1);assert.equal(prepared.capturedAt,10000);
  f.advance();await f.get();await f.start({contextToken:prepared.contextToken});await f.finish();const image=f.calls[0].messages[0].content.find(c=>c.type==='image_url');assert.equal(Buffer.from(image.image_url.url.split(',')[1],'base64').toString(),'synthetic-frame-one');
});
test('video: cancelled or expired prepared consent cannot start a new upload',async t=>{
  const f=fixture(t,{video:true});const prepared=await f.get(true);f.service.cancel('synthetic-room');await assert.rejects(f.start({contextToken:prepared.contextToken}),error=>error.status===409);
  const next=await f.get(true);f.advance(120001);await assert.rejects(f.start({contextToken:next.contextToken}),error=>error.status===409);assert.equal(f.calls.length,0);
});
test('old model verified flags remain unconfirmed after reload',async t=>{
  const f=fixture(t);await f.start();await f.finish();const file=path.join(f.dataDir,'home3d-data',`room-view-${createHash('sha256').update('synthetic-room').digest('hex').slice(0,20)}.json`);const record=JSON.parse(fs.readFileSync(file,'utf8'));record.analysis.views[0].anchors[0].verified=true;fs.writeFileSync(file,JSON.stringify(record));assert.equal((await f.get()).views[0].anchors[0].verified,false);
});
test('video prepared snapshots are bounded and cannot survive a model destination change',async t=>{
  const f=fixture(t,{video:true});const first=await f.get(true);for(let i=0;i<8;i++)await f.get(true);
  await assert.rejects(f.start({contextToken:first.contextToken}),error=>error.status===409);
  const latest=await f.get(true);f.config.ai.baseUrl='https://synthetic-other.invalid/chat';await assert.rejects(f.start({contextToken:latest.contextToken}),error=>error.status===409);assert.equal(f.calls.length,0);
});
test('video cannot commit after the room camera association is removed',async t=>{
  const f=fixture(t,{video:true,pending:true});let selected='synthetic-camera';await f.start({readCameraId:()=>selected});selected=null;f.release();assert.equal((await f.finish()).job.status,'failed');
});
for(const video of [false,true])test(`${video?'video':'photo'}: late cancellation of another token cannot abort the current task`,async t=>{
  const f=fixture(t,{video,pending:true});const job=await f.start();assert.equal(f.service.cancel('synthetic-room',{contextToken:'synthetic-old-job-token'}),null);
  for(const contextToken of [null,'',false])assert.throws(()=>f.service.cancel('synthetic-room',{contextToken}),error=>error.status===400);
  f.release();assert.equal((await f.finish()).job.status,'ready');assert.ok(job.contextToken);
});
test('photo: repeated analysis of identical assets has distinct cancellation identities',async t=>{
  const f=fixture(t);const first=await f.start();await f.finish();const second=await f.start();assert.notEqual(first.contextToken,second.contextToken);assert.equal(f.service.cancel('synthetic-room',{contextToken:first.contextToken}),null);assert.equal((await f.finish()).job.status,'ready');
});
