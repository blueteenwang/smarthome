import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createAnalyticsFlows} from '../product-analytics-flow.mjs';
import {createProductAnalytics} from '../product-analytics.mjs';
import {createAnalyticsReceipts} from '../product-analytics-receipts.mjs';
import {sanitizeProductEvent} from '../product-analytics-schema.mjs';

function flowFixture(){let count=0,clock=1000;const events=[],timers=new Map(),listeners={};const document={hidden:false,addEventListener:(name,fn)=>listeners[name]=fn,removeEventListener(){}};
 const window={performance:{now:()=>clock},setTimeout:fn=>{timers.set(++count,fn);return count;},clearTimeout:id=>timers.delete(id)};
 const flows=createAnalyticsFlows({window,document,id:()=> (++count).toString(16).padStart(32,'0'),emit:(name,params)=>{events.push({name,params});return true;}});return{flows,events,document,listeners,timers,advance:n=>clock+=n};
}
test('independent: changing session invalidates all old handles, including completed verification and diagnostics',()=>{
 const f=flowFixture(),pending=f.flows.begin('layout_save'),command=f.flows.beginEvent('command',{device_type:'light',action_class:'power',control_surface:'shared_controls'}),diagnostic=f.flows.diagnose('connection');
 f.flows.finish(command,{outcome:'accepted',verification:'unsupported'});f.flows.error(pending,{error_code:'SAVE_FAILED'});f.flows.clear();const count=f.events.length;
 assert.equal(f.flows.finish(pending,{outcome:'success'}),false);assert.equal(f.flows.error(pending,{error_code:'SAVE_FAILED'}),false);assert.equal(f.flows.friction(diagnostic,{signal_type:'repeated_validation'}),false);assert.equal(f.flows.recover(pending,{recovery_method:'retry',outcome:'resolved'}),false);assert.equal(f.flows.verify(command,{outcome:'confirmed',verification:'confirmed'}),false);assert.equal(f.events.length,count);
});
test('independent: ordinary successes do not count as retry loops, an explicit failed chain does',()=>{
 const f=flowFixture();for(let i=0;i<4;i++)f.flows.finish(f.flows.begin('layout_save'),{outcome:'success'});
 assert.equal(f.events.filter(x=>x.name==='friction_signal').length,0);
 let previous;for(let i=0;i<3;i++){const next=f.flows.begin('connection',{retry_of:previous});f.flows.finish(next,{outcome:'failure'});previous=next;}
 const retries=f.events.filter(x=>x.name==='friction_signal'&&x.params.signal_type==='retry_loop');assert.equal(retries.length,1);
});
test('independent: hidden waiting time never triggers a visible-wait friction event',()=>{
 const f=flowFixture();const h=f.flows.begin('agent_request');f.document.hidden=true;f.listeners.visibilitychange();f.advance(60000);assert.equal(f.timers.size,0);f.document.hidden=false;f.listeners.visibilitychange();f.flows.finish(h,{outcome:'success'});
 const result=f.events.find(x=>x.name==='task_result');assert.equal(result.params.visible_wait_ms,0);assert.equal(result.params.duration_ms,60000);assert.equal(f.events.filter(x=>x.name==='friction_signal').length,0);
});
test('independent: final gtag payload excludes poisoned request, household and error data',async()=>{
 const scripts=[],calls=[],listeners={},timers=new Map();let counter=0;
 const metadata={appVersion:'0.3.1',environment:'test',releaseChannel:'test'},installId='00000000-0000-4000-8000-000000000001';
 const window={crypto:webcrypto,location:{pathname:'/',href:'https://synthetic-private.invalid/?token=synthetic-secret'},performance:{now:()=>1000},addEventListener:(name,fn)=>listeners[name]=fn,removeEventListener(){},setTimeout:fn=>{timers.set(++counter,fn);return counter;},clearTimeout:id=>timers.delete(id)};
 const document={title:'synthetic-private-household',hidden:false,documentElement:{dataset:{view:'home'}},createElement:()=>({remove(){}}),head:{append:s=>scripts.push(s)},addEventListener(){},removeEventListener(){}};
 const request=async endpoint=>({ok:true,status:200,json:async()=>endpoint.endsWith('/bootstrap')?{measurementId:'G-SYNTHETIC01',...metadata}:endpoint.endsWith('/context')?{enabled:true,installId,...metadata,serverTime:Date.UTC(2026,11,12)}:{receipts:[]}});
 const analytics=createProductAnalytics({window,document,fetch:request});await analytics.initialize();scripts[0].onload();
 const h=analytics.begin('agent_request',{step:'query',prompt:'synthetic-secret',room:'synthetic-private-household'});analytics.error(h,{error_code:'MODEL_TIMEOUT',severity:'blocking',message:'synthetic-secret',stack:'synthetic-private-stack'});analytics.finish(h,{outcome:'uncertain',raw:'synthetic-secret'});
 analytics.track('device_selected',{device_type:'light',entity_id:'light.synthetic_private',room:'synthetic-private-household'});
 for(const command of window.dataLayer||[]){const row=[...command];if(row[0]==='event')calls.push(row);}
 assert.ok(calls.some(x=>x[1]==='product_error'));assert.ok(calls.some(x=>x[1]==='task_result'));assert.doesNotMatch(JSON.stringify(calls),/synthetic-secret|synthetic-private|synthetic_private|entity_id|prompt|stack/);
 for(const row of calls){assert.equal(row[2].schema_version,2);assert.equal(row[2].app_version,'0.3.1');assert.equal(row[2].environment,'test');assert.equal(row[2].page_referrer,'');assert.match(row[2].page_location,/^https:\/\/homesense\.example\//);assert.ok(Object.keys(row[2]).filter(k=>k!=='send_to').length<=24);}
 analytics.destroy();
});
test('independent: a revoked claim session cannot hand a receipt to the SDK',async()=>{
 let cleared=0;const sent=[];const receipts=createAnalyticsReceipts({context:()=>({installId:'00000000-0000-4000-8000-000000000001'}),request:async()=>({ok:false,status:401}),send:(...args)=>sent.push(args),onInvalidSession:()=>cleared++});
 assert.equal(await receipts.flush(),false);assert.equal(cleared,1);assert.deepEqual(sent,[]);
});
test('independent: logout while a claim response is pending fences the response',async()=>{
 let resolve;const waiting=new Promise(r=>resolve=r),sent=[];const installId='00000000-0000-4000-8000-000000000001';const receipts=createAnalyticsReceipts({context:()=>({installId}),request:async()=>waiting,send:(...args)=>sent.push(args)});
 const run=receipts.flush();receipts.invalidate();resolve({ok:true,json:async()=>({receipts:[{leaseId:'00000000-0000-4000-8000-000000000002',event:{name:'activation',params:{install_id:installId,event_id:'00000000-0000-4000-8000-000000000003',occurred_ms:1,activation_kind:'verified_device'}}}]})});
 assert.equal(await run,false);assert.deepEqual(sent,[]);
});
test('independent: a cancelled unsent command has a terminal result rather than silent loss',()=>{
 const result=sanitizeProductEvent('command_result',{outcome:'cancelled',device_type:'light',action_class:'power',control_surface:'shared_controls'});
 assert.equal(result?.outcome,'cancelled');
});
