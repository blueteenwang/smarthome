import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {HouseholdContextView,roomContextSummary,roomBasisSignature} from '../home3d/household-context.mjs';

function fixture(t){
  const original=globalThis.document;t.after(()=>{globalThis.document=original;});
  const node=()=>({textContent:'',children:[],append(...items){this.children.push(...items);},replaceChildren(){this.children=[];}});
  globalThis.document={hidden:false,createElement:node};const nodes=new Map();
  const view=Object.assign(Object.create(HouseholdContextView.prototype),{active:true,sequence:0,roomId:'synthetic-room',host:{hidden:false},checkedAt:Date.now(),app:{active:true,edit:false,layout:{rooms:[{id:'synthetic-room',spaceId:'synthetic-area'}]},api:async()=>({rooms:[]})},q(s){if(!nodes.has(s))nodes.set(s,node());return nodes.get(s);}});
  t.after(()=>{clearTimeout(view.timer);clearTimeout(view.basisExpiryTimer);clearTimeout(view.planExpiryTimer);view.basisController?.abort();view.planController?.abort();view.handoffController?.abort();});return {view,nodes};
}
test('room summary never converts missing/expired evidence into absence or a known identity',()=>{
  const observedAt=Date.now(),room={devices:[{freshness:'fresh',available:true,observedAt}],occupancy:{value:'unknown',label:'待确认'},people:[{name:'Synthetic member',freshness:'fresh',observedAt,identity:{status:'inferred'}}]};
  assert.equal(roomContextSummary(room).occupancy,'空间状态待确认');assert.match(roomContextSummary(room).people,/推测/);
  const expired=roomContextSummary(room,{stale:true});assert.equal(expired.people,'');assert.equal(expired.devices,'设备状态待确认');assert.equal(expired.occupancy,'空间状态待确认');
});
test('events coalesce into a single read with no write or model endpoint',async t=>{
  const {view}=fixture(t);let reads=0;view.app.api=async path=>{assert.equal(path,'/api/home3d/context');reads++;return {rooms:[]};};
  for(let i=0;i<30;i++)view.invalidate();await new Promise(resolve=>setTimeout(resolve,260));assert.equal(reads,1);
});
test('late context response is fenced when leaving the page and the existing state is retained',async t=>{
  const {view}=fixture(t);let resolve;view.state={rooms:[],revision:'synthetic-original'};view.app.api=()=>new Promise(r=>resolve=r);
  const pending=view.refresh();view.setActive(false);resolve({revision:'late'});await pending;assert.equal(view.state.revision,'synthetic-original');assert.equal(view.host.hidden,true);
});
test('a change received during a read causes one additional current read, not concurrent requests',async t=>{
  const {view}=fixture(t);let resolve,reads=0;view.app.api=()=>{reads++;return reads===1?new Promise(r=>resolve=r):Promise.resolve({rooms:[]});};
  const pending=view.refresh();for(let i=0;i<20;i++)view.invalidate();assert.equal(reads,1);resolve({rooms:[]});await pending;await new Promise(r=>setTimeout(r,260));assert.equal(reads,2);
});
test('unsaved room source cannot borrow the saved room state or history',t=>{
  const {view,nodes}=fixture(t);view.state={rooms:[{id:'synthetic-room',spaceId:'another-source',occupancy:{value:'occupied',label:'有人'},recentChanges:[{label:'wrong room',occurredAt:Date.now()}]}]};view.render();
  assert.match(nodes.get('[data-hc-occupancy]').textContent,/保存布局/);assert.equal(nodes.get('[data-hc-events]').children.length,0);assert.equal(nodes.get('[data-hc-events-section]').hidden,true);
});
test('home-level person report stays home-level and is never counted as a device',t=>{
  const {view,nodes}=fixture(t),observedAt=Date.now();view.roomId=null;view.state={rooms:[],devices:[{domain:'person',freshness:'fresh',available:true,observedAt},{domain:'light',freshness:'fresh',available:true,observedAt}],people:[{source:'ha-person',name:'Synthetic member',freshness:'fresh',presence:'home',observedAt,roomId:null}],recentChanges:[]};view.render();
  assert.equal(nodes.get('[data-hc-devices]').textContent,'');assert.equal(nodes.get('[data-hc-devices]').hidden,true);assert.equal(nodes.get('[data-hc-people]').textContent,'');assert.match(nodes.get('[data-hc-home-people]').textContent,/在家（HA报告）/);assert.equal(nodes.get('[data-hc-home-people]').hidden,false);
});
test('home overview leaves missing occupancy unconfirmed and clears stale member details',t=>{
 const {view,nodes}=fixture(t);view.roomId=null;view.state={rooms:[],devices:[],people:[]};view.render();
 assert.equal(nodes.get('[data-hc-occupancy]').textContent,'空间状态待确认');assert.equal(nodes.get('[data-hc-people]').textContent,'');assert.equal(nodes.get('[data-hc-home-people]').hidden,true);
 view.state.people=[{source:'ha-person',name:'Synthetic member',freshness:'fresh',presence:'away',observedAt:Date.now(),roomId:null}];view.render();assert.match(nodes.get('[data-hc-home-people]').textContent,/离家/);assert.equal(nodes.get('[data-hc-occupancy]').textContent,'空间状态待确认');
 view.checkedAt=Date.now()-60001;view.render();assert.equal(nodes.get('[data-hc-home-people]').textContent,'');assert.equal(nodes.get('[data-hc-home-people]').hidden,true);assert.equal(nodes.get('[data-hc-people]').textContent,'');
});
test('away member reports cannot override occupied rooms or replace confirmed room members',t=>{
 const {view,nodes}=fixture(t),now=Date.now();view.roomId=null;view.app.layout.rooms[0].name='示例客厅';view.app.saved=structuredClone(view.app.layout);
 const room={id:'synthetic-room',name:'示例客厅',spaceId:'synthetic-area',occupancy:{value:'occupied',confidence:1,phase:'presence-active',freshness:'fresh',observedAt:now},people:[{name:'Synthetic room member',freshness:'fresh',observedAt:now,identity:{status:'confirmed'}}]};
 view.state={rooms:[room],people:[{source:'ha-person',name:'Synthetic away member',freshness:'fresh',presence:'away',observedAt:now}]};view.render();
 assert.equal(nodes.get('[data-hc-occupancy]').textContent,'示例客厅 · 有人');assert.equal(nodes.get('[data-hc-people]').textContent,'');assert.match(nodes.get('[data-hc-home-people]').textContent,/离家/);
 view.roomId=room.id;view.render();assert.equal(nodes.get('[data-hc-people]').textContent,'Synthetic room member');assert.equal(nodes.get('[data-hc-home-people]').textContent,'');assert.equal(nodes.get('[data-hc-home-people]').hidden,true);
});
test('raw home member reports have one dedicated node inside the collapsed space activity section',()=>{
 const source=fs.readFileSync(new URL('../home3d/household-context.mjs',import.meta.url),'utf8'),html=/this.host.innerHTML='([\s\S]*?)';/.exec(source)[1];
 assert.equal([...html.matchAll(/data-hc-home-people/g)].length,1);assert.match(html,/<details class="hc-insights" data-hc-insights><summary>空间动态<\/summary>/);
 assert.match(html,/<section data-hc-events-section/);assert.doesNotMatch(html,/<details data-hc-events-section/);
 assert.ok(html.indexOf('data-hc-home-people')>html.indexOf('class="hc-insights-body"'));assert.ok(html.indexOf('data-hc-people')<html.indexOf('data-hc-insights'));assert.match(html,/<p data-hc-home-people hidden><\/p>/);
});
test('ordinary changes remain accessible without alert rows and an empty activity section has no placeholder',t=>{
 const {view,nodes}=fixture(t),event={category:'state',label:'Synthetic lamp changed',occurredAt:Date.now()};view.roomId=null;view.state={rooms:[],activityChanges:[event]};view.render();
 assert.equal(nodes.get('[data-hc-events-section]').hidden,false);assert.equal(nodes.get('[data-hc-events-heading]').textContent,'最近变化');assert.equal(nodes.get('[data-hc-events]').children.length,1);assert.equal(nodes.get('[data-hc-events]').children[0].children[0].textContent,event.label);assert.equal(nodes.get('[data-hc-all-events]').hidden,true);assert.equal(nodes.get('[data-hc-all-events]').ariaPressed,'true');assert.notEqual(view.allEvents,true);
 view.state.activityChanges.push({category:'alert',label:'Synthetic alert',occurredAt:Date.now()});view.render();assert.equal(nodes.get('[data-hc-events-heading]').textContent,'需要关注');assert.equal(nodes.get('[data-hc-events]').children.length,1);assert.equal(nodes.get('[data-hc-events]').children[0].children[0].textContent,'Synthetic alert');assert.equal(nodes.get('[data-hc-all-events]').hidden,false);assert.equal(nodes.get('[data-hc-all-events]').textContent,'全部变化');assert.equal(nodes.get('[data-hc-all-events]').ariaPressed,'false');
 view.allEvents=true;view.render();assert.equal(nodes.get('[data-hc-events-heading]').textContent,'最近变化');assert.equal(nodes.get('[data-hc-events]').children.length,2);assert.equal(nodes.get('[data-hc-all-events]').textContent,'只看重要变化');assert.equal(nodes.get('[data-hc-all-events]').ariaPressed,'true');
 view.state.activityChanges=[];view.render();assert.equal(nodes.get('[data-hc-events-section]').hidden,true);assert.equal(nodes.get('[data-hc-events]').children.length,0);
});
test('connection failure retains historical records but downgrades current facts and exposes retry',t=>{
  const {view,nodes}=fixture(t);view.state={rooms:[{id:'synthetic-room',spaceId:'synthetic-area',devices:[],occupancy:{value:'occupied',label:'有人'},recentChanges:[{label:'Synthetic lamp changed',occurredAt:Date.now()}]}]};view.fail();
  assert.match(nodes.get('[data-hc-occupancy]').textContent,/状态待确认/);assert.equal(nodes.get('[data-hc-retry]').hidden,false);assert.equal(nodes.get('[data-hc-count]').textContent,'· 1 条');
});

