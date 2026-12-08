const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MemoryStore } = require('../vendor/memory-core/lib/memory-store');
const { Preferences } = require('../vendor/memory-core/lib/preferences');
const { createAutomationDefinitionStore } = require('../lib/automation-definition-store');
const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
const { createAutomationScope } = require('../lib/services/automation-scope');
const { createAutomationDispatchAuthority } = require('../lib/automation-dispatch-authority');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createHouseholdCare } = require('../lib/services/household-care');
const { createPreferenceContinuity } = require('../lib/services/preference-continuity');
const SPACE = 'synthetic-room';
function deferred() { let resolve;const promise = new Promise(r => {resolve = r;});return {promise, resolve}; }
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-memory-fence-review-')),configPath=path.join(dir,'config.json');
  fs.writeFileSync(configPath,JSON.stringify({automation:{enabled:false,rules:[]}}));
  let at=new Date(2026,0,1,20).getTime(),readHook=null,adapterHook=null,resultHook=null,requestHook=null;
  const user={id:'synthetic-owner',memberId:'synthetic-member',role:'admin'},other={id:'synthetic-other',memberId:'synthetic-other-member',role:'member'},users=[user,other],commands=[];
  const value=v=>({value:v,updatedAt:at,since:at-20000,confidence:.95});
  const state={revision:1,spaces:{[SPACE]:{id:SPACE,occupancy:value('occupied'),environment:{illuminance:value(20)}}},
    devices:{'light.synthetic_recheck':{entityId:'light.synthetic_recheck',name:'演示主灯',domain:'light',spaceId:SPACE,available:true,state:value('off'),attributes:{supported_color_modes:['brightness'],brightness:0}}}};
  const memory = new MemoryStore(path.join(dir,'personal-memory.sqlite')),preferences = new Preferences(memory);
  const context = {homeId:'home',memberId:user.memberId,actorId:user.memberId,spaceId:SPACE,
    scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'};
  const approved = preferences.set({...context,value:40,expectedMemoryId:null,requestId:'synthetic-initial'});
  const connection={};
  const continuity=createPreferenceContinuity({readConnection:()=>connection,readEmbedded:id=>memory.get(id,{includeInactive:true}),requestMemory:async input=>{
    if(requestHook){const result=await requestHook(input);if(result)return result;}
    if(input.action==='list')return{code:200,data:{memories:memory.recall({homeId:'home',namespace:'preferences',scopeId:input.user.memberId,limit:200})}};
    const action=input.action;
    if(!['set','withdraw','rollback'].includes(action))throw Error('synthetic unsupported memory action');
    return{code:200,data:{result:preferences[action]({...input.input,homeId:'home',memberId:input.user.memberId,actorId:input.user.memberId})}};
  }});
  const owner=createAutomationDefinitionStore({dataDir:dir,configPath,now:()=>at});owner.open();
  const scope=createAutomationScope({snapshot:()=>structuredClone(state),users:()=>users,resolveSpace:d=>({id:d.spaceId,provenance:'user-binding'}),spaces:()=>[{id:SPACE,name:'演示空间'}],strictSpaces:true});
  const definitions=createAutomationDefinitionService({store:owner.aggregateStore(),validateScope:scope.validateScope,validateAuthority:scope.validateAuthority,executionSourceReady:()=>true,now:()=>at});
  const runtime=createAutomationRuntime({now:()=>at,journal:owner.executionStore()}),authority=createAutomationDispatchAuthority({definitions,records:()=>runtime.records()});
  const care=createHouseholdCare({dataDir:dir,definitionStore:owner,definitionService:definitions,runtime,now:()=>at,getUsers:()=>users,
    snapshot:()=>structuredClone(state),resolveSpace:d=>d.spaceId,isPerceptionEnabled:()=>false,
    readMemories:async actor=>{const rows=await continuity.readMemories(actor);if(readHook)await readHook(actor);return rows;},
    readCurrentPreference:continuity.readCurrentPreference,
    getPreferenceRevision:continuity.getPreferenceRevision,
    getEntity:async id=>({entity_id:id,state:state.devices[id].state.value,attributes:structuredClone(state.devices[id].attributes)}),
    executeServiceSafe:async(action,entity)=>{
      authority(action,entity);if(adapterHook)await adapterHook(action,entity);action.automationGuard?.();action.evidenceGuard?.();
      commands.push({entityId:entity.entity_id,domain:action.domain,service:action.service,params:structuredClone(action.params)});
      state.devices[entity.entity_id].state.value='on';state.devices[entity.entity_id].attributes.brightness=Math.round(action.params.brightness_pct*255/100);
      if(resultHook)await resultHook(action,entity);
      return[{ok:true,verified:true}];
    },biometrics:{status:()=>({face:false,voice:false}),count:()=>0,recognize:async()=>{throw Error('biometrics forbidden');}}});
  let definition=definitions.create(user,{requestId:'synthetic-definition',mode:'suggest',draft:{name:'演示偏好照明',scope:{spaceIds:[SPACE],memberIds:[user.memberId]},policy:{type:'lighting',config:{}},
    actions:[{entityId:'light.synthetic_recheck',domain:'light',service:'turn_on',params:{},parameterConstraints:{brightness:{min:20,max:80}}}],
    preferenceUse:{scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'},constraints:{cooldownSec:300,reserved:false}}});
  definition=definitions.update(user,definition.id,{requestId:'synthetic-authorize',expectedRevision:definition.revision,mode:'auto',authorization:{confirmed:true}});
  runtime.start();care.start();care.confirm(user,SPACE);
  t.after(()=>{care.stop();runtime.stop();owner.close();memory.close();fs.rmSync(dir,{recursive:true,force:true});});
  return{care,runtime,user,other,users,state,memory,preferences,approved,context,commands,definitions,definition,continuity,connection,
    calls:()=>commands.length,setReadHook:fn=>readHook=fn,setAdapterHook:fn=>adapterHook=fn,setResultHook:fn=>resultHook=fn,setRequestHook:fn=>requestHook=fn,now:()=>at,
    advance(ms){at+=ms;state.revision++;for(const row of [state.spaces[SPACE].occupancy,state.spaces[SPACE].environment.illuminance,state.devices['light.synthetic_recheck'].state])row.updatedAt=at;}};
}
async function pauseAt(t,f,phase='queued') {
  const entered=deferred(),release=deferred();let reads=0;
  t.after(()=>release.resolve());
  if(phase==='queued'){
    const execute=f.runtime.execute;
    f.runtime.execute=async(...args)=>{entered.resolve();await release.promise;return execute(...args);};
  }else if(phase==='adapter')f.setAdapterHook(async()=>{entered.resolve();await release.promise;});
  else if(phase==='result')f.setResultHook(async()=>{entered.resolve();await release.promise;});
  else f.setReadHook(async()=>{if(++reads===(phase==='initial'?1:2)){entered.resolve();await release.promise;}});
  const tick=f.care.tick();let timer;
  try{await Promise.race([entered.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('memory gate not reached: '+phase)),1000);})]);}
  finally{clearTimeout(timer);}
  return{tick,release:release.resolve};
}

