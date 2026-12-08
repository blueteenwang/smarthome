import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {careCycleLines,roomBasisSignature,roomHandoffSourceSignature} from '../home3d/household-context.mjs';
const clock=Date.now();
const cycle=(extra={})=>({id:'synthetic-cycle',revision:1,state:'proposed',executable:false,expiresAt:clock+30000,judgment:{status:'supported',summary:'存在与照度观察支持补光',evidenceRefs:['synthetic-event']},goal:{kind:'lighting-comfort',summary:'保持演示空间照明',successCriteria:['核对灯具状态','实际舒适度仍需观察'],stopConditions:['人工接管后停止']},steps:[{id:'observe',kind:'observe',title:'读取状态',expectedResult:'获得新鲜依据'},{id:'delegate',kind:'delegate-authorized',title:'核对原授权后交接',expectedResult:'取得原运行结果'}],...extra});
function state(){return {connection:{state:'online'},rooms:[{id:'synthetic-room',spaceId:'synthetic-space',occupancy:{value:'occupied'},devices:[{entityId:'light.synthetic',state:'on',source:'ha'}],recentChanges:[]}]};}
function fixture(api){
 const nodes=new Map(),timers=new Map();let serial=0,now=clock;
 const element=()=>({open:false,hidden:false,children:[],dataset:{},textContent:'',replaceChildren(){this.children=[];},append(...values){this.children.push(...values);}});
 const document={hidden:false,createElement:element};class Clock extends Date{static now(){return now;}}
 const realm=vm.createContext({document,Date:Clock,AbortController,JSON,Number,Object,Set,Math,setTimeout:(callback,delay)=>{timers.set(++serial,{callback,delay});return serial;},clearTimeout:id=>timers.delete(id)});
 const source=fs.readFileSync(new URL('../home3d/household-context.mjs',import.meta.url),'utf8').replace(/^import[^\n]*\n/gm,'').replace(/\bexport /g,'');
 vm.runInContext(source+'\nglobalThis.View=HouseholdContextView;',realm);
 const view=Object.create(realm.View.prototype),rooms=[{id:'synthetic-room',spaceId:'synthetic-space'}];
 Object.assign(view,{active:true,roomId:'synthetic-room',sequence:0,host:{hidden:false},state:state(),checkedAt:clock,details:{open:true},app:{edit:false,dirty:false,layout:{revision:1,rooms},saved:{revision:1,rooms:structuredClone(rooms)},user:{id:'synthetic-admin',memberId:'synthetic-member'},api},q:key=>{if(!nodes.has(key))nodes.set(key,element());return nodes.get(key);}});
 view.q('[data-hc-plan]').open=true;
 return {view,nodes,timers,document,advance:ms=>now+=ms,fireTimers(){for(const [id,timer]of [...timers]){timers.delete(id);timer.callback();}}};
}
const history=(cycles=[cycle()])=>({schemaVersion:1,scope:{roomId:'synthetic-room',spaceId:'synthetic-space'},generatedAt:clock,cycles});

test('care display separates inference, goal, bounded workflow and actual verification limits',()=>{
 assert.deepEqual(careCycleLines(),[]);
 assert.match(careCycleLines({...cycle(),executable:true})[0],/暂不可用/);
 const text=careCycleLines(cycle({state:'verified',reason:'<script>synthetic</script>'}),{now:clock}).join('\n');
 assert.match(text,/情境判断（推断/);assert.match(text,/照顾目标/);assert.match(text,/计划步骤/);assert.match(text,/实际舒适度仍需/);assert.match(text,/<script>/);
 assert.match(careCycleLines(cycle({expiresAt:clock-1}),{now:clock})[0],/过期/);
 assert.ok(careCycleLines(cycle({state:'uncertain'}),{now:clock}).some(row=>row.includes('不会自动重试')));
 assert.match(careCycleLines(cycle({judgment:{status:'supported',decision:'hold',summary:'当前照明已足够'}}),{now:clock})[0],/保持现状，无需调整/);
 const evidenceRows=careCycleLines(cycle({judgment:{status:'supported',evidence:Array.from({length:10},()=>({label:'演示照度',value:25,unit:'lx',observedAt:clock}))}}),{now:clock});assert.equal(evidenceRows.filter(row=>row.startsWith('当时依据：')).length,3);assert.ok(evidenceRows.some(row=>row.includes('25lx')));
 const huge=cycle({steps:Array.from({length:100},()=>({kind:'observe',title:'x'.repeat(1000)}))});
 assert.equal(careCycleLines(huge).filter(row=>row.startsWith('计划步骤')).length,6);
 assert.ok(careCycleLines(huge).every(row=>row.length<400));
});