function basisFixture(t){
 const {view,nodes}=fixture(t);view.app.saved=structuredClone(view.app.layout);view.app.saved.revision=1;view.app.dirty=false;
 return {view,nodes,details:view.q('[data-hc-basis]')};
}
function packet(extra={}){return {schemaVersion:1,mode:'observe',executable:false,scope:{roomId:'synthetic-room',spaceId:'synthetic-area'},contextId:'synthetic-context',generatedAt:Date.now(),expiresAt:Date.now()+30000,summary:{headline:'当前证据仍需补充',lines:['示例灯状态有效','仅使用已确认资料']},readiness:{status:'incomplete',gaps:[{code:'identity_unknown',label:'尚未确认是哪位成员'}]},...extra};}
test('understanding basis is lazy, read-only and rendered only for an expanded saved room',async t=>{
 const {view,details,nodes}=basisFixture(t);let reads=0;
 view.app.api=async(path,options)=>{reads++;assert.equal(path,'/api/home3d/agent-context?roomId=synthetic-room');assert.equal(options.method,undefined);assert.ok(options.signal);return packet();};
 view.render();await view.loadBasis();assert.equal(reads,0);
 details.open=true;await view.loadBasis();assert.equal(reads,1);assert.equal(view.basis.executable,false);
 assert.equal(nodes.get('[data-hc-basis-headline]').textContent,'当前证据仍需补充');assert.equal(nodes.get('[data-hc-basis-gaps]').children[0].textContent,'尚未确认是哪位成员');
 view.render();assert.equal(reads,1);
});
test('closing, switching room, hidden page or editing aborts and fences late basis responses',async t=>{
 for(const mode of ['close','room','hidden','edit']){
  const {view,details}=basisFixture(t);details.open=true;let resolve,signal;view.app.api=(_path,options)=>{signal=options.signal;return new Promise(r=>resolve=r);};
  const pending=view.loadBasis();
  if(mode==='close'){details.open=false;view.resetBasis();}
  if(mode==='room')view.selectRoom('synthetic-other');
  if(mode==='hidden'){document.hidden=true;view.render();}
  if(mode==='edit'){view.app.edit=true;view.render();}
  assert.equal(signal.aborted,true);resolve(packet());await pending;assert.equal(view.basis,null);
  document.hidden=false;
 }
});
test('draft mismatch, missing saved room and dirty pending fields cannot read or retain a basis',async t=>{
 const {view,details,nodes}=basisFixture(t);let reads=0;view.app.api=async()=>{reads++;return packet();};details.open=true;await view.loadBasis();assert.equal(reads,1);
 view.app.dirty=true;view.render();assert.equal(view.basis,null);assert.match(nodes.get('[data-hc-basis-headline]').textContent,/保存/);await view.loadBasis();assert.equal(reads,1);
 view.app.dirty=false;view.app.layout.rooms[0].spaceId='synthetic-changed';await view.loadBasis();assert.equal(reads,1);
 view.app.saved.rooms=[];await view.loadBasis();assert.equal(reads,1);
});
test('wrong scope, expired, executable and malformed packets display retry without presenting stale evidence',async t=>{
 for(const patch of [{scope:{roomId:'wrong',spaceId:'synthetic-area'}},{scope:{roomId:'synthetic-room',spaceId:'wrong'}},{expiresAt:Date.now()-1},{executable:true},{mode:'auto'},{summary:{headline:{internal:'object'},lines:[]}}]){
  const {view,details,nodes}=basisFixture(t);details.open=true;view.app.api=async()=>packet(patch);await view.loadBasis();
  assert.equal(view.basis,null);assert.equal(nodes.get('[data-hc-basis-lines]').children.length,0);assert.equal(nodes.get('[data-hc-basis-retry]').hidden,false);assert.match(nodes.get('[data-hc-basis-headline]').textContent,/重试/);
 }
});
test('saved revision changes invalidate an in-flight packet even when room association is unchanged',async t=>{
 const {view,details}=basisFixture(t);details.open=true;let resolve;view.app.api=()=>new Promise(r=>resolve=r);const pending=view.loadBasis();view.app.saved.revision++;resolve(packet());await pending;assert.equal(view.basis,null);
});
test('expiry clears and incoming changes mark a historical snapshot without automatic memory rereads',async t=>{
 const {view,details,nodes}=basisFixture(t);details.open=true;let reads=0;view.app.api=async path=>{if(path.includes('agent-context')){reads++;return packet({expiresAt:Date.now()+15});}return {rooms:[]};};
 await view.loadBasis();await new Promise(r=>setTimeout(r,45));assert.equal(view.basis,null);assert.equal(nodes.get('[data-hc-basis-retry]').hidden,false);assert.equal(reads,1);
 await view.loadBasis();assert.equal(reads,2);view.invalidate();assert.ok(view.basis);assert.equal(view.basisHistorical,true);assert.equal(nodes.get('[data-hc-basis-retry]').hidden,false);assert.match(nodes.get('[data-hc-basis-snapshot]').textContent,/上次读取.*待重新核对/);assert.equal(reads,2);
});

