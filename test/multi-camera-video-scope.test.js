const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash,randomUUID}=require('node:crypto');
const {createRoomVideo}=require('../lib/services/room-video');
const {createRoomExperience}=require('../lib/services/room-experience');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const pixels=Array.from({length:768},(_,i)=>30+(i*17)%180);
function fixture(t,{request}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-multi-video-scope-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const layout={rooms:[{id:'synthetic-room',spaceId:'synthetic-space',name:'Synthetic room',points:[]}],devices:[{entityId:'light.synthetic',roomId:'synthetic-room'}]};
 const cameras=['a','b'].map((suffix,i)=>({id:'synthetic-camera-'+suffix,source:'rtsp',url:'rtsp://synthetic.invalid/'+suffix,primary:i===0,enabled:true,configured:true,spaceId:'synthetic-space'}));
 const catalog={devices:[{entity_id:'light.synthetic',state:'off',attributes:{friendly_name:'Synthetic light'},space:{id:'synthetic-space',provenance:'ha-area'}}]};
 const photos={list:()=>[],image:()=>{throw Error('No photos needed')}},config={ai:{model:'synthetic-model',baseUrl:'https://synthetic.invalid/chat'}};let modelCalls=0;
 const deps={dataDir,store:{get:()=>layout},photos,config,getCameras:()=>cameras,TokenUsage:{recordFromResponse(){}},readFrame:id=>({jpeg:Buffer.from(id),at:10000,healthy:true}),now:()=>10000,checkQuality:async()=>({usable:true}),signature:async()=>pixels,request:async(...args)=>{modelCalls++;if(request)return request(...args);throw Error('No automatic model call')}};
 const video=createRoomVideo(deps),experience=createRoomExperience(deps);t.after(()=>video.stop());
 const route=createHome3dRoutes({RoomVideo:video,RoomExperience:experience,SpatialRegistry:{allRooms:()=>[],resolve:()=>catalog.devices[0].space},HomeState:{snapshot:()=>({})},haRequest:async()=>catalog.devices,getHaRealtime:()=>null})[0];
 async function http(suffix,input,role='admin'){
  let status,value;const req={method:input===undefined?'GET':'POST',account:{role},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(input))}};
  await route.handle(req,{writeHead:s=>status=s,end:body=>value=JSON.parse(body)},new URL('http://synthetic.invalid/api/home3d/rooms/synthetic-room/experience/video'+suffix));return{status,value};
 }
 const get=cameraId=>video.get('synthetic-room',cameraId,catalog),mark=async(cameraId,x)=>{const s=await get(cameraId);return video.anchor('synthetic-room',{entityId:'light.synthetic',x,y:.4,markerRevision:s.markerRevision,contextToken:s.overlayToken},{cameraId,catalog});};
 return{dataDir,layout,cameras,catalog,video,experience,http,get,mark,calls:()=>modelCalls,files:()=>fs.readdirSync(path.join(dataDir,'home3d-data')).filter(f=>f.startsWith('room-video-'))};
}
const point=(s,x=.25)=>({entityId:'light.synthetic',x,y:.4,markerRevision:s.markerRevision,contextToken:s.overlayToken});
test('explicit camera routes do not wait for saved preferences and accept prepare alongside the camera id',async t=>{
 const f=fixture(t),A=f.cameras[0].id,B=f.cameras[1].id;
 f.experience.preferences('synthetic-room',{cameraId:A});
 let state=await f.http('?cameraId='+B);assert.equal(state.status,200);assert.equal(state.value.cameraId,B);
 let saved=await f.http('/anchor?cameraId='+B,point(state.value,.8));assert.equal(saved.status,200);assert.equal(saved.value.anchors[0].x,.8);
 const prepared=await f.http('?cameraId='+B+'&prepare=1');assert.equal(prepared.status,200);assert.ok(prepared.value.contextToken);
 assert.equal((await f.http('?cameraId='+A)).value.anchors.length,0);assert.equal((await f.http('')).value.cameraId,A);
 for(const query of ['?cameraId=','?cameraId='+B+'&cameraId='+B,'?cameraId=missing','?cameraId='+B+'&prepare=1&prepare=1'])assert.equal((await f.http(query)).status,400,query);
 assert.equal((await f.http('?cameraId='+B+'&prepare=1',undefined,'member')).status,403);assert.equal((await f.http('/anchor?cameraId='+B,point(saved.value),'member')).status,403);
 f.cameras[1].enabled=false;assert.equal((await f.http('?cameraId='+B)).status,400);assert.equal(f.calls(),0);
});
test('per-camera revisions reject stale edits only in that lens and delete never touches the other lens',async t=>{
 const f=fixture(t),[a,b]=f.cameras;const A=await f.mark(a.id,.2),B=await f.mark(b.id,.8);
 assert.equal(A.markerRevision,1);assert.equal(B.markerRevision,1);
 await f.video.anchor('synthetic-room',point(A,.3),{cameraId:a.id,catalog:f.catalog});
 await assert.rejects(f.video.anchor('synthetic-room',{entityId:'light.synthetic',remove:true,markerRevision:A.markerRevision},{cameraId:a.id,catalog:f.catalog}),e=>e.status===409);
 const deleted=await f.video.anchor('synthetic-room',{entityId:'light.synthetic',remove:true,markerRevision:B.markerRevision},{cameraId:b.id,catalog:f.catalog});assert.equal(deleted.anchors.length,0);assert.equal((await f.get(a.id)).anchors[0].x,.3);
});
test('legacy single-camera confirmations migrate only by exact source ownership without changing the original bytes',async t=>{
 const f=fixture(t),[a,b]=f.cameras;await f.mark(a.id,.2);
 const dir=path.join(f.dataDir,'home3d-data'),newFile=path.join(dir,f.files()[0]),old=JSON.parse(fs.readFileSync(newFile));delete old.cameraId;
 const legacy=path.join(dir,'room-video-'+createHash('sha256').update('synthetic-room').digest('hex').slice(0,20)+'.json'),raw=JSON.stringify(old);fs.writeFileSync(legacy,raw);fs.unlinkSync(newFile);
 assert.equal((await f.get(b.id)).anchors.length,0);assert.equal(f.files().length,1,'a different lens cannot claim the legacy file');
 const restored=await f.get(a.id);assert.equal(restored.anchors[0].x,.2);assert.equal(restored.markerRevision,1);assert.equal(fs.readFileSync(legacy,'utf8'),raw);
 await f.mark(b.id,.8);a.url='rtsp://synthetic.invalid/replaced-a';assert.equal((await f.get(a.id)).anchors.length,0);a.url='rtsp://synthetic.invalid/a';assert.equal((await f.get(a.id)).anchors.length,0,'reverting a source cannot re-import the preserved legacy copy');assert.equal((await f.get(b.id)).anchors[0].x,.8);
});
test('legacy migration write failure is safe and retryable without mutating the prior record',async t=>{
 const f=fixture(t),a=f.cameras[0];await f.mark(a.id,.3);
 const dir=path.join(f.dataDir,'home3d-data'),newFile=path.join(dir,f.files()[0]),old=JSON.parse(fs.readFileSync(newFile));delete old.cameraId;
 const legacy=path.join(dir,'room-video-'+createHash('sha256').update('synthetic-room').digest('hex').slice(0,20)+'.json'),raw=JSON.stringify(old);fs.writeFileSync(legacy,raw);fs.unlinkSync(newFile);
 const rename=fs.renameSync;let fail=true;t.mock.method(fs,'renameSync',(from,to)=>{if(fail&&to===newFile)throw Error('Synthetic write denied');return rename(from,to)});
 await assert.rejects(f.get(a.id),e=>e.status===503);assert.equal(fs.readFileSync(legacy,'utf8'),raw);assert.equal(fs.existsSync(newFile),false);
 fail=false;assert.equal((await f.get(a.id)).anchors[0].x,.3);assert.equal(fs.readFileSync(legacy,'utf8'),raw);
});
test('calibration and cancellation stay bound to the explicit lens even when request ids coincide',async t=>{
 let release,signal;const f=fixture(t,{request:async(_url,options)=>{signal=options.signal;await new Promise(resolve=>release=resolve);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({views:[{photoId:'live',quality:{usable:true},anchors:[{entityId:'device-1',x:.4,y:.4,visible:true,confidence:.9}]}]})}}]}));}}),[a,b]=f.cameras;
 const prepared=await f.video.get('synthetic-room',a.id,f.catalog,{prepare:true}),id=randomUUID();
 const wrong=await f.video.get('synthetic-room',b.id,f.catalog,{prepare:true});
 await assert.rejects(f.video.start('synthetic-room',{cameraId:b.id,catalog:f.catalog,consent:true,contextToken:prepared.contextToken,requestId:id}),e=>e.status===409);
 await f.video.start('synthetic-room',{cameraId:a.id,catalog:f.catalog,consent:true,contextToken:prepared.contextToken,requestId:id});
 f.video.cancel('synthetic-room',{contextToken:wrong.contextToken},{cameraId:b.id});assert.equal(signal.aborted,false);
 assert.equal((await f.get(b.id)).job,null);release();for(let i=0;i<100;i++){if((await f.get(a.id)).job?.status==='ready')break;await new Promise(resolve=>setImmediate(resolve));}
 assert.equal((await f.get(a.id)).job.status,'ready');assert.equal((await f.get(b.id)).anchors.length,0);assert.equal(f.calls(),1);
});
