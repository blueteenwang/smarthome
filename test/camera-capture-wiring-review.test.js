const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {CameraMatrix}=require('../lib/camera-matrix');
const {createSharedCameraCapture}=require('../lib/services/shared-camera-capture');
const {createCameraLivePool}=require('../lib/services/camera-live-pool');
const {createCameraRoutes}=require('../lib/routes/camera');
const jpeg=Buffer.from([255,216,42,255,217]);
async function fixture(t,{quality,onSnapshotRequest}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-capture-wiring-review-')),children=[];let bare=0,checks=0,pool;
 const matrix=new CameraMatrix({cameras:[{id:'synthetic-primary',name:'Synthetic primary',source:'rtsp',spaceId:'synthetic-space',url:'rtsp://synthetic.invalid/primary',enabled:true,primary:true},{id:'synthetic-secondary',name:'Synthetic secondary',source:'rtsp',spaceId:'synthetic-space',url:'rtsp://synthetic.invalid/secondary',enabled:true,primary:false}],capture:createSharedCameraCapture({getPrimaryUrl:()=>matrix.primary()?.url,getHub:()=>assert.fail('ID-aware production capture must use the pool'),getCaptureById:(id,signal)=>pool.capture(id,signal),fallback:async()=>{bare++;throw Error('Bare RTSP fallback is forbidden')}})});
 const spawn=(command,args)=>{assert.equal(command,'ffmpeg');const child=new EventEmitter();Object.assign(child,{pid:900+children.length,exitCode:null,killed:false,stdout:new EventEmitter(),stderr:new EventEmitter(),stdio:[null,null,null,new EventEmitter()],kill(){this.killed=true;this.exitCode=0;setImmediate(()=>this.emit('close',0))}});children.push({child,args});setImmediate(()=>child.stdout.emit('data',jpeg));return child;};
 pool=createCameraLivePool({CameraRegistry:matrix,MediaHub:{},config:{camera:{},audio:{enabled:false}},dataDir:dir,spawn,idleMs:15,capturePollMs:1,captureTimeoutMs:200,checkFrameQuality:async(...args)=>{checks++;return quality?quality(...args):{usable:true}}});
 const routes=createCameraRoutes({CameraRegistry:matrix,LiveCameras:pool,primaryCameraUrl:()=>matrix.primary()?.url}),server=http.createServer((req,res)=>{req.account={role:'admin'};const parsed=new URL(req.url,'http://synthetic.invalid');const route=routes.find(route=>route.matches(req,parsed.pathname));if(!route){res.writeHead(404);return res.end()}const handling=route.handle(req,res,parsed);if(parsed.pathname.endsWith('/snapshot'))onSnapshotRequest?.();Promise.resolve(handling).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end()})});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{pool.stop();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true})});
 return {matrix,pool,children,base:'http://127.0.0.1:'+server.address().port,bare:()=>bare,checks:()=>checks};
}
test('actual settings snapshot HTTP traverses Matrix/shared capture/pool for a non-primary RTSP and opens one ingress',async t=>{
 // HTTP arrival is not a concurrency guarantee. Hold the first quality check
 // until both handlers have entered Matrix.frame, so sharing is actually tested.
 let release,qualityEntered,bothHandled,requests=0;
 const entered=new Promise(resolve=>qualityEntered=resolve),joined=new Promise(resolve=>bothHandled=resolve);
 const f=await fixture(t,{quality:()=>{qualityEntered();return new Promise(resolve=>release=resolve)},onSnapshotRequest:()=>{if(++requests===2)bothHandled()}});
 const first=fetch(f.base+'/api/cameras/synthetic-secondary/snapshot');await entered;
 const second=fetch(f.base+'/api/cameras/synthetic-secondary/snapshot');await joined;
 assert.equal(f.matrix.pending.has('synthetic-secondary'),true);release({usable:true});
 const responses=await Promise.all([first,second]);
 for(const response of responses){assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),jpeg)}
 assert.equal(f.children.length,1);assert.equal(f.checks(),1);assert.equal(f.bare(),0);assert.ok(f.children[0].args.includes('rtsp://synthetic.invalid/secondary'));assert.ok(!f.children[0].args.includes('rtsp://synthetic.invalid/primary'));
 const status=await(await fetch(f.base+'/api/cameras')).json();const secondary=status.cameras.find(camera=>camera.id==='synthetic-secondary');assert.equal(secondary.snapshotStatus,'online');assert.ok(secondary.lastSuccessAt>0);assert.ok(!JSON.stringify(status).includes('rtsp://'));
 await new Promise(resolve=>setTimeout(resolve,30));assert.equal(f.children[0].child.killed,true,'snapshot completion releases idle secondary ingress');assert.equal(f.children.length,1,'release must not create a snapshot fallback');
});
test('quality rejection at the actual HTTP snapshot route keeps failure truthful and does not reveal the source',async t=>{
 const f=await fixture(t,{quality:async()=>({usable:false,reason:'synthetic_invalid_frame'})}),response=await fetch(f.base+'/api/cameras/synthetic-secondary/snapshot');assert.equal(response.status,400);const body=await response.text();assert.ok(!body.includes('rtsp://'));assert.ok(!body.includes('synthetic_invalid_frame'));
 const status=await(await fetch(f.base+'/api/cameras')).json();const secondary=status.cameras.find(camera=>camera.id==='synthetic-secondary');assert.equal(secondary.snapshotStatus,'offline');assert.ok(secondary.lastFailureAt>0);assert.equal(f.bare(),0);assert.equal(f.checks(),1);
});
test('source change while a real Matrix capture awaits quality cannot publish the old JPEG or mark the new source successful',async t=>{
 let release,started;const entered=new Promise(resolve=>started=resolve);const f=await fixture(t,{quality:()=>{started();return new Promise(resolve=>release=resolve)}});const reading=f.matrix.frame('synthetic-secondary');await entered;
 f.matrix.upsert({...f.matrix.cameras.find(camera=>camera.id==='synthetic-secondary'),url:'rtsp://synthetic.invalid/replacement'});f.pool.sync();await assert.rejects(reading,/capture_failed/);release({usable:true});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.matrix.list().find(camera=>camera.id==='synthetic-secondary').status,'not_checked');assert.equal(f.pool.readFrame('synthetic-secondary'),null);assert.equal(f.children.length,1);assert.equal(f.bare(),0);
});
