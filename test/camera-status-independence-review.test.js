const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),vm=require('node:vm');
const {cameraStatus,createCameraRoutes}=require('../lib/routes/camera');
const {CameraMatrix}=require('../lib/camera-matrix');
const {createCameraLivePool}=require('../lib/services/camera-live-pool');
const syntheticCamera=()=>({id:'synthetic-camera',name:'Synthetic camera',source:'rtsp',url:'rtsp://synthetic.invalid/main',spaceId:'synthetic-space',enabled:true,primary:true});
test('registry HTTP separates a historical snapshot failure from fresh live health without opening capture or projecting private media fields',async t=>{
 let captureCalls=0,starts=0,statusCalls=0;
 const matrix=new CameraMatrix({cameras:[syntheticCamera()],capture:async()=>{captureCalls++;throw Error('synthetic snapshot timeout')}});
 await assert.rejects(matrix.frame('synthetic-camera'));const baseline=captureCalls;
 const pool=createCameraLivePool({CameraRegistry:matrix,MediaHub:{ensureStarted(){starts++},status:()=>({running:true,healthy:true,completeFrames:4,frameAgeMs:20,internalSource:'synthetic-do-not-project'})},config:{camera:{}},dataDir:'/tmp/unused-synthetic-status-review'});
 const route=createCameraRoutes({CameraRegistry:matrix,LiveCameras:{status:id=>{statusCalls++;return pool.status(id)}}}).find(route=>route.name==='camera.registry');
 const server=http.createServer((req,res)=>{req.account={role:req.headers['x-synthetic-role']||'admin'};route.handle(req,res,new URL(req.url,'http://synthetic.invalid')).catch(()=>{res.writeHead(500);res.end()})});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{pool.stop();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))});
 const base='http://127.0.0.1:'+server.address().port,response=await fetch(base+'/api/cameras'),json=await response.json(),row=json.cameras[0];
 assert.equal(response.status,200);assert.equal(row.status,'offline');assert.equal(row.snapshotStatus,'offline');assert.equal(row.liveStatus,'live');assert.ok(row.lastFailureAt>0);assert.equal(row.liveFrameAgeMs,20);assert.equal(captureCalls,baseline);assert.equal(starts,0);assert.ok(!JSON.stringify(json).includes('synthetic-do-not-project'));assert.ok(!JSON.stringify(json).includes('rtsp://'));
 const before=statusCalls,forbidden=await fetch(base+'/api/cameras',{headers:{'x-synthetic-role':'member'}});assert.equal(forbidden.status,403);assert.equal(statusCalls,before);
});
test('future, stale, unknown and stopped media cannot advertise a healthy live preview',()=>{
 const camera={...syntheticCamera(),status:'online',lastSuccessAt:100};
 for(const age of [-1,3000,Infinity,NaN,null])assert.notEqual(cameraStatus(camera,{running:true,healthy:true,completeFrames:1,frameAgeMs:age}).liveStatus,'live');
 assert.equal(cameraStatus(camera,{running:false,healthy:true,completeFrames:1,frameAgeMs:0}).liveStatus,'not_connected');
 assert.equal(cameraStatus(camera,{running:true,healthy:false,completeFrames:0,frameAgeMs:null}).liveStatus,'connecting');
 assert.equal(cameraStatus({...camera,enabled:false},{running:true,healthy:true,completeFrames:1,frameAgeMs:0}).liveStatus,'paused');
});
function pageFixture(t){
 const docEvents=new Map(),winEvents=new Map(),timers=new Map(),elements=new Map(),revoked=[];let timerId=0,urlId=0,requests=[],rows=[{...syntheticCamera(),url:undefined,status:'offline',snapshotStatus:'offline',lastFailureAt:1000,liveStatus:'live'}],snapshotOk=true,pendingRead=null;
 class Element{constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.style={};this.hidden=false;this.disabled=false;this.textContent='';this.parentElement=null;this.value='';this.listeners=new Map()}addEventListener(type,listener){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(listener)}removeEventListener(type,listener){this.listeners.get(type)?.delete(listener)}dispatchEvent(event){for(const listener of this.listeners.get(event.type)||[])listener.call(this,event);return !event.defaultPrevented}append(...items){for(const item of items){item.remove?.();this.children.push(item);item.parentElement=this}}replaceChildren(...items){for(const item of this.children)item.parentElement=null;this.children=[];this.append(...items)}remove(){if(this.parentElement){const parent=this.parentElement;parent.children=parent.children.filter(item=>item!==this);this.parentElement=null}}focus(){document.activeElement=this}}
 const document={hidden:false,documentElement:{},activeElement:null,createElement:tag=>new Element(tag),addEventListener:(event,fn)=>docEvents.set(event,fn)};
 const find=id=>{if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id)};
 class SyntheticURL extends URL{static createObjectURL(){return 'blob:synthetic-'+(++urlId)}static revokeObjectURL(value){revoked.push(value)}}
 const context=vm.createContext({URL:SyntheticURL,URLSearchParams,location:{search:'?manage=1'},HomeUI:{find},document,window:{addEventListener:(event,fn)=>winEvents.set(event,fn)},setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId},clearTimeout:id=>timers.delete(id),Date,Map,Set,Array,FormData:class{},fetch:async url=>{requests.push(url);if(url==='/api/cameras'){if(pendingRead)return pendingRead;return{status:200,ok:true,json:async()=>({cameras:rows})}}if(url.endsWith('/snapshot'))return{status:snapshotOk?200:503,ok:snapshotOk,blob:async()=>({synthetic:true})};throw Error('unexpected synthetic request')}});
 let source=fs.readFileSync('cameras.html','utf8').match(/<script>\n([\s\S]*?)<\/script>/)[1];source=source.slice(0,source.lastIndexOf('(async()=>'))+'\nglobalThis.page={load,refreshStatuses,scheduleStatusPoll,views:cameraViews};';vm.runInContext(source,context);
 t.after(()=>winEvents.get('pagehide')());return{page:context.page,find,document,timers,revoked,requests,rows:()=>rows,setRows:value=>rows=value,setSnapshotOk:value=>snapshotOk=value,docEvents,winEvents,setPendingRead:value=>pendingRead=value};
}
test('the actual camera page updates snapshot results in place, keeps the prior picture on failure and never replaces an editor draft or focused card',async t=>{
 const f=pageFixture(t);await f.page.load();const view=f.page.views.get('synthetic-camera'),card=view.card,preview=view.preview;f.find('editor').value='synthetic unsaved draft';view.capture.focus();
 await view.capture.onclick();assert.match(view.snapshot.textContent,/上次取帧成功/);assert.match(view.live.textContent,/实时画面正常/);assert.equal(view.preview.hidden,false);const src=preview.src;
 f.setSnapshotOk(false);await view.capture.onclick();assert.match(view.snapshot.textContent,/上次取帧失败/);assert.match(view.snapshot.textContent,/ · /);assert.equal(preview.src,src);assert.equal(preview.hidden,false);
 f.setRows([{...f.rows()[0],snapshotStatus:'offline',lastFailureAt:2000,liveStatus:'recovering'}]);await f.page.refreshStatuses();assert.equal(f.page.views.get('synthetic-camera').card,card);assert.equal(f.page.views.get('synthetic-camera').preview,preview);assert.equal(f.document.activeElement,view.capture);assert.equal(f.find('editor').value,'synthetic unsaved draft');assert.match(view.live.textContent,/恢复/);assert.equal(f.revoked.length,0);
});
test('status polling stops while hidden and never requests snapshots; stale reads cannot erase a completed capture result',async t=>{
 const f=pageFixture(t);await f.page.load();assert.ok([...f.timers.values()].every(timer=>timer.ms===4000));f.document.hidden=true;f.docEvents.get('visibilitychange')();assert.equal(f.timers.size,0);const baseline=f.requests.length;await f.page.refreshStatuses();assert.equal(f.requests.length,baseline);
 f.document.hidden=false;let resolve;const oldRead=new Promise(done=>resolve=done);f.setPendingRead(oldRead);const reading=f.page.refreshStatuses();await Promise.resolve();const view=f.page.views.get('synthetic-camera');await view.capture.onclick();assert.match(view.snapshot.textContent,/成功/);
 resolve({status:200,ok:true,json:async()=>({cameras:f.rows()})});await reading;assert.match(view.snapshot.textContent,/成功/);assert.equal(f.requests.filter(url=>url.endsWith('/snapshot')).length,1);f.winEvents.get('pagehide')();assert.equal(f.timers.size,0);
});
