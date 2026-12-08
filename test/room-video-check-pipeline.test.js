const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createRoomVideo}=require('../lib/services/room-video');
const pixels=Array.from({length:768},(_,i)=>30+(i*17)%180);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,{quality,signature}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-video-check-'));let time=10000,frame={jpeg:Buffer.from('synthetic-original'),at:10000,healthy:true},url='rtsp://synthetic.invalid/one';const calls={quality:[],signature:[]};
 const service=createRoomVideo({dataDir,store:{get:()=>({rooms:[{id:'synthetic-room',points:[]}],devices:[]})},photos:{list:()=>[]},config:{},getCameras:()=>[{id:'synthetic-camera',primary:true,url}],readFrame:()=>frame,now:()=>time,
   checkQuality:async(bytes,options)=>{calls.quality.push({bytes:Buffer.from(bytes),options});return quality?quality(bytes,options):{usable:true}},
   signature:async(bytes,options)=>{calls.signature.push({bytes:Buffer.from(bytes),options});return signature?signature(bytes,options):pixels}});
 t.after(()=>{service.stop();fs.rmSync(dataDir,{recursive:true,force:true})});
 return {get:()=>service.get('synthetic-room','synthetic-camera',{devices:[]}),calls,advance:(ms=1)=>{time+=ms;frame={...frame,jpeg:Buffer.from('synthetic-latest-'+time),at:time}},setSource:value=>url=value,setFrame:value=>frame=value};
}
test('healthy frame advances during decoding do not starve a same-copy quality/signature result',async t=>{
 let f;f=fixture(t,{quality:async()=>{f.advance(100);return {usable:true}}});
 for(let i=0;i<3;i++){const state=await f.get();assert.equal(state.captureReady,true);assert.equal(state.frameAt,10000+i*100);assert.ok(state.overlayToken)}
 assert.equal(f.calls.quality.length,3);assert.equal(f.calls.signature.length,3);for(let i=0;i<3;i++)assert.deepEqual(f.calls.quality[i].bytes,f.calls.signature[i].bytes);
});
test('per-camera singleflight holds across advancing frames and runs both computations concurrently',async t=>{
 let releaseQuality,releaseSignature;
 const f=fixture(t,{quality:()=>new Promise(resolve=>releaseQuality=()=>resolve({usable:true})),signature:()=>new Promise(resolve=>releaseSignature=()=>resolve(pixels))});
 const first=f.get();await tick();assert.equal(f.calls.quality.length,1);assert.equal(f.calls.signature.length,1,'signature does not wait for quality');
 f.advance();const second=f.get();f.advance();const third=f.get();await tick();assert.equal(f.calls.quality.length,1);assert.equal(f.calls.signature.length,1);
 releaseQuality();releaseSignature();const states=await Promise.all([first,second,third]);assert.ok(states.every(state=>state.captureReady));assert.ok(states.every(state=>state.frameAt===10000));
 const next=f.get();await tick();assert.equal(f.calls.quality.length,2);assert.equal(f.calls.signature.length,2);releaseQuality();releaseSignature();assert.equal((await next).frameAt,10002);
});
test('decoding beyond the three-second observation budget rejects the old signature despite a healthy newer frame',async t=>{
 let f;f=fixture(t,{quality:async()=>{f.advance(3001);return {usable:true}}});assert.equal((await f.get()).captureReady,false);
 assert.equal(f.calls.quality[0].options.timeoutMs,3000);assert.equal(f.calls.signature[0].options.timeoutMs,3000);
});
test('source changes during decoding and invalid timestamp metadata fail closed',async t=>{
 let release;const f=fixture(t,{quality:()=>new Promise(resolve=>release=()=>resolve({usable:true}))});const pending=f.get();await tick();f.setSource('rtsp://synthetic.invalid/two');release();assert.equal((await pending).captureReady,false);
 for(const at of [undefined,NaN,Infinity,12000]){f.setFrame({jpeg:Buffer.from('synthetic-invalid-clock'),healthy:true,at});assert.equal((await f.get()).captureReady,false)}
 assert.equal(f.calls.quality.length,1);
});
