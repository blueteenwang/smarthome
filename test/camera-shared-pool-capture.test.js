const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {createCameraLivePool}=require('../lib/services/camera-live-pool');
const {CameraMatrix}=require('../lib/camera-matrix');
const jpeg=byte=>Buffer.from([255,216,byte,255,217]),tick=()=>new Promise(resolve=>setImmediate(resolve)),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fixture(t,options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-pool-capture-')),children=[],registry={cameras:[{id:'synthetic-main',source:'rtsp',url:'rtsp://synthetic.invalid/main',primary:true,enabled:true},{id:'synthetic-side',source:'rtsp',url:'rtsp://synthetic.invalid/side',primary:false,enabled:true},{id:'synthetic-ha',source:'ha',haEntityId:'camera.synthetic_ha',enabled:true}]};
 let cache={jpeg:jpeg(8),at:Date.now()},ensures=0,qualityCalls=0;
 const primary={videoClients:new Set(),audioSubscribers:new Set(),ensureStarted(){ensures++},snapshot:()=>cache,status:()=>({healthy:true,running:true}),removeVideoClient(){},resetPreviewCache(){}};
 const spawn=(_command,args)=>{const child=new EventEmitter();Object.assign(child,{pid:700+children.length,exitCode:null,killed:false,stdout:new EventEmitter(),stderr:new EventEmitter(),stdio:[null,null,null,new EventEmitter()]});child.kill=()=>{child.killed=true;child.exitCode=0;child.emit('exit',0);return true};children.push({child,args});return child};
 const pool=createCameraLivePool({CameraRegistry:registry,MediaHub:primary,config:{camera:{streamFps:10}},dataDir:dir,spawn,exec(){},execFile(){},idleMs:5,captureTimeoutMs:200,capturePollMs:2,
  readHaCameraFrame:()=>({jpeg:jpeg(9),at:Date.now()+10000,healthy:true}),checkFrameQuality:async frame=>{qualityCalls++;return options.quality?options.quality(frame):{usable:true}},...options});
 t.after(()=>{pool.stop();fs.rmSync(dir,{recursive:true,force:true})});return{pool,children,registry,primary,cache:value=>cache=value,ensures:()=>ensures,qualityCalls:()=>qualityCalls};
}
function request(){const req=new EventEmitter();req.socket={setNoDelay(){}};return req}
function response(){const res=new EventEmitter();Object.assign(res,{writeHead(){},flushHeaders(){},write:()=>true,end(){if(!res.destroyed){res.destroyed=true;res.emit('close')}}});return res}
test('first secondary captures share one lazy ingress and one quality check, then release without a snapshot daemon',async t=>{
 const f=fixture(t);assert.equal(f.children.length,0);const a=f.pool.capture('synthetic-side'),b=f.pool.capture('synthetic-side');await tick();assert.equal(f.children.length,1);
 f.children[0].child.stdout.emit('data',jpeg(21));const [first,second]=await Promise.all([a,b]);assert.deepEqual(first,jpeg(21));assert.deepEqual(second,first);assert.notEqual(first,second);assert.equal(f.qualityCalls(),1);
 await wait(20);assert.equal(f.children[0].child.killed,true);assert.equal(f.pool.status('synthetic-side').running,false);assert.equal(f.children.length,1,'idle capture never starts the old snapshot daemon');
});
test('a healthy secondary viewer supplies capture with no additional ingest and remains active afterward',async t=>{
 const f=fixture(t),res=response();f.pool.live(request(),res,'synthetic-side');f.children[0].child.stdout.emit('data',jpeg(22));const before=f.children.length;
 assert.deepEqual(await f.pool.capture('synthetic-side'),jpeg(22));assert.equal(f.children.length,before);await wait(20);assert.equal(f.children[0].child.killed,false);assert.equal(f.pool.status('synthetic-side').healthy,true);res.end();await wait(20);assert.equal(f.children[0].child.killed,true);
});
test('a capture lease survives the last viewer leaving during quality validation and releases only after completion',async t=>{
 let release;const f=fixture(t,{quality:()=>new Promise(resolve=>release=resolve)}),res=response();f.pool.live(request(),res,'synthetic-side');f.children[0].child.stdout.emit('data',jpeg(23));const capturing=f.pool.capture('synthetic-side');await tick();assert.equal(typeof release,'function');res.end();await wait(20);assert.equal(f.children[0].child.killed,false);release({usable:true});assert.deepEqual(await capturing,jpeg(23));await wait(20);assert.equal(f.children[0].child.killed,true);
});
test('one cancelled caller cannot cancel another caller sharing that source; cancellation before capture does not start it',async t=>{
 const f=fixture(t),cancelled=new AbortController();cancelled.abort();await assert.rejects(f.pool.capture('synthetic-side',cancelled.signal),/cancelled/);assert.equal(f.children.length,0);
 const first=new AbortController(),a=f.pool.capture('synthetic-side',first.signal),b=f.pool.capture('synthetic-side');await tick();first.abort();await assert.rejects(a,/cancelled/);assert.equal(f.children[0].child.killed,false);f.children[0].child.stdout.emit('data',jpeg(24));assert.deepEqual(await b,jpeg(24));assert.equal(f.children.length,1);
});
test('the last cancelled subscriber releases its idle capture without opening a fallback connection',async t=>{
 const f=fixture(t),abort=new AbortController(),pending=f.pool.capture('synthetic-side',abort.signal);await tick();assert.equal(f.children.length,1);abort.abort();await assert.rejects(pending,/cancelled/);await wait(20);assert.equal(f.children[0].child.killed,true);assert.equal(f.pool.status('synthetic-side').running,false);assert.equal(f.children.length,1);
});
test('changing or disabling a source fences waiting capture and cannot return the old cached frame',async t=>{
 const f=fixture(t),pending=f.pool.capture('synthetic-side');await tick();f.registry.cameras=f.registry.cameras.map(c=>c.id==='synthetic-side'?{...c,url:'rtsp://synthetic.invalid/replaced'}:c);f.pool.sync();await assert.rejects(pending,/changed/);assert.equal(f.children[0].child.killed,true);
 const next=f.pool.capture('synthetic-side');await tick();assert.equal(f.children.length,2);assert.ok(f.children[1].args.includes('rtsp://synthetic.invalid/replaced'));f.children[1].child.stdout.emit('data',jpeg(25));assert.deepEqual(await next,jpeg(25));
 const res=response();f.pool.live(request(),res,'synthetic-side');let release;const blocked=fixture(t,{quality:()=>new Promise(resolve=>release=resolve)});const q=blocked.pool.capture('synthetic-side');await tick();blocked.children[0].child.stdout.emit('data',jpeg(26));await wait(5);blocked.registry.cameras=blocked.registry.cameras.map(c=>c.id==='synthetic-side'?{...c,enabled:false}:c);blocked.pool.sync();await assert.rejects(q,/changed/);await assert.rejects(blocked.pool.capture('synthetic-side'),/unavailable/);assert.equal(blocked.children.length,1);release?.({usable:true});res.end();
});
test('stop promptly rejects pending captures and prevents another ingress',async t=>{
 const f=fixture(t),pending=f.pool.capture('synthetic-side');await tick();f.pool.stop();await assert.rejects(pending,/cancelled|changed/);assert.equal(f.children[0].child.killed,true);assert.equal(f.pool.readFrame('synthetic-side'),null);await assert.rejects(f.pool.capture('synthetic-side'),/unavailable/);assert.equal(f.children.length,1);
});
test('capture deadline includes quality work, and bad-quality cached frames never report snapshot success',async t=>{
 const f=fixture(t,{captureTimeoutMs:25,quality:()=>new Promise(()=>{})});await assert.rejects(f.pool.capture('synthetic-main'),/timeout/);assert.equal(f.children.length,0);assert.equal(f.ensures(),0,'fresh cached frame needs no ingest');
 const bad=fixture(t,{quality:async()=>({usable:false})});await assert.rejects(bad.pool.capture('synthetic-main'),/failed/);assert.equal(bad.children.length,0);
 const missing=fixture(t,{captureTimeoutMs:25});await assert.rejects(missing.pool.capture('synthetic-side'),/timeout/);await wait(20);assert.equal(missing.children.length,1);assert.equal(missing.children[0].child.killed,true);
});
test('future/stale snapshots and source changes during quality checking cannot become healthy successes',async t=>{
 let clock=10000;const f=fixture(t,{now:()=>clock,captureTimeoutMs:25});f.cache({jpeg:jpeg(30),at:11000});assert.equal(f.pool.readFrame('synthetic-main').healthy,false);assert.equal(f.pool.frame('synthetic-main'),null);await assert.rejects(f.pool.capture('synthetic-main'),/timeout/);assert.equal(f.ensures(),1);
 f.cache({jpeg:jpeg(30),at:6000});assert.equal(f.pool.readFrame('synthetic-main').healthy,false);assert.equal(f.pool.readFrame('synthetic-ha').healthy,false);
 const aged=fixture(t,{now:()=>clock,quality:async()=>{clock=14000;return{usable:true}}});aged.cache({jpeg:jpeg(31),at:10000});await assert.rejects(aged.pool.capture('synthetic-main'),/failed/);
 let release;const changed=fixture(t,{quality:()=>new Promise(resolve=>release=resolve)}),checking=changed.pool.capture('synthetic-main');await tick();changed.registry.cameras=changed.registry.cameras.map(c=>c.id==='synthetic-main'?{...c,url:'rtsp://synthetic.invalid/new-main'}:c);changed.pool.sync();await assert.rejects(checking,/changed/);release({usable:true});assert.equal(changed.children.length,0);
});
test('CameraMatrix passes explicit current source identity to RTSP capture while preserving old callback and HA behavior',async()=>{
 let seen,haCalls=0;const camera={id:'synthetic-main',source:'rtsp',url:'rtsp://synthetic.invalid/main',enabled:true,primary:true};
 const matrix=new CameraMatrix({cameras:[camera],capture:async(url,signal,current)=>{seen={url,signal,current};return jpeg(40)}});await matrix.frame(camera.id);assert.equal(seen.current,matrix.cameras[0]);assert.equal(seen.url,camera.url);assert.ok(seen.signal instanceof AbortSignal);
 const old=new CameraMatrix({cameras:[camera],capture:async(url,signal)=>{assert.equal(url,camera.url);assert.ok(signal);return jpeg(41)}});assert.deepEqual(await old.frame(camera.id),jpeg(41));
 const ha=new CameraMatrix({cameras:[{id:'synthetic-ha',source:'ha',haEntityId:'camera.synthetic_ha',enabled:true}],capture:async()=>assert.fail('RTSP callback must not handle HA'),captureHa:async()=>{haCalls++;return jpeg(42)}});assert.deepEqual(await ha.frame('synthetic-ha'),jpeg(42));assert.equal(haCalls,1);
});
