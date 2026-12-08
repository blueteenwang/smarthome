const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {once}=require('node:events');
const {createAutomationDefinitionStore,openAutomationDefinitionStore}=require('../lib/automation-definition-store');
const {createAutomationEngine}=require('../lib/services/automation-engine');
const {createHouseholdCare}=require('../lib/services/household-care');
const {createCorrectionHandler}=require('../lib/automation-corrections');
const copy=v=>structuredClone(v),json=f=>JSON.parse(fs.readFileSync(f,'utf8'));
function fixture(t,{enabled=false,checkpoint}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automation-definitions-')),configPath=path.join(dir,'config.json'),carePath=path.join(dir,'household-care.json');
 const rule={id:'shared-id',name:'演示自动化',enabled:true,dryRun:false,condition:'演示条件',action:'演示动作',policy:{schemaVersion:1,actionTarget:{entityId:'light.synthetic',domain:'light',service:'turn_on'}},explanation:{requiresTargetConfirmation:false}};
 const plan={id:'shared-id',spaceId:'demo-space',entityId:'light.synthetic',ownerId:'synthetic-admin',allowedMemberIds:['synthetic-admin'],mode:'execute',reserved:true,archived:false,version:3,minBrightness:20,maxBrightness:60,authorizedAt:1};
 const config={server:{port:49159},homeAssistant:{token:'synthetic-private-outside-definitions'},automation:{enabled,defaultCooldownSec:123,extension:{preserved:true},rules:[rule]}};
 const care={version:1,profiles:{'synthetic-admin':{displayName:'演示成员'}},sessions:[{id:'synthetic-session',planId:plan.id,memberId:plan.ownerId,mode:'observe',verified:false}],plans:[plan],proposals:{synthetic:{id:'synthetic-candidate'}}};
 fs.writeFileSync(configPath,JSON.stringify(config));fs.writeFileSync(carePath,JSON.stringify(care));
 const stores=[];
 function open(options={}){const store=createAutomationDefinitionStore({dataDir:dir,configPath,checkpoint:options.checkpoint||checkpoint});stores.push(store);store.open({migrate:options.migrate!==false});return store;}
 t.after(()=>{for(const s of stores)s.close();fs.rmSync(dir,{recursive:true,force:true})});
 return {dir,configPath,carePath,config,care,rule,plan,open,stores};
}
function engine(f,store){
 const e=createAutomationEngine({definitionStore:store,config:json(f.configPath),CONFIG_PATH:f.configPath,ACTIVITY_HISTORY_PATH:path.join(f.dir,'activity-history.json'),HomeState:{emit:v=>({...v,id:'synthetic-event'}),snapshot:()=>({})},executeServiceSafe:async()=>{throw Error('unexpected device action')},currentAutomationEvidence:()=>({})});e.load();return e;
}
test('migration is lossless, namespaced and fences both old definition writers',t=>{
 const f=fixture(t),store=f.open();
 assert.deepEqual(store.read('rule').items,[f.rule]);assert.deepEqual(store.read('lighting').items,[f.plan]);
 assert.equal(store.read('rule').settings.enabled,false);assert.deepEqual(store.read('rule').settings.extension,{preserved:true});
 assert.deepEqual(json(f.configPath).automation.rules,[]);assert.equal(json(f.configPath).automation.enabled,false);
 assert.deepEqual(json(f.carePath).plans,[]);assert.deepEqual(json(f.carePath).profiles,f.care.profiles);assert.deepEqual(json(f.carePath).sessions,f.care.sessions);
 assert.equal(json(f.configPath).homeAssistant.token,f.config.homeAssistant.token);
 assert.equal(fs.statSync(store.file).mode&0o777,0o600);
 store.close();
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(store.file,{readOnly:true});
 const state=db.prepare('SELECT payload FROM automation_state').get().payload;db.close();
 assert.ok(!state.includes(f.config.homeAssistant.token));assert.ok(!state.includes('演示成员'));
 const reopened=f.open();assert.equal(reopened.summary().revision,1);assert.deepEqual(reopened.read('lighting').items,[f.plan]);
});
test('rule and lighting updates commit to one authority, without overwriting the other kind',t=>{
 const f=fixture(t),s=f.open(),rules=s.read('rule'),care=s.read('lighting');
 s.replace('rule',{items:[{...f.rule,dryRun:true}],settings:rules.settings},rules.version);
 s.replace('lighting',{items:[{...f.plan,mode:'observe',version:4}]},care.version);
 assert.equal(s.read('rule').items[0].dryRun,true);assert.equal(s.read('lighting').items[0].mode,'observe');
 assert.throws(()=>s.replace('rule',{items:[],settings:rules.settings},rules.version),{code:'AUTOMATION_VERSION_CONFLICT'});
 assert.equal(s.read('rule').items.length,1);assert.deepEqual(json(f.carePath).plans,[]);assert.deepEqual(json(f.configPath).automation.rules,[]);
});
for(const point of ['import-committed','config-fenced','care-fenced','migration-active'])test('migration recovers from interruption at '+point,t=>{
 const f=fixture(t);let hit=false;
 assert.throws(()=>f.open({checkpoint:p=>{if(p===point&&!hit){hit=true;throw Error('synthetic interruption')}}}));
 const s=f.open();assert.equal(s.summary().phase,'active');assert.deepEqual(s.read('rule').items,[f.rule]);assert.deepEqual(s.read('lighting').items,[f.plan]);assert.equal(s.summary().revision,1);
});
test('malformed source and orphaned storage marker never silently import empty definitions',t=>{
 const f=fixture(t);fs.writeFileSync(f.carePath,'{"invalid":true}');
 assert.throws(()=>f.open(),{code:'AUTOMATION_SOURCE_INVALID'});assert.deepEqual(json(f.configPath),f.config);
 fs.writeFileSync(f.carePath,JSON.stringify(f.care));const s=f.open();s.close();fs.unlinkSync(s.file);
 assert.throws(()=>f.open(),{code:'AUTOMATION_STORE_MISSING_OR_ROLLED_BACK'});
});
test('duplicate IDs within one kind and ambiguous permission types stop migration',t=>{
 const f=fixture(t);const c=copy(f.config);c.automation.rules.push(copy(f.rule));fs.writeFileSync(f.configPath,JSON.stringify(c));
 assert.throws(()=>f.open(),{code:'AUTOMATION_SOURCE_INVALID'});
 c.automation.rules=[{...f.rule,dryRun:'false'}];fs.writeFileSync(f.configPath,JSON.stringify(c));assert.throws(()=>f.open(),{code:'AUTOMATION_SOURCE_INVALID'});
});
test('exclusive ownership refuses another process before it can modify legacy data',t=>{
 const f=fixture(t),s=f.open(),before=fs.readFileSync(f.configPath,'utf8');
 const result=spawnSync(process.execPath,['-e',`const {createAutomationDefinitionStore}=require(process.argv[1]);try{createAutomationDefinitionStore({dataDir:process.argv[2],configPath:process.argv[3]}).open();process.exitCode=2}catch{process.exitCode=7}` ,require.resolve('../lib/automation-definition-store'),f.dir,f.configPath],{encoding:'utf8'});
 assert.equal(result.status,7);assert.equal(fs.readFileSync(f.configPath,'utf8'),before);assert.equal(s.summary().revision,1);
});
test('a killed owner releases the OS lock and its committed definitions survive',async t=>{
 const f=fixture(t);
 const child=spawn(process.execPath,['-e',`const {createAutomationDefinitionStore}=require(process.argv[1]);const s=createAutomationDefinitionStore({dataDir:process.argv[2],configPath:process.argv[3]});s.open();process.stdout.write('ready');setInterval(()=>{},1000);`,require.resolve('../lib/automation-definition-store'),f.dir,f.configPath],{stdio:['ignore','pipe','pipe']});
 t.after(()=>{if(child.exitCode===null)child.kill('SIGKILL')});await once(child.stdout,'data');const done=once(child,'exit');child.kill('SIGKILL');await done;
 const s=f.open();assert.deepEqual(s.read('lighting').items,[f.plan]);
});
test('transaction failure rolls back the write and fails closed until reopened',t=>{
 const f=fixture(t);let fail=false;const s=f.open({checkpoint:p=>{if(fail&&p==='before-commit')throw Error('synthetic disk failure')}}),r=s.read('rule');
 fail=true;assert.throws(()=>s.replace('rule',{items:[],settings:r.settings},r.version),{code:'AUTOMATION_STORAGE_WRITE_FAILED'});assert.throws(()=>s.assertHealthy());
 s.close();const reopened=f.open();assert.deepEqual(reopened.read('rule').items,[f.rule]);assert.equal(reopened.summary().revision,1);
});
test('post-migration legacy edits are rejected instead of resurrected or silently lost',t=>{
 const f=fixture(t),s=f.open();const c=json(f.configPath);c.automation.rules=[{...f.rule,id:'unexpected-legacy-write'}];fs.writeFileSync(f.configPath,JSON.stringify(c));
 assert.throws(()=>s.assertHealthy(),{code:'AUTOMATION_LEGACY_WRITE_CONFLICT'});s.close();assert.throws(()=>f.open(),{code:'AUTOMATION_LEGACY_WRITE_CONFLICT'});
});
test('engine writes, policy defaults and correction pause all use the shared authority',t=>{
 const f=fixture(t),s=f.open(),e=engine(f,s);
 assert.equal(e.enabled,false);const rule=e.add({id:'new-synthetic',policy:{schemaVersion:1},dryRun:false});assert.equal(rule.dryRun,true);
 const correction=createCorrectionHandler({DecisionQuality:{recordCorrection:()=>({shouldPause:true,correctionCount:3,item:{ruleId:rule.id}})},getEngine:()=>e});correction({});
 assert.equal(s.read('rule').items.find(r=>r.id===rule.id).enabled,false);assert.deepEqual(json(f.configPath).automation.rules,[]);
 e.enabled=true;e.save();s.close();const restarted=engine(f,f.open());assert.equal(restarted.enabled,true);assert.equal(restarted.rules.find(r=>r.id===rule.id).enabled,false);
});
test('failed rule persistence restores the last committed view and prevents rule matching',async t=>{
 const f=fixture(t,{enabled:true});let fail=false;const s=f.open({checkpoint:p=>{if(fail&&p==='before-commit')throw Error('synthetic')}}),e=engine(f,s);
 fail=true;assert.throws(()=>e.update(f.rule.id,{action:'should not publish',dryRun:false}));assert.equal(e.rules[0].action,f.rule.action);assert.equal(e.storageFault,true);await e.handleMatches([f.rule.id],'synthetic context');
});
function careService(f,store){
 const user={id:'synthetic-admin',memberId:'synthetic-admin',role:'admin'};
 const care=createHouseholdCare({dataDir:f.dir,definitionStore:store,getUsers:()=>[user],snapshot:()=>({spaces:{'demo-space':{id:'demo-space'}},devices:{'light.synthetic':{entityId:'light.synthetic',domain:'light',name:'演示主灯',spaceId:'demo-space',available:true,state:{value:'off',updatedAt:Date.now()},attributes:{supported_color_modes:['brightness']}}}}),resolveSpace:d=>d.spaceId,getEntity:async()=>{throw Error('unexpected HA call')},executeServiceSafe:async()=>{throw Error('unexpected HA call')},biometrics:{status:()=>({face:false,voice:false}),count:()=>0}});
 return {care,user};
}
test('lighting migration preserves scope, restart pause, reservation and explicit reauthorization',t=>{
 const f=fixture(t),s=f.open(),{care,user}=careService(f,s);t.after(()=>care.stop());
 const plan=care.list(user).plans[0];assert.equal(plan.paused,true);assert.deepEqual(plan.allowedMemberIds,f.plan.allowedMemberIds);assert.equal(care.reserved(f.plan.entityId),true);
 assert.throws(()=>care.configure(user,{...f.plan,authorize:false}),/授权/);
 care.pause(user,f.plan.id);assert.equal(s.read('lighting').items[0].mode,'observe');assert.equal(care.reserved(f.plan.entityId),true);assert.deepEqual(json(f.carePath).plans,[]);
 care.archive(user,f.plan.id);assert.equal(s.read('lighting').items[0].archived,true);assert.equal(care.reserved(f.plan.entityId),false);
 assert.deepEqual(json(f.carePath).profiles,f.care.profiles);assert.deepEqual(json(f.carePath).sessions,f.care.sessions);
});
test('current factories cannot accidentally reopen migrated legacy definitions without the store',t=>{
 const f=fixture(t),s=f.open();
 assert.throws(()=>createAutomationEngine({config:json(f.configPath)}).load(),/统一存储/);
 assert.throws(()=>createHouseholdCare({dataDir:f.dir}),/统一存储/);assert.equal(s.summary().phase,'active');
});
test('rollback exports latest edits, preserves ancillary data, and is idempotent',t=>{
 const f=fixture(t),s=f.open();let r=s.read('rule');s.replace('rule',{items:[{...f.rule,dryRun:true}],settings:{...r.settings,enabled:true}},r.version);
 r=s.read('lighting');s.replace('lighting',{items:[{...f.plan,mode:'observe',version:4}]},r.version);
 const c=json(f.configPath);c.homeAssistant.token='synthetic-new-private-setting';fs.writeFileSync(f.configPath,JSON.stringify(c));
 const a=json(f.carePath);a.sessions.push({id:'synthetic-new-session'});fs.writeFileSync(f.carePath,JSON.stringify(a));
 const revision=s.summary().revision;
 assert.throws(()=>s.rollback(revision-1),{code:'AUTOMATION_VERSION_CONFLICT'});
 assert.equal(s.rollback(revision).phase,'rolled-back');assert.equal(json(f.configPath).automation.rules[0].dryRun,true);assert.equal(json(f.configPath).automation.enabled,true);
 assert.equal(json(f.carePath).plans[0].mode,'observe');assert.equal(json(f.carePath).sessions.length,2);assert.equal(json(f.configPath).homeAssistant.token,c.homeAssistant.token);
 assert.equal(json(f.carePath).definitionStorage,undefined);
 const edited=json(f.configPath);edited.automation.rules[0].name='synthetic edit on old version';fs.writeFileSync(f.configPath,JSON.stringify(edited));
 s.rollback(revision);assert.equal(json(f.configPath).automation.rules[0].name,edited.automation.rules[0].name);
 s.close();assert.throws(()=>f.open(),{code:'AUTOMATION_ROLLBACK_REQUIRES_OLD_VERSION'});
 const offline=f.open({migrate:false});offline.remigrate(revision);assert.equal(offline.read('rule').items[0].name,edited.automation.rules[0].name);
});
for(const point of ['rollback-started','rollback-config-disabled','rollback-care-written','rollback-finalizing','rollback-care-finalized','rollback-config-finalized'])test('rollback resumes after interruption at '+point,t=>{
 const f=fixture(t,{enabled:true});let fail=false;const s=f.open({checkpoint:p=>{if(fail&&p===point){fail=false;throw Error('synthetic interruption')}}});
 const revision=s.summary().revision;fail=true;assert.throws(()=>s.rollback(revision));
 if(point!=='rollback-config-finalized')assert.equal(json(f.configPath).automation.enabled,false);
 s.close();assert.throws(()=>f.open(),{code:'AUTOMATION_ROLLBACK_REQUIRES_OLD_VERSION'});
 const offline=f.open({migrate:false});assert.equal(offline.rollback(revision).phase,'rolled-back');assert.deepEqual(json(f.configPath).automation,f.config.automation);assert.deepEqual(json(f.carePath),f.care);
});
test('startup wrapper updates only the in-memory fenced compatibility config',t=>{
 const f=fixture(t),config=copy(f.config),s=openAutomationDefinitionStore({dataDir:f.dir,configPath:f.configPath,config});f.stores.push(s);
 assert.deepEqual(config.automation.rules,[]);assert.deepEqual(config.homeAssistant,f.config.homeAssistant);assert.equal(s.read('rule').items[0].enabled,true);
});
test('a revoked or replaced rule cannot dispatch after an asynchronous lookup',async t=>{
 const f=fixture(t,{enabled:true}),s=f.open(),e=engine(f,s),old=e.rules[0];
 e.update(old.id,{enabled:false});await assert.rejects(e.dispatchRuleAction(old,{},{}),/变更或暂停/);
});
test('semantically identical source formatting does not conflict, permission drift does',t=>{
 const f=fixture(t),s=f.open();s.assertHealthy();const c=json(f.configPath);c.automation=Object.fromEntries(Object.entries(c.automation).reverse());fs.writeFileSync(f.configPath,JSON.stringify(c,null,2));s.assertHealthy();
 c.automation.enabled=true;fs.writeFileSync(f.configPath,JSON.stringify(c));assert.throws(()=>s.assertHealthy(),{code:'AUTOMATION_LEGACY_WRITE_CONFLICT'});
});
test('interrupted import can be explicitly rolled back without starting any engine',t=>{
 const f=fixture(t);assert.throws(()=>f.open({checkpoint:p=>{if(p==='import-committed')throw Error('synthetic')}}));
 const s=f.open({migrate:false});assert.equal(s.rollback(1).phase,'rolled-back');assert.deepEqual(json(f.configPath).automation,f.config.automation);assert.deepEqual(json(f.carePath),f.care);
});
test('a canonical revision change rejects an old executor cache without widening authority',async t=>{
 const f=fixture(t,{enabled:true}),s=f.open(),e=engine(f,s),old=e.rules[0],r=s.read('rule');
 s.replace('rule',{items:[{...old,enabled:false}],settings:r.settings},r.version);
 await assert.rejects(e.dispatchRuleAction(old,{},{}),/定义已更新/);
});
test('an already-created legacy writer cannot refill fenced files after migration',t=>{
 const f=fixture(t,{enabled:true});
 const legacy=createAutomationEngine({config:copy(f.config),CONFIG_PATH:f.configPath,ACTIVITY_HISTORY_PATH:path.join(f.dir,'activity-history.json')});legacy.load();
 const s=f.open();assert.throws(()=>legacy.update(f.rule.id,{name:'must not overwrite'}),/统一存储/);assert.equal(legacy.storageFault,true);assert.equal(legacy.enabled,false);assert.equal(s.read('rule').items[0].name,f.rule.name);s.assertHealthy();
});
test('a stale legacy lighting writer cannot repopulate the compatibility file',t=>{
 const f=fixture(t);const {care,user}=careService(f,undefined);t.after(()=>care.stop());const s=f.open();
 assert.throws(()=>care.pause(user,f.plan.id),/统一存储/);assert.equal(s.read('lighting').items[0].mode,'execute');assert.deepEqual(json(f.carePath).plans,[]);s.assertHealthy();
});


