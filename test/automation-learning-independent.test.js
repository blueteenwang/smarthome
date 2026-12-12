const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {candidates}=require('../lib/automation-learning');
const {createAutomationLearning}=require('../lib/services/automation-learning');
const DAY=86400000,AT=Date.UTC(2026,10,20,12),scope={sourceKey:'synthetic-ha-source',modelRevision:3,spaceIds:['synthetic-room']};
function samples(){return [1,2,3].map(n=>({sourceKey:scope.sourceKey,modelRevision:3,origin:'manual',manual:true,verified:true,runId:'synthetic-manual-'+n,spaceId:'synthetic-room',domain:'light',params:{},entityId:'light.synthetic_fixture',service:'turn_on',at:AT-n*DAY,contextAt:AT-n*DAY-1000,occupancy:'occupied',confidence:.9,illuminance:20}));}
function fixture(overrides={}){const db=new DatabaseSync(':memory:');let calls=0;const user={id:'synthetic-account',memberId:'synthetic-member',role:'admin'};const api=createAutomationLearning({db,readSamples:async()=>samples(),getScope:()=>scope,validateCandidate:()=>true,getDefinition:id=>({id,mode:'auto'}),authorize:async(_u,input)=>{calls++;return {id:'synthetic-definition',mode:'auto',...input};},now:()=>AT,...overrides});return {db,user,api,calls:()=>calls};}

test('independent: missing, nonfinite, or weak confidence cannot become learning evidence',()=>{
 for(const confidence of [undefined,null,NaN,Infinity,.69])assert.equal(candidates(samples().map(s=>({...s,confidence})),scope,AT).length,0);
 assert.equal(candidates(samples(),scope,AT).length,1);
});
test('independent: automatic, unverified, old model and cross-source samples cannot train a rule',()=>{
 for(const change of [{manual:false},{verified:false},{modelRevision:2},{sourceKey:'synthetic-other-source'},{occupancy:'unknown'},{contextAt:AT}])assert.equal(candidates(samples().map(s=>({...s,...change})),scope,AT).length,0);
 assert.equal(candidates([samples()[0],samples()[0],samples()[0]],scope,AT).length,0);
});
test('independent: analyzing and opening candidates never calls definition authorization',async()=>{
 const f=fixture();try{const rows=await f.api.analyze(f.user);assert.equal(rows.length,1);assert.equal(rows[0].executable,false);assert.equal(f.calls(),0);f.api.list(f.user);assert.equal(f.calls(),0);}finally{f.db.close();}
});
test('independent: explicit consent, actor and exact reviewed version are required before authorization',async()=>{
 const f=fixture();try{const [row]=await f.api.analyze(f.user);const input={id:row.id,expectedRevision:row.revision,draft:row.draft,mode:'auto',requestId:'synthetic-request',action:'authorize',...f.api.review(f.user,{id:row.id,expectedRevision:row.revision,draft:row.draft,mode:'auto'})};
 await assert.rejects(()=>f.api.decide(f.user,input));assert.equal(f.calls(),0);
 await assert.rejects(()=>f.api.decide({...f.user,memberId:'synthetic-other-member'},{...input,authorization:{confirmed:true}}));assert.equal(f.calls(),0);
 await assert.rejects(()=>f.api.decide(f.user,{...input,expectedRevision:99,authorization:{confirmed:true}}));assert.equal(f.calls(),0);
 const result=await f.api.decide(f.user,{...input,authorization:{confirmed:true}});assert.equal(result.deviceAction,false);assert.equal(f.calls(),1);
 await f.api.decide(f.user,{...input,authorization:{confirmed:true}});assert.equal(f.calls(),1);
 }finally{f.db.close();}
});
test('independent: revoked session after sample read cannot materialize a candidate',async()=>{
 const f=fixture();try{await assert.rejects(()=>f.api.analyze(f.user,()=>{throw Error('synthetic-role-revoked');}));assert.equal(f.api.list(f.user).length,0);assert.equal(f.calls(),0);}finally{f.db.close();}
});
test('independent: explicit dismissal cannot authorize a rule',async()=>{
 const f=fixture();try{const [row]=await f.api.analyze(f.user);const result=await f.api.decide(f.user,{id:row.id,expectedRevision:row.revision,reviewHash:row.reviewHash,action:'dismiss'});assert.equal(result.candidate.status,'dismissed');assert.equal(f.calls(),0);}finally{f.db.close();}
});