test('real SQLite withdrawal while a fully authorized execution is queued prevents the obsolete preference command',async t => {
  const f = fixture(t),entered = deferred(),release = deferred(),execute = f.runtime.execute;
  t.after(() => release.resolve());
  f.runtime.execute = async (...args) => {entered.resolve();await release.promise;return execute(...args);};
  const tick = f.care.tick();await entered.promise;
  const forgotten = f.preferences.withdraw({memoryId:f.approved.id,homeId:'home',memberId:f.user.memberId,actorId:f.user.memberId});
  assert.equal(forgotten.status,'forgotten');assert.equal(f.memory.get(f.approved.id),null);
  release.resolve();await tick;
  assert.equal(f.calls(),0,'an actually withdrawn embedded preference cannot be dispatched');
  assert.ok(f.care.list(f.user).sessions.every(s => s.verified !== true));
});

test('replacing or rolling back an actual approved preference rejects its queued old version even when the brightness is unchanged',async t=>{
  for(const kind of ['replace','same-value-version','rollback'])await t.test(kind,async child=>{
    const f=fixture(child);let selected=f.approved;
    if(kind==='rollback')selected=f.preferences.set({...f.context,value:55,expectedMemoryId:selected.id,requestId:'synthetic-before-rollback'});
    const grant=structuredClone(f.definitions.get(f.definition.id)),gate=await pauseAt(child,f);
    const replacement=kind==='rollback'?f.preferences.rollback({memoryId:selected.id,homeId:'home',actorId:f.user.memberId}):
      f.preferences.set({...f.context,value:kind==='replace'?55:40,expectedMemoryId:selected.id,requestId:'synthetic-replacement'});
    assert.notEqual(replacement.id,selected.id);assert.equal(f.memory.get(selected.id),null);
    gate.release();await gate.tick;assert.equal(f.calls(),0);
    assert.deepEqual(f.definitions.get(f.definition.id),grant);
    await f.care.tick();assert.equal(f.calls(),0,'a claimed old attempt cannot retry with a new preference');
  });
});

