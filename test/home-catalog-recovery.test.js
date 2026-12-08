const {installBackgroundReaders}=require('./helpers/homepage-background');
const HomeOverviewState=require('../home-overview-state');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),http=require('node:http');
const HomeOnboarding=require('../home-onboarding');
const html=fs.readFileSync('index-world.html','utf8');
const source=html.slice(html.indexOf('function deviceSyncFingerprint('),html.indexOf('\nconst syncDeviceButton'));

function fixture(api){
 const elements=new Map(),timers=[],toasts=[],reads=[],intervals=[],listeners={};
 const state={devices:[{entity_id:'light.synthetic_recovery',state:'on',attributes:{friendly_name:'Synthetic light'}}],rooms:[{id:'synthetic-area',occupancy:'occupied'}],catalogSpaces:[{id:'synthetic-area',occupancy:'occupied'}],selectedRoom:'synthetic-area',selectedLayoutRoom:'synthetic-room'};
 const document={hidden:false,documentElement:{dataset:{view:'home'}},addEventListener:(name,fn)=>listeners[name]=fn};
 const context=vm.createContext({HomeOverviewState,state,document,HomeOnboarding,homeConnection:{haConfig:null,restAt:null,live:false,cameraKind:'unknown',sourceEpoch:0},$:id=>{if(id==='#homeOnboarding')return null;if(!elements.has(id))elements.set(id,{disabled:false,textContent:''});return elements.get(id)},renderRooms(){},renderRoomFilters(){},renderDevices(){},toast:message=>toasts.push(message),api:async(...args)=>{reads.push(args);return api(...args)},setTimeout:fn=>timers.push(fn),setInterval:(fn,ms)=>intervals.push({fn,ms}),loadEnv:async()=>{},loadHistory:async()=>{},loadUsage:async()=>{},loadPerception:async()=>{},startCamera(){},releaseCameraConnection(){},renderVisibleDeviceSurfaces(){}});
 vm.runInContext(html.slice(html.indexOf('function renderHomeOnboarding(){'),html.indexOf('function toast(t)')),context);
 vm.runInContext(source+'\nglobalThis.load=loadDevices;',context);installBackgroundReaders(html,context);
 return {load:context.load,state,document,elements,timers,toasts,reads,intervals,tick:()=>intervals[0].fn(),context,listeners};
}
const catalog=()=>({devices:[{entity_id:'light.synthetic_recovery',state:'off',attributes:{friendly_name:'Synthetic light'}}],spaces:[{id:'synthetic-area',occupancy:'unknown'}]});
test('the existing visible-home background loop recovers initial failure without asking for another manual sync',async()=>{
 let fail=true;const f=fixture(async()=>{if(fail)throw Error('Synthetic disconnected');return catalog()});
 await assert.rejects(f.load());assert.equal(f.state.devices[0].state,'unavailable');assert.equal(f.state.rooms[0].occupancy,'unknown');assert.match(f.elements.get('#syncDevices').textContent,/重新同步/);
 fail=false;await f.tick();assert.equal(f.state.devices[0].state,'off');assert.equal(f.state.selectedRoom,'synthetic-area');assert.equal(f.state.selectedLayoutRoom,'synthetic-room');assert.equal(f.elements.get('#syncDevices').textContent,'↻ 同步设备');assert.equal(f.toasts.length,0);assert.equal(f.intervals.length,1);assert.equal(f.intervals[0].ms,15000);
});
test('background catalog reads stop in hidden documents and outside overview/device pages',async()=>{
 const f=fixture(async()=>catalog());f.document.hidden=true;await f.tick();assert.equal(f.reads.length,0);f.document.hidden=false;
 for(const view of ['home3d','settings','automations','memory']){f.document.documentElement.dataset.view=view;await f.tick();}assert.equal(f.reads.length,0);
 for(const view of ['home','spaces']){f.document.documentElement.dataset.view=view;await f.tick();}assert.equal(f.reads.length,2);assert.ok(f.reads.every(args=>args[0]==='/api/home3d/catalog'&&args.length===1));
});
test('manual and automatic sync join one inflight read and produce only one manual result',async()=>{
 let release,calls=0;const f=fixture(()=>++calls===1?new Promise(resolve=>release=resolve):Promise.resolve(catalog()));const background=f.tick(),manual=f.load({feedback:true}),duplicate=f.load({feedback:true});
 assert.equal(f.reads.length,1);assert.equal(f.elements.get('#syncDevices').disabled,true);assert.match(f.elements.get('#syncDevices').textContent,/正在同步/);
 release(catalog());await Promise.all([background,manual,duplicate]);assert.equal(f.reads.length,1);assert.equal(f.toasts.length,1);assert.match(f.toasts[0],/同步完成/);assert.equal(f.load.inflight,null);
 await f.tick();assert.equal(f.reads.length,2,'completed flights do not prevent the next periodic read');
});
test('a previous success button timer cannot overwrite the next failed read or revive stale device truth',async()=>{
 let fail=false;const f=fixture(async()=>{if(fail)throw Error('Synthetic unavailable');return catalog()});await f.load({feedback:true});assert.equal(f.timers.length,1);fail=true;await f.tick();
 assert.equal(f.state.devices[0].state,'unavailable');assert.match(f.elements.get('#syncDevices').textContent,/重新同步/);f.timers[0]();assert.match(f.elements.get('#syncDevices').textContent,/重新同步/);assert.equal(f.toasts.length,1);
});
test('joined failures remain unknown and never announce success; manual error is shown once',async()=>{
 let reject;const f=fixture(()=>new Promise((_,no)=>reject=no));const background=f.tick(),manual=f.load({feedback:true});reject(Error('Synthetic unavailable'));
 await background;await assert.rejects(manual);assert.equal(f.reads.length,1);assert.equal(f.state.devices[0].available,false);assert.equal(f.toasts.length,1);assert.match(f.toasts[0],/同步失败/);assert.doesNotMatch(f.toasts[0],/同步完成/);
});
test('the production visibility callback reuses the guarded read and never starts another polling interval',async()=>{
 const f=fixture(async()=>catalog()),handler=html.match(/document\.addEventListener\('visibilitychange',\(\)=>\{if\(document\.hidden\)releaseCameraConnection\(\);[^\n]+/)[0];
 vm.runInContext(handler,f.context);f.document.hidden=true;f.listeners.visibilitychange();await new Promise(r=>setImmediate(r));assert.equal(f.reads.length,0);
 f.document.hidden=false;f.document.documentElement.dataset.view='home3d';f.listeners.visibilitychange();await new Promise(r=>setImmediate(r));assert.equal(f.reads.length,0);
 f.document.documentElement.dataset.view='spaces';f.listeners.visibilitychange();await new Promise(r=>setImmediate(r));assert.equal(f.reads.length,1);assert.equal(f.intervals.length,1);
});
test('actual isolated HTTP failure and recovery use the same read-only catalog endpoint',async t=>{
 let online=false;const requests=[],server=http.createServer((req,res)=>{requests.push({method:req.method,path:req.url});res.setHeader('content-type','application/json');res.statusCode=online?200:503;res.end(JSON.stringify(online?catalog():{error:'synthetic_unavailable'}));});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});
 const base='http://127.0.0.1:'+server.address().port,f=fixture(async path=>{const response=await fetch(base+path);if(!response.ok)throw Error('Synthetic HA read unavailable');return response.json()});
 await assert.rejects(f.load());online=true;await f.tick();assert.equal(f.state.devices[0].state,'off');assert.deepEqual(requests,[{method:'GET',path:'/api/home3d/catalog'},{method:'GET',path:'/api/home3d/catalog'}]);assert.equal(f.toasts.length,0);
});
test('production startup gate postpones background reads until initial loading owns the view',async()=>{
 const f=fixture(async()=>catalog());f.context.startBackgroundReaders.started=false;
 await f.tick();assert.equal(f.reads.length,0,'an interval cannot compete with deferred initial loading');
 f.context.startBackgroundReaders.started=true;await f.tick();assert.equal(f.reads.length,1);
});