const currentRoom=()=>({id:'synthetic-room',spaceId:'synthetic-area',devices:[{entityId:'light.synthetic',state:'on',freshness:'fresh',available:true,observedAt:100}],occupancy:{value:'occupied',freshness:'fresh',observedAt:100,sources:[{adapter:'ha',eventId:'observation-a'}]},people:[],recentChanges:[]});
test('identical room observations retain a visibly historical snapshot while ignoring clocks and other rooms',async t=>{
 const {view,details,nodes}=basisFixture(t);details.open=true;view.state={rooms:[currentRoom()],connection:{state:'online',transport:'events'},revision:'a',generatedAt:100};let agentReads=0;
 view.app.api=async path=>{if(path.includes('agent-context')){agentReads++;return packet();}return {rooms:[{...currentRoom(),devices:[{...currentRoom().devices[0],observedAt:200}],occupancy:{...currentRoom().occupancy,observedAt:200,sources:[{adapter:'ha',eventId:'observation-b'}]}},{id:'synthetic-unrelated',occupancy:{value:'vacant'}}],connection:{state:'online',transport:'events'},revision:'b',generatedAt:200};};
 await view.loadBasis();const expiry=view.basis.expiresAt;view.invalidate();assert.equal(view.basisHistorical,true);assert.equal(nodes.get('[data-hc-basis-snapshot]').hidden,false);
 clearTimeout(view.timer);view.timer=null;await view.refresh();assert.ok(view.basis);assert.equal(view.basisHistorical,true);assert.equal(view.basis.expiresAt,expiry);assert.equal(agentReads,1);assert.equal(view.basisChecking,false);
});
test('actual selected-room changes, provenance/history, disconnection or read failure remove the old snapshot',async t=>{
 for(const mode of ['value','identity','source','history','offline','failure']){
  const {view,details}=basisFixture(t);details.open=true;view.state={rooms:[currentRoom()],connection:{state:'online',transport:'events'}};
  view.app.api=async()=>packet();await view.loadBasis();view.invalidate();clearTimeout(view.timer);view.timer=null;
  const next=structuredClone(view.state),room=next.rooms[0];
  if(mode==='value')room.devices[0].state='off';
  if(mode==='identity')room.people=[{id:'synthetic-person',identity:{status:'unknown'},freshness:'fresh'}];
  if(mode==='source')room.occupancy.sources=[{adapter:'vision'}];
  if(mode==='history')room.recentChanges=[{id:'new-change',label:'示例灯关闭',occurredAt:200}];
  if(mode==='offline')next.connection.state='offline';
  view.app.api=async()=>{if(mode==='failure')throw Error('synthetic');return next;};
  await view.refresh();assert.equal(view.basis,null,mode);
 }
});
test('semantic comparison never ignores meaningful change timestamps in retained history',()=>{
 const a={rooms:[{...currentRoom(),recentChanges:[{id:'a',occurredAt:100,label:'示例变化'}]}],connection:{state:'online'}};
 const b=structuredClone(a);b.rooms[0].recentChanges[0].occurredAt=200;assert.notEqual(roomBasisSignature(a,'synthetic-room'),roomBasisSignature(b,'synthetic-room'));
});

