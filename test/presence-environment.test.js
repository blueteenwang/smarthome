const test=require('node:test'),assert=require('node:assert/strict');
const {createEnvironment}=require('../lib/services/environment');
test('environment summary reuses canonical spaces and distinguishes confirmed, held, pending and stale without raw ON counts',async()=>{
 const now=Date.now(),value=(v,phase,confidence=.8)=>({value:v,phase,confidence,updatedAt:now,expiresAt:now+30000});
 const spaces={home:{id:'home',occupancy:value('occupied','presence')},a:{id:'a',occupancy:value('occupied','presence')},b:{id:'b',occupancy:value('occupied','motion-held',.65)},c:{id:'c',occupancy:value('unknown','absence-pending',0)},d:{id:'d',occupancy:{...value('occupied','presence'),updatedAt:now-61000}}};
 let ingested=0,read=0;const service=createEnvironment({HomeState:{ingestHaStates(){ingested++},snapshot(){read++;return {spaces}}},haRequest:async()=>Array.from({length:8},(_,i)=>({entity_id:'binary_sensor.synthetic_'+i,state:'on',attributes:{device_class:'motion'}}))});
 const result=await service.computeEnvSnapshot();assert.deepEqual(result.occupancy,{active:1,total:4,held:1,pending:1,unknown:1});assert.equal(ingested,1);assert.equal(read,1);
});
