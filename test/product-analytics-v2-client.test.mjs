import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductAnalytics,sanitizeProductEvent} from '../product-analytics.mjs';
import {createAnalyticsFlows} from '../product-analytics-flow.mjs';
const INSTALL='11111111-1111-4111-8111-111111111111',EVENT='22222222-2222-4222-8222-222222222222',LEASE='33333333-3333-4333-8333-333333333333';
const tick=()=>new Promise(r=>setImmediate(r));
function fixture({authenticated=true,receipt=false,claimStatus=200,contextEnabled=true}={}){
 let time=1797000000000,n=0,receiptSent=false;const scripts=[],calls=[],timers=new Map(),listeners={},docListeners={};
 const win={crypto:globalThis.crypto,performance:{now:()=>time},location:{pathname:'/',href:'https://synthetic-private.invalid/?token=secret'},addEventListener:(k,fn)=>listeners[k]=fn,removeEventListener(){},setTimeout:(fn,ms)=>(timers.set(++n,{fn,ms}),n),clearTimeout:id=>timers.delete(id)};
 const doc={hidden:false,documentElement:{dataset:{view:'home'}},addEventListener:(k,fn)=>docListeners[k]=fn,removeEventListener(){},createElement:()=>({remove(){}}),head:{append:s=>scripts.push(s)}};
 const fetch=async(url,opts={})=>{calls.push({url,opts});
  if(url.endsWith('/bootstrap'))return{ok:true,json:async()=>({measurementId:'G-SYNTHETIC01',appVersion:'0.4.0',environment:'test',releaseChannel:'test'})};
  if(url.endsWith('/context'))return authenticated?{ok:true,json:async()=>({enabled:contextEnabled,installId:INSTALL,appVersion:'0.4.0',environment:'test',releaseChannel:'test',serverTime:time})}:{ok:false,status:401};
  if(url.endsWith('/claim'))return{ok:claimStatus===200,status:claimStatus,json:async()=>({receipts:receipt&&!receiptSent?(receiptSent=true,[{leaseId:LEASE,event:{name:'install_seen',params:{event_id:EVENT,install_id:INSTALL,occurred_ms:time,first_run_kind:'upgrade',url:'synthetic-private-secret',raw:'secret'}}}]):[]})};
  return{ok:true,status:200,json:async()=>({ok:true})};
 };
 const a=createProductAnalytics({window:win,document:doc,fetch,now:()=>time});
 return {a,win,doc,scripts,calls,timers,listeners,docListeners,advance:ms=>time+=ms,events:()=>win.dataLayer?.filter(c=>c[0]==='event').map(c=>({name:c[1],params:c[2]}))||[],async ready(){await a.initialize();scripts.at(-1)?.onload();await tick();}};
}
test('v2 paired tasks use technical IDs, fixed context, strict results and once-only terminals',async()=>{
 const f=fixture();await f.ready();const h=f.a.begin('layout_save',{step:'save',room:'Synthetic private room'});f.advance(120);assert.equal(f.a.finish(h,{outcome:'success',message:'secret'}),true);assert.equal(f.a.finish(h,{outcome:'failure'}),false);
 const e=f.events().filter(e=>/^task_/.test(e.name));assert.equal(e.length,2);assert.equal(e[0].params.attempt_id,e[1].params.attempt_id);assert.equal(e[1].params.duration_ms,120);assert.equal(e[0].params.schema_version,2);assert.equal(e[0].params.install_id,INSTALL);assert.equal(e[0].params.environment,'test');assert.doesNotMatch(JSON.stringify(e),/secret|Synthetic private|synthetic-private/);
 assert.equal(f.a.track('command_result',{outcome:'confirmed'}),false);assert.equal(f.a.track('task_result',{task:'layout_save',outcome:'success'}),false);
});
test('unauthenticated bootstrap captures safe failures without installation identity',async()=>{
 const f=fixture({authenticated:false});await f.ready();const h=f.a.diagnose('account_setup',{step:'validate',error_code:'VALIDATION_FAILED'});assert.ok(h);const e=f.events().find(e=>e.name==='product_error');assert.equal(e.params.app_version,'0.4.0');assert.equal(e.params.environment,'test');assert.equal(e.params.install_id,undefined);assert.equal(e.params.attempt_id,undefined);assert.ok(e.params.episode_id);assert.equal(f.calls.some(c=>c.url.endsWith('/claim')),false);
});
test('session invalidation fences late task responses and clears queued old attempts',async()=>{
 const f=fixture();await f.ready();const h=f.a.begin('ha_connection',{step:'test'});f.a.error(h,{error_code:'HA_TIMEOUT'});f.a.finish(h,{outcome:'uncertain'});const count=f.events().length;f.listeners['homesense:session-changed']();assert.equal(f.a.finish(h,{outcome:'success'}),false);assert.equal(f.a.error(h,{error_code:'HA_TIMEOUT'}),false);assert.equal(f.a.recover(h,{recovery_method:'retry',outcome:'resolved'}),false);assert.equal(f.events().length,count);
});
test('three normal successful controls never produce retry-loop friction; explicit failed retries do',async()=>{
 const f=fixture();await f.ready();for(let i=0;i<3;i++){const h=f.a.beginEvent('command',{device_type:'light',control_action:'power',control_surface:'shared_controls'});f.a.finish(h,{outcome:'confirmed',verification:'confirmed'});}assert.equal(f.events().some(e=>e.name==='friction_signal'),false);
 let prior;for(let i=0;i<3;i++){const h=f.a.begin('ha_connection',{step:'test',retry_of:prior});f.a.finish(h,{outcome:'failure'});prior=h;}const signals=f.events().filter(e=>e.name==='friction_signal');assert.equal(signals.length,1);assert.equal(signals[0].params.signal_type,'retry_loop');
});
test('long wait uses visible task time, validation friction emits without fake task starts',async()=>{
 const f=fixture();await f.ready();const h=f.a.begin('layout_save',{step:'save',wait_ms:1000});const timer=[...f.timers.values()].at(-1);timer.fn();timer.fn();assert.equal(f.events().filter(e=>e.name==='friction_signal').length,1);f.a.finish(h,{outcome:'success'});
 const before=f.events().filter(e=>e.name==='task_start').length;for(let i=0;i<3;i++)f.a.diagnose('account_setup',{step:'validate'});assert.equal(f.events().filter(e=>e.name==='task_start').length,before);assert.equal(f.events().filter(e=>e.name==='friction_signal'&&e.params.signal_type==='repeated_validation').length,1);
});
test('late verification has one separate update and never duplicates command denominator',async()=>{
 const f=fixture();await f.ready();const h=f.a.beginEvent('command',{device_type:'light',control_action:'power',control_surface:'spatial_panel'});f.a.finish(h,{outcome:'accepted',verification:'unsupported'});assert.equal(f.a.verify(h,{outcome:'confirmed',verification:'confirmed'}),true);assert.equal(f.a.verify(h,{outcome:'confirmed',verification:'confirmed'}),false);assert.equal(f.events().filter(e=>e.name==='command_start').length,1);assert.equal(f.events().filter(e=>e.name==='command_result').length,1);const v=f.events().find(e=>e.name==='verification_update');assert.equal(v.params.origin,'system');
});
test('receipt handoff validates metadata, strips unknown fields and ACKs stable event ID',async()=>{
 const f=fixture({receipt:true});await f.ready();const event=f.events().find(e=>e.name==='install_seen');assert.ok(event);assert.equal(event.params.event_id,EVENT);assert.equal(event.params.install_id,INSTALL);assert.equal(event.params.origin,'system');assert.equal(event.params.first_run_kind,'upgrade');assert.doesNotMatch(JSON.stringify(event),/secret|raw|url/);const ack=f.calls.find(c=>c.url.endsWith('/ack'));assert.deepEqual(JSON.parse(ack.opts.body),{leaseId:LEASE,eventId:EVENT});
});
test('claim session failure clears installation context without claiming GA delivery',async()=>{
 const f=fixture({claimStatus:401});await f.ready();const h=f.a.begin('layout_save',{step:'save'});f.a.finish(h,{outcome:'success'});assert.equal(f.events().at(-1).params.install_id,undefined);assert.equal(f.calls.some(c=>c.url.endsWith('/ack')),false);
});
test('loading queue is bounded and reserves critical results over ordinary navigation',async()=>{
 const f=fixture();await f.a.initialize();for(let i=0;i<120;i++)f.a.track('feature_open',{feature:'devices'});const h=f.a.begin('layout_save',{step:'save'}); // ordinary start may be dropped at capacity; business remains independent.
 assert.equal(h,null);assert.equal(f.a.track('scene_error',{reason:'load'}),false);f.scripts[0].onload();assert.equal(f.events().filter(e=>e.name==='feature_open'&&e.params.feature==='devices').length,80);
});
test('SDK failed initialization retries only on later foreground actions, at most three times',async()=>{
 const f=fixture();await f.a.initialize();f.scripts[0].onerror();assert.equal(await f.a.initialize(),false);for(let i=0;i<2;i++){f.advance(300001);await f.a.initialize();f.scripts.at(-1).onerror();}f.advance(300001);assert.equal(await f.a.initialize(),false);assert.equal(f.scripts.length,3);f.scripts[0].onload();assert.equal(f.a.phase,'failed');
});
test('legacy start/result bridge is paired once while legacy-only rendering stays schema 1',async()=>{
 const f=fixture();await f.ready();f.a.track('task_start',{task:'space_setup'});f.a.track('task_result',{task:'space_setup',outcome:'success'});f.a.track('scene_ready',{duration_ms:10});const tasks=f.events().filter(e=>/^task_/.test(e.name));assert.equal(tasks.length,2);assert.equal(tasks[0].params.attempt_id,tasks[1].params.attempt_id);assert.equal(f.events().find(e=>e.name==='scene_ready').params.schema_version,1);
});
test('invalid required fields and private pseudo IDs cannot enter the schema',()=>{
 assert.equal(sanitizeProductEvent('task_start',{task:'Synthetic private room'}),null);assert.equal(sanitizeProductEvent('product_error',{error_code:'PRIVATE_MESSAGE',severity:'blocking'}),null);assert.equal(sanitizeProductEvent('friction_signal',{signal_type:'private'}),null);assert.deepEqual(sanitizeProductEvent('task_start',{task:'layout_save',attempt_id:'SyntheticPrivateName'}),{task:'layout_save'});
});
test('semantic navigation backtracking only signals an active foreground task',()=>{
 let n=0,t=0;const events=[],doc={hidden:false,addEventListener(){}};const flows=createAnalyticsFlows({emit:(name,p)=>(events.push({name,p}),true),id:()=>String(++n),window:{setTimeout:()=>1,clearTimeout(){}},document:doc,now:()=>t});
 flows.navigation('overview');for(const v of ['spaces','overview','spaces','overview','spaces','overview'])flows.navigation(v);assert.equal(events.length,0);
 const h=flows.begin('settings_save',{step:'save'});for(const v of ['spaces','overview','spaces','overview','spaces','overview'])flows.navigation(v);assert.equal(events.filter(e=>e.name==='friction_signal').length,1);assert.equal(events.at(-1).p.signal_type,'navigation_backtrack');flows.finish(h,{outcome:'success'});
 doc.hidden=true;const scope=flows.scope('layout_edit',{step:'save'});assert.equal(flows.friction(scope,{signal_type:'dirty_exit'}),false);flows.clear();doc.hidden=false;assert.equal(flows.friction(scope,{signal_type:'dirty_exit'}),false);
});
test('cross-tab session invalidation sends no identity and fences old handles',async()=>{
 const f=fixture();let channel;f.win.BroadcastChannel=class{constructor(name){this.name=name;this.messages=[];channel=this;}postMessage(data){this.messages.push(data);}close(){this.closed=true;}};
 // Channel is installed when the client is created; instantiate with the instrumented window.
 const a=createProductAnalytics({window:f.win,document:f.doc,fetch:async url=>url.endsWith('/context')?{ok:true,json:async()=>({enabled:true,installId:INSTALL,serverTime:1797000000000})}:url.endsWith('/claim')?{ok:true,json:async()=>({receipts:[]})}:{ok:true,json:async()=>({measurementId:'G-SYNTHETIC01'})},now:()=>1797000000000});
 await a.initialize();f.scripts.at(-1).onload();await tick();const h=a.begin('layout_save',{step:'save'});f.listeners['homesense:session-changed']();assert.deepEqual(channel.messages,['changed']);assert.equal(a.finish(h,{outcome:'success'}),false);const h2=a.scope('layout_edit',{step:'save'});channel.onmessage({data:'changed'});assert.equal(a.friction(h2,{signal_type:'dirty_exit'}),false);assert.deepEqual(channel.messages,['changed']);a.destroy();assert.equal(channel.closed,true);
});
test('critical terminal has reserved queue capacity and retains the original task pairing',async()=>{
 const f=fixture();await f.a.initialize();const h=f.a.begin('layout_save',{step:'save'});for(let i=0;i<100;i++)f.a.track('feature_open',{feature:'devices'});assert.equal(f.a.finish(h,{outcome:'success'}),true);f.scripts[0].onload();const tasks=f.events().filter(e=>/^task_/.test(e.name));assert.equal(tasks.length,2);assert.equal(tasks[0].params.attempt_id,tasks[1].params.attempt_id);assert.equal(tasks[1].params.outcome,'success');assert.ok(tasks[0].params.occurred_ms>0);
});
test('a started command cancelled before dispatch retains one cancelled terminal',async()=>{
 const f=fixture();await f.ready();const h=f.a.beginEvent('command',{device_type:'light',control_action:'power',control_surface:'spatial_panel'});assert.equal(f.a.finish(h,{outcome:'cancelled',verification:'unconfirmed'}),true);assert.equal(f.a.finish(h,{outcome:'uncertain'}),false);const e=f.events().filter(e=>e.name.startsWith('command_'));assert.equal(e.length,2);assert.equal(e[1].params.outcome,'cancelled');assert.equal(e[0].params.attempt_id,e[1].params.attempt_id);assert.equal(f.a.verify(h,{outcome:'confirmed',verification:'confirmed'}),false);
});