test('stable basis ticks preserve DOM nodes and avoid repeated live announcements',async t=>{
 const {view,details,nodes}=basisFixture(t);details.open=true;view.app.api=async()=>packet();await view.loadBasis();
 const lines=nodes.get('[data-hc-basis-lines]'),first=lines.children[0];let replacements=0;const replace=lines.replaceChildren.bind(lines);lines.replaceChildren=()=>{replacements++;replace();};
 for(let i=0;i<15;i++)view.tick();assert.equal(lines.children[0],first);assert.equal(replacements,0);
 view.basisHistorical=true;view.renderBasis();assert.equal(replacements,1);assert.match(nodes.get('[data-hc-basis-snapshot]').textContent,/上次读取/);
});

function planPacket(extra={}){return {schemaVersion:1,mode:'observe',executable:false,scope:{roomId:'synthetic-room',spaceId:'synthetic-area'},contextId:'synthetic-context',planId:'synthetic-plan',generatedAt:Date.now(),expiresAt:Date.now()+30000,provider:{kind:'local',status:'local',modelEligible:true},budget:{modelCalls:0},steps:[{id:'suggestion-a',title:'建议核对照明',reason:'当前空间的占用仍待确认',evidenceRefs:['synthetic-ref'],expectedResult:'补齐依据后再判断',executable:false}],blockers:[],gaps:[],...extra};}
function planFixture(t){const f=basisFixture(t);f.details=f.view.q('[data-hc-plan]');f.details.open=true;f.view.state={rooms:[currentRoom()],connection:{state:'online',transport:'events'}};const original=globalThis.HomeUI;t.after(()=>{globalThis.HomeUI=original;});globalThis.HomeUI={confirm:async()=>true};return f;}
test('action advice never posts implicitly and a local generation uses the narrow non-executing request',async t=>{
 const {view,details,nodes}=planFixture(t);let calls=0;view.app.api=async(path,options)=>{calls++;assert.equal(path,'/api/home3d/agent-plan');const body=JSON.parse(options.body);assert.deepEqual(Object.keys(body).sort(),['consent','provider','requestId','roomId']);assert.equal(body.provider,'local');assert.equal(body.consent,false);return planPacket();};
 view.renderPlan();view.tick();assert.equal(calls,0);await view.loadPlan();assert.equal(calls,1);assert.equal(view.plan.executable,false);assert.match(nodes.get('[data-hc-plan-provider]').textContent,/未调用大模型/);assert.equal(nodes.get('[data-hc-plan-steps]').children[0].children[0].textContent,'建议核对照明');
 details.open=false;view.resetPlan();await view.loadPlan();assert.equal(calls,1);
});
test('model confirmation is per invocation and source changes during consent send no request',async t=>{
 const {view}=planFixture(t);let posts=0,resolve;view.app.api=async()=>{posts++;return planPacket();};await view.loadPlan();
 globalThis.HomeUI.confirm=()=>new Promise(r=>resolve=r);const pending=view.loadPlan('model');assert.equal(view.planConfirming,true);view.app.layout.rooms[0].spaceId='synthetic-different';resolve(true);await pending;assert.equal(posts,1);assert.equal(view.plan,null);
});
test('wrong or executable action plans never render as advice',async t=>{
 for(const patch of [{executable:true},{scope:{roomId:'wrong',spaceId:'synthetic-area'}},{expiresAt:Date.now()-1},{steps:[{id:'x',title:'x',reason:'x',expectedResult:'x',evidenceRefs:[],executable:true}]},{provider:{kind:'model',status:'selected'},budget:{modelCalls:1}},{budget:{modelCalls:2}}]){
  const {view,nodes}=planFixture(t);view.app.api=async()=>planPacket(patch);await view.loadPlan();assert.equal(view.plan,null);assert.equal(nodes.get('[data-hc-plan-steps]').children.length,0);assert.match(nodes.get('[data-hc-plan-status]').textContent,/重试/);
 }
});
test('model network fallback is historical, preserves original expiry and never claims zero billed attempts',async t=>{
 const {view,nodes}=planFixture(t);let calls=0;view.app.api=async()=>{if(++calls===1)return planPacket();throw Error('synthetic network');};await view.loadPlan();const expiresAt=view.plan.expiresAt;await view.loadPlan('model');
 assert.equal(calls,2);assert.equal(view.plan.expiresAt,expiresAt);assert.equal(view.planHistorical,true);assert.match(nodes.get('[data-hc-plan-status]').textContent,/上次本地建议/);assert.match(nodes.get('[data-hc-plan-provider]').textContent,/可能产生费用/);assert.doesNotMatch(nodes.get('[data-hc-plan-provider]').textContent,/未调用大模型/);
});
test('permission, conflict and cooldown HTTP failures clear the old plan without automatic fallback queries',async t=>{
 for(const status of [403,409,429]){const {view}=planFixture(t);let calls=0;view.app.api=async()=>{if(++calls===1)return planPacket();throw Object.assign(Error('synthetic'),{status});};await view.loadPlan();await view.loadPlan('model');assert.equal(calls,2);assert.equal(view.plan,null);}
});
test('explicit cancellation aborts the request and fences a late response without retrying',async t=>{
 const {view}=planFixture(t);let resolve,signal,calls=0;view.app.api=async(_path,options)=>{calls++;signal=options.signal;return new Promise(r=>resolve=r);};const pending=view.loadPlan();view.cancelPlan();assert.equal(signal.aborted,true);resolve(planPacket());await pending;assert.equal(view.plan,null);assert.equal(calls,1);assert.match(view.planMessage,/已取消/);
});
test('advice content stays stable across ordinary ticks and expires without extending its lifetime',async t=>{
 const {view,nodes}=planFixture(t);let calls=0;view.app.api=async()=>{calls++;return planPacket({expiresAt:Date.now()+20});};await view.loadPlan();const steps=nodes.get('[data-hc-plan-steps]'),first=steps.children[0];for(let i=0;i<10;i++)view.tick();assert.equal(steps.children[0],first);await new Promise(r=>setTimeout(r,45));assert.equal(view.plan,null);assert.equal(calls,1);assert.match(nodes.get('[data-hc-plan-status]').textContent,/过期/);
});