test('independent: approval creates a real canonical automation consumed by existing runtime, and revocation blocks dispatch',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const {createAutomationDefinitionStore}=require('../lib/automation-definition-store');
 const {createAutomationDefinitionService}=require('../lib/automation-definition-service');
 const {createAutomationEngine}=require('../lib/services/automation-engine');
 const {createAutomationRuntime}=require('../lib/lifecycle/automation-runtime');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-learning-integration-')),file=path.join(dir,'config.json');
 const config={automation:{rules:[],enabled:true}};fs.writeFileSync(file,JSON.stringify(config));
 const owner=createAutomationDefinitionStore({dataDir:dir,configPath:file});owner.open();
 const service=createAutomationDefinitionService({store:owner.aggregateStore(),validateScope:()=>true,validateAuthority:()=>true});
 const runtime=createAutomationRuntime({journal:owner.executionStore()});runtime.start();let dispatched=0;
 const engine=createAutomationEngine({definitionStore:owner,definitionService:service,runtime,config,CONFIG_PATH:file,ACTIVITY_HISTORY_PATH:path.join(dir,'activity.json'),
 HomeState:{emit:e=>({id:'synthetic-event',...e}),snapshot:()=>({spaces:{'synthetic-room':{id:'synthetic-room',occupancy:{value:'occupied',confidence:1,updatedAt:Date.now()},environment:{illuminance:{value:20,unit:'lx',updatedAt:Date.now()}}}}})},
 currentAutomationEvidence:()=>({}),haRequest:async()=>({entity_id:'light.synthetic_fixture',state:'off',attributes:{}}),
 executeServiceSafe:async action=>{dispatched++;assert.equal(action.source,'automation');assert.equal(action.entityId,'light.synthetic_fixture');return [{ok:true,verified:true}];}});
 engine.load();service.subscribe(()=>engine.refreshDefinitions());
 const f=fixture({authorize:(user,input)=>service.create(user,input),getDefinition:id=>service.get(id)});
 t.after(()=>{f.db.close();engine.stop();runtime.stop();owner.close();fs.rmSync(dir,{recursive:true,force:true});});
 const [row]=await f.api.analyze(f.user);assert.equal(service.list().length,0);
 const review=f.api.review(f.user,{id:row.id,expectedRevision:row.revision,draft:row.draft,mode:'auto'});
 const approval={id:row.id,expectedRevision:row.revision,draft:review.draft,mode:'auto',requestId:'synthetic-canonical-create',reviewHash:review.reviewHash,action:'authorize',authorization:{confirmed:true}};
 const result=await f.api.decide(f.user,approval);
 const def=result.definition;assert.equal(def.mode,'auto');assert.equal(def.authorization.status,'valid');assert.equal(dispatched,0);
 const projected=service.project('rule').items.find(rule=>rule.automationId===def.id);assert.ok(projected);assert.equal(projected.dryRun,false);
 await engine.trigger(def.id);assert.equal(dispatched,1);assert.equal(runtime.records().list()[0].definitionId,def.id);
 const disabled=service.update(f.user,def.id,{requestId:'synthetic-stop-learning-rule',expectedRevision:def.revision,mode:'off'});
 assert.equal(disabled.authorization.status,'revoked');await assert.rejects(()=>engine.trigger(def.id));assert.equal(dispatched,1);
 const replay=await f.api.decide(f.user,approval);assert.equal(replay.definition.mode,'off');assert.equal(f.api.list(f.user)[0].definition.mode,'off');assert.equal(service.list().length,1);
});

test('independent: approval retry after restart recovers same canonical request without duplicate creation',async()=>{
 const db=new DatabaseSync(':memory:');let attempts=0,created=0;const records=new Map();
 const user={id:'synthetic-retry-account',memberId:'synthetic-retry-member',role:'admin'};
 const dependencies={db,readSamples:async()=>samples(),getScope:()=>scope,validateCandidate:()=>true,now:()=>AT,
 authorize:async(_user,input)=>{attempts++;if(!records.has(input.requestId)){created++;records.set(input.requestId,{id:'synthetic-recovered-definition',mode:'auto'});}if(attempts===1)throw Error('synthetic-response-lost');return records.get(input.requestId);}};
 try{const api=createAutomationLearning(dependencies),[row]=await api.analyze(user),review=api.review(user,{id:row.id,expectedRevision:row.revision,draft:row.draft,mode:'auto'});
 const input={id:row.id,expectedRevision:row.revision,draft:review.draft,mode:'auto',requestId:'synthetic-retry-request',reviewHash:review.reviewHash,action:'authorize',authorization:{confirmed:true}};
 await assert.rejects(()=>api.decide(user,input),/synthetic-response-lost/);assert.equal(created,1);
 const reopened=createAutomationLearning(dependencies);assert.equal(created,1);assert.equal(attempts,1);
 const result=await reopened.decide(user,input);assert.equal(result.definition.id,'synthetic-recovered-definition');assert.equal(created,1);assert.equal(attempts,2);
 }finally{db.close();}
});
test('independent: source or layout changing after async sample read cannot leak old suggestions',async()=>{
 let current={...scope};const f=fixture({getScope:()=>current,readSamples:async()=>{current={...scope,modelRevision:4};return samples();}});
 try{await assert.rejects(()=>f.api.analyze(f.user));assert.equal(f.api.list(f.user).length,0);assert.equal(f.calls(),0);}finally{f.db.close();}
});
test('independent: two administrators have separate review receipts without losing the same household suggestion',async()=>{
 const f=fixture();try{const first=await f.api.analyze(f.user),second=await f.api.analyze({...f.user,id:'synthetic-second-account',memberId:'synthetic-second-member'});assert.equal(first.length,1);assert.equal(second.length,1);assert.notEqual(first[0].id,second[0].id);assert.equal(f.calls(),0);}finally{f.db.close();}
});

