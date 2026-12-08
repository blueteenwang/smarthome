const test=require('node:test');const assert=require('node:assert/strict');
const {createLightingExecutor}=require('../lib/lighting-executor');
test('manual takeover during entity lookup prevents dispatch',async()=>{
  const {LightingRunner}=require('../lib/lighting-runner');let release,started;const waiting=new Promise(r=>started=r);let calls=0;
  const executor=createLightingExecutor({entityId:'light.fixture',authorize:async()=>true,getEntity:()=>{started();return new Promise(r=>release=r)},executeServiceSafe:async()=>{calls++;return [{ok:true,verified:true}]}});
  const policy={mode:'execute',maxAgeMs:1000,enterDelayMs:0,leaveDelayMs:50,luxThreshold:80,minBrightness:1,maxBrightness:100,authorizedOn:true};
  const runner=new LightingRunner({policy,execute:executor,now:()=>100});
  const pending=runner.handle({type:'observation',at:100,observedAt:100,occupiedSince:50,occupancy:'occupied',lux:10,inTimeWindow:true,lightOn:false,preference:{memberId:'household',approved:true,brightness:40}});
  await waiting;await runner.handle({type:'external-change',at:101});release({entity_id:'light.fixture',state:'off'});await pending;
  assert.equal(calls,0);assert.equal(runner.state.phase,'manual');
});
test('lighting executor uses audited API with correlation and brightness and rechecks authorization',async()=>{
  let calls=0,checks=0;
  const execute=createLightingExecutor({entityId:'light.fixture',getEntity:async()=>({entity_id:'light.fixture',state:'off'}),authorize:async()=>{checks++;return true},executeServiceSafe:async(action)=>{calls++;assert.equal(action.correlationId,'command-fixture');assert.equal(action.params.brightness_pct,40);return [{ok:true,verified:true}]}});
  assert.equal((await execute({type:'propose-on',brightness:40,commandId:'command-fixture'})).verified,true);assert.equal(checks,2);assert.equal(calls,1);
  let allowed=true;
  const revoked=createLightingExecutor({entityId:'light.fixture',authorize:async()=>allowed,getEntity:async()=>{allowed=false;return {entity_id:'light.fixture',state:'off'}},executeServiceSafe:async()=>{throw Error('must not execute')}});
  await assert.rejects(revoked({type:'propose-on',brightness:40}));
});
