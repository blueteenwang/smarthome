const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const HomeOverviewState=require('../home-overview-state');
const html=fs.readFileSync('index-world.html','utf8');
function fixture(){
 let now=1700000000000,revision=1,current,periodic;const nodes=new Map(),calls=[],pending={};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',innerHTML:'',disabled:false});return nodes.get(id)};
 class Clock extends Date{static now(){return now}}
 const state={rooms:[],devices:[],homeState:null},homeConnection={sourceEpoch:0};
 const fact=(value,phase=value==='occupied'?'presence':'vacant')=>({value,phase,confidence:.9,updatedAt:now,expiresAt:now+90000});
 current=fact('occupied');
 const context=vm.createContext({state,homeConnection,HomeOverviewState,Date:Clock,$:node,renderHomeOnboarding(){},renderHomeBriefing(){},renderSuggestions(){},renderRoomFilters(){},renderDevices(){},esc:String,deviceRoom:()=>'',isPrimaryAccessory:()=>false,deviceOn:()=>false,homeMetricValue:()=>'',familyNavigation:null,document:{hidden:false,documentElement:{dataset:{view:'home'}},querySelectorAll:()=>[]},console:{warn(){}},setTimeout(){},setInterval:fn=>periodic=fn,toast(){},loadHistory:async()=>{},loadUsage:async()=>{},loadPerception:async()=>{},api:async path=>{
  calls.push(path);if(pending[path])return pending[path]();
  if(path==='/api/home/state')return{revision,spaces:{'示例书房':{id:'示例书房',name:'示例书房',occupancy:current}}};
  if(path==='/api/home3d/catalog')return{sourceRevision:'synthetic-source',householdRevision:revision,updatedAt:now,spaces:[{id:'study-id',name:'示例书房',occupancy:current?.value||'unknown',occupancyEvidence:current}],devices:[],live:true};
  if(path==='/api/env/snapshot')return{snapshot:{occupancy:{active:99},climate:{runningCount:99}}};throw Error(path);
 }});
 vm.runInContext(html.slice(html.indexOf('function renderCameraScopeStatus('),html.indexOf('async function loadAnalysis(')),context);
 vm.runInContext(html.slice(html.indexOf('function deviceSyncFingerprint('),html.indexOf('\nconst syncDeviceButton=')),context);
 vm.runInContext(html.slice(html.indexOf('async function loadPulseState(){'),html.indexOf('\nconst hvacZh=')),context);
 vm.runInContext(html.slice(html.indexOf('async function loadEnv(){'),html.indexOf('\nfunction deviceSyncFingerprint(')),context);
 vm.runInContext(html.match(/setInterval\(\(\)=>Promise\.allSettled\(\[loadDevices\(\{background:true\}\)[^\n]+?\]\),15000\)/)[0],context);
 return {context,state,homeConnection,calls,node,pending,fact,tick:()=>periodic(),advance:ms=>now+=ms,set:(value,phase)=>{revision++;current=fact(value,phase)},setFact:value=>{revision++;current=value},card:()=>node('#roomGrid').innerHTML.match(/room-presence[^>]*>([^<]+)/)?.[1],summary:()=>node('#presenceText').textContent,now:()=>now};
}
test('existing periodic catalog snapshot keeps overview summary and cards consistent through presence and vacancy',async()=>{
 const f=fixture();await f.context.loadPulseState();await f.context.loadDevices();assert.equal(f.card(),'有人');f.advance(70000);f.set('occupied');await f.tick();assert.equal(f.card(),'有人');assert.match(f.summary(),/^1 个空间确认有人/);
 f.advance(15000);f.set('vacant');await f.tick();assert.equal(f.card(),'无人');assert.match(f.summary(),/^0 个空间确认有人/);assert.equal(f.calls.filter(x=>x==='/api/home/state').length,1,'no extra pulse poll');assert.equal(f.calls.filter(x=>x==='/api/home3d/catalog').length,3);
});
test('environment aggregates cannot independently overwrite the occupancy summary',async()=>{
 const f=fixture();await f.context.loadDevices();const summary=f.summary();await f.context.loadEnv();assert.equal(f.summary(),summary);assert.doesNotMatch(f.summary(),/99/);
});
test('complete occupancy evidence preserves held, absence-pending, conflict, expired and explicit unknown states',async()=>{
 const f=fixture();
 for(const [value,phase,label]of [['occupied','motion-held','可能仍有人'],['unknown','absence-pending','等待离开确认']]){f.set(value,phase);await f.context.loadDevices();assert.equal(f.card(),label);assert.match(f.summary(),/^0 个空间确认有人/);}
 f.setFact({...f.fact('occupied'),decision:{status:'conflict'}});await f.context.loadDevices();assert.equal(f.card(),'证据冲突');
 f.setFact({...f.fact('occupied'),updatedAt:f.now()-61000});await f.context.loadDevices();assert.equal(f.card(),'待确认');
 f.setFact(null);await f.context.loadDevices();assert.equal(f.card(),'待确认');assert.match(f.summary(),/1 个待确认/);
});
test('late pulse with an older revision cannot replace fresher catalog facts',async()=>{
 const f=fixture();let release;f.pending['/api/home/state']=()=>new Promise(resolve=>release=resolve);const old=f.context.loadPulseState();f.set('vacant');await f.context.loadDevices();
 release({revision:1,spaces:{'示例书房':{id:'示例书房',name:'示例书房',occupancy:f.fact('occupied')}}});await old;assert.equal(f.card(),'无人');assert.equal(f.state.overviewFacts.revision,2);assert.match(f.summary(),/^0 个空间确认有人/);
});
test('older catalog cannot roll back newer pulse revision even when delivered later',async()=>{
 const f=fixture();let release;f.pending['/api/home3d/catalog']=()=>new Promise(resolve=>release=resolve);const old=f.context.loadDevices();f.set('vacant');await f.context.loadPulseState();
 release({householdRevision:1,updatedAt:f.now(),spaces:[{id:'study-id',name:'示例书房',occupancy:'occupied',occupancyEvidence:f.fact('occupied')}],devices:[]});await old;assert.equal(f.card(),'无人');assert.equal(f.state.overviewFacts.revision,2);
});
test('legacy catalog strings use pulse fallback without fabricated evidence timestamps',async()=>{
 const f=fixture();f.pending['/api/home3d/catalog']=async()=>({spaces:[{id:'study-id',name:'示例书房',occupancy:'occupied'}],devices:[]});await f.context.loadPulseState();await f.context.loadDevices();assert.equal(f.card(),'有人');f.advance(61000);await f.context.loadDevices();assert.equal(f.card(),'待确认');assert.equal(f.state.overviewFacts.kind,'pulse');
});
test('source invalidation clears current occupancy evidence while preserving room structure',async()=>{
 const f=fixture();await f.context.loadDevices();assert.equal(f.card(),'有人');f.context.invalidateHomeObservations();assert.equal(f.state.overviewFacts,null);assert.equal(f.state.rooms[0].name,'示例书房');assert.equal(f.card(),'待确认');
});

