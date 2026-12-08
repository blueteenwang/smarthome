const test=require('node:test'),assert=require('node:assert/strict');
const {createAutomationWriteGuard}=require('../lib/automation-dispatch-authority');
const {createDeviceActions}=require('../lib/services/device-actions');
const {projectCoverEntity}=require('../lib/cover-semantics');
const DeviceModel=require('../device-model');
const id='cover.synthetic_independent_airer';
const client=()=>({status:{authenticated:true},registryPending:false,registry:{entities:[{entity_id:id,device_id:'synthetic-device',platform:'xiaomi_home'}],devices:[{id:'synthetic-device',model:'hyd.airer.gen2'}]}});
const entity=(position,state='open')=>({entity_id:id,state,attributes:{current_position:position,supported_features:15}});

test('automation write guard checks health before authority and keeps authority resolution lazy',()=>{
 const order=[];let authority;
 const guard=createAutomationWriteGuard({assertHealthy:()=>order.push('health'),assertAuthority:(...args)=>authority(...args)});
 assert.deepEqual(order,[]);const action={source:'automation'},device=entity(0);
 authority=(a,e)=>{order.push('authority');assert.equal(a,action);assert.equal(e,device);return 'authorized'};
 assert.equal(guard(action,device),'authorized');assert.deepEqual(order,['health','authority']);
 const denied=createAutomationWriteGuard({assertHealthy:()=>{throw Error('synthetic unhealthy')},assertAuthority:()=>{throw Error('must not run')}});
 assert.throws(()=>denied(action,device),/synthetic unhealthy/);
});

test('failed automation health or authority cannot reach events, idempotency or physical dispatch even with forged airer metadata',async()=>{
 for(const phase of ['health','authority']){
  const calls=[];const error=new Error('synthetic '+phase+' denial');
  const guard=createAutomationWriteGuard({assertHealthy:()=>{calls.push('health');if(phase==='health')throw error},assertAuthority:()=>{calls.push('authority');throw error}});
  const actions=createDeviceActions({HomeState:{emit:()=>{throw Error('No command event permitted')}},TokenUsage:{},config:{},getHaRealtime:client,assertAutomationWritable:guard,haRequest:()=>{throw Error('No device request permitted')}});
  await assert.rejects(actions.executeServiceSafe({source:'automation',domain:'cover',service:'open_cover',coverSemantics:{kind:'airer',openPosition:100}},entity(0,'closed')),e=>e===error);
  assert.deepEqual(calls,phase==='health'?['health']:['health','authority']);
 }
});

test('server projection ignores client semantics and shared model does not expand capabilities or confirm partial airer travel',()=>{
 const c=client(),spoof={kind:'airer',openPosition:100,closePosition:0};
 const d=projectCoverEntity({...entity(100),coverSemantics:spoof},c),command=DeviceModel.command(d,'open');
 assert.equal(command.expected.position,0);assert.equal(DeviceModel.confirms(projectCoverEntity(entity(0,'closed'),c),command),true);
 for(const position of [1,8,100])assert.equal(DeviceModel.confirms(projectCoverEntity(entity(position),c),command),false);
 assert.equal(DeviceModel.confirms(projectCoverEntity({...entity(0,'closed'),stateObservation:{status:'stale'}},c),command),false);
 const limited=projectCoverEntity({...entity(8),attributes:{current_position:8,supported_features:1}},c);assert.deepEqual(DeviceModel.describe(limited).actions.map(a=>a.service),['open_cover']);assert.throws(()=>DeviceModel.command(limited,'close'));
 const ordinary=projectCoverEntity({...entity(8),entity_id:'cover.synthetic_curtain',coverSemantics:spoof},c);assert.equal(ordinary.coverSemantics,null);assert.equal(DeviceModel.command(ordinary,'open').expected.position,100);
});

async function interruptedDispatch(change,initialClient=client()){
 let current=initialClient;const calls=[],events=[];
 const actions=createDeviceActions({HomeState:{emit:e=>{events.push(e);return{...e,id:'synthetic-event'}},ingestHaStates:()=>{}},TokenUsage:{},config:{},getHaRealtime:()=>current,
  haRequest:async(method)=>{calls.push(method);if(method==='POST'){current=change(current);return []}return entity(8)}});
 const records=await actions.executeServiceSafe({source:'synthetic-test',domain:'cover',service:'open_cover'},entity(8));
 assert.equal(calls.filter(m=>m==='POST').length,1);assert.notEqual(records[0].verified,true);assert.ok(!events.some(e=>e.type==='command.verified'));
}

test('real pending registry clearing cannot downgrade an airer read-back into generic open-state success',async()=>{
 await interruptedDispatch(c=>{c.registry={};c.registryPending=true;return c});
});

test('replacing or disconnecting the realtime client cannot confirm an old airer record using generic endpoints',async()=>{
 for(const replacement of [()=>({status:{authenticated:false},registryPending:true,registry:{}}),()=>null,()=>{const c=client();c.registry.devices[0].model='synthetic.unrecognized';return c}])await interruptedDispatch(replacement);
});

test('trusted airer endpoints cannot be skipped from stale or unavailable entity evidence',()=>{
 const actions=createDeviceActions({HomeState:{emit:e=>e},TokenUsage:{},config:{},getHaRealtime:client,haRequest:()=>{throw Error('No device request permitted')}});
 for(const service of ['open_cover','close_cover']){
  const endpoint=service==='open_cover'?0:100,base=entity(endpoint,endpoint===0?'closed':'open');
  for(const unsafe of [{...base,available:false},{...base,stateObservation:{status:'stale'}},{...base,state:'unknown'},{...base,state:'unavailable'}])assert.equal(actions.shouldSkipAction({domain:'cover',service},unsafe).skip,false);
  assert.equal(actions.shouldSkipAction({domain:'cover',service},base).skip,true);
 }
});

test('a cover dispatched while its server registry is already pending cannot claim a generic open endpoint',async()=>{
 for(const current of [{status:{authenticated:true},registryPending:true,registry:{}},{status:{authenticated:false},registryPending:true,registry:{}}]){
  await interruptedDispatch(c=>c,current);
  const actions=createDeviceActions({HomeState:{emit:e=>e},TokenUsage:{},config:{},getHaRealtime:()=>current,haRequest:()=>{throw Error('No device request permitted')}});
  assert.equal(actions.shouldSkipAction({domain:'cover',service:'open_cover'},entity(100)).skip,false);
 }
});
