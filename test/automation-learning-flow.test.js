const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createAutomationLearningIntegration}=require('../lib/lifecycle/automation-learning');
const {createHouseholdKnowledgeStore}=require('../lib/household-knowledge-store');
function fixture() {
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE household_events(id TEXT PRIMARY KEY,occurred_at INTEGER,type TEXT,body TEXT)');
 const store=createHouseholdKnowledgeStore({db});
 const user={id:'synthetic-flow-account',role:'admin',memberId:'synthetic-flow-member'};
 let at=Date.UTC(2026,11,8,10),physical='off',lux=20,sequence=0,source='synthetic-flow-source',allowed=true;
 const emitted=[],definitions=[];
 const dependencies={ledger:{db,knowledge:store},now:()=>at,getLayout:()=>({revision:1}),sourceReady:()=>true,
  snapshot:()=>({haSourceScope:source,spaces:{'synthetic-flow-room':{occupancy:{value:'occupied',confidence:.9,updatedAt:at},environment:{illuminance:{value:lux,unit:'lx',confidence:1,updatedAt:at}}}}}),
  options:()=>({spaces:[{id:'synthetic-flow-room'}],devices:[{entityId:'light.synthetic_flow',spaceId:'synthetic-flow-room',available:true}]}),
  validateScope:()=>true,definitions:{list:()=>definitions,create:(_user,input)=>{const definition={id:'synthetic-flow-definition',...input.draft,mode:input.mode};definitions.push(definition);return definition;}},
  haRequest:async()=>({entity_id:'light.synthetic_flow',state:physical}),accounts:{session:()=>allowed?user:null},authorizeAdmin:()=>allowed,
  emit:input=>{const event={...input,id:'synthetic-flow-event-'+(++sequence),sourceScope:source,modelRevision:1};emitted.push(event);db.prepare('INSERT INTO household_events VALUES(?,?,?,?)').run(event.id,event.occurredAt||at,event.type,JSON.stringify(event));return event;},
 };
 return {db,user,dependencies,emitted,definitions,time:value=>at=value,physical:value=>physical=value,lux:value=>lux=value,allow:value=>allowed=value,source:value=>source=value};
}
test('trusted panel choices automatically generate a persistent nonexecuting suggestion through real SQLite events',async t=>{
 const f=fixture();t.after(()=>f.db.close());let flow=createAutomationLearningIntegration(f.dependencies);
 const req={account:f.user},input={entity_id:'light.synthetic_flow'};
 const actor=require('../lib/automation-learning').hash([f.user.id,f.user.memberId]);
 for(let i=0;i<110;i++)f.db.prepare('INSERT INTO automation_learning_candidates VALUES(?,?,?,1,?,?)').run('synthetic-old-layout-'+i,'synthetic-flow-source',actor,'suggested',JSON.stringify({scopeHash:'synthetic-old-layout-scope'}));
 for(const at of [Date.UTC(2026,11,8,10),Date.UTC(2026,11,8,12),Date.UTC(2026,11,9,10)]){
  f.time(at);f.physical('off');f.lux(20);
  const finish=await flow.beginManualLearning(req,'light/turn_on',input);assert.equal(typeof finish,'function');
  flow.recordManualControl(req,'light/turn_on',input);f.physical('on');f.lux(150);await finish();
 }
 const rows=flow.service.list(f.user);assert.equal(rows.length,1);assert.equal(rows[0].count,3);assert.equal(rows[0].status,'suggested');assert.equal(f.definitions.length,0);
 assert.equal(f.emitted.filter(row=>row.type==='command.requested').length,3);
 assert.equal(f.emitted.filter(row=>row.type==='automation.learning.sample').length,3);
 flow=createAutomationLearningIntegration(f.dependencies);assert.equal(flow.service.list(f.user)[0].id,rows[0].id);assert.equal(f.definitions.length,0);
});
test('revoked sessions or changed source after capture never contribute a trusted manual sample',async t=>{
 const f=fixture();t.after(()=>f.db.close());const flow=createAutomationLearningIntegration(f.dependencies),req={account:f.user};
 let finish=await flow.beginManualLearning(req,'light/turn_on',{entity_id:'light.synthetic_flow'});f.allow(false);f.physical('on');assert.equal(await finish(),false);
 f.allow(true);f.physical('off');finish=await flow.beginManualLearning(req,'light/turn_on',{entity_id:'light.synthetic_flow'});f.source('synthetic-other-source');f.physical('on');assert.equal(await finish(),false);
 assert.equal(f.emitted.length,0);assert.equal(f.definitions.length,0);
});
test('model integration reads trusted episodes, retains knowledge corrections and never grants while learning',async t=>{
 const f=fixture();t.after(()=>f.db.close());const requests=[];
 f.dependencies.readModelSettings=()=>({baseUrl:'https://model.invalid',model:'synthetic-model'});
 f.dependencies.requestModel=async({input})=>{
  requests.push(structuredClone(input));const rows=input.samples.slice(0,3);
  return {output:{proposals:[{room:rows[0].room,device:rows[0].device,action:'turn_on',samples:rows.map(row=>row.sample),luxThreshold:180,durationSec:5,cooldownSec:400,hypothesis:'occupied_dark'}]}};
 };
 const flow=createAutomationLearningIntegration(f.dependencies),req={account:f.user};
 for(const at of [Date.UTC(2026,11,8,10),Date.UTC(2026,11,8,12),Date.UTC(2026,11,9,10)]){
  f.time(at);f.physical('off');f.lux(120);
  const finish=await flow.beginManualLearning(req,'light/turn_on',{entity_id:'light.synthetic_flow'});
  assert.equal(typeof finish,'function');f.physical('on');f.lux(240);await finish();
 }
 assert.equal(flow.service.list(f.user).length,0);assert.equal(requests.length,0);
 const analyze=()=>flow.service.analyze(f.user,()=>{},{provider:'model',consent:true,requestId:require('node:crypto').randomUUID()});
 const result=await analyze();assert.equal(result.model.status,'completed');assert.equal(result.candidates[0].source,'model');
 let [conclusion]=await flow.knowledge.getKnowledge({user:f.user});assert.ok(conclusion);assert.equal(conclusion.claim.illuminanceBelow,180);assert.equal(conclusion.status,'hypothesis');
 assert.equal(f.definitions.length,0);
 await flow.knowledge.correct({user:f.user,id:conclusion.id,expectedRevision:conclusion.revision,verdict:'confirmed',requestId:'synthetic-model-confirm'});
 f.time(Date.UTC(2026,11,9,10)+61000);await analyze();assert.equal(requests[1].memory[0].status,'confirmed');
 [conclusion]=await flow.knowledge.getKnowledge({user:f.user});
 await flow.knowledge.correct({user:f.user,id:conclusion.id,expectedRevision:conclusion.revision,verdict:'retracted',requestId:'synthetic-model-retract'});
 f.time(Date.UTC(2026,11,9,10)+122000);const rejected=await analyze();assert.equal(rejected.model.status,'failed');assert.equal(requests[2].memory[0].status,'retracted');
 assert.doesNotMatch(JSON.stringify(requests),/synthetic-flow-room|light\.synthetic_flow|synthetic-flow-source/);
 assert.equal(f.definitions.length,0);
});
test('standing background approval learns automatically from new panel evidence and survives restart without duplicate inference or grants',async t=>{
 const f=fixture();let flow,calls=0;
 f.dependencies.getAccounts=()=>[f.user];
 f.dependencies.readPricing=()=>({'synthetic-model':{in:.001,out:.002}});
 f.dependencies.readModelSettings=()=>({baseUrl:'https://model.invalid',model:'synthetic-model'});
 f.dependencies.requestModel=async({input})=>{
  calls++;const rows=input.samples.slice(0,3);
  return {output:{proposals:[{room:rows[0].room,device:rows[0].device,action:'turn_on',samples:rows.map(row=>row.sample),luxThreshold:180,durationSec:0,cooldownSec:300,hypothesis:'occupied_dark'}]}};
 };
 flow=createAutomationLearningIntegration(f.dependencies);t.after(async()=>{await flow.background.stop();f.db.close();});
 flow.background.start();await flow.background.tick();assert.equal(calls,0);
 flow.background.configure(f.user,{enabled:true,expectedRevision:0,consent:true},()=>{});await flow.background.tick();assert.equal(calls,0);
 for(const at of [Date.UTC(2026,11,8,10),Date.UTC(2026,11,8,12),Date.UTC(2026,11,9,10)]){
  f.time(at);f.physical('off');f.lux(120);
  const finish=await flow.beginManualLearning({account:f.user},'light/turn_on',{entity_id:'light.synthetic_flow'});
  f.physical('on');f.lux(240);await finish();await flow.background.tick();
 }
 assert.equal(calls,1);assert.ok(flow.service.list(f.user).some(row=>row.source==='model'));assert.equal(f.definitions.length,0);
 assert.equal(flow.background.status(f.user).budget.attempts,1);
 await flow.background.stop();f.time(Date.UTC(2026,11,9,18));
 flow=createAutomationLearningIntegration(f.dependencies);flow.background.start();await flow.background.tick();
 assert.equal(flow.background.status(f.user).enabled,true);assert.equal(calls,1);assert.equal(f.definitions.length,0);
});
