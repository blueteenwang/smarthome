const test=require('node:test');
const assert=require('node:assert/strict');
const {buildModelInput}=require('../lib/automation-learning-model');
test('continuous model input prioritizes new independent choices after the twelve-sample cap and retains earlier-day support',()=>{
 const at=Date.UTC(2026,11,10,22),scope={sourceKey:'synthetic-source',modelRevision:1,spaceIds:['synthetic-room']};
 const samples=Array.from({length:19},(_,i)=>{const time=i===0?at-86400000:at-(19-i)*1800000;return {id:'synthetic-event-'+i,runId:i<16?'a-synthetic-'+i:'z-synthetic-new-'+i,sourceKey:scope.sourceKey,modelRevision:1,spaceId:'synthetic-room',entityId:'light.synthetic_lamp',domain:'light',service:'turn_on',params:{},origin:'manual',manual:true,verified:true,at:time,contextAt:time,confidence:1,occupancy:'occupied',illuminance:20};});
 const packet=buildModelInput(samples,scope,at),submitted=[...packet.aliases.values()].map(row=>row.sample.runId);
 for(let i=16;i<19;i++)assert.ok(submitted.includes('z-synthetic-new-'+i));
 assert.equal(submitted.length,12);assert.ok(submitted.includes('a-synthetic-6'));
 assert.equal(new Set(packet.input.samples.map(s=>s.day)).size,2);
 const {groundClaim}=require('../lib/household-learning-knowledge');
 const claim={spaceId:'synthetic-room',entityId:'light.synthetic_lamp',service:'turn_on',occupancy:'occupied',illuminanceBelow:80,durationSec:0,cooldownSec:300};
 assert.ok(groundClaim(claim,[samples[0],samples[1],samples[8]].map(s=>s.id),samples,scope,at,'id'),'retained old memory evidence remains valid outside the model transmission sample cap');
});
