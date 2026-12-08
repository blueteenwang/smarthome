const HomeOverviewState=require('../home-overview-state');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {presentation}=require('../home-onboarding');
const now=1700000000000,absent={url:'',hasToken:false},configured={url:'http://synthetic-ha.invalid',hasToken:true};
test('a confirmed empty setup prioritizes HA and keeps camera and local spaces optional',()=>{
 const p=presentation({haConfig:absent,cameraKind:'unconfigured',now});
 assert.equal(p.state,'unconfigured');assert.equal(p.hideCamera,true);assert.deepEqual(p.actions.map(x=>x.id),['connect','camera','space']);
 assert.match(p.actions[1].label,/可选/);
});
test('camera-only use remains independent and never hides a working or retained preview',()=>{
 for(const cameraKind of ['ready','slow','snapshot','stale','recovering']){
  const p=presentation({haConfig:absent,cameraKind,now});assert.equal(p.hideCamera,false);assert.equal(p.actions[0].id,'connect');assert.ok(!p.actions.some(a=>a.id==='camera'));
 }
 const retained=presentation({haConfig:absent,cameraKind:'failed',hasCameraFrame:true,now});assert.equal(retained.hideCamera,false);assert.ok(!retained.actions.some(a=>a.id==='camera'));
});
test('configured connection failures are not misrepresented as missing setup',()=>{
 const p=presentation({haConfig:configured,cameraKind:'unconfigured',now});assert.equal(p.state,'unverified');assert.equal(p.actions[0].label,'检查家庭连接');assert.doesNotMatch(p.title,/离线|未配置/);
});
test('successful empty inventory is still a connected source, and WS loss does not mean all devices are offline',()=>{
 for(const live of [false,true]){const p=presentation({haConfig:configured,restAt:now-2000,live,cameraKind:'unconfigured',spaces:0,now});assert.equal(p.state,live?'ready':'rest-ready');assert.equal(p.actions[0].id,'space');assert.doesNotMatch(p.description,/离线|没有设备|未配置/);}
});
test('failed or unauthorized configuration reads stay unknown, including out-of-order and stale transport facts',()=>{
 for(const input of [{},{haConfig:{}},{haConfig:{url:configured.url}},{restAt:now-40000,live:true},{restAt:now+1,live:true}]){
  const p=presentation({...input,cameraKind:'unconfigured',now});assert.equal(p.state,'unknown');assert.ok(!p.actions.some(a=>a.id==='connect'||a.id==='camera'));assert.equal(p.actions[0].id,'retry');
 }
 const later=presentation({restAt:now,live:true,cameraKind:'ready',now});assert.equal(later.state,'ready');assert.equal(later.visible,false);
});
test('home settings reads share one in-flight request and never invent absent HA on rejection',async()=>{
 const html=fs.readFileSync(require.resolve('../index-world.html'),'utf8');
 const source=html.slice(html.indexOf('let homeSettingsRead=null;'),html.indexOf('function renderHomeOnboarding(){'));
 let resolve,calls=0,renders=0;const homeConnection={haConfig:null};
 const context=vm.createContext({HomeOverviewState,homeConnection,api:()=>{calls++;return new Promise(r=>resolve=r)},renderHomeOnboarding:()=>renders++});
 vm.runInContext(source+';globalThis.read=readHomeSettings',context);
 const first=context.read(),second=context.read();assert.equal(calls,1);resolve({homeAssistant:configured});await Promise.all([first,second]);assert.equal(homeConnection.haConfig.hasToken,true);assert.equal(renders,1);
 context.api=()=>Promise.reject(Error('synthetic unauthorized'));await assert.rejects(context.read());assert.equal(homeConnection.haConfig.hasToken,true,'a failed refresh retains known configuration');
 const empty={haConfig:null},unknown=vm.createContext({HomeOverviewState,homeConnection:empty,api:()=>Promise.reject(Error('synthetic timeout')),renderHomeOnboarding(){}});vm.runInContext(source+';globalThis.read=readHomeSettings',unknown);await assert.rejects(unknown.read());assert.equal(empty.haConfig,null);
});
test('actual overview renderer preserves camera-only preview and routes setup actions through existing flows',()=>{
 const html=fs.readFileSync(require.resolve('../index-world.html'),'utf8'),start=html.indexOf('function renderHomeOnboarding(){'),end=html.indexOf('function toast(t)',start);
 const nodes=new Map(),buttons=[],opened=[];
 const node=id=>{if(!nodes.has(id))nodes.set(id,{style:{},dataset:{},hidden:false,textContent:'',querySelectorAll:()=>buttons});return nodes.get(id)};
 const panel=node('#homeOnboarding'),actions=node('#homeOnboardingActions');Object.defineProperty(actions,'innerHTML',{set(value){buttons.length=0;for(const match of value.matchAll(/data-home-onboarding-action="([^"]+)"/g))buttons.push({dataset:{homeOnboardingAction:match[1]}})}});
 const camera=node('.camera'),hero=node('.hero'),ai=node('.ai-card');node('#camera').closest=()=>camera;camera.closest=()=>hero;hero.querySelector=()=>ai;
 const homeConnection={haConfig:absent,restAt:null,live:false,cameraKind:'unconfigured'},state={rooms:[]};
 const context=vm.createContext({HomeOverviewState,HomeOnboarding:{presentation},homeConnection,state,$:node,esc:String,openSetting:which=>opened.push(which),showHomeSection:which=>opened.push(which),readHomeSettings:()=>Promise.resolve({})});
 vm.runInContext(html.slice(start,end)+';globalThis.render=renderHomeOnboarding',context);
 context.render();const firstAction=buttons[0];context.render();assert.equal(buttons[0],firstAction,'unchanged camera/status updates retain focused action nodes');assert.equal(panel.hidden,false);assert.equal(camera.style.display,'none');assert.equal(ai.style.display,'none');
 buttons.find(b=>b.dataset.homeOnboardingAction==='connect').onclick();buttons.find(b=>b.dataset.homeOnboardingAction==='camera').onclick();buttons.find(b=>b.dataset.homeOnboardingAction==='space').onclick();assert.deepEqual(opened,['connect','vision','spaces']);
 homeConnection.cameraKind='ready';context.render();assert.equal(camera.style.display,'');assert.equal(ai.style.display,'');assert.equal(hero.style.gridTemplateColumns,'');assert.ok(!buttons.some(b=>b.dataset.homeOnboardingAction==='camera'));
 homeConnection.restAt=Date.now();homeConnection.live=false;context.render();assert.equal(panel.hidden,true,'working camera remains dominant when REST is available');
 homeConnection.cameraKind='unconfigured';state.rooms=[{id:'synthetic-space'}];context.render();buttons.find(b=>b.dataset.homeOnboardingAction==='space').onclick();assert.equal(opened.at(-1),'space');assert.equal(panel.dataset.state,'rest-ready');
});
function saveFixture({sourceChanged=true,failRead=false}={}){
 const html=fs.readFileSync(require.resolve('../index-world.html'),'utf8'),start=html.indexOf('let settingsSavePending=false;'),end=html.indexOf('\nconst closeRestartConfirm=',start);
 const nodes=new Map(),messages=[],reads=[],writes=[];
 const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'保存当前设置',disabled:false,dataset:{}});return nodes.get(id)};
 $('.settings-nav button.active').dataset.settings='connect';$('#haUrl').value='http://synthetic-new.invalid';$('#haToken').value='synthetic-private-token';
 const homeConnection={haConfig:configured,restAt:Date.now(),live:true},state={homeConnection,settings:{homeAssistant:configured},rooms:[{id:'old-space',occupancy:'occupied'}],catalogSpaces:[{id:'old-space',occupancy:'occupied'}],devices:[{entity_id:'light.old',state:'on',available:true}],homeState:{spaces:{old:{}}}};
 const message='设置已保存；2 项自动化已暂停执行，需重新授权';
 const context=vm.createContext({HomeOverviewState,$,state,homeConnection,document:{getElementById:id=>$('#'+id)},toast:text=>messages.push(text),renderHomeOnboarding(){},renderRooms(){},renderRoomFilters(){},renderDevices(){},api:async(url,options)=>{writes.push({url,method:options.method});return{saved:true,sourceChanged,message}},loadDevices:async options=>{
  reads.push(options);assert.equal(state.homeConnection.restAt,null);assert.equal(state.homeConnection.live,false);assert.equal(state.devices[0].state,'unavailable');assert.equal(state.rooms[0].occupancy,'unknown');assert.equal(state.homeState,null);
  if(failRead)throw Error('synthetic temporary catalog failure');state.rooms=[{id:'new-space'}];state.catalogSpaces=state.rooms;return{changed:1,added:0};
 }});
 const invalidateStart=html.indexOf('function invalidateHomeObservations(){'),invalidateEnd=html.indexOf('\nasync function loadDevices',invalidateStart);
 vm.runInContext(html.slice(invalidateStart,invalidateEnd),context);vm.runInContext(html.slice(start,end),context);
 return{save:()=>$('#saveSettings').onclick(),state,messages,reads,writes,message};
}
test('actual HA save performs one foreground catalog refresh only when the server confirms a source change',async()=>{
 const changed=saveFixture();await changed.save();assert.equal(changed.reads.length,1);assert.equal(changed.reads[0].feedback,false);assert.equal('background' in changed.reads[0],false);assert.equal(changed.state.rooms[0].id,'new-space');assert.equal(changed.writes.length,1);assert.equal(changed.messages[0],changed.message);
 const unchanged=saveFixture({sourceChanged:false});await unchanged.save();assert.equal(unchanged.reads.length,0);assert.equal(unchanged.state.devices[0].state,'on');assert.equal(unchanged.state.homeConnection.live,true);
});
test('catalog refresh failure preserves successful save and revocation notices while leaving old state unconfirmed',async()=>{
 const f=saveFixture({failRead:true});await f.save();assert.equal(f.reads.length,1);assert.equal(f.messages[0],f.message);assert.match(f.messages.at(-1),/2 项自动化.*重新授权.*设备目录暂未更新/);assert.doesNotMatch(f.messages.at(-1),/保存失败|全家离线|未配置/);assert.equal(f.state.homeConnection.restAt,null);assert.equal(f.state.homeConnection.haConfig.url,'http://synthetic-new.invalid');assert.equal(f.state.devices[0].available,false);assert.equal(f.state.homeState,null);
});
function raceFixture(){
 const html=fs.readFileSync(require.resolve('../index-world.html'),'utf8'),nodes=new Map(),messages=[],pending=[];
 const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'保存当前设置',disabled:false,dataset:{}});return nodes.get(id)};
 $('.settings-nav button.active').dataset.settings='connect';$('#haUrl').value='http://synthetic-next.invalid';$('#haToken').value='synthetic-only';
 const homeConnection={haConfig:configured,restAt:Date.now(),live:true,sourceEpoch:0},state={homeConnection,settings:{homeAssistant:configured},rooms:[],devices:[],homeState:null};
 const context=vm.createContext({HomeOverviewState,$,state,homeConnection,document:{hidden:false,documentElement:{dataset:{view:'home'}},getElementById:id=>$('#'+id)},toast:x=>messages.push(x),renderHomeOnboarding(){},renderRooms(){},renderRoomFilters(){},renderDevices(){},setTimeout(){},api:(url)=>{
  if(url==='/api/settings')return Promise.resolve({sourceChanged:true,message:'设置已保存；2 项自动化需重新授权'});
  if(url==='/api/home3d/catalog')return new Promise((resolve,reject)=>pending.push({resolve,reject}));throw Error('unexpected endpoint');
 }});
 const start=html.indexOf('function deviceSyncFingerprint('),end=html.indexOf('\nconst syncDeviceButton=',start);vm.runInContext(html.slice(start,end),context);
 const saveStart=html.indexOf('let settingsSavePending=false;'),saveEnd=html.indexOf('\nconst closeRestartConfirm=',saveStart);vm.runInContext(html.slice(saveStart,saveEnd),context);
 context.read=context.loadDevices;
 return{context,state,homeConnection,pending,messages,save:()=>$('#saveSettings').onclick()};
}
const syntheticCatalog=id=>({devices:[{entity_id:'light.'+id,state:'on',available:true}],spaces:[{id:id+'-room'}],live:true});
test('actual catalog reader starts a fresh source request and isolates late old success plus its finally',async()=>{
 const f=raceFixture(),old=f.context.read({feedback:true});assert.equal(f.pending.length,1);
 const save=f.save();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.pending.length,2,'source change cannot reuse previous source flight: '+JSON.stringify(f.messages));
 const newFlight=f.context.loadDevices.inflight;
 f.pending[0].resolve(syntheticCatalog('old'));const oldResult=await old;assert.equal(oldResult.stale,true);assert.equal(f.state.devices.length,0);assert.equal(f.homeConnection.live,false);assert.equal(f.context.loadDevices.inflight,newFlight,'old finally cannot erase new flight');
 const joined=f.context.read({feedback:false});assert.equal(f.pending.length,2,'same-source readers share the new flight');
 f.pending[1].resolve(syntheticCatalog('new'));await Promise.all([save,joined]);assert.equal(f.state.devices[0].entity_id,'light.new');assert.equal(f.state.rooms[0].id,'new-room');assert.equal(f.homeConnection.live,true);assert.equal(f.context.loadDevices.inflight,null);assert.ok(!f.messages.some(m=>m.includes('设备同步完成')),'old requested feedback cannot announce new source success');
});
test('late old-source failure cannot invalidate fresh source state or replace save/revocation feedback',async()=>{
 const f=raceFixture(),old=f.context.read({feedback:true}),save=f.save();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.pending.length,2,JSON.stringify(f.messages));
 f.pending[1].resolve(syntheticCatalog('new'));await save;const at=f.homeConnection.restAt,notice=[...f.messages];
 f.pending[0].reject(Error('synthetic old source failure'));const result=await old;assert.equal(result.stale,true);assert.equal(f.homeConnection.restAt,at);assert.equal(f.homeConnection.live,true);assert.equal(f.state.devices[0].entity_id,'light.new');assert.deepEqual(f.messages,notice);assert.match(f.messages[0],/2 项自动化需重新授权/);
});
test('late old connection settings cannot overwrite source metadata or erase the new settings flight',async()=>{
 const html=fs.readFileSync(require.resolve('../index-world.html'),'utf8'),source=html.slice(html.indexOf('let homeSettingsRead=null;'),html.indexOf('function renderHomeOnboarding(){')),pending=[],homeConnection={haConfig:configured,sourceEpoch:0};let renders=0;
 const context=vm.createContext({HomeOverviewState,homeConnection,api:()=>new Promise(resolve=>pending.push(resolve)),renderHomeOnboarding:()=>renders++});vm.runInContext(source+';globalThis.read=readHomeSettings',context);
 const old=context.read();homeConnection.sourceEpoch++;const current=context.read();assert.equal(pending.length,2);
 pending[0]({homeAssistant:absent});await old;assert.equal(homeConnection.haConfig,configured);assert.equal(renders,0);
 const joined=context.read();assert.equal(pending.length,2);pending[1]({homeAssistant:{url:'http://synthetic-next.invalid',hasToken:true}});await Promise.all([current,joined]);assert.equal(homeConnection.haConfig.url,'http://synthetic-next.invalid');assert.equal(renders,1);
});
test('old home pulse success or failure cannot overwrite or invalidate a fresh source observation',async()=>{
 const html=fs.readFileSync(require.resolve('../index-world.html'),'utf8'),start=html.indexOf('async function loadPulseState(){'),end=html.indexOf('\nfunction homeOccupancyPresentation',start);
 for(const failed of [false,true]){
  let resolve,reject,invalidations=0,renders=0;const homeConnection={sourceEpoch:0},state={homeState:null},fresh={spaces:{fresh:{}}};
  const context=vm.createContext({HomeOverviewState,homeConnection,state,api:()=>new Promise((r,j)=>{resolve=r;reject=j}),renderRooms:()=>renders++,invalidateHomeObservations:()=>invalidations++,console:{warn(){}}});vm.runInContext(html.slice(start,end)+';globalThis.read=loadPulseState',context);
  const old=context.read();homeConnection.sourceEpoch=1;state.homeState=fresh;if(failed)reject(Error('synthetic prior-source failure'));else resolve({spaces:{old:{}}});await old;
  assert.equal(state.homeState,fresh);assert.equal(invalidations,0);assert.equal(renders,0);
 }
});
function delayedSettingsFixture(initial='',{sourceChanged=false}={}){
 const html=fs.readFileSync(require.resolve('../index-world.html'),'utf8'),nodes=new Map(),writes=[],messages=[];let resolveSettings;
 const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'保存当前设置',checked:false,disabled:false,dataset:{},classList:{toggle(){}}});return nodes.get(id)};
 $('#haUrl').value=initial;$('.settings-nav button.active').dataset.settings='connect';
 const homeConnection={sourceEpoch:0},state={homeConnection,settings:null,devices:[],rooms:[]};
 const context=vm.createContext({HomeOverviewState,$,state,homeConnection,renderHomeOnboarding(){},renderRooms(){},renderRoomFilters(){},renderDevices(){},esc:String,toast:message=>messages.push(message),document:{getElementById:id=>$('#'+id)},readHomeSettings:()=>new Promise(resolve=>resolveSettings=resolve),api:async(url,options)=>{if(options?.method==='PUT'){writes.push({url,body:JSON.parse(options.body)});return{sourceChanged,message:'设置已保存'}}if(url==='/api/home3d/catalog')return syntheticCatalog('new');return{};}});
 const catalogStart=html.indexOf('function deviceSyncFingerprint('),catalogEnd=html.indexOf('\nconst syncDeviceButton=',catalogStart);vm.runInContext(html.slice(catalogStart,catalogEnd),context);
 const a=html.indexOf('async function loadSettings(){'),b=html.indexOf('\nfunction updatePreviewFpsHint',a);vm.runInContext(html.slice(a,b),context);
 const c=html.indexOf('let settingsSavePending=false;'),d=html.indexOf('\nconst closeRestartConfirm=',c);vm.runInContext(html.slice(c,d),context);
 return{$,writes,messages,state,homeConnection,load:()=>context.loadSettings(),resolve:settings=>resolveSettings(settings),save:()=>$('#saveSettings').onclick()};
}
test('actual late settings read cannot erase a newly typed HA address or token before save',async()=>{
 const f=delayedSettingsFixture(),loading=f.load();f.$('#haUrl').value='http://synthetic-user-draft.invalid';f.$('#haToken').value='synthetic-draft-private';
 f.resolve({homeAssistant:{url:'',hasToken:false}});await loading;assert.equal(f.$('#haUrl').value,'http://synthetic-user-draft.invalid');assert.equal(f.$('#haToken').value,'synthetic-draft-private');
 await f.save();assert.equal(f.writes.length,1);assert.equal(f.writes[0].body.homeAssistant.url,'http://synthetic-user-draft.invalid');assert.equal(f.writes[0].body.homeAssistant.token,'synthetic-draft-private');assert.equal(f.messages.at(-1),'设置已保存');
});
test('actual settings read still hydrates untouched HA URL but preserves a deliberate clear or replacement',async()=>{
 const untouched=delayedSettingsFixture(),reading=untouched.load();untouched.resolve({homeAssistant:configured});await reading;assert.equal(untouched.$('#haUrl').value,configured.url);
 for(const replacement of ['', 'http://synthetic-replacement.invalid']){const f=delayedSettingsFixture(configured.url),pending=f.load();f.$('#haUrl').value=replacement;f.resolve({homeAssistant:{url:'http://synthetic-response.invalid',hasToken:true}});await pending;assert.equal(f.$('#haUrl').value,replacement);}
});