test('initial read, asynchronous authorization and delayed adapter guards all reject a real SQLite withdrawal',async t=>{
  for(const phase of ['initial','authorize','adapter'])await t.test(phase,async child=>{
    const f=fixture(child),gate=await pauseAt(child,f,phase);
    await f.continuity.requestMemory({user:f.user,action:'withdraw',input:{memoryId:f.approved.id}});
    assert.equal(f.memory.get(f.approved.id,{includeInactive:true}).status,'forgotten');
    gate.release();await gate.tick;assert.equal(f.calls(),0);
    assert.ok(f.care.list(f.user).sessions.every(s=>s.verified!==true));
  });
});

test('another member mutation and read-only memory requests do not invalidate an unchanged approved personal preference',async t=>{
  for(const action of ['other-withdraw','list'])await t.test(action,async child=>{
    const f=fixture(child),other=f.preferences.set({...f.context,memberId:f.other.memberId,actorId:f.other.memberId,value:65,expectedMemoryId:null,requestId:'synthetic-other-approved'});
    const before=f.continuity.getPreferenceRevision(f.user),gate=await pauseAt(child,f);
    await f.continuity.requestMemory({user:action==='list'?f.user:f.other,action:action==='list'?'list':'withdraw',input:{memoryId:other.id}});
    assert.equal(f.continuity.getPreferenceRevision(f.user),before);
    gate.release();await gate.tick;assert.equal(f.calls(),1);assert.equal(f.commands[0].params.brightness_pct,40);
    assert.equal(f.commands[0].entityId,'light.synthetic_recheck');assert.equal(f.care.list(f.user).sessions[0].verified,true);
  });
});

test('an already sent request keeps its physical dispatch count but cannot become verified after actual preference withdrawal',async t=>{
  for(const remote of [false,true])await t.test('remote='+remote,async child=>{
    const f=fixture(child);if(remote)Object.assign(f.connection,{baseUrl:'https://synthetic-memory.invalid',token:'synthetic-only-token'});
    const gate=await pauseAt(child,f,'result');assert.equal(f.calls(),1);
    await f.continuity.requestMemory({user:f.user,action:'withdraw',input:{memoryId:f.approved.id}});
    gate.release();await gate.tick;assert.equal(f.calls(),1);assert.equal(f.care.list(f.user).sessions[0].verified,false);
  });
});

test('actual withdrawal in the acquired target microtask is caught by the last real runtime guard',async t=>{
  const f=fixture(t),execute=f.runtime.execute;let guards=0;
  f.runtime.execute=(...args)=>{const authorized=args[4];args[4]=()=>{
    const allowed=authorized();if(++guards===2)queueMicrotask(()=>f.preferences.withdraw({memoryId:f.approved.id,homeId:'home',memberId:f.user.memberId}));
    return allowed;
  };return execute(...args);};
  await f.care.tick();assert.ok(guards>=3);assert.equal(f.calls(),0);
  assert.equal(f.memory.get(f.approved.id,{includeInactive:true}).status,'forgotten');
});

