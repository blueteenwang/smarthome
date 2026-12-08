const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createAutomationDefinitionStore}=require('../lib/automation-definition-store');
const {createAutomationDefinitionService}=require('../lib/automation-definition-service');
const {createAutomationRuntime}=require('../lib/lifecycle/automation-runtime');
const {createAutomationEngine}=require('../lib/services/automation-engine');
const {HomeStateEngine}=require('../lib/home-state');
const {RuntimeLedger}=require('../lib/runtime-ledger');
const {createAutomationRoutes}=require('../lib/routes/automation');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-cause-history-')),config={automation:{rules:[],enabled:true}},configPath=path.join(dir,'config.json');fs.writeFileSync(configPath,JSON.stringify(config));
 let store=createAutomationDefinitionStore({dataDir:dir,configPath});store.open();const service=createAutomationDefinitionService({store:store.aggregateStore(),validateScope:()=>true,validateAuthority:()=>true});
 const user={id:'synthetic-owner',role:'admin',memberId:'synthetic-owner'},definition=service.create(user,{requestId:'synthetic-create',mode:'suggest',draft:{name:'示例空间照明建议',scope:{spaceIds:['room'],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',durationSec:0,confidenceThreshold:.8,conditions:[{kind:'occupancy',space:'room',operator:'eq',value:'occupied'}]}},actions:[{entityId:'light.synthetic',domain:'light',service:'turn_on',params:{brightness_pct:45}}]}});
 const ledger=new RuntimeLedger(path.join(dir,'events.sqlite'));
 const home=new HomeStateEngine({ledger,persist:false});let timer;const errors=[];let runtime=createAutomationRuntime({journal:store.executionStore(),setTimer:fn=>(timer=fn,1),clearTimer(){},onError:error=>errors.push(error)});runtime.start();
 const engine=createAutomationEngine({definitionStore:store,definitionService:service,runtime,config,CONFIG_PATH:configPath,ACTIVITY_HISTORY_PATH:path.join(dir,'activity.json'),HomeState:home,currentAutomationEvidence:()=>({revision:home.snapshot().revision,spaces:['room'],people:[],activities:[]}),executeServiceSafe:()=>{throw Error('observation history must not execute devices')},haRequest:()=>{throw Error('observation history must not read HA')},naturalizeReply:()=>{throw Error('observation history must not call a model')}});engine.load();
 function routes(){return createAutomationRoutes({AutomationEngine:engine,HomeState:home,AutomationRuntime:runtime});}
 async function get(pathname,query={}){let status,body;const route=routes().find(r=>r.matches({method:'GET'},pathname));assert.ok(route);await route.handle({method:'GET',account:user},{writeHead:s=>status=s,end:text=>body=JSON.parse(text)},{pathname,query});return{status,body};}
 t.after(()=>{engine.stop();runtime.stop();store.close();ledger.close();fs.rmSync(dir,{recursive:true,force:true})});
 return{home,ledger,definition,errors,get,get runtime(){return runtime},async change(){const event=home.emit({id:'synthetic-original-presence',type:'space.occupancy.observed',spaceId:'room',observationKind:'change',source:{adapter:'ha',sourceId:'binary_sensor.synthetic'},occurredAt:Date.now(),confidence:.95,payload:{active:true,signalKind:'presence',ttlMs:90000}});engine.handleStateEvent(event);assert.equal(typeof timer,'function');timer();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(errors,[]);return event;},reopenRecords(){engine.stop();runtime.stop();store.close();store=createAutomationDefinitionStore({dataDir:dir,configPath});store.open();runtime=createAutomationRuntime({journal:store.executionStore()});}};
}
test('real structured-event runtime keeps original cause in admin runs API and preserves existing timeline explanation steps',async t=>{
 const f=fixture(t),origin=await f.change(),runs=await f.get('/api/automation/runs',{limit:'10'});assert.equal(runs.status,200);assert.equal(runs.body.runs.length,1);const run=runs.body.runs[0];assert.equal(run.context.homeEventId,origin.id);assert.equal(run.status,'suggested');
 const result=await f.get('/api/automation/timeline',{limit:'10'});assert.equal(result.status,200);const row=result.body.timeline.find(x=>x.runId===run.id);assert.ok(row);assert.equal(row.status,'skipped');assert.ok(row.steps.some(s=>s.type==='rule.matched'&&s.label==='条件匹配'));assert.ok(row.steps.some(s=>s.type==='rule.observed'));assert.ok(row.steps.some(s=>s.type==='automation.result'));assert.equal(row.evidence.revision>0,true);
 const matched=f.home.events.find(e=>e.type==='rule.matched'),triggered=f.home.events.find(e=>e.type==='rule.triggered');assert.notEqual(matched.id,origin.id);assert.equal(matched.causationId,origin.id);assert.equal(triggered.causationId,matched.id);assert.ok(row.steps.find(s=>s.type==='rule.matched').detail.length>0,'existing condition detail remains usable by the existing renderer');
});
test('canonical cause survives a new SQLite connection and event retention without inventing the deleted original event',async t=>{
 const f=fixture(t),origin=await f.change();await f.get('/api/automation/timeline',{limit:'10'});const run=f.runtime.records().list()[0];f.ledger.prune(Date.now()+31*86400000);assert.equal(f.ledger.recentEvents({limit:500}).some(e=>e.id===origin.id),false);f.reopenRecords();
 const response=await f.get('/api/automation/runs',{limit:'10'});assert.equal(response.status,200);const restored=response.body.runs.find(r=>r.id===run.id);assert.equal(restored.context.homeEventId,origin.id);
 const timeline=await f.get('/api/automation/timeline',{limit:'10'}),row=timeline.body.timeline.find(x=>x.runId===run.id);assert.ok(row);assert.equal(row.steps.some(s=>s.type==='rule.matched'),false,'deleted original/explanatory events are not reconstructed from an ID');assert.ok(row.steps.some(s=>s.type==='automation.result'));assert.equal(row.status,'skipped');
});
