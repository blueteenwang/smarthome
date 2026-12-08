const test=require('node:test'),assert=require('node:assert/strict');
const CameraPreview=require('../camera-preview');
const {createCameraLivePool}=require('../lib/services/camera-live-pool');
function previewFixture(){
 let now=10000;const statuses=[],image={naturalWidth:1280,naturalHeight:720,src:'',style:{},after(){},ownerDocument:{createElement(){return {width:0,height:0,style:{},dataset:{},setAttribute(){},remove(){},getContext(){return {drawImage(){if(image.failDecode)throw Error('Synthetic decode failure')}}}}}}};
 const preview=new CameraPreview({image:()=>image,label:()=>({}),isVisible:()=>true,now:()=>now,onStatus:s=>statuses.push(s),schedule:()=>({}),cancel(){},objectUrl:()=> 'blob:synthetic-review',revoke(){},request:async()=>({ok:true,status:200,json:async()=>({configured:true,source:'rtsp',sourceGeneration:'synthetic-generation',completeFrames:4,frameAgeMs:10})})});
 return {preview,image,statuses,setTime:value=>now=value};
}
test('independent source generation stays stable for viewer reconnect and hides source credentials',()=>{
 const registry={cameras:[{id:'synthetic-review',name:'Example camera',source:'rtsp',primary:true,enabled:true,url:'rtsp://camera.synthetic.invalid/private-source-a'}]};
 const pool=createCameraLivePool({CameraRegistry:registry,MediaHub:{status:()=>({healthy:true,completeFrames:1,frameAgeMs:0})},config:{},dataDir:'/unused-synthetic-review'});
 const first=pool.status('synthetic-review');pool.sync();const second=pool.status('synthetic-review');
 assert.equal(first.sourceGeneration,second.sourceGeneration);assert.match(first.sourceGeneration,/^[0-9a-f-]{36}$/);
 assert.ok(!JSON.stringify(first).includes('private-source-a'));assert.ok(!JSON.stringify(first).includes('camera.synthetic.invalid'));
 registry.cameras[0].url='rtsp://camera.synthetic.invalid/private-source-b';pool.sync();assert.notEqual(pool.status('synthetic-review').sourceGeneration,first.sourceGeneration);pool.stop();
});
test('independent HA credential replacement rotates only opaque generation and disabled camera cannot report ready',()=>{
 const registry={cameras:[{id:'synthetic-ha-review',name:'Example HA camera',source:'ha',primary:true,enabled:true,haEntityId:'camera.synthetic_review'}]},config={homeAssistant:{url:'http://ha.synthetic.invalid',token:'synthetic-review-token'}};
 const pool=createCameraLivePool({CameraRegistry:registry,MediaHub:{},config,haCameraStreamStatus:()=>({healthy:true,completeFrames:1,frameAgeMs:0})});
 const first=pool.status('synthetic-ha-review');config.homeAssistant.token='synthetic-review-token-replaced';pool.sync();const second=pool.status('synthetic-ha-review');assert.notEqual(first.sourceGeneration,second.sourceGeneration);assert.ok(!JSON.stringify(second).includes('synthetic-review-token'));
 registry.cameras[0].enabled=false;pool.sync();assert.throws(()=>pool.status('synthetic-ha-review'),/camera_unavailable/);pool.stop();
});
test('independent decode failure never presents the old retained image as current ready evidence',()=>{
 const f=previewFixture();f.preview.text('Live','ready',{frameAt:9990});f.setTime(20000);f.image.failDecode=true;
 f.preview.text('Live','ready',{frameAt:19990});const status=f.statuses.at(-1);
 assert.notEqual(status.kind,'ready','failed image decode must not refresh the timestamp or re-enable live controls');
 assert.equal(status.retained,true);assert.equal(status.retainedFrameAt,9990);f.preview.stop();
});
test('independent snapshot decode delay is included in freshness instead of renewing a stale capture timestamp',async()=>{
 const f=previewFixture();f.preview.active=true;f.preview.mode='snapshot';f.preview.attempt=1;
 f.preview.request=async()=>({ok:true,status:200,headers:new Headers({'Content-Type':'image/jpeg','X-Frame-Age-Ms':'50'}),blob:async()=>{f.setTime(20000);return new Blob(['Synthetic bytes'])}});
 await f.preview.snapshot();f.image.onload();
 assert.notEqual(f.statuses.at(-1).kind,'ready','a ten-second transfer/decode cannot turn a capture into a fresh frame');f.preview.stop();
});
test('independent selected-camera removal or disabling clears pixels on the actual status 404 contract',async()=>{
 const f=previewFixture();f.preview.text('Live','ready',{frameAt:9990});f.preview.active=true;f.preview.mode='live';f.preview.liveStarted=10000;
 f.preview.request=async()=>({ok:false,status:404});await f.preview.pollStatus();
 assert.equal(f.preview.retainedCanvas,null,'a removed/disabled camera must not preserve its old pixels as an indefinitely paused stream');assert.equal(f.preview.active,false);f.preview.stop();
});
test('independent room authorization block immediately invalidates already-bound device handlers',async t=>{
 const {RoomLiveView}=await import('../home3d/room-live.mjs');const previous=globalThis.document;globalThis.document={hidden:false};t.after(()=>{globalThis.document=previous});
 const view=Object.assign(Object.create(RoomLiveView.prototype),{running:true,blocked:true,generation:1,camera:{id:'synthetic-review'},showingLive:true,playbackAt:Date.now(),retained:false,player:{mode:'live'},host:{active:true,mode:'live',roomId:'synthetic-review-room',app:{edit:false}}});
 assert.equal(view.canControlScene(),false,'a 401/403-marked room must reject handlers even while previous playback evidence is still fresh');
});
test('independent late placeholder decode cannot reconnect an obsolete playback attempt or bless another currentSrc',async()=>{
 const f=previewFixture(),decoders=[];let src='';
 Object.defineProperty(f.image,'src',{get:()=>src,set:value=>{src=value;f.image.naturalWidth=1;f.image.naturalHeight=1;f.image.currentSrc=value;}});
 f.image.decode=()=>new Promise(resolve=>decoders.push(resolve));
 f.preview.start();f.preview.start({force:true});assert.equal(decoders.length,2);
 decoders[0]();await new Promise(r=>setImmediate(r));assert.match(f.image.src,/^data:/,'an obsolete decode must never reconnect the previous live URL');
 decoders[1]();await new Promise(r=>setImmediate(r));assert.match(f.image.src,/\/api\/media\/live/);
 f.image.naturalWidth=1280;f.image.naturalHeight=720;f.image.currentSrc='blob:synthetic-obsolete-image';await f.preview.pollStatus();assert.notEqual(f.statuses.at(-1).kind,'ready');
 f.image.currentSrc=f.image.src;await f.preview.pollStatus();assert.equal(f.statuses.at(-1).kind,'ready');f.preview.stop();
});