function manualFixture(){
 const {createManualLearningEvidence}=require('../lib/adapters/automation-learning-evidence');
 let time=AT,physical='off',lux=20,originScope={...scope};const events=[],requests=[];
 const state=()=>({haSourceScope:originScope.sourceKey,spaces:{'synthetic-room':{occupancy:{value:'occupied',confidence:.9,updatedAt:time},environment:{illuminance:{value:lux,unit:'lx',confidence:.9,updatedAt:time}}}}});
 const api=createManualLearningEvidence({now:()=>time,snapshot:state,getScope:()=>originScope,options:()=>({devices:[{entityId:'light.synthetic_fixture',spaceId:'synthetic-room',available:true}]}),
 haRequest:async(method,path)=>{requests.push({method,path});return {entity_id:'light.synthetic_fixture',state:physical};},emit:e=>{events.push(e);return e;}});
 return {api,events,requests,actor:{id:'synthetic-manual-admin',memberId:'synthetic-manual-member',role:'admin'},physical:value=>physical=value,lux:value=>lux=value,scope:value=>originScope=value,advance:value=>time+=value};
}
test('independent: a verified manual light action is learned even when successful illumination removes dark condition',async()=>{
 const f=manualFixture(),finish=await f.api.begin({servicePath:'light/turn_on',input:{entity_id:'light.synthetic_fixture'},actor:f.actor,assertCurrent:()=>{}});
 assert.equal(typeof finish,'function');assert.equal(f.events.length,0);f.physical('on');f.lux(150);f.advance(1000);
 assert.equal(await finish(),true);assert.equal(f.events.length,1);assert.equal(f.events[0].payload.illuminance,20);assert.equal(f.events[0].payload.verified,true);
 assert.ok(f.requests.every(row=>row.method==='GET'));
});
test('independent: unchanged physical state, extra targets or source change cannot create manual learning evidence',async()=>{
 const f=manualFixture();
 assert.equal(await f.api.begin({servicePath:'light/turn_on',input:{entity_id:'light.synthetic_fixture',brightness_pct:50},actor:f.actor,assertCurrent:()=>{}}),null);
 assert.equal(await f.api.begin({servicePath:'light/turn_on',input:{entity_id:['light.synthetic_fixture','light.synthetic_other']},actor:f.actor,assertCurrent:()=>{}}),null);
 let finish=await f.api.begin({servicePath:'light/turn_on',input:{entity_id:'light.synthetic_fixture'},actor:f.actor,assertCurrent:()=>{}});assert.equal(await finish(),false);assert.equal(f.events.length,0);
 finish=await f.api.begin({servicePath:'light/turn_on',input:{entity_id:'light.synthetic_fixture'},actor:f.actor,assertCurrent:()=>{}});f.physical('on');f.scope({...scope,sourceKey:'synthetic-different-source'});assert.equal(await finish(),false);assert.equal(f.events.length,0);
});

test('independent: new valid behavior refreshes an expired suggestion with a new revision and invalidates old review',async()=>{
 let clock=AT,evidence=samples();const f=fixture({now:()=>clock,readSamples:async()=>evidence});
 try{const [old]=await f.api.analyze(f.user);const review=f.api.review(f.user,{id:old.id,expectedRevision:old.revision,draft:old.draft,mode:'auto'});
 clock+=DAY+1000;evidence=[...evidence,{...samples()[0],runId:'synthetic-later-behavior',at:clock-100,contextAt:clock-1000}];
 const [updated]=await f.api.analyze(f.user);assert.equal(updated.id,old.id);assert.ok(updated.revision>old.revision);assert.ok(updated.expiresAt>clock);
 await assert.rejects(()=>f.api.decide(f.user,{id:old.id,expectedRevision:old.revision,draft:review.draft,mode:'auto',requestId:'synthetic-old-review',reviewHash:review.reviewHash,action:'authorize',authorization:{confirmed:true}}));assert.equal(f.calls(),0);
 }finally{f.db.close();}
});
