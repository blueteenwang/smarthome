import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createProductAnalytics,sanitizeProductEvent} from '../product-analytics.mjs';
function fixture({config={measurementId:'G-SYNTHETIC01'},ok=true}={}) {
  const values=new Map(),scripts=[],requests=[],listeners={},timers=new Map();let n=0;
  const win={location:{pathname:'/',href:'https://synthetic-private.invalid/?token=secret'},localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},addEventListener:(k,fn)=>listeners[k]=fn,setTimeout:fn=>(timers.set(++n,fn),n),clearTimeout:id=>timers.delete(id)};
  const doc={title:'Private synthetic household',createElement:()=>({remove(){this.removed=true;}}),head:{append:s=>scripts.push(s)}};
  const request=async(...args)=>(requests.push(args),{ok,json:async()=>config});
  const analytics=createProductAnalytics({window:win,document:doc,fetch:request});
  return{analytics,win,scripts,requests,listeners,values,timers,commands:()=>win.dataLayer?.map(a=>[...a])||[]};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('product analytics starts without browser settings or storage access',async()=>{
 const f=fixture();f.win.localStorage.getItem=()=>{throw Error('storage unavailable');};await f.analytics.initialize();await tick();assert.equal(f.requests.length,2);assert.equal(f.scripts.length,1);f.scripts[0].onload();assert.equal(f.commands().filter(c=>c[0]==='event'&&c[1]==='app_open').length,1);assert.equal(f.analytics.setConsent,undefined);
});
test('obsolete browser preference does not gate automatic product telemetry',async()=>{
 const f=fixture();f.values.set('homesense.product-analytics.v1','disabled');await f.analytics.initialize();f.scripts[0].onload();assert.equal(f.analytics.track('scene_ready',{duration_ms:10}),true);
});
test('automatic telemetry sends only closed vocabulary and canonical context',async()=>{
 const f=fixture();await f.analytics.initialize();assert.equal(f.scripts[0].referrerPolicy,'no-referrer');f.analytics.track('device_command',{outcome:'confirmed',device_type:'light',duration_ms:51,entity_id:'secret',room:'Private synthetic household',url:f.win.location.href});assert.equal(f.analytics.track('private_event',{name:'secret'}),false);f.scripts[0].onload();const c=f.commands();assert.equal(c.find(c=>c[0]==='config')[2].send_page_view,false);assert.equal(c.find(c=>c[0]==='config')[2].allow_google_signals,false);assert.equal(c[0][2].ad_storage,'denied');assert.doesNotMatch(JSON.stringify(c),/synthetic-private|secret|Private synthetic household|entity_id/);assert.equal(c.at(-1)[2].device_type,'light');
});
test('SDK failure discards pending events and cannot be revived by a late load',async()=>{
 const f=fixture();await f.analytics.initialize();f.analytics.track('scene_ready',{duration_ms:20});f.scripts[0].onerror();f.scripts[0].onload();assert.equal(f.analytics.phase,'failed');assert.equal(await f.analytics.initialize(),false);assert.equal(f.requests.length,2);assert.equal(f.win['ga-disable-G-SYNTHETIC01'],true);assert.equal(f.commands().filter(c=>c[0]==='event').length,0);
});
test('disabled deployment destination and configuration failures do not load the SDK',async()=>{
 for(const options of [{config:{measurementId:''}},{config:{measurementId:'invalid'}},{ok:false}]){const f=fixture(options);assert.equal(await f.analytics.initialize(),false);assert.equal(f.scripts.length,0);assert.equal(f.analytics.track('scene_ready',{duration_ms:10}),false);}
});
test('bounded loading queue and repeated initialize never duplicate SDK or app-open',async()=>{
 const f=fixture();const boot=f.analytics.initialize();assert.equal(await f.analytics.initialize(),false);await boot;for(let i=0;i<30;i++)f.analytics.track('scene_ready',{duration_ms:i});f.scripts[0].onload();f.scripts[0].onload();assert.equal(f.scripts.length,1);assert.equal(f.commands().filter(c=>c[0]==='event'&&c[1]==='scene_ready').length,30);assert.equal(f.commands().filter(c=>c[0]==='event'&&c[1]==='app_open').length,1);
});
test('numeric bounds and task/action enums reject private or unbounded payloads',()=>{
 assert.equal(sanitizeProductEvent('layout_save',{outcome:'private',duration_ms:Infinity,raw:'secret'}),null);assert.deepEqual(sanitizeProductEvent('scene_ready',{duration_ms:999999999}),{duration_ms:3600000});assert.equal(sanitizeProductEvent('constructor',{}),null);assert.deepEqual(sanitizeProductEvent('task_start',{task:'agent_request',prompt:'secret'}),{task:'agent_request'});assert.deepEqual(sanitizeProductEvent('device_command',{outcome:'confirmed',device_type:'media_player',control_action:'source',control_surface:'spatial_panel',source:'Private source',entity_id:'media_player.synthetic_private',value:25}),{outcome:'confirmed',device_type:'media_player',control_action:'source',control_surface:'spatial_panel'});assert.deepEqual(sanitizeProductEvent('device_selected',{device_type:'camera',room:'Private',entity_id:'camera.synthetic_private'}),{device_type:'camera'});
});
test('SPA navigation emits fixed feature names only',async()=>{
 const f=fixture();let mutation;f.win.MutationObserver=class{constructor(callback){mutation=callback;}observe(){}};const doc={documentElement:{dataset:{view:'home'}},createElement:()=>({remove(){}}),head:{append:s=>f.scripts.push(s)}};const a=createProductAnalytics({window:f.win,document:doc,fetch:async()=>({ok:true,json:async()=>({measurementId:'G-SYNTHETIC01'})})});await a.initialize();f.scripts[0].onload();doc.documentElement.dataset.view='spaces';mutation();mutation();doc.documentElement.dataset.view='secret-private-room';mutation();const e=f.commands().filter(c=>c[1]==='feature_open');assert.equal(e.length,2);assert.equal(e[0][2].feature,'overview');assert.equal(e[1][2].feature,'spaces');assert.doesNotMatch(JSON.stringify(f.commands()),/secret-private-room/);
});
test('existing unrelated tags are never reused as a product-data queue',async()=>{
 const f=fixture();f.win.dataLayer=[{private:'secret'}];assert.equal(await f.analytics.initialize(),false);assert.equal(f.scripts.length,0);assert.equal(f.analytics.phase,'failed');
});
test('account page has no product-analytics settings or permission controls',()=>{
 const html=fs.readFileSync(new URL('../account.html',import.meta.url),'utf8');assert.doesNotMatch(html,/productAnalyticsConsent|setProductAnalyticsConsent|帮助改进 HomeSense/);assert.match(html,/src="\/product-analytics.mjs"/);
});