test('a single local candidate needs no extra model choice or model request',async t=>{
 const {view,nodes}=planFixture(t);let calls=0;view.app.api=async()=>{calls++;return planPacket({provider:{kind:'local',status:'not-needed',modelEligible:false}});};
 view.renderPlan();assert.equal(nodes.get('[data-hc-plan-model]').hidden,true);await view.loadPlan();assert.equal(nodes.get('[data-hc-plan-model]').hidden,true);assert.match(nodes.get('[data-hc-plan-provider]').textContent,/无需模型调用/);
 globalThis.HomeUI.confirm=async()=>{throw Error('should not ask');};await view.loadPlan('model');assert.equal(calls,1);assert.equal(view.plan.budget.modelCalls,0);
});

function eligiblePacket(extra={}){return planPacket({handoff:{receiptId:'synthetic-receipt',status:'eligible',reason:'已有照明范围匹配，尚未派发',definitionId:'synthetic-definition',expiresAt:Date.now()+20000},...extra});}
async function handoffFixture(t,{consent=true,response={mode:'execute',status:'verified',reason:'设备已回读',verified:true,runId:'synthetic-run',deviceAction:true}}={}){
 const f=planFixture(t),calls=[];globalThis.HomeUI.confirm=async()=>consent;
 f.view.app.api=async(path,options)=>{calls.push({path,options});return path==='/api/home3d/agent-plan'?eligiblePacket():response;};await f.view.loadPlan();return {...f,calls};
}
test('authorization compatibility is read-only and handoff requires a separate explicit confirmation',async t=>{
 const {view,calls,nodes}=await handoffFixture(t,{consent:false});view.renderPlan();view.tick();assert.equal(calls.length,1);assert.match(nodes.get('[data-hc-plan-handoff-status]').textContent,/本次仅观察/);assert.equal(nodes.get('[data-hc-plan-handoff]').hidden,false);
 await view.loadHandoff();assert.equal(calls.length,1);assert.equal(view.handoffSubmitted,false);
});
test('handoff submits only the receipt and correlation id, and displays verification only from the server',async t=>{
 const {view,calls,nodes}=await handoffFixture(t);await view.loadHandoff();assert.equal(calls.length,2);assert.equal(calls[1].path,'/api/home3d/agent-plan/handoff');const body=JSON.parse(calls[1].options.body);assert.deepEqual(Object.keys(body).sort(),['mode','receiptId','requestId']);assert.equal(body.mode,'execute');assert.equal(body.receiptId,'synthetic-receipt');assert.match(nodes.get('[data-hc-plan-handoff-result]').textContent,/状态已回读验证/);assert.equal(nodes.get('[data-hc-plan-history]').hidden,false);await view.loadHandoff();assert.equal(calls.length,2);
});
test('unconfirmed or observe-only responses never appear as verified device execution',async t=>{
 for(const response of [{mode:'execute',status:'verified',verified:false,reason:'状态等待回读'},{mode:'observe',status:'verified',verified:true,reason:'只完成观察'}]){
  const {view,nodes}=await handoffFixture(t,{response});await view.loadHandoff();assert.doesNotMatch(nodes.get('[data-hc-plan-handoff-result]').textContent,/状态已回读验证/);
 }
});
test('blocked, unavailable, expired or dirty receipts cannot trigger a handoff',async t=>{
 for(const mode of ['observe','blocked','unavailable','expired','dirty','edit']){
  const {view,calls}=await handoffFixture(t);if(['observe','blocked','unavailable'].includes(mode))view.plan.handoff.status=mode;if(mode==='expired')view.plan.handoff.expiresAt=Date.now()-1;if(mode==='dirty')view.app.dirty=true;if(mode==='edit')view.app.edit=true;await view.loadHandoff();assert.equal(calls.length,1,mode);
 }
});
test('metadata heartbeat during confirmation remains usable but actual semantic changes prevent the request',async t=>{
 for(const mode of ['heartbeat','semantic']){
  const {view,calls}=await handoffFixture(t);let resolve;globalThis.HomeUI.confirm=()=>new Promise(r=>resolve=r);const pending=view.loadHandoff();
  if(mode==='heartbeat')view.invalidate();else view.state.rooms[0].devices[0].state='off';resolve(true);await pending;assert.equal(calls.length,mode==='heartbeat'?2:1);
 }
});
test('a late handoff result after room changes is discarded and cannot issue another request',async t=>{
 const {view,calls,nodes}=await handoffFixture(t);let resolve,signal;view.app.api=async(path,options)=>{calls.push({path,options});signal=options.signal;return new Promise(r=>resolve=r);};
 const pending=view.loadHandoff();await Promise.resolve();assert.equal(view.handoffLoading,true);view.selectRoom('synthetic-other');assert.equal(signal.aborted,true);resolve({mode:'execute',status:'verified',verified:true,reason:'late'});await pending;assert.equal(view.handoffResult,null);assert.doesNotMatch(nodes.get('[data-hc-plan-handoff-result]').textContent,/状态已回读验证/);assert.equal(calls.length,2);
});
test('an unknown handoff result offers history and never retries the same receipt automatically',async t=>{
 const {view,calls,nodes}=await handoffFixture(t);view.app.api=async(path,options)=>{calls.push({path,options});throw Error('synthetic network');};await view.loadHandoff();assert.match(nodes.get('[data-hc-plan-handoff-result]').textContent,/结果待核对/);assert.equal(nodes.get('[data-hc-plan-history]').hidden,false);view.tick();view.renderPlan();await view.loadHandoff();assert.equal(calls.length,2);
});
test('revocation during handoff clears advice and never restores the old authorization display',async t=>{
 const {view,nodes}=await handoffFixture(t);view.app.api=async()=>{throw Object.assign(Error('synthetic revoked'),{status:403});};await view.loadHandoff();assert.equal(view.plan,null);assert.equal(nodes.get('[data-hc-plan-steps]').children.length,0);assert.match(nodes.get('[data-hc-plan-status]').textContent,/权限或条件已变化/);
});

