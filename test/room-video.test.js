const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createRoomVideo}=require('../lib/services/room-video'),{viewSimilarity}=require('../lib/view-signature');
const pixels=Array.from({length:768},(_,i)=>30+(i*17)%180);
function fixture(t,respond){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'room-video-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 let time=10000,frame={jpeg:Buffer.from('synthetic-frame'),at:10000,healthy:true},quality=true,currentPixels=pixels;
 const cameras=[{id:'fixture-camera',enabled:true,primary:true,url:'rtsp://fixture.invalid/one'}];
 const layout={rooms:[{id:'living',name:'Fixture living',points:[],decor:{reconstruction:{items:[{name:'Fixture sofa',kind:'sofa'}]}}}],devices:[{entityId:'light.fixture',roomId:'living'}]};
 const catalog={devices:[{entity_id:'light.fixture',state:'off',attributes:{friendly_name:'Fixture lamp'}}]},calls=[],usage=[];
 const options={dataDir,store:{get:()=>layout},photos:{list:()=>[{id:'reference'}],image:()=>Buffer.from('synthetic-reference')},config:{ai:{model:'fixture-configured',baseUrl:'https://fixture.invalid/chat'}},TokenUsage:{recordFromResponse(...v){usage.push(v)}},getCameras:()=>cameras,readFrame:()=>frame,checkQuality:async()=>({usable:quality}),signature:async()=>currentPixels,now:()=>time,
 request:async(url,opts)=>{calls.push(JSON.parse(opts.body));if(respond)return respond(opts);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({views:[{photoId:'live',quality:{usable:true},anchors:[{entityId:'device-1',x:.7,y:.2,visible:true,confidence:.92,evidence:'Visible fixture lamp'},{entityId:'light.invented',x:.1,y:.1,visible:true,confidence:.99}]}]})}}]}))}};
 const service=createRoomVideo(options);t.after(()=>service.stop());
 return {service,options,calls,usage,catalog,cameras,layout,setQuality:v=>quality=v,setPixels:v=>currentPixels=v,setTime:v=>time=v,newFrame(){frame={...frame,at:++time}},start:async()=>{const state=await service.get('living',cameras[0].id,catalog,{prepare:true});return service.start('living',{cameraId:cameras[0].id,requestId:randomUUID(),catalog,consent:true,contextToken:state.contextToken})}};
}
async function finish(f,status){for(let i=0;i<100;i++){if((await f.service.get('living','fixture-camera',f.catalog)).job?.status===status)return;await new Promise(r=>setImmediate(r))}throw Error('fixture deadline')}
test('video calibration uses a fresh camera reference and configured model; results persist and reject foreign entities',async t=>{
 const f=fixture(t);assert.equal((await f.service.get('living','fixture-camera',f.catalog)).status,'uncalibrated');const job=await f.start();await finish(f,'ready');
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].model,'fixture-configured');const images=f.calls[0].messages[0].content.filter(c=>c.type==='image_url');assert.equal(images.length,2);assert.equal(Buffer.from(images[0].image_url.url.split(',')[1],'base64').toString(),'synthetic-frame');assert.equal(f.usage[0][1],'room_video_alignment');
 const state=await f.service.get('living','fixture-camera',f.catalog);assert.equal(state.status,'ready');assert.equal(state.anchors.length,1);assert.equal(state.anchors[0].x,.7);assert.equal(JSON.stringify(state).includes('rtsp://'),false);assert.equal(JSON.stringify(state).includes('signature'),false);
 assert.equal((await f.service.start('living',{cameraId:'fixture-camera',requestId:job.id,catalog:f.catalog,consent:true,contextToken:job.contextToken})).id,job.id);assert.equal(f.calls.length,1);
 const reload=createRoomVideo(f.options);assert.equal((await reload.get('living','fixture-camera',f.catalog)).status,'ready');reload.stop();
});
test('bad, stale or absent frames never reach the model; quality failure hides existing video markers',async t=>{
 const f=fixture(t);await f.start();await finish(f,'ready');f.newFrame();f.setQuality(false);
 let state=await f.service.get('living','fixture-camera',f.catalog);assert.equal(state.status,'waiting');assert.equal(state.anchors.length,0);await assert.rejects(f.start(),/画面或空间资料已改变/);assert.equal(f.calls.length,1);
 f.setTime(20000);state=await f.service.get('living','fixture-camera',f.catalog);assert.equal(state.captureReady,false);assert.equal(state.anchors.length,0);
});
test('changed viewpoint, source or room identity invalidates markers instead of reusing photograph positions',async t=>{
 const f=fixture(t);await f.start();await finish(f,'ready');f.newFrame();f.setPixels(pixels.map(v=>255-v));assert.equal((await f.service.get('living','fixture-camera',f.catalog)).status,'view_changed');
 f.cameras[0].url='rtsp://fixture.invalid/two';assert.equal((await f.service.get('living','fixture-camera',f.catalog)).status,'uncalibrated');f.cameras[0].url='rtsp://fixture.invalid/one';f.setPixels(pixels);f.newFrame();f.layout.rooms[0].decor.reconstruction.items[0].name='Changed fixture object';assert.equal((await f.service.get('living','fixture-camera',f.catalog)).anchors.length,0);
 assert.equal((await f.service.get('living','other-camera',f.catalog)).status,'unavailable');
});
test('model failure and cancellation keep a usable previous calibration; no duplicate concurrent model calls',async t=>{
 const f=fixture(t,opts=>new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('aborted')))));const results=await Promise.allSettled([f.start(),f.start()]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.calls.length,1);f.service.cancel('living');await finish(f,'cancelled');
 const failed=fixture(t,async()=>new Response('{}',{status:503}));await failed.start();await finish(failed,'failed');assert.match((await failed.service.get('living','fixture-camera',failed.catalog)).job.error,/模型/);
});
test('view signature tolerates uniform illumination changes but rejects a moved view or blank frame',()=>{
 assert.ok(viewSimilarity(pixels,pixels.map(n=>n+12))>.99);assert.ok(viewSimilarity(pixels,pixels.map(n=>255-n))<.1);assert.equal(viewSimilarity(pixels,Array(768).fill(0)),0);
});
