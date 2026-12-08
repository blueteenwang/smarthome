const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),{EventEmitter}=require('node:events');
const {createCameraLivePool}=require('../lib/services/camera-live-pool');
const {createCameraRoutes}=require('../lib/routes/camera');
function response(){const res=new EventEmitter();res.writeHead=()=>{};res.flushHeaders=()=>{};res.write=()=>true;res.end=()=>{res.destroyed=true;res.emit('close')};return res;}
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-multi-preview-')),children=[],registry={cameras:[{id:'synthetic-a',source:'rtsp',url:'rtsp://synthetic.invalid/a',enabled:true,primary:true,name:'示例A'},{id:'synthetic-b',source:'rtsp',url:'rtsp://synthetic.invalid/b',enabled:true,primary:false,name:'示例B'},{id:'synthetic-c',source:'ha',haEntityId:'camera.synthetic_c',enabled:true,name:'示例C'}]};
 const primary={boundary:'synthetic',videoClients:new Set(),addVideoClient(res){this.videoClients.add(res)},removeVideoClient(res){this.videoClients.delete(res)},snapshot:()=>({jpeg:Buffer.from([255,216,2,255,217]),at:Date.now()}),status:()=>({running:true,healthy:true,completeFrames:1})};
 const spawn=(_cmd,args)=>{const child=new EventEmitter();Object.assign(child,{pid:100+children.length,exitCode:null,killed:false,stdout:new EventEmitter(),stderr:new EventEmitter(),stdio:[null,null,null,new EventEmitter()]});child.kill=()=>{child.killed=true;child.exitCode=0;child.emit('exit',0);return true;};children.push({child,args});return child;};
 const haCalls=[],pool=createCameraLivePool({CameraRegistry:registry,MediaHub:primary,config:{camera:{streamFps:10},homeAssistant:{url:'http://synthetic.invalid',token:'synthetic-only'}},dataDir:dir,spawn,exec(){},execFile(){},idleMs:5,
  proxyHaCameraStream:(_req,_res,id)=>haCalls.push(id),haCameraStreamStatus:()=>({healthy:true,running:true}),readHaCameraFrame:id=>({jpeg:Buffer.from(id),at:Date.now(),healthy:true})});
 t.after(()=>{pool.stop();fs.rmSync(dir,{recursive:true,force:true})});return{pool,registry,primary,children,haCalls,dir};
}
function req(){const r=new EventEmitter();r.socket={setNoDelay(){}};return r;}
test('selected primary RTSP reuses existing hub; second RTSP owns one shared lazy runtime and idle release',async t=>{
 const f=setup(t);assert.equal(f.children.length,0);assert.equal(f.pool.status('synthetic-b').running,false);assert.equal(f.children.length,0);
 const primaryRes=response();f.pool.live(req(),primaryRes,'synthetic-a');assert.equal(f.primary.videoClients.size,1);assert.equal(f.children.length,0);
 const a=response(),b=response();f.pool.live(req(),a,'synthetic-b');f.pool.live(req(),b,'synthetic-b');assert.equal(f.children.length,1);assert.ok(f.children[0].args.includes('rtsp://synthetic.invalid/b'));assert.ok(!f.children[0].args.includes('rtsp://synthetic.invalid/a'));
 f.children[0].child.stdout.emit('data',Buffer.from([255,216,1,255,217]));assert.equal(f.pool.readFrame('synthetic-b').healthy,true);assert.notDeepEqual(f.pool.readFrame('synthetic-b').jpeg,f.pool.readFrame('synthetic-a').jpeg);
 a.end();assert.equal(f.children[0].child.killed,false);b.end();await new Promise(r=>setTimeout(r,20));assert.equal(f.children[0].child.killed,true);assert.equal(f.pool.status('synthetic-b').running,false);
});
test('HA selected ID uses its configured entity and source replacement closes old stream and clears observations',t=>{
 const f=setup(t),res=response();f.pool.live(req(),res,'synthetic-c');assert.deepEqual(f.haCalls,['camera.synthetic_c']);assert.equal(f.pool.readFrame('synthetic-c').jpeg.toString(),'camera.synthetic_c');
 f.registry.cameras=f.registry.cameras.map(c=>c.id==='synthetic-c'?{...c,haEntityId:'camera.synthetic_new'}:c);f.pool.sync();assert.equal(res.destroyed,true);
 assert.equal(f.pool.readFrame('synthetic-c').jpeg.toString(),'camera.synthetic_new');assert.equal(f.children.length,0);
});
test('pause, removal and URL replacement retire selected RTSP without contaminating another camera',t=>{
 const f=setup(t),res=response();f.pool.live(req(),res,'synthetic-b');f.registry.cameras=f.registry.cameras.map(c=>c.id==='synthetic-b'?{...c,url:'rtsp://synthetic.invalid/new'}:c);f.pool.sync();assert.equal(res.destroyed,true);assert.equal(f.children[0].child.killed,true);assert.equal(f.pool.readFrame('synthetic-b'),null);
 assert.equal(f.pool.readFrame('synthetic-a').healthy,true);for(const id of ['missing','../synthetic-a','synthetic-a?token=secret','x'.repeat(81)])assert.throws(()=>f.pool.status(id),/unavailable/);
 f.registry.cameras=f.registry.cameras.filter(c=>c.id!=='synthetic-b');assert.throws(()=>f.pool.status('synthetic-b'));f.pool.stop();assert.equal(f.pool.readFrame('synthetic-a'),null);
});
test('selected-camera HTTP endpoints reject non-admin/method/unknown ID and never return connection credentials',async t=>{
 const f=setup(t),routes=createCameraRoutes({CameraRegistry:f.registry,LiveCameras:f.pool}),route=routes[0];let account={role:'admin'};
 const server=http.createServer((req,res)=>{req.account=account;route.handle(req,res,new URL(req.url,'http://synthetic.invalid'))});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;
 let r=await fetch(base+'/api/cameras/synthetic-b/status');assert.equal(r.status,200);const body=await r.text();assert.ok(!body.includes('rtsp:'));assert.ok(!body.includes('synthetic-only'));
 account={role:'member'};assert.equal((await fetch(base+'/api/cameras/synthetic-b/status')).status,403);account={role:'admin'};
 assert.equal((await fetch(base+'/api/cameras/synthetic-b/status',{method:'POST'})).status,405);assert.equal((await fetch(base+'/api/cameras/missing/status')).status,404);assert.equal((await fetch(base+'/api/cameras/synthetic-b/frame')).status,503);
});
test('two actual HTTP HA streams retain source identity, frame freshness and clean upstream release',async t=>{
 const {createHaClient}=require('../lib/adapters/ha-client');
 const jpeg={a:Buffer.from([255,216,11,255,217]),b:Buffer.from([255,216,22,255,217])},active=new Set(),requests=[];
 const ha=http.createServer((req,res)=>{requests.push(req.url);const key=req.url.endsWith('_a')?'a':'b';res.writeHead(200,{'Content-Type':'multipart/x-mixed-replace; boundary=synthetic'});res.flushHeaders();active.add(res);const write=()=>res.write(Buffer.concat([Buffer.from('--synthetic\r\nContent-Type: image/jpeg\r\n\r\n'),jpeg[key],Buffer.from('\r\n')]));write();const timer=setInterval(write,20);res.on('close',()=>{clearInterval(timer);active.delete(res)});});
 await new Promise(r=>ha.listen(0,'127.0.0.1',r));const config={camera:{},homeAssistant:{url:'http://127.0.0.1:'+ha.address().port,token:'synthetic-only'}};
 const cameraUpstreams=new Set(),adapter=createHaClient({config,cameraUpstreams}),registry={cameras:['a','b'].map((suffix,i)=>({id:'synthetic-'+suffix,source:'ha',haEntityId:'camera.synthetic_'+suffix,enabled:true,primary:i===0,name:'示例'+suffix}))};
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-multi-ha-')),pool=createCameraLivePool({CameraRegistry:registry,config,dataDir:dir,...adapter});
 const routes=createCameraRoutes({CameraRegistry:registry,LiveCameras:pool});let permitted=true;
 const server=http.createServer((req,res)=>{req.account={role:'admin'};routes[0].handle(req,res,new URL(req.url,'http://synthetic.invalid'))});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{pool.stop();for(const upstream of cameraUpstreams)upstream.destroy();for(const res of active)res.end();server.closeAllConnections();ha.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>ha.close(r))]);fs.rmSync(dir,{recursive:true,force:true})});
 const base='http://127.0.0.1:'+server.address().port,abortA=new AbortController(),abortB=new AbortController();
 const a=await fetch(base+'/api/cameras/synthetic-a/live',{signal:abortA.signal}),b=await fetch(base+'/api/cameras/synthetic-b/live',{signal:abortB.signal});
 const readerA=a.body.getReader(),readerB=b.body.getReader();assert.ok(Buffer.from((await readerA.read()).value).includes(jpeg.a));assert.ok(Buffer.from((await readerB.read()).value).includes(jpeg.b));
 assert.deepEqual(pool.readFrame('synthetic-a').jpeg,jpeg.a);assert.deepEqual(pool.readFrame('synthetic-b').jpeg,jpeg.b);assert.equal(pool.status('synthetic-b').healthy,true);
 abortA.abort();await readerA.cancel().catch(()=>{});for(let i=0;i<30&&active.size!==1;i++)await new Promise(r=>setTimeout(r,5));assert.equal(active.size,1);assert.equal(pool.readFrame('synthetic-a'),null);assert.deepEqual(pool.readFrame('synthetic-b').jpeg,jpeg.b);
 abortB.abort();await readerB.cancel().catch(()=>{});for(let i=0;i<30&&active.size;i++)await new Promise(r=>setTimeout(r,5));assert.equal(active.size,0);assert.equal(cameraUpstreams.size,0);assert.equal(requests.length,2);
});
test('an established RTSP or HA stream is closed when its original authorization is withdrawn',async t=>{
 const f=setup(t);let allowed=true;const pool=createCameraLivePool({CameraRegistry:f.registry,MediaHub:f.primary,config:{camera:{}},dataDir:f.dir,canStream:()=>allowed,authorizationIntervalMs:5,proxyHaCameraStream(){},haCameraStreamStatus(){},readHaCameraFrame(){}});t.after(()=>pool.stop());
 const a=response(),b=response();pool.live(req(),a,'synthetic-a');pool.live(req(),b,'synthetic-c');allowed=false;await new Promise(r=>setTimeout(r,20));assert.equal(a.destroyed,true);assert.equal(b.destroyed,true);assert.throws(()=>pool.live(req(),response(),'synthetic-a'));
});