test('actual old settings hydration cannot commit after a new HA source has already saved and refreshed',async()=>{
 const f=delayedSettingsFixture('',{sourceChanged:true}),oldLoading=f.load();
 f.$('#haUrl').value='http://synthetic-newly-saved.invalid';f.$('#haToken').value='synthetic-newly-saved-private';
 await f.save();assert.equal(f.homeConnection.sourceEpoch,1);assert.equal(f.state.devices[0].entity_id,'light.new');const savedSettings=f.state.settings;
 assert.equal(f.$('#haToken').value,'');
 f.resolve({homeAssistant:{url:'http://synthetic-old-response.invalid',hasToken:true},llm:{visionModel:'synthetic-old'}});await oldLoading;
 assert.equal(f.state.settings,savedSettings,'no cross-source settings object commit');assert.equal(f.$('#haUrl').value,'http://synthetic-newly-saved.invalid');assert.equal(f.homeConnection.haConfig.url,'http://synthetic-newly-saved.invalid');assert.equal(f.state.rooms[0].id,'new-room');assert.equal(f.$('#haToken').value,'');
});

test('connected homes with spaces reuse the existing spatial entry without a duplicate onboarding card',()=>{
 for(const live of [true,false]){
  const p=presentation({haConfig:configured,restAt:now,live,cameraKind:'unconfigured',spaces:2,now});assert.equal(p.visible,false);assert.equal(p.hideCamera,true,'hiding redundant setup must not restore an empty camera');
  const empty=presentation({haConfig:configured,restAt:now,live,cameraKind:'unconfigured',spaces:0,now});assert.equal(empty.visible,true);assert.equal(empty.actions[0].id,'space');assert.equal(empty.actions[0].label,'设置空间');
 }
 const camera=presentation({haConfig:absent,cameraKind:'ready',spaces:2,now});assert.equal(camera.hideCamera,false);assert.equal(camera.actions[0].id,'connect');
});