test('a completed handoff keeps only a generic records link after new room facts invalidate advice',async t=>{
 const {view,nodes}=await handoffFixture(t);await view.loadHandoff();assert.equal(view.handoffResult.verified,true);
 const next=structuredClone(view.state);next.rooms[0].devices[0].state='off';view.app.api=async()=>next;await view.refresh();
 assert.equal(view.plan,null);assert.equal(view.handoffResult,null);assert.equal(nodes.get('[data-hc-plan-steps]').children.length,0);assert.equal(nodes.get('[data-hc-plan-history]').hidden,false);assert.match(nodes.get('[data-hc-plan-status]').textContent,/本次提交结果请在运行记录查看/);assert.doesNotMatch(nodes.get('[data-hc-plan-handoff-result]').textContent,/已回读验证/);
});
test('a handoff response arriving after its receipt expiry is never shown as current verification',async t=>{
 const {view,nodes}=await handoffFixture(t);let resolve;view.app.api=async()=>new Promise(r=>resolve=r);const pending=view.loadHandoff();await Promise.resolve();view.plan.handoff.expiresAt=Date.now()-1;resolve({mode:'execute',status:'verified',verified:true,reason:'synthetic late'});await pending;assert.equal(view.handoffResult,null);assert.equal(nodes.get('[data-hc-plan-history]').hidden,false);assert.doesNotMatch(nodes.get('[data-hc-plan-handoff-result]').textContent,/已回读验证/);
});

