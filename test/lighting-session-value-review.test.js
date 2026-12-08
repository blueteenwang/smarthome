const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createAutomationDefinitionStore}=require('../lib/automation-definition-store');
const {createAutomationDefinitionService}=require('../lib/automation-definition-service');
const {createAutomationScope}=require('../lib/services/automation-scope');
const {createAutomationDispatchAuthority}=require('../lib/automation-dispatch-authority');
const {createAutomationRuntime}=require('../lib/lifecycle/automation-runtime');
const {createHouseholdCare}=require('../lib/services/household-care');
function fixture(t,{outcome='verified',gate}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-value-independent-')),configPath=path.join(dir,'config.json');fs.writeFileSync(configPath,JSON.stringify({automation:{enabled:false,rules:[]}}));
 const at=new Date(2026,0,1,20).getTime(),user={id:'synthetic-owner',memberId:'synthetic-member',role:'admin'},users=[user],effects=[];
 const value=v=>({value:v,updatedAt:at,since:at-20000,confidence:.95});
 const state={revision:1,spaces:{room:{id:'room',occupancy:value('occupied'),environment:{illuminance:value(20)}}},devices:{'light.synthetic':{entityId:'light.synthetic',domain:'light',spaceId:'room',available:true,state:value('off'),attributes:{supported_color_modes:['brightness'],brightness:0}}}};
 const memory={id:'synthetic-pref',kind:'preference',status:'active',predicate:'preference.approved',scopeId:user.memberId,value:45,updatedAt:at-1000,metadata:{context:{spaceId:'room',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'}}};
 let owner,definitions,runtime,care,definition;
 function boot(){
  owner=createAutomationDefinitionStore({dataDir:dir,configPath,now:()=>at});owner.open();
  const scope=createAutomationScope({snapshot:()=>structuredClone(state),users:()=>users,resolveSpace:d=>({id:d.spaceId,provenance:'user-binding'}),spaces:()=>[{id:'room',name:'示例空间'}],strictSpaces:true});
  definitions=createAutomationDefinitionService({store:owner.aggregateStore(),validateScope:scope.validateScope,validateAuthority:scope.validateAuthority,executionSourceReady:()=>true,now:()=>at});
  runtime=createAutomationRuntime({now:()=>at,journal:owner.executionStore()});const authority=createAutomationDispatchAuthority({definitions,records:()=>runtime.records()});
  care=createHouseholdCare({dataDir:dir,definitionStore:owner,definitionService:definitions,runtime,getUsers:()=>users,snapshot:()=>structuredClone(state),resolveSpace:d=>d.spaceId,now:()=>at,isPerceptionEnabled:()=>false,readMemories:async()=>[structuredClone(memory)],getEntity:async id=>({entity_id:id,state:state.devices[id].state.value,attributes:structuredClone(state.devices[id].attributes)}),executeServiceSafe:async(action,entity)=>{
   authority(action,entity);action.evidenceGuard?.();effects.push({domain:action.domain,service:action.service,params:structuredClone(action.params)});if(gate)await gate();if(outcome==='throw')throw Error('synthetic transport ambiguity');state.devices[entity.entity_id].state.value='on';state.devices[entity.entity_id].attributes.brightness=Math.round(action.params.brightness_pct*255/100);return[{ok:true,verified:outcome==='verified'}];
  },biometrics:{status:()=>({face:false,voice:false}),count:()=>0,recognize:async()=>null}});
 }
 boot();definition=definitions.create(user,{requestId:'synthetic-create',mode:'suggest',draft:{name:'示例照明',scope:{spaceIds:['room'],memberIds:[user.memberId]},policy:{type:'lighting',config:{}},actions:[{entityId:'light.synthetic',domain:'light',service:'turn_on',params:{},parameterConstraints:{brightness:{min:20,max:80}}}],preferenceUse:{scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'},constraints:{cooldownSec:300,reserved:false}}});definition=definitions.update(user,definition.id,{requestId:'synthetic-grant',expectedRevision:definition.revision,mode:'auto',authorization:{confirmed:true}});runtime.start();care.start();care.confirm(user,'room');
 const stop=()=>{care.stop();runtime.stop();owner.close()};t.after(()=>{stop();fs.rmSync(dir,{recursive:true,force:true})});
 return{dir,user,state,memory,effects,definition,get care(){return care},get runtime(){return runtime},get owner(){return owner},reopen(){stop();boot()},stop};
}
function summary(session){const source=fs.readFileSync('household-care.js','utf8'),a=source.indexOf('  function sessionTime('),b=source.indexOf('  let openedTargetRun',a),context=vm.createContext({experienceSpaceNames:new Map([['room','示例空间']])});vm.runInContext(source.slice(a,b)+';globalThis.copy=sessionSummary;',context);return context.copy(session);}
test('actual aggregate dispatch target remains canonical after preference/HA drift and a new SQLite connection',async t=>{
 const f=fixture(t);await f.care.tick();assert.equal(f.effects.length,1);assert.equal(f.effects[0].params.brightness_pct,45);assert.equal(f.state.devices['light.synthetic'].attributes.brightness,115);
 const s=f.care.list(f.user).sessions[0],run=f.runtime.records().get(s.runId);assert.equal(run.status,'succeeded');assert.equal(run.result.brightness,45);assert.equal(s.brightness,45);assert.equal(s.verified,true);
 f.memory.value=72;f.state.devices['light.synthetic'].attributes.brightness=200;f.reopen();const reopened=f.care.session(f.user,s.runId);assert.equal(reopened.brightness,45);assert.equal(reopened.verified,true);assert.match(summary(reopened),/目标亮度45% · 已验证/);assert.equal(f.effects.length,1,'history reopen cannot dispatch');
});
test('verifying remains incomplete until the actual adapter settles, while terminal target is retained',async t=>{
 let entered,release;const inside=new Promise(r=>entered=r),pending=new Promise(r=>release=r),f=fixture(t,{gate:async()=>{entered();await pending}});const task=f.care.tick();await inside;
 try{const s=f.care.list(f.user).sessions[0],run=f.runtime.records().get(s.runId);assert.equal(run.status,'running');assert.equal(run.completedAt,undefined);assert.equal(run.result,undefined);assert.equal(s.verified,false);assert.doesNotMatch(summary(s),/ · 已验证/);}finally{release();await task;}
 const finished=f.care.list(f.user).sessions[0];assert.equal(finished.brightness,45);assert.equal(finished.verified,true);
});
test('unverified or ambiguous real executions retain target without becoming verified history',async t=>{
 for(const outcome of ['unverified','throw'])await t.test(outcome,async child=>{const f=fixture(child,{outcome});await f.care.tick();const s=f.care.list(f.user).sessions[0],run=f.runtime.records().get(s.runId);assert.equal(f.effects[0].params.brightness_pct,45);assert.equal(run.result.brightness,45);assert.equal(s.brightness,45);assert.equal(s.verified,false);assert.notEqual(run.status,'succeeded');assert.doesNotMatch(summary(s),/ · 已验证/);f.memory.value=70;f.reopen();assert.equal(f.care.session(f.user,s.runId).verified,false);assert.equal(f.care.session(f.user,s.runId).brightness,45);});
});
test('legacy canonical history without target never borrows forged reference, current preference or HA brightness',async t=>{
 const f=fixture(t),id='synthetic-legacy-no-value';f.runtime.records().begin({id,episode:id,kind:'lighting',definitionId:f.definition.id,memberId:f.user.memberId,mode:'auto',context:{spaceId:'room',entityId:'light.synthetic',memoryId:'synthetic-pref'}});f.runtime.records().finish(id,'succeeded',{result:{outcome:'verified',verified:true}});
 f.care.stop();const file=path.join(f.dir,'household-care.json'),data=JSON.parse(fs.readFileSync(file));data.sessions.push({id:'synthetic-legacy-session',runId:id,automationId:f.definition.id,planId:f.definition.id,memberId:f.user.memberId,spaceId:'room',entityId:'light.synthetic',memoryId:'synthetic-pref',mode:'execute',startedAt:1,endedAt:2,brightness:99,verified:true});fs.writeFileSync(file,JSON.stringify(data));f.memory.value=73;f.state.devices['light.synthetic'].attributes.brightness=180;f.reopen();
 const s=f.care.session(f.user,id);assert.equal(s.brightness,undefined);assert.equal(s.verified,true);assert.match(summary(s),/已验证，未记录当时亮度/);assert.doesNotMatch(summary(s),/99%|73%|180%/);assert.equal(f.effects.length,0);
});