test('external source replacement or restart accepts its lower revision and fences unbound pulse snapshots',async()=>{
 const f=fixture();await f.context.loadDevices();const original=f.state.overviewFacts;assert.equal(original.sourceRevision,'synthetic-source');
 const replacement=f.fact('vacant');f.pending['/api/home3d/catalog']=async()=>({sourceRevision:'synthetic-restarted-source',householdRevision:0,updatedAt:f.now(),spaces:[{id:'study-id',name:'示例书房',occupancy:'vacant',occupancyEvidence:replacement}],devices:[]});await f.context.loadDevices();
 assert.equal(f.state.overviewFacts.sourceRevision,'synthetic-restarted-source');assert.equal(f.state.overviewFacts.revision,0);assert.equal(f.card(),'无人');
 f.pending['/api/home/state']=async()=>({revision:999,spaces:{'示例书房':{id:'示例书房',name:'示例书房',occupancy:f.fact('occupied')}}});await f.context.loadPulseState();assert.equal(f.card(),'无人');assert.equal(f.state.overviewFacts.revision,0);
});
test('view batch policy retains evidence references and resolves IDs before unique names without mutation',()=>{
 const evidence={value:'occupied',updatedAt:123,expiresAt:456},batch={epoch:0,sourceRevision:'source-a',kind:'catalog',revision:8,batchAt:100,spaces:[{id:'id-a',name:'相同名称',occupancy:evidence}]},before=JSON.stringify(batch);
 assert.equal(HomeOverviewState.select(null,batch),batch);assert.equal(HomeOverviewState.select(batch,{...batch,revision:7}),batch);assert.equal(HomeOverviewState.select(batch,{...batch,sourceRevision:'source-b',revision:0}).revision,0);assert.equal(JSON.stringify(batch),before);assert.equal(batch.spaces[0].occupancy,evidence);
 const exact={id:'id-b',name:'相同名称',occupancy:null},spaces=[batch.spaces[0],exact];assert.equal(HomeOverviewState.spaceFor(spaces,{id:'id-b',name:'相同名称'}),exact);assert.equal(HomeOverviewState.spaceFor(spaces,{id:'missing',name:'相同名称'}),null);
});

