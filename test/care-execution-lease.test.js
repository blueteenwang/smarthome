const test=require('node:test'),assert=require('node:assert/strict');const {createDeviceActions}=require('../lib/services/device-actions');
test('a reserved care lamp rejects legacy automatic dispatch before any HA call',async()=>{
 const events=[];let calls=0;const actions=createDeviceActions({HomeState:{emit:e=>{events.push(e);return {...e,id:'fixture-event'}}},TokenUsage:{},config:{},haRequest:async()=>{calls++;throw Error('fixture unavailable')},isCareReserved:()=>true});
 const result=await actions.executeServiceSafe({source:'automation',domain:'light',service:'turn_on'},{entity_id:'light.fixture',state:'off'});
 assert.equal(calls,0);assert.equal(result[0].skipped,true);assert.equal(events[0].type,'command.skipped');assert.equal(events.some(e=>e.type==='command.requested'),false);
});
