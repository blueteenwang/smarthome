// Synthetic fusion → spatial projection → agent packet → preview, no device IO.
const test=require('node:test'),assert=require('node:assert/strict');
const {updateOccupancyEvidence,fuseSpaceOccupancy}=require('../lib/space-occupancy');
const {projectHouseholdContext}=require('../lib/household-context');
const {compileHouseholdAgentContext}=require('../lib/household-agent-context');
const {planningMemory}=require('../lib/household-planning-memory');
const {createHouseholdGoalPlanner}=require('../lib/services/household-goal-planner');
const {buildHouseholdGoalPlan}=require('../lib/household-goal-plan');
const NOW=1800000000000,SOURCE='synthetic-source',SPACE='synthetic-canonical',REGISTRY='synthetic-area',ROOM='synthetic-room',SENSOR='binary_sensor.synthetic_presence',LIGHT='light.synthetic';
function fixture(){
 const layout={revision:1,rooms:[{id:ROOM,spaceId:REGISTRY,name:'合成空间',x:0,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none',items:[]}}],devices:[{entityId:SENSOR,roomId:ROOM,x:1,y:2.6,z:1,rotation:0}]};
 const spatialScope={version:1,kind:'room',roomId:ROOM,spaceId:REGISTRY,sensorClass:'presence',placementProvenance:'explicit',canSupportRoomPositive:true,wholeRoomNegative:true,coverageVerified:true,canLocatePerson:false,canInferCount:false,geometrySignature:'synthetic-geometry',position:{frame:'room-local',x:1,y:2.6,z:1,rotation:0}};
 const space={id:REGISTRY};
 const event=(id,at,extra={})=>({id,type:'space.occupancy.observed',sourceScope:SOURCE,spaceId:SPACE,source:{adapter:'ha',sourceId:SENSOR},confidence:.9,occurredAt:at,receivedAt:at,payload:{signalKind:'presence',active:false,ttlMs:90000,spatialScope:structuredClone(spatialScope)},...extra});
 const first=event('synthetic-absence-start',NOW-40000),row=event('synthetic-current-negative',NOW);
 updateOccupancyEvidence(space,first);updateOccupancyEvidence(space,row);fuseSpaceOccupancy(space,NOW);
 const household={revision:1,haSourceScope:SOURCE,spaces:{[REGISTRY]:space},devices:{[LIGHT]:{entityId:LIGHT,spaceId:REGISTRY,state:{value:'on',updatedAt:NOW},observedAt:NOW,available:true}},activities:{}};
 const catalog={devices:[{entity_id:LIGHT,state:'on',space:{registryId:REGISTRY,provenance:'ha-area',sourceArea:{available:true}},attributes:{friendly_name:'合成灯'}}]};
 const compile=()=>{const context=projectHouseholdContext({layout,catalog,household,now:NOW,realtime:{connected:true,authenticated:true}});return {context,packet:compileHouseholdAgentContext({context,layout,roomId:ROOM,spaceRef:{registryId:REGISTRY,canonicalId:SPACE},user:{id:'synthetic-admin',memberId:'synthetic-member',role:'admin'},identity:{spaces:[]},system:{perceptionEnabled:true},now:NOW})};};
 const action={entityId:LIGHT,domain:'light',service:'turn_off',params:{}},saved=[];
 function preview(packet,rows=[row]){
  const planner=createHouseholdGoalPlanner({now:()=>NOW,getHousehold:()=>household,store:{queryEvents:()=>rows,listTasks:()=>[],saveTask:input=>{saved.push(input);return {...input,revision:1}}},definitions:{list:()=>[{id:'synthetic-definition',policy:{type:'structured'},mode:'auto',actions:[action],scope:{spaceIds:[SPACE]},revision:1,authorization:{revision:1}}],meta:()=>({generation:1}),assertExecutable(){}},runtime:{active:true},AutomationEngine:{rules:[{id:'synthetic-rule',automationId:'synthetic-definition',policy:{logic:'all',durationSec:0,actionTarget:action,conditions:[{space:SPACE,kind:'occupancy',operator:'eq',value:'vacant'}]}}],assertDispatchable(){},assertPolicyEvidence(){},evaluatePolicy:()=>({matched:true})}});
  return planner.preview({goal:'away',packet,catalog,user:{id:'synthetic-admin',memberId:'synthetic-member',role:'admin'}});
 }
 return {layout,space,row,household,catalog,compile,preview,saved,event};
}
test('confirmed room vacancy retains exact contributing provenance through the real projection and allows an existing authorized preview',()=>{
 const f=fixture();assert.equal(f.space.occupancy.value,'vacant');
 const {context,packet}=f.compile();assert.equal(context.rooms[0].occupancy.value,'vacant');assert.equal(packet.facts.occupancy.kind,'inference');assert.equal(packet.facts.occupancy.sources[0].eventId,f.row.id);
 const result=f.preview(packet);assert.deepEqual(result.blockers,[]);assert.equal(result.steps[0].authorization.status,'eligible');assert.equal(result.handoff.status,'eligible');assert.equal(f.saved.length,1);assert.equal(result.memoryBasis.authorizesActions,false);assert.equal(result.executable,false);
});
test('suppressed nearby negatives cannot borrow a separately confirmed room vacancy',()=>{
 const f=fixture(),local=f.event('synthetic-suppressed-negative',NOW,{source:{adapter:'ha',sourceId:'binary_sensor.synthetic_nearby'}});local.payload.spatialScope.kind='local';local.payload.spatialScope.wholeRoomNegative=false;local.payload.spatialScope.coverageVerified=false;
 updateOccupancyEvidence(f.space,local);fuseSpaceOccupancy(f.space,NOW);assert.equal(f.space.occupancy.value,'vacant');
 const {context,packet}=f.compile();assert.equal(context.rooms[0].occupancy.sources.find(s=>s.eventId===local.id).contributing,false);assert.equal(packet.facts.occupancy.sources.find(s=>s.eventId===local.id).contributing,false);
 const result=f.preview(packet,[local]);assert.equal(result.handoff.status,'blocked');assert.equal(f.saved.length,0);
});
test('fresh negative events cannot support vacancy without exact current source references or with invalid provenance',()=>{
 for(const change of [
  ({packet})=>delete packet.facts.occupancy.sources,
  ({packet})=>packet.facts.occupancy.sources[0].contributing=false,
  ({packet})=>packet.facts.occupancy.sources.push({...packet.facts.occupancy.sources[0]}),
  ({packet})=>packet.facts.occupancy.sources[0].eventId='synthetic-unrelated',
  ({packet})=>packet.facts.occupancy.kind='fact',
  ({row})=>row.payload.signalKind='motion',
  ({row})=>row.source.adapter='camera',
  ({row})=>row.sourceScope='synthetic-other-source',
  ({row})=>row.spaceId='synthetic-other-space',
  ({row})=>row.payload.spatialScope.roomId='synthetic-other-room',
  ({row})=>row.payload.spatialScope.kind='local',
  ({row})=>row.payload.spatialScope.coverageVerified=false,
  ({row})=>row.payload.expiresAt=NOW,
  ({packet})=>packet.facts.occupancy.expiresAt=NOW,
  ({packet})=>packet.facts.occupancy.observedAt=NOW+1,
  ({packet})=>packet.facts.occupancy.confidence=.6,
  ({packet})=>packet.facts.occupancy.conflicts=['synthetic-conflict'],
 ]){const f=fixture(),packet=f.compile().packet;change({packet,row:f.row});const plan={steps:[{action:{entityId:LIGHT},requirements:[{kind:'occupancy',value:'vacant'}]}]};assert.deepEqual(planningMemory({rows:[f.row],plan,packet,sourceKey:SOURCE,spaceId:SPACE,now:NOW}).evidence,[]);}
});
test('source caps omit rather than invent references and never pass raw source metadata',()=>{
 const f=fixture();f.space.occupancy.sources=[...Array.from({length:8},(_,i)=>({adapter:'ha',eventId:'synthetic-unrelated-'+i,token:'synthetic-private-marker'})),...f.space.occupancy.sources];
 const {packet}=f.compile();assert.equal(packet.facts.occupancy.sources.length,8);assert.equal(JSON.stringify(packet).includes('synthetic-private-marker'),false);assert.equal(f.preview(packet).handoff.status,'blocked');
});
test('agent packet expires at the original short occupancy lease and rejects its exact expiry boundary',()=>{
 const f=fixture();f.space.occupancyEvidence={};
 updateOccupancyEvidence(f.space,{id:'synthetic-camera-frame',type:'space.occupancy.observed',source:{adapter:'camera',sourceId:'synthetic-camera'},confidence:.9,occurredAt:NOW,receivedAt:NOW,payload:{active:true,targetKind:'person',ttlMs:3000}});
 fuseSpaceOccupancy(f.space,NOW);let {context,packet}=f.compile();assert.equal(packet.facts.occupancy.value,'occupied');assert.equal(packet.expiresAt,NOW+3000);
 assert.equal(buildHouseholdGoalPlan({goal:'rest',packet,catalog:f.catalog,now:NOW+2900}).steps[0].status,'ready');
 assert.throws(()=>buildHouseholdGoalPlan({goal:'rest',packet,catalog:f.catalog,now:NOW+3000}),error=>error.status===409);
 // Even a misleading upstream freshness label cannot revive an expired lease.
 context.rooms[0].occupancy.expiresAt=NOW;context.rooms[0].occupancy.freshness='fresh';
 packet=compileHouseholdAgentContext({context,layout:f.layout,roomId:ROOM,spaceRef:{registryId:REGISTRY,canonicalId:SPACE},user:{id:'synthetic-admin',memberId:'synthetic-member',role:'admin'},identity:{spaces:[]},system:{perceptionEnabled:true},now:NOW});
 assert.equal(packet.facts.occupancy.value,'unknown');assert.ok(packet.readiness.gaps.some(gap=>gap.code==='occupancy'));assert.equal(f.preview(packet).handoff.status,'blocked');
});
test('short environmental expiry bounds the packet without stale unknown readings expiring unrelated valid facts',()=>{
 const f=fixture();f.space.environment={illuminance:{value:20,kind:'fact',updatedAt:NOW,expiresAt:NOW+2000,unit:'lx',sources:[{adapter:'ha',eventId:'synthetic-short-lux'}]}};
 let packet=f.compile().packet;assert.equal(packet.facts.environment[0].expiresAt,NOW+2000);assert.equal(packet.expiresAt,NOW+2000);
 assert.equal(buildHouseholdGoalPlan({goal:'away',packet,catalog:f.catalog,now:NOW+1999}).steps[0].status,'ready');
 assert.throws(()=>buildHouseholdGoalPlan({goal:'away',packet,catalog:f.catalog,now:NOW+2000}),error=>error.status===409);
 f.space.environment.illuminance.expiresAt=NOW;packet=f.compile().packet;assert.equal(packet.facts.environment[0].certainty,'unknown');assert.equal(packet.facts.environment[0].expiresAt,undefined);assert.ok(packet.expiresAt>NOW);assert.equal(f.preview(packet).handoff.status,'eligible');
});

test('projection fails closed for explicit invalid leases and conflicting phases while retaining legacy null leases',()=>{
 for(const expiresAt of [-1,0,NaN,Infinity,'synthetic-invalid-time',undefined]){
  const f=fixture();f.space.occupancy.expiresAt=expiresAt;
  const {context,packet}=f.compile();assert.equal(context.rooms[0].occupancy.value,'unknown');assert.equal(context.rooms[0].occupancy.freshness,'unknown');assert.equal(context.rooms[0].occupancy.reason,'invalid-evidence-time');assert.equal(packet.facts.occupancy.value,'unknown');assert.equal(f.preview(packet).handoff.status,'blocked');
 }
 for(const conflict of [{phase:'conflict'},{decision:{status:'conflict'}},{conflicts:['synthetic-conflict']}]){
  const f=fixture();Object.assign(f.space.occupancy,conflict);const {context,packet}=f.compile();assert.equal(context.rooms[0].occupancy.value,'unknown');assert.equal(context.rooms[0].occupancy.reason,'conflict');assert.equal(packet.facts.occupancy.value,'unknown');assert.equal(f.preview(packet).handoff.status,'blocked');
 }
 for(const explicitNull of [false,true]){const f=fixture();if(explicitNull)f.space.occupancy.expiresAt=null;else delete f.space.occupancy.expiresAt;const {context,packet}=f.compile();assert.equal(context.rooms[0].occupancy.value,'vacant');assert.equal(packet.facts.occupancy.value,'vacant');}
});
