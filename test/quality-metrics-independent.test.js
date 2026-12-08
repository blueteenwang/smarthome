const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DecisionQualityStore}=require('../lib/decision-quality');
const {RuntimeLedger}=require('../lib/runtime-ledger');
function dir(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-independent-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
test('duplicate legacy verification for one target cannot certify a missing other target',t=>{
 const store=new DecisionQualityStore(path.join(dir(t),'quality.json'));let at=1000;
 const emit=(type,entityId)=>store.observe({type,occurredAt:at++,correlationId:'synthetic-run',payload:{entityId,dryRun:false}});
 emit('rule.triggered');emit('command.requested','light.synthetic_a');emit('command.requested','light.synthetic_b');
 emit('command.verified','light.synthetic_a');emit('command.verified','light.synthetic_a');emit('rule.completed');
 assert.equal(store.summary().metrics.verifiedExecutions,0);assert.equal(store.summary().metrics.verificationRate,0);
});
test('canonical execution evidence is not multiplied into the event outcome baseline',t=>{
 const ledger=new RuntimeLedger(path.join(dir(t),'events.sqlite'));t.after(()=>ledger.close());const at=Date.now();
 ledger.appendEvents([{id:'synthetic-request',type:'command.requested',occurredAt:at-100,correlationId:'synthetic-run',payload:{entityId:'light.synthetic_a'}},{id:'synthetic-result',type:'command.verified',occurredAt:at-50,correlationId:'synthetic-run',causationId:'synthetic-request',payload:{entityId:'light.synthetic_a'}}]);
 const q=ledger.qualityWindow(7,at);assert.equal(q.commandAttempts,1);assert.equal(q.executionRuns,1);assert.equal(q.executionP95Ms,50);assert.equal(q.metricBasis,'command-results');
});
test('cross-target causation and ambiguous repeated requests never fabricate verified latency',t=>{
 const ledger=new RuntimeLedger(path.join(dir(t),'events.sqlite'));t.after(()=>ledger.close());const at=Date.now(),e=(id,type,delta,target,causationId)=>({id,type,occurredAt:at+delta,correlationId:'synthetic-run',payload:{entityId:target},causationId});
 ledger.appendEvents([e('a','command.requested',0,'light.synthetic_a'),e('b','command.requested',1,'light.synthetic_b'),e('b2','command.requested',2,'light.synthetic_b'),e('bad','command.verified',100,'light.synthetic_b','a'),e('ambiguous','command.verified',200,'light.synthetic_b')]);
 const q=ledger.qualityWindow(7,at+1000);assert.equal(q.commandAttempts,2);assert.equal(q.executionP95Ms,null);assert.equal(q.completionP95Ms,null);assert.equal(q.correctionRate,0);
});
test('a terminal preceding its dispatched cause cannot enter verification latency',t=>{
 const ledger=new RuntimeLedger(path.join(dir(t),'events.sqlite'));t.after(()=>ledger.close());const at=Date.now(),e=(id,type,offset,causationId)=>({id,type,occurredAt:at+offset,correlationId:'synthetic-causal-run',payload:{entityId:'light.synthetic_a'},causationId});
 ledger.appendEvents([e('request','command.requested',0),e('dispatch','command.dispatched',200,'request'),e('terminal','command.verified',100,'dispatch')]);
 const q=ledger.qualityWindow(7,at+300);assert.equal(q.commandAttempts,1);assert.equal(q.executionP95Ms,null);assert.equal(q.completionP95Ms,null);
});
