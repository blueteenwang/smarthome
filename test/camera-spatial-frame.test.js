const test=require('node:test'),assert=require('node:assert/strict');
const {createCameraSpatialFrameBridge}=require('../lib/adapters/camera-spatial-frame');
const jpeg=Buffer.from([255,216,255,217]);
function fixture(patch={}){let clock=10000,revision='first',live=null;const cameras=[{id:'rtsp',source:'rtsp',url:'rtsp://synthetic.invalid'},{id:'ha',source:'ha',haEntityId:'camera.synthetic'}];let rtsp=0,ha=0;const bridge=createCameraSpatialFrameBridge({getCameras:()=>cameras,getSourceRevision:()=>revision,readLiveFrame:()=>live,captureLive:async()=>{rtsp++;return jpeg;},captureHa:async()=>{ha++;return jpeg;},now:()=>clock,...patch});return {bridge,cameras,advance:n=>clock+=n,set revision(x){revision=x;},set live(x){live=x;},get calls(){return {rtsp,ha};}};}
test('fresh live frames win; HA snapshot and RTSP shared captures become readable short-lived frames',async()=>{
 const f=fixture();f.live={jpeg,at:10000,healthy:true};assert.deepEqual(await f.bridge.capture('ha'),jpeg);assert.deepEqual(f.calls,{rtsp:0,ha:0});f.live=null;
 await f.bridge.capture('ha');assert.equal(f.calls.ha,1);assert.equal(f.bridge.readFrame('ha').healthy,true);await f.bridge.capture('rtsp');assert.equal(f.calls.rtsp,1);
 f.advance(3001);assert.equal(f.bridge.readFrame('ha').healthy,false);f.advance(2000);assert.equal(f.bridge.readFrame('ha'),null);f.bridge.stop();
});
test('HA subscribers share one capture and cancelling one never aborts another or publishes after all detach',async()=>{
 let resolve,calls=0;const f=fixture({captureHa:()=>{calls++;return new Promise(r=>resolve=r);}}),a=new AbortController(),b=new AbortController();const first=f.bridge.capture('ha',a.signal),second=f.bridge.capture('ha',b.signal);await new Promise(r=>setImmediate(r));assert.equal(calls,1);a.abort();await assert.rejects(first);resolve(jpeg);assert.deepEqual(await second,jpeg);assert.equal(f.bridge.readFrame('ha').healthy,true);
 f.advance(5001);const last=new AbortController(),pending=f.bridge.capture('ha',last.signal);await new Promise(r=>setImmediate(r));last.abort();await assert.rejects(pending);resolve(jpeg);await new Promise(r=>setImmediate(r));assert.equal(f.bridge.readFrame('ha'),null);f.bridge.stop();
});
test('source changes discard both cached and in-flight HA results despite uncancellable existing queue',async()=>{
 let resolve;const f=fixture({captureHa:()=>new Promise(r=>resolve=r)});const pending=f.bridge.capture('ha');await new Promise(r=>setImmediate(r));f.revision='second';assert.equal(f.bridge.readFrame('ha'),null);resolve(jpeg);await assert.rejects(pending);assert.equal(f.bridge.readFrame('ha'),null);f.bridge.stop();
});
test('same-ID camera connection change cannot reuse cached snapshots',async()=>{
 const f=fixture();await f.bridge.capture('ha');f.cameras[1].haEntityId='camera.synthetic_new';assert.equal(f.bridge.readFrame('ha'),null);f.bridge.stop();assert.equal(f.bridge.readFrame('rtsp'),null);await assert.rejects(f.bridge.capture('rtsp'));
});
test('cached JPEG is actively discarded after five seconds without needing another consumer',async()=>{
 let cleanup,cleared=0;const f=fixture({setTimer(fn,ms){assert.equal(ms,5000);cleanup=fn;return {unref(){}};},clearTimer(){cleared++;}});await f.bridge.capture('ha');assert.ok(f.bridge.readFrame('ha'));cleanup();assert.equal(f.bridge.readFrame('ha'),null);await f.bridge.capture('ha');f.bridge.stop();assert.ok(cleared>0);
});

test('real matrix pending HA promise cannot be relabelled after source client changes',async()=>{
 const {CameraMatrix}=require('../lib/camera-matrix');let revision='client-one',resolveOld,calls=0;
 const newer=Buffer.from([255,216,1,255,217]);
 const matrix=new CameraMatrix({cameras:[{id:'ha',enabled:true,source:'ha',haEntityId:'camera.synthetic'}],captureHa:async()=>{calls++;return calls===1?new Promise(resolve=>resolveOld=resolve):newer;}});
 const bridge=createCameraSpatialFrameBridge({getCameras:()=>matrix.cameras,getSourceRevision:()=>revision,captureHa:id=>matrix.frame(id)});
 const old=bridge.capture('ha');const rejectedOld=assert.rejects(old,e=>e.code==='camera_changed');await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);
 // Only the HA client/revision changes; Matrix retains the exact camera object.
 revision='client-two';await assert.rejects(bridge.capture('ha'),e=>e.code==='camera_changed');assert.equal(calls,1);assert.equal(bridge.readFrame('ha'),null);
 resolveOld(jpeg);await rejectedOld;await new Promise(resolve=>setImmediate(resolve));assert.equal(bridge.readFrame('ha'),null);
 assert.deepEqual(await bridge.capture('ha'),newer);assert.equal(calls,2);assert.deepEqual(bridge.readFrame('ha').jpeg,newer);bridge.stop();
});
