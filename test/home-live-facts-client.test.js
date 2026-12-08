const {installBackgroundReaders}=require('./helpers/homepage-background');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createHomeLiveFacts}=require('../home-live-facts');
function fixture({reconcile}={}){
 const state={visible:true,view:'home',sourceEpoch:0,sourceRevision:'source-a',householdRevision:1,sourceReady:true},sources=[],applied=[];let reads=0;
 const client=createHomeLiveFacts({createSource:url=>{const source={url,readyState:1,closed:0,close(){this.closed++;this.readyState=2}};sources.push(source);return source},readState:()=>({...state}),applyFacts:value=>{applied.push(value);state.householdRevision=value.householdRevision;state.sourceReady=value.sourceReady},reconcile:()=>{reads++;return reconcile?.(state)}});
 const facts=(patch={})=>({type:'facts',sourceRevision:'source-a',householdRevision:2,sourceReady:true,updatedAt:100,spaces:[{id:'room',occupancyEvidence:{value:'occupied',updatedAt:90},environment:{temperature:{value:22,updatedAt:90}}}],...patch});
 const emit=(data,source=sources.at(-1))=>source.onmessage?.({data:JSON.stringify(data)});
 return{client,state,sources,applied,facts,emit,reads:()=>reads};
}
test('factory is inert and only a bound visible overview or device page subscribes',()=>{
 const f=fixture();assert.equal(f.sources.length,0);f.state.sourceRevision=null;f.client.sync();assert.equal(f.sources.length,0);f.state.sourceRevision='source-a';f.state.visible=false;f.client.sync();assert.equal(f.sources.length,0);f.state.visible=true;f.state.view='settings';f.client.sync();assert.equal(f.sources.length,0);f.state.view='spaces';f.client.sync();assert.equal(f.sources.length,1);assert.equal(f.sources[0].url,'/api/home3d/events');f.client.sync();assert.equal(f.sources.length,1);f.client.dispose();
});
test('facts use matching source and nondecreasing revision, preserving evidence clocks and availability transitions',()=>{
 const f=fixture();f.client.sync();f.emit({type:'connected',live:true});f.emit({type:'context',revision:999});assert.equal(f.applied.length,0);const payload=f.facts();f.emit(payload);assert.equal(f.applied.length,1);assert.equal(f.applied[0].spaces[0].occupancyEvidence.updatedAt,90);f.emit(payload);f.emit(f.facts({householdRevision:1}));assert.equal(f.applied.length,1);
 f.emit(f.facts({sourceReady:false}));assert.equal(f.applied.length,2);assert.equal(f.applied[1].spaces[0].occupancyEvidence,null);assert.equal(f.applied[1].spaces[0].environment,null);f.emit(f.facts({sourceReady:true,live:false}));assert.equal(f.applied.length,3,'trusted REST evidence can recover at the same revision without live HA events');assert.equal(f.applied[2].spaces[0].occupancyEvidence.value,'occupied');f.client.dispose();
});
test('a new connection baseline or replay revision does not repeat rendering',()=>{
 const f=fixture();f.client.sync();f.emit(f.facts({householdRevision:1}));assert.equal(f.applied.length,0);f.emit(f.facts());assert.equal(f.applied.length,1);f.client.stop();f.client.sync();assert.equal(f.sources.length,2);f.emit(f.facts());assert.equal(f.applied.length,1);f.client.dispose();
});
test('hidden, route departure, epoch change, replaced source and disposal reject queued callbacks',()=>{
 for(const change of ['hidden','route','epoch','source','dispose']){const f=fixture();f.client.sync();const old=f.sources[0].onmessage;if(change==='hidden')f.state.visible=false;if(change==='route')f.state.view='home3d';if(change==='epoch')f.state.sourceEpoch++;if(change==='source')f.state.sourceRevision='source-b';if(change==='dispose')f.client.dispose();else f.client.sync();old({data:JSON.stringify(f.facts())});assert.equal(f.applied.length,0,change);assert.equal(f.sources[0].closed,1,change);f.client.dispose();}
});
test('foreign source is rejected and requests at most one existing catalog reconciliation per binding',async()=>{
 const f=fixture();f.client.sync();for(const sourceRevision of ['foreign-a','foreign-b','foreign-c'])f.emit(f.facts({sourceRevision}));await new Promise(resolve=>setImmediate(resolve));assert.equal(f.reads(),1);assert.equal(f.applied.length,0);f.state.sourceRevision='source-b';f.state.householdRevision=0;f.client.sync();assert.equal(f.sources.length,2);f.emit(f.facts({sourceRevision:'source-b',householdRevision:0}));assert.equal(f.applied.length,0);f.emit(f.facts({sourceRevision:'source-b',householdRevision:1}));assert.equal(f.applied.length,1);f.client.dispose();
});
test('closed authorization streams never spin a JavaScript reconnect loop; network recovery stays native',()=>{
 const f=fixture();f.client.sync();const source=f.sources[0];source.readyState=0;source.onerror();f.client.sync();assert.equal(f.sources.length,1);source.readyState=2;source.onerror();for(let i=0;i<3;i++)f.client.sync();assert.equal(f.sources.length,1);f.state.visible=false;f.client.sync();f.state.visible=true;f.client.sync();assert.equal(f.sources.length,1);f.state.sourceRevision='source-b';f.client.sync();assert.equal(f.sources.length,2);f.client.dispose();
});
test('wire and space limits reject malformed large batches without partial home rendering',()=>{
 const f=fixture();f.client.sync();f.emit(f.facts({spaces:Array.from({length:513},(_,i)=>({id:'room-'+i}))}));f.sources[0].onmessage({data:' '.repeat(262145)});assert.equal(f.applied.length,0);assert.equal(f.reads(),0);f.client.dispose();
});
function pageFixture(){
 const html=fs.readFileSync('index-world.html','utf8'),HomeOverviewState=require('../home-overview-state'),nodes=new Map(),sources=[],calls=[],body={},outside={};let buttons=[],gridHtml='',writes=0,focuses=0;
 const document={hidden:false,documentElement:{dataset:{view:'home'}},activeElement:body,body,querySelectorAll:selector=>selector==='[data-family-space-link]'?buttons:[]};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',style:{},dataset:{},hidden:false});return nodes.get(id)};
 const grid=node('#roomGrid');grid.contains=target=>buttons.includes(target);grid.querySelectorAll=()=>buttons;
 Object.defineProperty(grid,'innerHTML',{get:()=>gridHtml,set:value=>{const lost=buttons.includes(document.activeElement);writes++;gridHtml=value;buttons=[...value.matchAll(/data-family-space-link="([^"]+)"/g)].map(match=>{const button={dataset:{familySpaceLink:match[1]},closest(){return this},focus(){focuses++;document.activeElement=this}};return button});if(lost)document.activeElement=body;}});
 const at=Date.now(),evidence={value:'occupied',phase:'presence',confidence:1,updatedAt:at,expiresAt:at+90000},environment={temperature:{value:22,unit:'°C',updatedAt:at}},space={id:'room',name:'示例空间',occupancy:evidence,environment};
 const homeConnection={sourceEpoch:0,catalogSourceEpoch:0,catalogSourceRevision:'source-a',restAt:at,live:true},state={rooms:[{id:'room',name:'示例空间'}],devices:[{entity_id:'light.synthetic',state:'off',attributes:{}}],homeState:null,overviewFacts:{kind:'catalog',epoch:0,sourceRevision:'source-a',revision:1,sourceReady:true,requestSequence:0,spaces:[space]}};
 class Source{constructor(url){this.url=url;this.readyState=1;this.closed=0;sources.push(this)}close(){this.closed++;this.readyState=2}}
 const context=vm.createContext({state,homeConnection,HomeOverviewState,HomeLiveFacts:{createHomeLiveFacts},EventSource:Source,document,$:node,renderHomeOnboarding(){},renderHomeBriefing(){},renderRoomFilters(){},renderDevices(){},esc:String,deviceRoom:()=> 'room',isPrimaryAccessory:()=>false,deviceOn:()=>false,familyNavigation:null,setTimeout(){},toast(){},api:async path=>{calls.push(path);return{devices:[],spaces:[],sourceRevision:'source-a',householdRevision:1}}});
 vm.runInContext(html.slice(html.indexOf('function deviceSyncFingerprint('),html.indexOf('\nconst syncDeviceButton=')),context);
 vm.runInContext(html.slice(html.indexOf('function homeOccupancyPresentation('),html.indexOf('\nconst hvacZh=')),context);context.renderRooms();
 const wireStart=html.indexOf('state.homeLiveFacts=HomeLiveFacts.createHomeLiveFacts('),wireEnd=html.indexOf('\ninitThemePicker();',wireStart);assert.ok(wireStart>=0&&wireEnd>wireStart);vm.runInContext(html.slice(wireStart,wireEnd),context);state.homeLiveFacts.sync();
 const push=(patch={})=>sources.at(-1).onmessage({data:JSON.stringify({type:'facts',sourceRevision:'source-a',householdRevision:2,sourceReady:true,updatedAt:at,spaces:[{id:'room',name:'示例空间',occupancyEvidence:evidence,environment}],...patch})});
 return{html,state,homeConnection,document,sources,calls,context,node,push,evidence,environment,buttons:()=>buttons,writes:()=>writes,focuses:()=>focuses,outside};
}
test('actual page wiring updates only view facts and shares one frame for occupancy and environment',()=>{
 const f=pageFixture(),restAt=f.homeConnection.restAt,devices=f.state.devices;f.push({householdRevision:2,sourceReady:false});assert.equal(f.node('#homeState').textContent,'人员状态待确认');assert.equal(f.node('#temp').textContent,'--');assert.equal(f.state.devices,devices);assert.equal(f.homeConnection.restAt,restAt);assert.equal(f.homeConnection.live,true);assert.equal(f.calls.length,0);
 f.push({householdRevision:2,sourceReady:true});assert.equal(f.node('#homeState').textContent,'1 个空间确认有人');assert.equal(f.node('#temp').textContent,'22°C');assert.equal(f.state.overviewFacts.kind,'live');assert.equal(f.state.overviewFacts.spaces[0].occupancy.updatedAt,f.evidence.updatedAt);assert.equal(f.calls.length,0);f.state.homeLiveFacts.dispose();
});
test('actual live same-value revision retains focused room nodes and meaningful changes restore only their matching focus',()=>{
 const f=pageFixture(),button=f.buttons()[0];f.document.activeElement=button;const initialWrites=f.writes();f.push();assert.equal(f.writes(),initialWrites);assert.equal(f.document.activeElement,button,'unrelated revision cannot rebuild the room link');
 const vacant={...f.evidence,value:'vacant',phase:'vacant'};f.push({householdRevision:3,spaces:[{id:'room',name:'示例空间',occupancyEvidence:vacant,environment:f.environment}]});assert.notEqual(f.buttons()[0],button);assert.equal(f.document.activeElement,f.buttons()[0]);assert.equal(f.focuses(),1);
 f.document.activeElement=f.outside;f.push({householdRevision:4});assert.equal(f.document.activeElement,f.outside,'room updates never move focus from another control');assert.equal(f.focuses(),1);
 f.document.activeElement=f.buttons()[0];f.document.hidden=true;f.state.overviewFacts.spaces[0].occupancy=vacant;f.context.renderRooms();assert.equal(f.focuses(),1,'hidden rendering must not reclaim keyboard focus');f.state.homeLiveFacts.dispose();
});
test('actual lifecycle hooks close and restore streams and remove unused raw environment requests',async()=>{
 const f=pageFixture(),listeners={},windowListeners={};f.document.addEventListener=(name,fn)=>listeners[name]=fn;
 f.context.window={addEventListener:(name,fn)=>windowListeners[name]=fn};f.context.releaseCameraConnection=()=>{};f.context.startCamera=()=>{};f.context.renderVisibleDeviceSurfaces=()=>{};
 const visibility=f.html.match(/document\.addEventListener\('visibilitychange',\(\)=>\{if\(document\.hidden\)releaseCameraConnection\(\);[^\n]+/)[0];vm.runInContext(visibility,f.context);
 const pageHooks=f.html.match(/window\.addEventListener\('pagehide',\(\)=>\{state\.homeLiveFacts\?\.stop\(\);releaseCameraConnection\(\)\}\);window\.addEventListener\('pageshow',\(\)=>state\.homeLiveFacts\?\.sync\(\)\);/)[0];vm.runInContext(pageHooks,f.context);
 f.document.hidden=true;listeners.visibilitychange();assert.equal(f.sources[0].closed,1);f.document.hidden=false;f.document.documentElement.dataset.view='settings';listeners.visibilitychange();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.sources.length,1);f.document.documentElement.dataset.view='spaces';windowListeners.pageshow();assert.equal(f.sources.length,2);windowListeners.pagehide();assert.equal(f.sources[1].closed,1);windowListeners.pageshow();assert.equal(f.sources.length,3);f.state.homeLiveFacts.dispose();
 const order=[],core=f.html.match(/^async function loadCore\(\).*$/m)[0],context=vm.createContext(Object.fromEntries(['readHomeSettings','loadConfig','loadAnalysis','loadDevices','loadPulseState','loadRules','loadMemory','loadHistory','loadUsage','loadPerception'].map(name=>[name,async()=>order.push(name)])));context.loadEnv=()=>{throw Error('unused raw environment HTTP must not be requested')};vm.runInContext(core,context);await context.loadCore();assert.ok(order.includes('loadDevices'));assert.ok(!order.includes('loadEnv'));
 let periodic,interval;context.setInterval=(fn,ms)=>{periodic=fn;interval=ms};context.document={hidden:false};installBackgroundReaders(f.html,context);await periodic();assert.equal(interval,15000);assert.equal(order.filter(name=>name==='loadDevices').length,2);
});

test('transport revision floor survives a cleared view batch and callback-only consumers do not render duplicates',()=>{
 const f=fixture();f.client.sync();f.emit(f.facts());assert.equal(f.applied.length,1);f.state.householdRevision=undefined;f.state.sourceReady=undefined;f.emit(f.facts({householdRevision:1}));f.emit(f.facts());assert.equal(f.applied.length,1,'cleared view facts cannot allow an older queued revision or replay');f.emit(f.facts({householdRevision:2,sourceReady:false}));assert.equal(f.applied.length,2);f.client.dispose();
});