test('P2 rollback exports referenced results and preserves common pause as reduced legacy permissions', t => {
 const f=fixture(t),s=f.open(),j=s.executionStore();
 const run=j.begin({episode:'synthetic-session',kind:'lighting',definitionId:f.plan.id,mode:'auto',memberId:'demo-admin'}).run;
 j.finish(run.id,'succeeded',{result:{outcome:'verified',verified:true,brightness:40}});
 const care=json(f.carePath);care.sessions=[{id:'synthetic-session',runId:run.id,claimedAt:1}];fs.writeFileSync(f.carePath,JSON.stringify(care));
 j.setPaused(true,j.control().revision);
 s.rollback(s.summary().revision);
 const exported=json(f.carePath);assert.equal(exported.sessions[0].verified,true);assert.equal(exported.sessions[0].runId,undefined);
 assert.equal(exported.plans[0].mode,'observe');assert.equal(json(f.configPath).automation.enabled,false);
});

test('P3 rollback projects the latest immutable feedback without erasing its audit history',t=>{
 const f=fixture(t),s=f.open(),j=s.executionStore(),at=Date.now();
 const run=j.begin({episode:'synthetic-feedback-rollback',kind:'lighting',definitionId:f.plan.id,memberId:'synthetic-admin',mode:'suggest',
 context:{spaceId:'demo-space',entityId:'light.synthetic',memoryId:'synthetic-memory',occupancySince:at-20000,planVersion:3}}).run;
 j.finish(run.id,'suggested',{result:{outcome:'observed-proposal',observedProposal:true,verified:false,brightness:40}});
 j.recordFeedback(run.id,'synthetic-admin',{verdict:'adjust',value:55,basis:'observation'});
 j.recordFeedback(run.id,'synthetic-admin',{verdict:'adjust',value:65,basis:'observation'});
 const care=json(f.carePath);care.sessions=[{id:'synthetic-feedback-session',runId:run.id,memberId:'synthetic-admin'}];fs.writeFileSync(f.carePath,JSON.stringify(care));
 s.rollback(s.summary().revision);
 const exported=json(f.carePath).sessions[0];assert.equal(exported.feedback.value,65);assert.equal(exported.runId,undefined);
 s.close();const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(f.dir,'automation-store.sqlite'));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM automation_feedback').get().n,2);db.close();
});
