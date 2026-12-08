const test=require('node:test');
const assert=require('node:assert/strict');
const {publicKnowledge}=require('../lib/household-knowledge');
const scope={roomId:'synthetic-room',spaceId:'synthetic-space'};
test('public projection retains truncation notice within its actual 4KiB byte budget',()=>{
 const input={schemaVersion:1,state:'ready',generatedAt:1,scope,history:Array.from({length:30},(_,i)=>({id:'event-'+i+'x'.repeat(110),type:'sensor.changed',occurredAt:1,receivedAt:1,summary:'合成观察'.repeat(40)})),situations:[],tasks:[],gaps:[],omitted:{}};
 const value=publicKnowledge(input,scope,1);
 assert.ok(Buffer.byteLength(JSON.stringify(value))<=4096);
 assert.equal(value.state,'incomplete');
 assert.ok(value.gaps.some(g=>g.code==='knowledge_truncated'));
});
test('untrusted rich rows cannot inject raw attributes, media, execution payloads or identity authority',()=>{
 const row={id:'synthetic',summary:'synthetic',kind:'occupancy',status:'supported',confidence:'high',expiresAt:100,current:true,validity:'current',memberId:'private-synthetic-member',token:'private-synthetic-token',attributes:{url:'private-synthetic-url'},executable:true,steps:[{kind:'execute',summary:'synthetic',service:'turn_on'}]};
 const input={schemaVersion:1,state:'ready',generatedAt:1,scope,situations:[row],tasks:[{...row,goal:'synthetic'}]};
 const before=JSON.stringify(input),value=publicKnowledge(input,scope,1),serialized=JSON.stringify(value);
 assert.equal(JSON.stringify(input),before);
 assert.ok(!serialized.includes('private-synthetic'));
 assert.equal(value.situations[0].executable,false);
 assert.equal(value.tasks[0].executable,false);
 assert.equal(value.tasks[0].steps[0].kind,'observe');
});

test('ledger rolls back both inserted events and a partially replaced read model on index failure',t=>{
 const {RuntimeLedger}=require('../lib/runtime-ledger');
 const ledger=new RuntimeLedger(':memory:');t.after(()=>ledger.close());
 const at=Date.now(),source='synthetic-rollback-source',homeId='synthetic-rollback-home';
 const state={homeId,haSourceScope:source,revision:1,observedAt:at,devices:{'light.synthetic_rollback':{entityId:'light.synthetic_rollback',spaceId:'synthetic-study',state:{value:'on',kind:'fact',updatedAt:at}}}};
 const event={id:'synthetic-rollback-old',type:'device.state.changed',occurredAt:at,spaceId:'synthetic-study',sourceScope:source,payload:{}};
 ledger.commitHouseholdState({state,events:[event]});
 const original=ledger.stateIndex.replace;
 ledger.stateIndex.replace=input=>{original(input);throw Error('Synthetic index failure');};
 assert.throws(()=>ledger.commitHouseholdState({state:{...state,revision:2,devices:{}},events:[{...event,id:'synthetic-rollback-new'}]}),/Synthetic index failure/);
 ledger.stateIndex.replace=original;
 assert.deepEqual(ledger.recentEvents().map(e=>e.id),['synthetic-rollback-old']);
 assert.equal(ledger.stateIndex.meta({homeId,sourceKey:source}).revision,1);
 assert.equal(ledger.stateIndex.read({homeId,sourceKey:source,now:at}).length,1);
 ledger.commitHouseholdState({state:{...state,revision:2},events:[{...event,id:'synthetic-rollback-retry'}]});
 assert.equal(ledger.eventCount(),2);
});
