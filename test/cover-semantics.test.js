const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {coverSemanticsFor,projectCoverEntity}=require('../lib/cover-semantics'),DeviceModel=require('../device-model'),{createDeviceActions}=require('../lib/services/device-actions');
const id='cover.synthetic_airer',client=()=>({status:{authenticated:true},registryPending:false,registry:{entities:[{entity_id:id,device_id:'synthetic-device',platform:'xiaomi_home'}],devices:[{id:'synthetic-device',model:'hyd.airer.gen2'}]}});
const entity=(position,state=position===0?'closed':'open')=>({entity_id:id,state,attributes:{device_class:'blind',current_position:position,supported_features:15}});
function fixture(c=client()){const calls=[],actions=createDeviceActions({HomeState:{emit:e=>e},TokenUsage:{},config:{},getHaRealtime:()=>c,haRequest:async(...args)=>{calls.push(args);throw Error('No device call permitted in this test')}});return{c,actions,calls}}
test('exact accepted Xiaomi registry profiles establish endpoint semantics and state fields never do',()=>{
 for(const model of ['hyd.airer.gen2','mrbond.airer.m33a']){const c=client();c.registry.devices[0].model=model;assert.deepEqual(coverSemanticsFor(id,c),{kind:'airer',openPosition:0,closePosition:100,openDirection:'up',closeDirection:'down',positionDirection:'down',source:'ha-registry-miot-spec'});}
 for(const mutate of [c=>c.registry.entities[0].platform='other',c=>c.registry.devices[0].model='unknown.airer.model',c=>c.registry.entities.push({...c.registry.entities[0]}),c=>c.registry.devices.push({...c.registry.devices[0]}),c=>c.registry.entities[0].disabled_by='integration']){const c=client();mutate(c);assert.equal(coverSemanticsFor(id,c),null);}
 assert.equal(projectCoverEntity({...entity(10),coverSemantics:{kind:'airer'}},null).coverSemantics,null);
 assert.equal(coverSemanticsFor('light.synthetic_airer',client()),null);
});
test('shared device model keeps HA service capabilities while enabling the physically correct direction and confirming numeric endpoints',()=>{
 const c=client();for(const position of [0,8,100]){const d=projectCoverEntity(entity(position),c),m=DeviceModel.describe(d),open=m.actions.find(a=>a.key==='open'),close=m.actions.find(a=>a.key==='close');assert.equal(open.disabled===true,position===0);assert.equal(close.disabled===true,position===100);assert.equal(open.service,'open_cover');assert.equal(close.service,'close_cover');assert.deepEqual(open.expected,{position:0});assert.deepEqual(close.expected,{position:100});assert.equal(m.kind,'晾衣架');assert.equal(m.ranges[0].label,'下降程度');}
 const up=DeviceModel.command(projectCoverEntity(entity(100),c),'open');assert.equal(DeviceModel.confirms(projectCoverEntity(entity(0,'closed'),c),up),true);assert.equal(DeviceModel.confirms(projectCoverEntity(entity(8,'open'),c),up),false);assert.equal(DeviceModel.confirms(projectCoverEntity(entity(1,'open'),c),up),false);assert.equal(DeviceModel.confirms(projectCoverEntity(entity(0,'opening'),c),up),false);
 const down=DeviceModel.command(projectCoverEntity(entity(0),c),'close');assert.equal(DeviceModel.confirms(projectCoverEntity(entity(100,'open'),c),down),true);
 const limited=projectCoverEntity({...entity(8),attributes:{current_position:8,supported_features:1}},c);assert.deepEqual(DeviceModel.describe(limited).actions.map(a=>a.key),['open']);assert.throws(()=>DeviceModel.command(limited,'close'));
});
test('backend skips and verifies trusted airer endpoints without trusting client metadata or generic open state',()=>{
 const f=fixture();for(const service of ['open_cover','close_cover']){const target=service==='open_cover'?0:100,opposite=100-target,record={ok:true,entity_id:id,domain:'cover',service};assert.equal(f.actions.shouldSkipAction({domain:'cover',service},entity(target)).skip,true);assert.equal(f.actions.shouldSkipAction({domain:'cover',service},entity(opposite)).skip,false);assert.equal(f.actions.actionReachedState(record,entity(target)),true);assert.equal(f.actions.actionReachedState(record,entity(8,'open')),false);assert.equal(f.actions.actionReachedState(record,entity(opposite)),false);assert.equal(f.actions.actionReachedState(record,entity(target,'opening')),false);}
 const spoofed={...entity(100),coverSemantics:{kind:'airer',openPosition:100,closePosition:0}};assert.equal(f.actions.shouldSkipAction({domain:'cover',service:'open_cover',coverSemantics:spoofed.coverSemantics},spoofed).skip,false);assert.equal(f.calls.length,0);
});
test('pending known registry semantics preserve capabilities but cannot claim endpoint completion; ordinary covers remain unchanged',()=>{
 const f=fixture();f.c.registryPending=true;const d=projectCoverEntity(entity(0),f.c);assert.equal(d.coverSemantics.openPosition,null);assert.equal(DeviceModel.describe(d).actions.find(a=>a.key==='open').disabled,undefined);assert.deepEqual(DeviceModel.command(d,'open').expected,{});assert.equal(f.actions.shouldSkipAction({domain:'cover',service:'open_cover'},entity(0)).skip,false);assert.equal(f.actions.actionReachedState({ok:true,entity_id:id,domain:'cover',service:'open_cover'},entity(0)),null);
 f.c.registryPending=false;const normal={...entity(0),entity_id:'cover.synthetic_curtain'};assert.equal(DeviceModel.describe(normal).actions.find(a=>a.key==='close').disabled,true);assert.equal(f.actions.shouldSkipAction({domain:'cover',service:'open_cover'},{...normal,attributes:{current_position:100}}).skip,true);
});
test('catalog, SSE and raw household reads project the same trusted semantics',async()=>{
 const {createHome3dRoutes}=require('../lib/routes/home3d'),{createHouseholdRoutes}=require('../lib/routes/household');const c=client();let listener;
 const deps={getHaRealtime:()=>c,store:{},config:{},SpatialRegistry:{allRooms:()=>[],resolve:()=>null,haBindings:new Map()},HomeState:{snapshot:()=>({}),subscribe:fn=>{listener=fn;return()=>{}}},haRequest:async(_method,url)=>url==='/api/states'?[entity(8)]:entity(8),waitForRegistry:async()=>({ready:true}),authorizeAdmin:()=>true};
 const [home]=createHome3dRoutes(deps);let catalog;await home.handle({method:'GET'},{writeHead(){},end:s=>catalog=JSON.parse(s)},new URL('http://synthetic.invalid/api/home3d/catalog'));assert.equal(catalog.devices[0].coverSemantics.openPosition,0);
 const req=new EventEmitter(),res=new EventEmitter(),packets=[];req.method='GET';Object.assign(res,{writeHead(){},flushHeaders(){},write:s=>{packets.push(JSON.parse(s.slice(6)));return true},end(){res.writableEnded=true}});try{await home.handle(req,res,new URL('http://synthetic.invalid/api/home3d/events'));listener({type:'device.state.observed',payload:entity(8)});assert.equal(packets.find(p=>p.type==='device').device.coverSemantics.closePosition,100)}finally{res.emit('close')}
 const {SpaceRegistry}=require('../lib/spatial-intelligence');const household=createHouseholdRoutes({...deps,SpatialRegistry:new SpaceRegistry({})});for(const url of ['/api/ha/states','/api/ha/states/'+id]){let body;const route=household.find(r=>r.matches({method:'GET'},url));await route.handle({method:'GET'},{writeHead(){},end:s=>body=JSON.parse(s)},new URL('http://synthetic.invalid'+url));assert.equal((Array.isArray(body)?body[0]:body).coverSemantics.openPosition,0)}
});