test('after old claimed work closes naturally, a fresh episode may use a newly approved preference inside the unchanged action scope',async t=>{
  const f=fixture(t),grant=structuredClone(f.definitions.get(f.definition.id)),gate=await pauseAt(t,f);
  const next=f.preferences.set({...f.context,value:55,expectedMemoryId:f.approved.id,requestId:'synthetic-next-episode-value'});
  gate.release();await gate.tick;assert.equal(f.calls(),0);
  const old=f.care.list(f.user).sessions[0];assert.ok(old.claimedAt);
  f.state.spaces[SPACE].occupancy={value:'vacant',since:f.now()-60000,updatedAt:f.now(),confidence:.95};
  await f.care.tick({source:'reconcile'});assert.ok(f.care.list(f.user).sessions.find(s=>s.id===old.id).endedAt);
  f.advance(20000);f.state.devices['light.synthetic_recheck'].state.value='off';
  f.state.spaces[SPACE].occupancy={value:'occupied',since:f.now()-15000,updatedAt:f.now(),confidence:.95};
  f.care.confirm(f.user,SPACE);await f.care.tick();
  assert.equal(f.calls(),1);assert.deepEqual(f.commands[0],{entityId:'light.synthetic_recheck',domain:'light',service:'turn_on',params:{brightness_pct:55}});
  const session=f.care.list(f.user).sessions.find(s=>s.id!==old.id);assert.equal(session.memoryId,next.id);assert.equal(session.verified,true);
  assert.deepEqual(f.definitions.get(f.definition.id),grant);
});

test('remote application mutations stay pending until every operation settles and failed writes still invalidate old work',async t=>{
  const f=fixture(t);Object.assign(f.connection,{baseUrl:'https://synthetic-memory.invalid',token:'synthetic-only-token'});
  const one=deferred(),two=deferred(),seen=deferred();let requests=0;
  f.setRequestHook(async input=>{if(input.action==='list')return;const release=++requests===1?one:two;if(requests===2)seen.resolve();await release.promise;return{code:503,data:{error:'synthetic-unavailable'}};});
  const before=f.continuity.getPreferenceRevision(f.user),otherBefore=f.continuity.getPreferenceRevision(f.other);
  assert.equal(f.continuity.readCurrentPreference(f.user,f.approved.id),undefined);
  const a=f.continuity.requestMemory({user:f.user,action:'withdraw',input:{memoryId:f.approved.id}}),b=f.continuity.requestMemory({user:f.user,action:'set',input:{}});
  t.after(()=>{one.resolve();two.resolve();});await seen.promise;
  assert.equal(f.continuity.getPreferenceRevision(f.user),null);assert.equal(f.continuity.getPreferenceRevision(f.other),otherBefore);
  one.resolve();await a;assert.equal(f.continuity.getPreferenceRevision(f.user),null);
  two.resolve();await b;assert.notEqual(f.continuity.getPreferenceRevision(f.user),before);assert.equal(f.memory.get(f.approved.id).status,'active');
});

test('remote in-flight failure and a changed source both prevent queued work without pretending to verify remote transactions',async t=>{
  for(const change of ['pending-failed-write','failed-before-release','source'])await t.test(change,async child=>{
    const f=fixture(child);Object.assign(f.connection,{baseUrl:'https://synthetic-memory.invalid',token:'synthetic-only-token'});
    const gate=await pauseAt(child,f);let mutation,release;
    if(change==='source')f.connection.baseUrl='https://synthetic-other-memory.invalid';
    else if(change==='failed-before-release'){
      f.setRequestHook(async()=>{throw Error('synthetic remote write rejected');});
      await assert.rejects(f.continuity.requestMemory({user:f.user,action:'withdraw',input:{memoryId:f.approved.id}}));
      assert.notEqual(f.continuity.getPreferenceRevision(f.user),null);
    }
    else{release=deferred();child.after(()=>release.resolve());f.setRequestHook(async()=>{await release.promise;return{code:503,data:{error:'synthetic-failed'}};});
      mutation=f.continuity.requestMemory({user:f.user,action:'withdraw',input:{memoryId:f.approved.id}});assert.equal(f.continuity.getPreferenceRevision(f.user),null);}
    gate.release();await gate.tick;assert.equal(f.calls(),0);
    if(mutation){release.resolve();await mutation;await f.care.tick();assert.equal(f.calls(),0,'failed mutation still cancels the old claimed evaluation');}
  });
});
