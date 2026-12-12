import test from 'node:test';
import assert from 'node:assert/strict';
import {HouseholdAssistantView,householdAnswerLines,householdGoalLines} from '../home3d/household-assistant.mjs';
function fixture(api) {
  let key='synthetic-room-a',allowed=true;
  const fields=new Map(),node=()=>({hidden:false,disabled:false,value:'今天谁来过这里',textContent:'',children:[],replaceChildren(){this.children=[];},append(x){this.children.push(x);}});
  const view=Object.create(HouseholdAssistantView.prototype);
  view.owner={app:{api},careKey:()=>key,basisAllowed:()=>allowed,basisScope:()=>({roomId:'synthetic-room-a'}),failed:false};
  view.host={ownerDocument:{createElement:()=>node()}};view.q=s=>{if(!fields.has(s))fields.set(s,node());return fields.get(s);};view.sequence=0;view.lines=[];view.render();
  return {view,fields,key:value=>key=value,allowed:value=>allowed=value};
}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('history renders distinct observed/inferred boundaries with no markup interpolation',()=>{
  const lines=householdAnswerLines({schemaVersion:1,executable:false,answer:'<img src=x onerror=alert(1)>',observations:[{summary:'Synthetic observation'}],inferences:[{summary:'Synthetic hypothesis'}],gaps:[{label:'Insufficient causal evidence'}]});
  assert.match(lines.join(' '),/观察：Synthetic observation/);assert.match(lines.join(' '),/推断：Synthetic hypothesis/);
  const {view}=fixture();view.lines=lines;view.render();assert.equal(view.q('[data-ha-lines]').children[0].textContent,'<img src=x onerror=alert(1)>');
});
test('room/source/account key change discards a successful late history response',async()=>{
  const pending=deferred(),f=fixture(()=>pending.promise),running=f.view.submit('history');
  f.key('synthetic-other-account-and-source');f.view.sync();
  pending.resolve({schemaVersion:1,executable:false,answer:'Sensitive synthetic old-room answer'});await running;
  assert.deepEqual(f.view.lines,[]);assert.equal(f.view.plan,null);assert.match(f.view.message,/变化/);
});
test('query abort invalidates pending response and retains the original input',async()=>{
  const pending=deferred(),f=fixture(()=>pending.promise),input=f.view.q('[data-ha-input]').value,running=f.view.submit('history');
  const controller=f.view.controller;f.view.reset('已取消等待。');assert.equal(controller.signal.aborted,true);
  pending.resolve({schemaVersion:1,executable:false,answer:'Late old answer'});await running;
  assert.deepEqual(f.view.lines,[]);assert.equal(f.view.q('[data-ha-input]').value,input);assert.equal(f.view.loading,false);
});
test('query failure preserves input and allows an explicit retry without duplicate concurrent requests',async()=>{
  let calls=0;const pending=deferred(),f=fixture(()=>{calls++;return pending.promise;}),running=f.view.submit('history');
  await f.view.submit('history');assert.equal(calls,1);pending.reject(Error('Synthetic network failure'));await running;
  assert.equal(f.view.q('[data-ha-input]').value,'今天谁来过这里');assert.match(f.view.message,/Synthetic network failure/);assert.equal(f.view.loading,false);
});
test('handoff is consumed before dispatch and cannot be submitted twice while awaiting result',async()=>{
  const old=globalThis.HomeUI,pending=deferred();let calls=0;
  globalThis.HomeUI={confirm:async()=>true};
  try {
    const f=fixture(()=>{calls++;return pending.promise;});f.view.readKey=f.view.key();f.view.plan={expiresAt:Date.now()+60000,handoff:{status:'eligible',receiptId:'synthetic-receipt'}};
    const running=f.view.handoff();await new Promise(setImmediate);assert.equal(calls,1);assert.equal(f.view.plan,null);
    await f.view.handoff();assert.equal(calls,1);pending.resolve({status:'uncertain',verified:false,reason:'Synthetic waiting'});await running;
    assert.match(f.view.message,/待核对/);
  }finally{globalThis.HomeUI=old;}
});
test('declining shared confirmation keeps preview and sends no handoff',async()=>{
  const old=globalThis.HomeUI;globalThis.HomeUI={confirm:async()=>false};
  try {let calls=0;const f=fixture(()=>{calls++;});f.view.readKey=f.view.key();const plan={handoff:{status:'eligible',receiptId:'synthetic-receipt'}};f.view.plan=plan;await f.view.handoff();assert.equal(f.view.plan,plan);assert.equal(calls,0);assert.equal(f.view.loading,false);}finally{globalThis.HomeUI=old;}
});
test('goal view requires declared non-executable goal schema and reports blockers',()=>{
  assert.match(householdGoalLines({schemaVersion:1,kind:'goal-plan',executable:true})[0],/不可用/);
  const lines=householdGoalLines({schemaVersion:1,kind:'goal-plan',executable:false,goal:{label:'Synthetic reading'},steps:[{title:'Synthetic lamp',status:'blocked',authorization:{reason:'Existing grant missing'}}],blockers:[{label:'Fresh occupancy required'}]});
  assert.match(lines.join(' '),/受阻/);assert.match(lines.join(' '),/Existing grant missing/);assert.match(lines.join(' '),/Fresh occupancy required/);
});
test('recovery reads original results first and exposes explicit manual stop only while waiting',async()=>{
  const calls=[],f=fixture(async(path,options)=>{calls.push({path,input:JSON.parse(options.body)});return {status:'waiting',reason:'Synthetic original result remains uncertain'};});
  f.view.recoveryTask='synthetic-own-task';f.view.readKey=f.view.key();f.view.render();assert.equal(f.view.q('[data-ha-stop]').hidden,true);
  await f.view.reconcile(false);
  assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/home3d/goals/reconcile');assert.equal(calls[0].input.acknowledge,false);assert.equal(calls[0].input.taskId,'synthetic-own-task');assert.equal(calls[0].input.roomId,'synthetic-room-a');
  assert.equal(f.view.recoveryNeedsAck,true);assert.equal(f.view.q('[data-ha-stop]').hidden,false);assert.equal(f.view.recoveryTask,'synthetic-own-task');
});
test('declining manual-stop confirmation preserves recovery and never calls the server',async()=>{
  const old=globalThis.HomeUI;globalThis.HomeUI={confirm:async()=>false};
  try {let calls=0;const f=fixture(async()=>{calls++;});f.view.recoveryTask='synthetic-task';f.view.recoveryNeedsAck=true;await f.view.reconcile(true);assert.equal(calls,0);assert.equal(f.view.recoveryTask,'synthetic-task');assert.equal(f.view.recoveryNeedsAck,true);}finally{globalThis.HomeUI=old;}
});
test('explicit manual-stop confirmation closes only recovery without device payload or old receipt',async()=>{
  const old=globalThis.HomeUI;globalThis.HomeUI={confirm:async()=>true};
  try {
    let input;const f=fixture(async(path,options)=>{assert.equal(path,'/api/home3d/goals/reconcile');input=JSON.parse(options.body);return {status:'cancelled',deviceAction:false,reason:'Synthetic audit and device locks retained'};});
    f.view.recoveryTask='synthetic-task';f.view.recoveryNeedsAck=true;await f.view.reconcile(true);
    assert.equal(input.acknowledge,true);assert.equal(input.taskId,'synthetic-task');assert.equal(input.receiptId,undefined);assert.equal(input.action,undefined);assert.equal(f.view.recoveryTask,null);assert.equal(f.view.q('[data-ha-stop]').hidden,true);assert.match(f.view.message,/locks retained/);
  }finally{globalThis.HomeUI=old;}
});
test('verified read-only reconciliation clears recovery without claiming goal comfort success',async()=>{
  const f=fixture(async()=>({status:'completed',verified:true,reason:'Synthetic original device proof complete; goal feedback pending'}));f.view.recoveryTask='synthetic-task';await f.view.reconcile();assert.equal(f.view.recoveryTask,null);assert.equal(f.view.recoveryNeedsAck,false);assert.match(f.view.message,/feedback pending/);
});
test('an old preview expiry cannot reset or abort a submitted handoff',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const old=globalThis.HomeUI,pending=deferred();globalThis.HomeUI={confirm:async()=>true};
  try {
    const f=fixture((path)=>path.endsWith('/handoff')?pending.promise:Promise.resolve({schemaVersion:1,kind:'goal-plan',executable:false,expiresAt:Date.now()+100,goal:{label:'Synthetic reading'},steps:[],handoff:{status:'eligible',receiptId:'synthetic-receipt',expiresAt:Date.now()+100}}));
    await f.view.submit('goal');assert.ok(f.view.expiryTimer);const running=f.view.handoff();await new Promise(setImmediate);
    assert.equal(f.view.submitted,true);assert.equal(f.view.expiryTimer,null);const signal=f.view.controller.signal;t.mock.timers.tick(200);
    assert.equal(signal.aborted,false);assert.equal(f.view.loading,true);assert.doesNotMatch(f.view.message,/过期/);
    pending.resolve({status:'uncertain',verified:false,taskId:'synthetic-task',reason:'Synthetic run requires review'});await running;assert.equal(f.view.recoveryTask,'synthetic-task');assert.match(f.view.message,/待核对/);
  }finally{globalThis.HomeUI=old;}
});
test('meaningful context change invalidates an existing unsubmitted plan',()=>{
  const f=fixture();f.view.readKey=f.view.key();f.view.basisSignature='synthetic-old';f.view.plan={handoff:{status:'eligible',receiptId:'synthetic-old-receipt'}};f.view.sync('synthetic-new');assert.equal(f.view.plan,null);assert.match(f.view.message,/情境已变化/);assert.equal(f.view.q('[data-ha-handoff]').hidden,true);
});
test('meaningful context change during preview discards the late goal response',async()=>{
  const pending=deferred(),f=fixture(()=>pending.promise);f.view.sync('synthetic-old');const running=f.view.submit('goal');f.view.sync('synthetic-new');pending.resolve({schemaVersion:1,kind:'goal-plan',executable:false,expiresAt:Date.now()+60000,handoff:{status:'eligible',receiptId:'synthetic-old'}});await running;assert.equal(f.view.plan,null);assert.match(f.view.message,/情境已变化/);
});
test('late recovery result cannot replace state after a room or account switch',async()=>{
  const pending=deferred(),f=fixture(()=>pending.promise);f.view.readKey=f.view.key();f.view.recoveryTask='synthetic-old-task';const running=f.view.reconcile();f.key('synthetic-new-account');f.view.sync();pending.resolve({status:'waiting',reason:'Sensitive synthetic old recovery'});await running;assert.equal(f.view.recoveryTask,null);assert.doesNotMatch(f.view.message,/Sensitive/);
});


test('planning memory renders structured summaries and boundaries without granting authority',()=>{
  const lines=householdGoalLines({schemaVersion:1,kind:'goal-plan',executable:false,goal:{label:'阅读'},steps:[],memoryBasis:{summary:'本地历史参考',observations:[{id:'synthetic',summary:'灯光曾开启',details:{private:'not rendered'}}],gaps:[{code:'unknown',label:'人员身份未知'}],usage:'仅作规划上下文，不增加执行权限'}});
  assert.ok(lines.includes('规划记忆依据：灯光曾开启'));
  assert.ok(lines.includes('记忆边界：人员身份未知'));
  assert.ok(lines.includes('记忆用途：仅作规划上下文，不增加执行权限'));
  assert.doesNotMatch(lines.join(' '),/object Object|not rendered|synthetic/);
});