test('the submitted light turning on before the response removes old advice without aborting authoritative readback',async t=>{
 const {view,nodes}=planFixture(t);view.state.rooms[0].devices[0].state='off';let resolve,signal,posts=0;
 const changed=structuredClone(view.state);changed.rooms[0].devices[0].state='on';changed.rooms[0].devices[0].observedAt=Date.now()+1;changed.rooms[0].recentChanges=[{id:'synthetic-own-change',occurredAt:Date.now(),label:'示例灯开启'}];
 view.app.api=async(path,options)=>{if(path==='/api/home3d/agent-plan')return eligiblePacket();if(path==='/api/home3d/context')return changed;posts++;signal=options.signal;return new Promise(r=>resolve=r);};
 await view.loadPlan();const pending=view.loadHandoff();await Promise.resolve();await view.refresh();
 assert.equal(signal.aborted,false);assert.equal(view.plan,null);assert.equal(view.handoffDetached,true);assert.equal(nodes.get('[data-hc-plan-steps]').children.length,0);assert.equal(nodes.get('[data-hc-plan-handoff]').hidden,true);
 resolve({mode:'execute',status:'verified',verified:true,reason:'本次运行已回读',runId:'synthetic-verified-run'});await pending;
 assert.equal(posts,1);assert.equal(view.plan,null);assert.equal(view.handoffResult.verified,true);assert.equal(view.handoffHistorical,true);assert.doesNotMatch(nodes.get('[data-hc-plan-status]').textContent,/正在等待/);assert.match(nodes.get('[data-hc-plan-handoff-result]').textContent,/本次提交已回读确认，当前状态以空间显示为准/);assert.equal(nodes.get('[data-hc-plan-history]').hidden,false);assert.equal(nodes.get('[data-hc-plan-handoff]').hidden,true);
 await view.loadHandoff();assert.equal(posts,1);
});
test('detached submitted requests still abort on source, offline, layout, edit, hidden or closed-room boundaries',async t=>{
 for(const mode of ['source','offline','layout','edit','hidden','close']){
  const {view,details}=await handoffFixture(t);let resolve,signal;view.app.api=async(path,options)=>{if(path==='/api/home3d/context'){const next=structuredClone(view.state);if(mode==='source')next.rooms[0].occupancy.sources=[{adapter:'synthetic-other-source'}];if(mode==='offline')next.connection.state='offline';return next;}signal=options.signal;return new Promise(r=>resolve=r);};
  const pending=view.loadHandoff();await Promise.resolve();view.detachPendingHandoff();
  if(['source','offline'].includes(mode))await view.refresh();
  if(mode==='layout'){view.app.saved.revision++;view.renderPlan();}
  if(mode==='edit'){view.app.edit=true;view.renderPlan();}
  if(mode==='hidden'){document.hidden=true;view.renderPlan();}
  if(mode==='close'){details.open=false;view.resetPlan();view.renderPlan();}
  assert.equal(signal.aborted,true,mode);resolve({mode:'execute',status:'verified',verified:true,reason:'synthetic late'});await pending;assert.equal(view.handoffResult,null,mode);document.hidden=false;
 }
});
test('a direct current-room fact update during the response is historical rather than a blanket stale execution failure',async t=>{
 const {view,nodes}=await handoffFixture(t);let resolve;view.app.api=async()=>new Promise(r=>resolve=r);const pending=view.loadHandoff();await Promise.resolve();view.state.rooms[0].devices[0].state='off';resolve({mode:'execute',status:'verified',verified:true,reason:'已回读本次结果'});await pending;assert.equal(view.plan,null);assert.equal(view.handoffHistorical,true);assert.match(nodes.get('[data-hc-plan-handoff-result]').textContent,/本次提交已回读确认/);
});


test('room summary distinguishes held motion and pending absence and discards stale phase labels',()=>{
 const observedAt=Date.now(),room={occupancy:{value:'occupied',phase:'motion-held',freshness:'fresh',observedAt,label:'可能仍有人'}};
 assert.equal(roomContextSummary(room).occupancy,'可能仍有人');
 room.occupancy={value:'unknown',phase:'absence-pending',freshness:'fresh',observedAt,label:'等待离开确认'};
 assert.equal(roomContextSummary(room).occupancy,'等待离开确认');
 assert.equal(roomContextSummary(room,{stale:true}).occupancy,'空间状态待确认');
 room.occupancy.freshness='stale';assert.equal(roomContextSummary(room).occupancy,'空间状态待确认');
});
