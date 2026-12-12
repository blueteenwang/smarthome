// Independent, synthetic end-to-end evidence checks. No device/model/network IO.
const test=require('node:test'),assert=require('node:assert/strict');
const {updateOccupancyEvidence:update,fuseSpaceOccupancy:fuse}=require('../lib/space-occupancy');
const {resolveSensorSpatialScope,sensorSpatialSignature}=require('../lib/sensor-spatial-scope');
const {projectHouseholdContext}=require('../lib/household-context');
const {compileHouseholdAgentContext}=require('../lib/household-agent-context');
const {planningMemory}=require('../lib/household-planning-memory');
const {currentRows}=require('../lib/household-history-view');
const {buildHouseholdGoalPlan}=require('../lib/household-goal-plan');
const NOW=1800000000000,ROOM='synthetic-independent-room',AREA='synthetic-independent-area',SPACE='synthetic-independent-space',SOURCE='synthetic-independent-source',SENSOR='binary_sensor.synthetic_independent_presence',LIGHT='light.synthetic_independent';
function fixture({local=false}={}){
 const entity={entity_id:SENSOR,state:'off',attributes:{device_class:'presence'}},room={id:ROOM,spaceId:AREA,name:'合成验证空间',x:0,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none',items:[]}},placement={entityId:SENSOR,roomId:ROOM,x:1,y:2.5,z:1,rotation:0},layout={revision:1,rooms:[room],devices:[placement]};
 const geometrySignature=sensorSpatialSignature(entity,room,placement),spatialScope=resolveSensorSpatialScope(entity,{layout,space:{registryId:AREA,provenance:'ha-area',sourceArea:{available:true}},coverageProof:{verified:true,kind:'whole-room',entityId:SENSOR,roomId:ROOM,geometrySignature}});
 if(local)Object.assign(spatialScope,{kind:'local',wholeRoomNegative:false,coverageVerified:false});
 const row=(id,at)=>({id,type:'space.occupancy.observed',sourceScope:SOURCE,spaceId:SPACE,source:{adapter:'ha',sourceId:SENSOR},confidence:.9,occurredAt:at,receivedAt:at,payload:{signalKind:'presence',active:false,ttlMs:90000,spatialScope:structuredClone(spatialScope)}}),space={id:AREA};
 const first=row('synthetic-independent-start',NOW-40000),last=row('synthetic-independent-current',NOW);update(space,first);update(space,last);fuse(space,NOW);
 const household={revision:1,haSourceScope:SOURCE,spaces:{[AREA]:space},devices:{[LIGHT]:{entityId:LIGHT,spaceId:AREA,name:'合成灯',state:{value:'on',updatedAt:NOW},observedAt:NOW,available:true}},activities:{}},catalog={devices:[{entity_id:LIGHT,state:'on',space:{registryId:AREA,provenance:'ha-area',sourceArea:{available:true}},attributes:{friendly_name:'合成灯'}}]},mappings=[{roomId:ROOM,canonicalId:AREA,name:'合成验证空间'}];
 function project(at=NOW){const context=projectHouseholdContext({layout,catalog,household,now:at,realtime:{connected:true,authenticated:true}});return{context,packet:compileHouseholdAgentContext({context,layout,roomId:ROOM,spaceRef:{registryId:AREA,canonicalId:SPACE},user:{id:'synthetic-independent-admin',memberId:'synthetic-independent-member',role:'admin'},identity:{spaces:[]},system:{perceptionEnabled:true},now:at})};}
 const memory=(packet,rows=[last],at=NOW)=>planningMemory({rows,plan:{steps:[{action:{entityId:LIGHT},requirements:[{kind:'occupancy',value:'vacant'}]}]},packet,sourceKey:SOURCE,spaceId:SPACE,now:at});
 return{layout,catalog,space,last,row,household,project,memory,current:()=>currentRows(household,mappings,NOW,'presence').rows[0]};
}
test('independent: real scoped fusion and projection preserve a verified vacant reference without granting actions',()=>{
 const f=fixture(),packet=f.project().packet;assert.equal(packet.facts.occupancy.value,'vacant');assert.deepEqual(f.memory(packet).evidence,[{eventId:f.last.id,relation:'supports'}]);assert.equal(f.memory(packet).memoryBasis.authorizesActions,false);assert.equal(buildHouseholdGoalPlan({goal:'away',packet,catalog:f.catalog,now:NOW}).executable,false);
});
test('independent: raw false and a forged vacant label in a local observation never create confirmed vacancy',()=>{
 const f=fixture({local:true});f.last.payload.value='vacant';const packet=f.project().packet;assert.equal(f.space.occupancy.value,'unknown');assert.equal(packet.facts.occupancy.value,'unknown');assert.deepEqual(f.memory(packet).evidence,[]);assert.ok(buildHouseholdGoalPlan({goal:'away',packet,catalog:f.catalog,now:NOW}).blockers.some(b=>b.code==='occupancy-uncertain'));
});
test('independent: suppressed nearby negatives remain noncontributing across the complete projection chain',()=>{
 const f=fixture(),local=f.row('synthetic-independent-local',NOW);local.source.sourceId='binary_sensor.synthetic_independent_local';Object.assign(local.payload.spatialScope,{kind:'local',wholeRoomNegative:false,coverageVerified:false});update(f.space,local);fuse(f.space,NOW);const packet=f.project().packet;
 assert.equal(packet.facts.occupancy.value,'vacant');assert.equal(packet.facts.occupancy.sources.find(s=>s.eventId===local.id).contributing,false);assert.deepEqual(f.memory(packet,[local]).evidence,[]);
});
test('independent: future observation clocks remain unknown in current memory and compiled planning facts',()=>{
 for(const key of ['updatedAt','receivedAt']){const f=fixture();f.space.occupancy[key]=NOW+1;const current=f.current(),packet=f.project().packet;assert.equal(current.value,'unknown');assert.equal(current.freshness,'unknown');assert.equal(packet.facts.occupancy.value,'unknown');assert.deepEqual(f.memory(packet).evidence,[]);}
});
test('independent: explicit invalid TTL cannot become an absent TTL and renew confirmed facts',()=>{
 for(const value of [-1,0,NaN,Infinity,'synthetic-invalid-time']){const f=fixture();f.space.occupancy.expiresAt=value;const current=f.current(),packet=f.project().packet;assert.equal(current.value,'unknown',String(value));assert.notEqual(current.freshness,'fresh');assert.equal(packet.facts.occupancy.value,'unknown');assert.deepEqual(f.memory(packet).evidence,[]);assert.equal(JSON.stringify(packet).includes('synthetic-invalid-time'),false);}
});
test('independent: conflicting phase cannot remain vacant in the planning projection',()=>{
 const f=fixture();f.space.occupancy.phase='conflict';assert.equal(f.current().value,'unknown');const packet=f.project().packet;assert.equal(packet.facts.occupancy.value,'unknown');assert.deepEqual(f.memory(packet).evidence,[]);
});
test('independent: a camera lease survives the packet boundary and expires at its original 3-second deadline',()=>{
 const f=fixture();f.space.occupancyEvidence={};update(f.space,{id:'synthetic-independent-frame',source:{adapter:'camera',sourceId:'synthetic-independent-camera'},confidence:.9,occurredAt:NOW,receivedAt:NOW,payload:{active:true,targetKind:'person',ttlMs:3000}});fuse(f.space,NOW);
 const packet=f.project().packet;assert.equal(packet.expiresAt,NOW+3000);assert.equal(packet.facts.occupancy.expiresAt,NOW+3000);assert.equal(buildHouseholdGoalPlan({goal:'rest',packet,catalog:f.catalog,now:NOW+2999}).steps[0].status,'ready');assert.throws(()=>buildHouseholdGoalPlan({goal:'rest',packet,catalog:f.catalog,now:NOW+3000}),e=>e.status===409);
});