test('care history does not request while closed, hidden, inactive, editing or unsaved',async()=>{
 for(const mutate of [f=>f.view.q('[data-hc-plan]').open=false,f=>f.view.details.open=false,f=>f.document.hidden=true,f=>f.view.active=false,f=>f.view.app.edit=true,f=>f.view.app.dirty=true]){
  let calls=0;const f=fixture(async()=>{calls++;return history();});mutate(f);await f.view.loadCareHistory();assert.equal(calls,0);
 }
});

test('history uses only bounded GET and textContent, preserving no executable controls from history',async()=>{
 const calls=[],f=fixture(async(...args)=>{calls.push(args);return history(Array.from({length:8},()=>cycle({goal:{summary:'<img onerror=synthetic>'}})));});
 await f.view.loadCareHistory();assert.equal(calls.length,1);assert.match(calls[0][0],/^\/api\/home3d\/care-cycles\?roomId=synthetic-room$/);assert.equal(calls[0][1].method,undefined);
 const list=f.view.q('[data-hc-care-records]');assert.equal(list.children.length,5);assert.ok(list.children[0].children.some(p=>p.textContent.includes('<img onerror=synthetic>')));assert.equal(list.children[0].innerHTML,undefined);
 await f.view.loadCareHistory();assert.equal(calls.length,1);assert.equal(f.view.handoffAllowed(),false);
});

test('late room, source, principal, closed panel and revoked-history results cannot cross UI boundaries',async()=>{
 for(const mutate of [f=>{f.view.roomId='synthetic-other';f.view.resetCareHistory();},f=>f.view.state.connection.state='offline',f=>f.view.app.user.id='synthetic-other-user',f=>f.view.q('[data-hc-plan]').open=false]){
  let release;const f=fixture(()=>new Promise(resolve=>release=resolve));const pending=f.view.loadCareHistory();mutate(f);release(history());await pending;assert.equal(f.view.careHistory,null);
 }
 const f=fixture(async()=>{throw Object.assign(Error('revoked'),{status:403});});f.view.carePlanningEnabled=true;await f.view.loadCareHistory();assert.equal(f.view.careHistoryError,true);assert.equal(f.view.carePlanningEnabled,false);
});

test('invalid or stale history fails with retry and cached queries expire without reviving receipts',async()=>{
 for(const extra of [{scope:{roomId:'wrong',spaceId:'wrong'}},{generatedAt:clock+100000},{cycles:[cycle({executable:true})]},{cycles:Array.from({length:21},()=>cycle())}]){
  const f=fixture(async()=>({...history(),...extra}));await f.view.loadCareHistory();assert.equal(f.view.careHistory,null);assert.equal(f.view.careHistoryError,true);
 }
 const f=fixture(async()=>history());await f.view.loadCareHistory();f.advance(60001);f.view.renderCareHistory();assert.equal(f.view.careHistory,null);assert.match(f.view.q('[data-hc-care-status]').textContent,/重试/);
});

test('automatic replanning is feature-gated, local-only, debounced and never retries an uncertain handoff',()=>{
 const calls=[],f=fixture(async()=>{throw Error('No network expected');});f.view.loadPlan=provider=>calls.push(provider);
 const signature=roomBasisSignature(f.view.state,f.view.roomId);
 f.view.scheduleCareReplan(signature);assert.equal(f.timers.size,0);
 f.view.carePlanningEnabled=true;f.view.plan={careCycle:cycle()};
 f.view.scheduleCareReplan(signature);f.view.scheduleCareReplan(signature);assert.equal(f.timers.size,1);
 f.fireTimers();assert.deepEqual(calls,['local']);f.view.scheduleCareReplan(signature);assert.equal(f.timers.size,0);
 for(const condition of ['submitted','verifying','uncertain']){const pending=fixture(async()=>{throw Error('No execution expected');});pending.view.carePlanningEnabled=true;pending.view.plan={careCycle:cycle({state:condition})};pending.view.scheduleCareReplan(roomBasisSignature(pending.view.state,pending.view.roomId));assert.equal(pending.timers.size,0);}
});

test('meaningful selected-room change refreshes only a previously viewed care plan; source change and in-flight action do not',async()=>{
 for(const condition of ['semantic','source','inflight']){
  const next=state();next.rooms[0].devices[0].state='off';if(condition==='source')next.sourceIdentity='synthetic-new-source';
  const calls=[],f=fixture(async()=>next);f.view.plan={careCycle:cycle()};f.view.planSemanticRead=roomBasisSignature(f.view.state,f.view.roomId);f.view.carePlanningEnabled=true;
  f.view.render=()=>{};f.view.renderPlan=()=>{};f.view.renderBasis=()=>{};f.view.loadPlan=provider=>calls.push(provider);
  if(condition==='inflight'){f.view.handoffLoading=true;f.view.handoffSubmitted=true;f.view.handoffScopeKey=f.view.basisKey();f.view.handoffSourceRead=roomHandoffSourceSignature(f.view.state,f.view.roomId);}
  await f.view.refresh();f.fireTimers();assert.deepEqual(calls,condition==='semantic'?['local']:[],condition);
 }
});
