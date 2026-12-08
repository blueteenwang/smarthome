const test=require('node:test'),assert=require('node:assert/strict');
const {createSharedCameraCapture}=require('../lib/services/shared-camera-capture');
test('primary snapshots share the existing ingest; only other cameras use fallback',async()=>{
 let starts=0,fallbacks=0;const jpeg=Buffer.from('fixture');const capture=createSharedCameraCapture({getPrimaryUrl:()=> 'rtsp://fixture.invalid/main',getHub:()=>({ensureStarted(){starts++},snapshot:()=>({jpeg,at:9900}),status:()=>({healthy:true})}),now:()=>10000,checkFrameQuality:async()=>({usable:true}),fallback:async()=>{fallbacks++;return jpeg;}});
 assert.equal(await capture('rtsp://fixture.invalid/main'),jpeg);assert.equal(starts,1);assert.equal(fallbacks,0);
 await capture('rtsp://fixture.invalid/other');assert.equal(fallbacks,1);
});
test('primary timeout, cancellation and bad frames never fall back to a second ingest',async()=>{
 let time=10000,fallbacks=0;const hub={ensureStarted(){},snapshot:()=>null,status:()=>({healthy:false})};const capture=createSharedCameraCapture({getPrimaryUrl:()=> 'primary',getHub:()=>hub,now:()=>time,wait:async ms=>{time+=ms},checkFrameQuality:async()=>({usable:false}),fallback:async()=>{fallbacks++;}});
 await assert.rejects(capture('primary'),/timeout/);
 await assert.rejects(capture('primary',{aborted:true}),/cancelled/);
 hub.snapshot=()=>({jpeg:Buffer.from('fixture'),at:time});hub.status=()=>({healthy:true});
 await assert.rejects(capture('primary'),/failed/);assert.equal(fallbacks,0);
});