test('late previous-source response cannot replace a later-started source batch, even without an epoch change',()=>{
 const initial={kind:'catalog',sourceRevision:'source-a',epoch:0,revision:90,batchAt:900,requestSequence:1,spaces:[]};
 const newSource={...initial,sourceRevision:'source-b',revision:0,requestSequence:3};const accepted=HomeOverviewState.select(initial,newSource);assert.equal(accepted,newSource);
 const delayedOld={...initial,batchAt:99999,requestSequence:2,revision:999};assert.equal(HomeOverviewState.select(accepted,delayedOld),accepted,'response timestamp and higher foreign revision cannot defeat client request order');
 const nextSource={...initial,sourceRevision:'source-c',revision:0,requestSequence:4};assert.equal(HomeOverviewState.select(accepted,nextSource),nextSource,'genuinely later source replacement remains accepted');
});

test('older pulse failure cannot erase a later successful catalog evidence batch',async()=>{
 const f=fixture();let reject;f.pending['/api/home/state']=()=>new Promise((_,no)=>reject=no);const old=f.context.loadPulseState();await f.context.loadDevices();const latest=f.state.overviewFacts;assert.equal(f.card(),'有人');reject(Error('synthetic old pulse failure'));await old;assert.equal(f.state.overviewFacts,latest);assert.equal(f.card(),'有人');assert.match(f.summary(),/^1 个空间确认有人/);
});

test('all visual result branches preserve family headline, summary and room card when rooms are connected',async()=>{
 const visual=[{perceptionEnabled:false},{stale:true},{status:{state:'blocked',message:'synthetic failure'}},{timestamp:1,parsed:{occupied:true,scene:'synthetic occupied',status:['synthetic camera detail']}},{timestamp:1,parsed:{occupied:false,scene:'synthetic vacant'}}];
 for(const value of ['occupied','vacant','unknown']){const f=fixture();f.set(value);await f.context.loadDevices();const before=[f.node('#homeState').textContent,f.summary(),f.card()];
  for(const result of visual){f.context.renderAnalysisData(result);assert.deepEqual([f.node('#homeState').textContent,f.summary(),f.card()],before);}
  f.context.renderVisionFailure({message:'synthetic direct error'});assert.deepEqual([f.node('#homeState').textContent,f.summary(),f.card()],before);assert.ok(f.node('#visionText').textContent.includes('synthetic direct error'));
 }
});
test('family headlines preserve conservative held, pending and unknown meanings and limit vacancy to monitored spaces',async()=>{
 const f=fixture();for(const [value,phase,headline]of [['occupied','presence','1 个空间确认有人'],['occupied','motion-held','可能仍有人'],['unknown','absence-pending','等待离开确认'],['unknown','unknown','人员状态待确认'],['vacant','vacant','已监测空间无人']]){f.set(value,phase);await f.context.loadDevices();assert.equal(f.node('#homeState').textContent,headline);}
 f.setFact({...f.fact('occupied'),decision:{status:'conflict'}});await f.context.loadDevices();assert.equal(f.node('#homeState').textContent,'人员状态待确认');assert.equal(f.card(),'证据冲突');
});
test('camera-only visual states retain explicit picture scope and an empty room render cannot erase them',()=>{
 const f=fixture();f.context.renderAnalysisData({timestamp:1,parsed:{occupied:true,status:['only this camera']}});assert.equal(f.node('#homeState').textContent,'画面中检测到有人');assert.equal(f.state.overviewStatusSource,'camera');f.context.renderRooms();assert.equal(f.node('#homeState').textContent,'画面中检测到有人');assert.equal(f.summary(),'only this camera');
 for(const result of [{perceptionEnabled:false},{stale:true},{status:{state:'retrying'}}]){f.context.renderAnalysisData(result);assert.match(f.node('#homeState').textContent,/画面/);assert.doesNotMatch(f.node('#homeState').textContent,/家中无人|全屋/);}
});

test('removing the final structural room clears its old occupied claim before camera-only status can take over',async()=>{
 const f=fixture();await f.context.loadDevices();assert.equal(f.state.overviewStatusSource,'space');assert.match(f.node('#homeState').textContent,/1 个空间确认有人/);
 f.pending['/api/home3d/catalog']=async()=>({sourceRevision:'synthetic-source',householdRevision:2,updatedAt:f.now(),spaces:[],devices:[],live:true});await f.context.loadDevices();
 assert.equal(f.state.rooms.length,0);assert.equal(f.state.overviewStatusSource,'none');assert.equal(f.node('#homeState').textContent,'空间状态待确认');assert.equal(f.summary(),'尚无空间状态');assert.doesNotMatch(f.node('#homeState').textContent,/确认有人|无人/);assert.match(f.node('#roomGrid').innerHTML,/还没有空间信息/);
 f.context.renderAnalysisData({timestamp:1,parsed:{occupied:false,status:['仅当前画面']}});assert.equal(f.state.overviewStatusSource,'camera');assert.equal(f.node('#homeState').textContent,'画面中未检测到有人');f.context.renderRooms();assert.equal(f.node('#homeState').textContent,'画面中未检测到有人');assert.equal(f.summary(),'仅当前画面');
});