test('shared UI state merge accepts current semantic metadata while preserving newer state evidence',()=>{const previous={...entity(8),last_updated:'2026-02-02T00:00:00Z',coverSemantics:null};const incoming={...entity(0),last_updated:'2026-02-01T00:00:00Z',coverSemantics:coverSemanticsFor(id,client())};const merged=DeviceModel.mergeState(previous,incoming);assert.equal(merged.attributes.current_position,8);assert.equal(merged.coverSemantics.openPosition,0);});

test('trusted dispatch records never fall back to ordinary cover confirmation after registry or source changes',async()=>{
 for(const mode of ['removed','null-client','replacement','registry-snapshot','device-rebind']){
  let current=client(),posts=0;const original=current;
  const actions=createDeviceActions({HomeState:{emit:e=>({...e,id:'synthetic-event'}),ingestHaStates(){}},TokenUsage:{},config:{},getHaRealtime:()=>current,haRequest:async(method)=>{
   if(method==='POST'){posts++;if(mode==='removed'){current.registry.entities=[];current.registryPending=true;}if(mode==='null-client')current=null;if(mode==='replacement')current=client();if(mode==='registry-snapshot')current.registry=structuredClone(current.registry);if(mode==='device-rebind'){current.registry.entities[0].device_id='synthetic-rebound';current.registry.devices[0].id='synthetic-rebound';}return{};}return entity(8,'open');
  }});
  const [record]=await actions.executeServiceSafe({domain:'cover',service:'open_cover',coverSemantics:{kind:'curtain'}},{...entity(8),coverSemantics:{kind:'curtain'},registry:original.registry});
  assert.equal(posts,1,mode);assert.notEqual(record.verified,true,mode);assert.equal(record.ok,true,mode);
 }
});
test('airer idempotency cannot report completion from stale or unavailable endpoint observations',()=>{
 const f=fixture();for(const state of [{available:false},{stateObservation:{status:'stale'}}])for(const [service,position]of [['open_cover',0],['close_cover',100],['set_cover_position',8],['stop_cover',8]]){
  assert.equal(f.actions.shouldSkipAction({domain:'cover',service,params:{position}}, {...entity(position),...state}).skip,false);
 }
 assert.equal(f.actions.shouldSkipAction({domain:'cover',service:'open_cover'},entity(0)).skip,true);assert.equal(f.actions.shouldSkipAction({domain:'cover',service:'close_cover'},entity(100)).skip,true);
});

test('a cover dispatched while its existing HA client is pending or unauthenticated cannot guess endpoints or later claim generic success',async()=>{
 for(const mode of ['pending','unauthenticated']){
  const c={status:{authenticated:mode!=='unauthenticated'},registryPending:mode==='pending',registry:{}};let posts=0;const events=[];
  const actions=createDeviceActions({HomeState:{emit:e=>{events.push(e);return{...e,id:'synthetic-event'}},ingestHaStates(){}},TokenUsage:{},config:{},getHaRealtime:()=>c,haRequest:async(method)=>{if(method==='POST'){posts++;c.status.authenticated=true;c.registryPending=false;c.registry=client().registry;return{};}return entity(8,'open');}});
  assert.equal(actions.shouldSkipAction({domain:'cover',service:'open_cover'},entity(100)).skip,false);assert.equal(actions.shouldSkipAction({domain:'cover',service:'close_cover'},entity(0)).skip,false);
  const [record]=await actions.executeServiceSafe({domain:'cover',service:'open_cover'},entity(8));assert.equal(posts,1);assert.equal(record.verified,null);assert.equal(events.some(e=>e.type==='command.verified'),false);
 }
});
