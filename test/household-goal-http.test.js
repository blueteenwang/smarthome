const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createHouseholdKnowledgeStore}=require('../lib/household-knowledge-store');
const {Accounts}=require('../lib/accounts');
const {createAdminRecheck}=require('../lib/admin-recheck');
const {createHttpServer}=require('../lib/http/server');
const {createRouter}=require('../lib/http/router');
const {handleHome3dHouseholdGoals}=require('../lib/routes/home3d-household-goals');
const {createHouseholdGoalPlanner}=require('../lib/services/household-goal-planner');
const {createAutomationDefinitionStore}=require('../lib/automation-definition-store');
const {createAutomationDefinitionService}=require('../lib/automation-definition-service');
const {createAutomationRuntime}=require('../lib/lifecycle/automation-runtime');
const {createAutomationEngine}=require('../lib/services/automation-engine');
function fixture(t,{duration=0,failAt=0}={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-goal-')),file=path.join(dir,'config.json'),config={automation:{enabled:true,rules:[]}};
  fs.writeFileSync(file,JSON.stringify(config));
  const definitionStore=createAutomationDefinitionStore({dataDir:dir,configPath:file});definitionStore.open();
  const definitions=createAutomationDefinitionService({store:definitionStore.aggregateStore(),validateScope:()=>true,validateAuthority:()=>true});
  const user={id:'synthetic-user',memberId:'synthetic-member',role:'admin'},at=Date.now();
  const catalog={devices:['light.synthetic','fan.synthetic'].map(entity_id=>({entity_id,state:'off',attributes:{friendly_name:'Synthetic '+entity_id}}))};
  const packet={schemaVersion:1,mode:'observe',executable:false,scope:{roomId:'synthetic-room',spaceId:'synthetic-registry'},identity:{canonicalSpaceId:'synthetic-space'},contextId:'synthetic-context',generatedAt:at,expiresAt:at+60000,system:{connection:'online'},facts:{occupancy:{value:'occupied',confidence:1,observedAt:at},environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:at},{metric:'temperature',value:30,unit:'°C',certainty:'observed',observedAt:at}],devices:catalog.devices.map(d=>({entityId:d.entity_id,domain:d.entity_id.split('.')[0],state:'off',certainty:'observed',observedAt:at}))}};
  const defs=catalog.devices.map((d,i)=>definitions.create(user,{requestId:'synthetic-create-'+i,mode:'auto',authorization:{confirmed:true},draft:{name:'Synthetic goal '+i,scope:{spaceIds:['synthetic-space'],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',durationSec:duration,confidenceThreshold:.8,conditions:[{kind:'occupancy',space:'synthetic-space',operator:'eq',value:'occupied'},{kind:'environment',space:'synthetic-space',metric:i===0?'illuminance':'temperature',operator:i===0?'lt':'gt',value:i===0?80:28}]}},actions:[{entityId:d.entity_id,domain:d.entity_id.split('.')[0],service:'turn_on',params:{}}],constraints:{cooldownSec:1,reserved:false}}}));
  const db=new DatabaseSync(path.join(dir,'knowledge.sqlite'));db.exec('CREATE TABLE household_events(id TEXT PRIMARY KEY,occurred_at INTEGER,type TEXT,correlation_id TEXT,body TEXT)');
  const event={id:'synthetic-event',spaceId:'synthetic-space',sourceScope:'synthetic-source',type:'space.occupancy.observed',occurredAt:at,payload:{active:true}};
  db.prepare('INSERT INTO household_events VALUES(?,?,?,?,?)').run(event.id,at,event.type,null,JSON.stringify(event));
  const knowledge=createHouseholdKnowledgeStore({db}),runtime=createAutomationRuntime({journal:definitionStore.executionStore()});runtime.start();
  let sends=0,source='synthetic-source',policyMatch=true,onSend=()=>{};
  const engine=createAutomationEngine({definitionStore,definitionService:definitions,runtime,config,CONFIG_PATH:file,ACTIVITY_HISTORY_PATH:path.join(dir,'activity.json'),HomeState:{snapshot:()=>({spaces:{'synthetic-space':{id:'synthetic-space',occupancy:{value:policyMatch?'occupied':'vacant',confidence:1,updatedAt:Date.now()},environment:{illuminance:{value:20,confidence:1,updatedAt:Date.now()},temperature:{value:30,confidence:1,updatedAt:Date.now()}}}}}),emit:e=>e},currentAutomationEvidence:()=>({}),executeServiceSafe:async(action,entity)=>{action.automationGuard();action.evidenceGuard();sends++;onSend(sends);if(sends===failAt)throw Error('Synthetic uncertain transport');return[{ok:true,verified:true}];}});engine.load();
  const dependencies={store:knowledge,getHousehold:()=>({haSourceScope:source}),definitions,runtime,AutomationEngine:engine};
  const planner=createHouseholdGoalPlanner(dependencies),readEvidence=async()=>({packet:structuredClone(packet),catalog:structuredClone(catalog),assertCurrent(){},assertBoundary(){}});
  const preview=()=>planner.preview({goal:'我要阅读',packet,catalog,user});
  t.after(()=>{engine.stop();runtime.stop();definitionStore.close();db.close();fs.rmSync(dir,{recursive:true,force:true});});
  return{planner,packet,catalog,user,definitions,defs,runtime,knowledge,preview,readEvidence,dependencies,sends:()=>sends,policy:state=>policyMatch=state,source:value=>source=value,onSend:fn=>onSend=fn};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function httpFixture(t,options={}) {
  const f=fixture(t,options),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-goal-http-'));
  const accounts=new Accounts(path.join(dir,'accounts.json'));
  const admin=await accounts.add({username:'synthetic_goal_admin',password:'synthetic-password',role:'admin'});
  const other=await accounts.add({username:'synthetic_goal_other',password:'synthetic-password',role:'admin'});
  await accounts.add({username:'synthetic_goal_member',password:'synthetic-password',role:'member'});
  Object.assign(f.user,{id:admin.id,memberId:admin.memberId,role:'admin'});
  const security={localOnly:true,accessToken:'',allowedOrigins:[]},authorize=createAdminRecheck({accounts,security});
  const layout={revision:1,rooms:[{id:'synthetic-room',spaceId:'synthetic-registry'},{id:'synthetic-other-room',spaceId:'synthetic-other-registry'}]};
  let gate=null;
  const body=async(req,max)=>{const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>max)throw Object.assign(Error('Synthetic body too large'),{status:413});chunks.push(chunk);}return Buffer.concat(chunks);};
  const send=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
  const route={name:'synthetic goal HTTP integration',matches:(_req,p)=>['/api/home3d/goals','/api/home3d/goals/handoff','/api/home3d/goals/reconcile'].includes(p),async handle(req,res,url){
    const principal=structuredClone(req.account),assertAuthorized=()=>{if(!authorize(req,principal))throw Object.assign(Error('Synthetic admin session revoked'),{status:403});};
    await handleHome3dHouseholdGoals({req,res,url,GoalPlanner:f.planner,store:{get:()=>structuredClone(layout)},resolveSpace:id=>({id,name:id==='synthetic-registry'?'synthetic-space':'synthetic-other-space',sourceArea:{available:true}}),assertAuthorized,body,send,
      readEvidence:async({roomId,assertAuthorized:check})=>{check();if(gate){gate.entered.resolve();await gate.release.promise;}check();const result=await f.readEvidence();result.packet.scope.roomId=roomId;return result;}});
  }};
  const server=createHttpServer({root:path.resolve(__dirname,'..'),version:'synthetic',accounts,security,dispatchRoutes:createRouter([route])});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  async function login(username='synthetic_goal_admin'){const token=await accounts.login(username,'synthetic-password','synthetic-local');return {token,cookie:'homesense_session='+token};}
  const session=await login();
  async function post(suffix,input,cookie=session.cookie){const response=await fetch(base+'/api/home3d/goals'+suffix,{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(input)});return {status:response.status,body:await response.json()};}
  return {...f,accounts,admin,other,session,post,login,setGate:value=>gate=value};
}
test('real HTTP JSON preview and multi-step handoff use original runtime, and duplicate receipt never dispatches again',async t=>{
  const f=await httpFixture(t),request={roomId:'synthetic-room',goal:'我想在这里阅读',requestId:'synthetic-http-preview'};
  const preview=await f.post('',request);assert.equal(preview.status,200);assert.equal(preview.body.handoff.status,'eligible');assert.equal(preview.body.steps.length,2);assert.equal(preview.body.executable,false);assert.equal(f.sends(),0);
  const repeatedPreview=await f.post('',request);assert.equal(repeatedPreview.body.taskId,preview.body.taskId);assert.equal(repeatedPreview.body.handoff.receiptId,preview.body.handoff.receiptId);
  const submit={receiptId:preview.body.handoff.receiptId,requestId:'synthetic-http-handoff'},result=await f.post('/handoff',submit);
  assert.equal(result.status,200);assert.equal(result.body.status,'verified');assert.equal(result.body.steps.length,2);assert.equal(result.body.goalVerified,false);assert.equal(f.sends(),2);assert.equal(f.runtime.records().list().filter(r=>r.status==='succeeded').length,2);
  const duplicate=await f.post('/handoff',submit);assert.equal(duplicate.status,200);assert.deepEqual(duplicate.body,result.body);assert.equal(f.sends(),2);
});
test('real HTTP reconciliation is read-only by default and isolates actor and canonical space',async t=>{
  const f=await httpFixture(t,{failAt:1}),preview=await f.post('',{roomId:'synthetic-room',goal:'阅读',requestId:'synthetic-http-uncertain-preview'});
  const handoff=await f.post('/handoff',{receiptId:preview.body.handoff.receiptId,requestId:'synthetic-http-uncertain-submit'});assert.equal(handoff.body.status,'uncertain');assert.equal(f.sends(),1);
  const request={roomId:'synthetic-room',taskId:preview.body.taskId,requestId:'synthetic-http-review'},review=await f.post('/reconcile',request);
  assert.equal(review.status,200);assert.equal(review.body.status,'waiting');assert.equal(review.body.deviceAction,false);assert.equal(f.sends(),1);
  const wrongSpace=await f.post('/reconcile',{...request,roomId:'synthetic-other-room'});assert.equal(wrongSpace.status,404);
  const other=await f.login('synthetic_goal_other'),wrongActor=await f.post('/reconcile',request,other.cookie);assert.equal(wrongActor.status,403);
  const before=f.runtime.records().targets(),closed=await f.post('/reconcile',{...request,acknowledge:true});assert.equal(closed.status,200);assert.equal(closed.body.status,'cancelled');assert.equal(closed.body.deviceAction,false);assert.deepEqual(f.runtime.records().targets(),before);assert.equal(f.sends(),1);
});
test('real HTTP authentication and admin revocation during evidence read prevent goal admission',async t=>{
  const f=await httpFixture(t),request={roomId:'synthetic-room',goal:'阅读',requestId:'synthetic-http-auth-preview'};
  assert.equal((await f.post('',request,'')).status,401);
  const member=await f.login('synthetic_goal_member');assert.equal((await f.post('',request,member.cookie)).status,403);
  const gate={entered:deferred(),release:deferred()};f.setGate(gate);
  const pending=f.post('',request);await gate.entered.promise;f.accounts.disable(f.admin.id,true,f.other.id);gate.release.resolve();
  const revoked=await pending;assert.equal(revoked.status,403);assert.equal(f.sends(),0);
  assert.equal(f.knowledge.listTasks({sourceKey:'synthetic-source',spaceIds:['synthetic-space'],limit:500}).length,0);
});
test('actual goal HTTP transport rejects action injection and unavailable room scopes',async t=>{
  const f=await httpFixture(t),request={roomId:'synthetic-room',goal:'阅读',requestId:'synthetic-http-validation'};
  assert.equal((await f.post('',{...request,action:{entityId:'light.unapproved'}})).status,400);
  assert.equal((await f.post('',{...request,roomId:'synthetic-missing'})).status,409);
  assert.equal((await f.post('/handoff',{receiptId:'not-a-receipt',requestId:'synthetic-http-stale'})).status,409);assert.equal(f.sends(),0);
});
