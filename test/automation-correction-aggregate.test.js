const test=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const {createAutomationAggregateStore}=require('../lib/automation-aggregate-store'),{createAutomationDefinitionService}=require('../lib/automation-definition-service'),{createAutomationRunStore}=require('../lib/automation-run-store'),{DecisionQualityStore}=require('../lib/decision-quality'),{createCorrectionHandler}=require('../lib/automation-corrections'),{createAutomationRuntime}=require('../lib/lifecycle/automation-runtime'),{createAutomationEngine}=require('../lib/services/automation-engine'),{SpatialIntelligence}=require('../lib/spatial-intelligence');
const source=()=>({schemaVersion:1,migration:{phase:'active'},records:[],settings:{}});
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());let fail=false;
 const options={db,readLegacy:source,checkpoint:phase=>{if(fail&&phase==='aggregate-before-write-commit')throw Error('Synthetic disk write failure');}};
 let store=createAutomationAggregateStore(options),service=createAutomationDefinitionService({store,validateScope:()=>true,validateAuthority:()=>true});const user={role:'admin',memberId:'synthetic-admin'};
 const draft={name:'Synthetic correction rule',scope:{spaceIds:['synthetic-room'],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',durationSec:0,confidenceThreshold:.8,conditions:[{kind:'occupancy',space:'synthetic-room',operator:'eq',value:'occupied'}]}},actions:[{entityId:'light.synthetic',domain:'light',service:'turn_on',params:{}}]};
 let definition=service.create(user,{requestId:'synthetic-create',draft,mode:'auto',authorization:{confirmed:true}});const records=createAutomationRunStore({db}),runtime=createAutomationRuntime({journal:records});runtime.start();t.after(()=>runtime.stop());
 const ledger={saved:[],loadDecisionRuns:()=>[],loadCorrections(){return this.saved.map(row=>structuredClone(row));},saveDecisionRun(){},saveCorrection(row){this.saved.unshift(structuredClone(row));}};
 let quality=new DecisionQualityStore('/tmp/nonexistent-synthetic-correction-ledger.json',{ledger});quality.connectAutomationRuns(records);let failures=0;
 const createHandler=()=>createCorrectionHandler({DecisionQuality:quality,readRun:id=>records.get(id),downgrade:input=>service.downgradeForCorrections(input),onFailure(){failures++;runtime.stop();}});
 let handler=createHandler();const engine=createAutomationEngine({definitionService:service,config:{},runtime});engine.rules=service.project('rule').items;service.subscribe(()=>engine.refreshDefinitions());
 const spatial=new SpatialIntelligence({onCorrection:correction=>handler(correction)});
 function run(id,{target=definition,status='succeeded',mode='auto',verified=true,kind='rule'}={}){records.begin({id,episode:id,kind,definitionId:target.id,mode,context:{definitionRevision:target.revision,authorizationRevision:target.authorization.revision}});if(status!=='running')records.finish(id,status,{actions:[{entityId:'light.synthetic',status:verified?'completed':'accepted',verified}]});return records.get(id);}
 function correct(id){spatial.observe({type:'command.verified',correlationId:id,receivedAt:1000,payload:{entityId:'light.synthetic',resultingState:'on'}},{});spatial.observe({type:'device.state.changed',receivedAt:1100,payload:{entity_id:'light.synthetic',state:'off'}},{});}
 return {db,store,service,user,draft,definition,records,runtime,ledger,get quality(){return quality;},get handler(){return handler;},engine,run,correct,failWrites(value){fail=value;},get failures(){return failures;},restart(){fail=false;store=createAutomationAggregateStore(options);service=createAutomationDefinitionService({store,validateScope:()=>true,validateAuthority:()=>true});quality=new DecisionQualityStore('/tmp/nonexistent-synthetic-correction-ledger.json',{ledger});quality.connectAutomationRuns(records);handler=createHandler();return {store,service,handler};}};
}
const versions=(f,definition)=>({generation:f.store.meta().generation,revision:definition.revision,authorizationRevision:definition.authorization.revision});

test('actual spatial corrections on three independent verified canonical runs atomically revoke the production aggregate',t=>{
 const f=fixture(t),before=structuredClone(f.definition);for(let i=1;i<=3;i++){f.run('synthetic-run-'+i);f.correct('synthetic-run-'+i);if(i<3)assert.equal(f.service.get(before.id).mode,'auto');}
 const current=f.service.get(before.id);assert.equal(f.quality.data.corrections.length,3);assert.equal(current.mode,'suggest');assert.equal(current.revision,before.revision+1);assert.equal(current.authorization.revision,before.authorization.revision+1);assert.equal(current.authorization.status,'revoked');assert.equal(current.authorization.reason,'user-corrections');assert.deepEqual(current.actions,before.actions);assert.deepEqual(current.scope,before.scope);assert.deepEqual(current.policy,before.policy);assert.deepEqual(current.constraints,before.constraints);assert.equal(current.ownerMemberId,before.ownerMemberId);assert.equal(f.failures,0);assert.equal(f.engine.rules[0].dryRun,true);
 assert.throws(()=>f.service.assertExecutable(before.id,versions(f,before)),{code:'AUTOMATION_GRANT_STALE'});const revision=f.store.meta().revision;f.handler.reconcile();assert.equal(f.store.meta().revision,revision);
});

test('duplicate correction events and suggested, unverified, conflicted or preview runs never satisfy the threshold',t=>{
 const f=fixture(t);f.run('synthetic-valid');for(let i=0;i<4;i++)f.correct('synthetic-valid');
 for(const [id,options] of [['synthetic-observe',{mode:'suggest'}],['synthetic-unverified',{verified:false}],['synthetic-conflict',{status:'conflict'}],['synthetic-preview',{kind:'preview'}]]){f.run(id,options);f.correct(id);}
 assert.equal(f.service.get(f.definition.id).mode,'auto');assert.equal(f.definition.authorization.status,'valid');assert.equal(f.failures,0);
});

test('corrections from a prior approval cannot revoke a separately reviewed newer definition or grant',t=>{
 const f=fixture(t);for(let i=1;i<=3;i++)f.run('synthetic-old-'+i);const old=f.definition;
 const current=f.service.update(f.user,old.id,{requestId:'synthetic-new-approval',expectedRevision:old.revision,mode:'auto',authorization:{confirmed:true},patch:{name:'Synthetic newly reviewed rule'}});
 for(let i=1;i<=3;i++)f.correct('synthetic-old-'+i);assert.equal(f.service.get(old.id).revision,current.revision);assert.equal(f.service.get(old.id).mode,'auto');
 assert.equal(f.service.downgradeForCorrections({definitionId:old.id,expectedRevision:old.revision,expectedAuthorizationRevision:old.authorization.revision,runIds:['a','b','c']}).changed,false);
});

test('an early correction is reconciled after canonical completion rather than losing its protection',t=>{
 const f=fixture(t);for(let i=1;i<=2;i++){f.run('synthetic-early-'+i);f.correct('synthetic-early-'+i);}f.run('synthetic-early-3',{status:'running'});f.correct('synthetic-early-3');assert.equal(f.service.get(f.definition.id).mode,'auto');
 f.records.finish('synthetic-early-3','succeeded',{actions:[{entityId:'light.synthetic',status:'completed',verified:true}]});f.handler.reconcile();assert.equal(f.service.get(f.definition.id).mode,'suggest');
});

test('failed aggregate persistence stops runtime and rejects execution; restart reconciles the already durable corrections before effects',t=>{
 const f=fixture(t);for(let i=1;i<=2;i++){f.run('synthetic-fault-'+i);f.correct('synthetic-fault-'+i);}f.run('synthetic-fault-3');f.failWrites(true);f.correct('synthetic-fault-3');
 assert.equal(f.ledger.saved.length,3);assert.equal(f.failures,1);assert.equal(f.runtime.active,false);assert.throws(()=>f.service.assertExecutable(f.definition.id,versions({store:{meta:()=>({generation:1})}},f.definition)),{code:'AUTOMATION_AGGREGATE_UNAVAILABLE'});
 const restarted=f.restart();assert.equal(restarted.service.get(f.definition.id).mode,'auto');restarted.handler.reconcile();assert.equal(restarted.service.get(f.definition.id).mode,'suggest');assert.equal(f.runtime.active,false);
});

test('failed correction recording stops the common runtime even if the spatial observer catches its error',t=>{
 const f=fixture(t);f.run('synthetic-record-fault');t.mock.method(f.ledger,'saveCorrection',()=>{throw Error('Synthetic correction ledger failure');});f.correct('synthetic-record-fault');assert.equal(f.failures,1);assert.equal(f.runtime.active,false);
});

test('system reduction rejects malformed or non-distinct proof references and never revokes unrelated automation',t=>{
 const f=fixture(t);const base={definitionId:f.definition.id,expectedRevision:f.definition.revision,expectedAuthorizationRevision:f.definition.authorization.revision,runIds:['a','b','c']};
 for(const extra of [{runIds:['a','a','b']},{runIds:['a','b']},{expectedRevision:0},{expectedAuthorizationRevision:'1'}])assert.throws(()=>f.service.downgradeForCorrections({...base,...extra}),{code:'AUTOMATION_CORRECTION_EVIDENCE_INVALID'});
 const other=f.service.create(f.user,{requestId:'synthetic-other',draft:{...f.draft,name:'Synthetic unrelated rule'},mode:'auto',authorization:{confirmed:true}});f.service.downgradeForCorrections(base);assert.equal(f.service.get(other.id).mode,'auto');assert.equal(f.service.get(f.definition.id).mode,'suggest');
});

test('the third correction fences an actual canonical engine dispatch already awaiting its target read',async t=>{
 const f=fixture(t),fs=require('node:fs'),path=require('node:path'),os=require('node:os');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-correction-engine-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let release,sent=0;
 const engine=createAutomationEngine({definitionService:f.service,runtime:f.runtime,config:{automation:{enabled:true}},ACTIVITY_HISTORY_PATH:path.join(dir,'activity.json'),
  HomeState:{emit:event=>({id:'synthetic-event',...event}),snapshot:()=>({spaces:{'synthetic-room':{id:'synthetic-room',occupancy:{value:'occupied',confidence:1,updatedAt:Date.now()}}}})},currentAutomationEvidence:()=>({}),
  haRequest:async()=>new Promise(resolve=>release=resolve),executeServiceSafe:async()=>{sent++;return [{ok:true,verified:true}];}});
 engine.load();f.service.subscribe(()=>engine.refreshDefinitions());
 for(let i=1;i<=2;i++){f.run('synthetic-dispatch-correction-'+i);f.correct('synthetic-dispatch-correction-'+i);}
 const pending=engine.trigger(f.definition.id);assert.equal(typeof release,'function');f.run('synthetic-dispatch-correction-3');f.correct('synthetic-dispatch-correction-3');assert.equal(f.service.get(f.definition.id).mode,'suggest');release({entity_id:'light.synthetic',state:'off',attributes:{}});await pending;
 assert.equal(sent,0);assert.equal(f.runtime.records().list().some(run=>run.id.startsWith('evt-')&&run.status==='succeeded'),false);engine.stop();
});
