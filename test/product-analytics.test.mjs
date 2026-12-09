import test from 'node:test';
import assert from 'node:assert/strict';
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
test('default opt-out makes no config, SDK, queue or event requests',async()=>{
  const f=fixture();assert.equal(await f.analytics.initialize(),false);assert.equal(f.analytics.track('scene_ready',{duration_ms:10}),false);
  assert.equal(f.requests.length,0);assert.equal(f.scripts.length,0);assert.equal(f.win.gtag,undefined);
});
test('opt-in sends only closed vocabulary and canonical context with automatic collection disabled',async()=>{
  const f=fixture();f.analytics.setConsent(true);await tick();
  assert.equal(f.requests.length,1);assert.equal(f.scripts.length,1);assert.equal(f.scripts[0].referrerPolicy,'no-referrer');
  f.analytics.track('device_command',{outcome:'confirmed',device_type:'light',duration_ms:51,entity_id:'secret',room:'Private synthetic household',url:f.win.location.href});
  assert.equal(f.analytics.track('private_event',{name:'secret'}),false);
  f.scripts[0].onload();const commands=f.commands();
  assert.equal(commands.find(c=>c[0]==='config')[2].send_page_view,false);
  assert.equal(commands.find(c=>c[0]==='config')[2].allow_google_signals,false);
  assert.equal(commands[0][2].ad_storage,'denied');
  assert.doesNotMatch(JSON.stringify(commands),/synthetic-private|secret|Private synthetic household|entity_id/);
  assert.equal(commands.filter(c=>c[0]==='event'&&c[1]==='app_open').length,1);
  assert.equal(commands.at(-1)[2].device_type,'light');
});
test('revoke during config or SDK load invalidates callbacks and queued events immediately',async()=>{
  for(const phase of['config','script']){
    const f=fixture();f.analytics.setConsent(true);if(phase==='script')await tick();
    f.analytics.track('scene_ready',{duration_ms:20});f.analytics.setConsent(false);await tick();
    f.scripts[0]?.onload();assert.equal(f.analytics.track('scene_ready',{duration_ms:30}),false);
    assert.equal(f.commands().filter(c=>c[0]==='event').length,0);
    if(phase==='script')assert.equal(f.win['ga-disable-G-SYNTHETIC01'],true);
  }
});
test('cross-tab revoke blocks events and SDK failure has no automatic retry',async()=>{
  const f=fixture();f.analytics.setConsent(true);await tick();f.scripts[0].onerror();
  assert.equal(f.analytics.phase,'failed');assert.equal(await f.analytics.initialize(),false);assert.equal(f.requests.length,1);
  f.values.set('homesense.product-analytics.v1','disabled');f.listeners.storage({key:'homesense.product-analytics.v1'});
  assert.equal(f.analytics.track('app_open',{surface:'overview'}),false);
});
test('numeric values are bounded and invalid schemas never become arbitrary payloads',()=>{
  assert.deepEqual(sanitizeProductEvent('layout_save',{outcome:'private',duration_ms:Infinity,raw:'secret'}),{});
  assert.deepEqual(sanitizeProductEvent('scene_ready',{duration_ms:999999999}),{duration_ms:300000});
  assert.equal(sanitizeProductEvent('constructor',{}),null);
  assert.deepEqual(sanitizeProductEvent('scene_error',{reason:'webgl',message:'secret'}),{reason:'webgl'});
});

test('unset destination reports unconfigured and blocked storage never silently opts in',async()=>{
  const f=fixture({config:{measurementId:''}});f.analytics.setConsent(true);await tick();
  assert.equal(f.analytics.getState().phase,'unconfigured');assert.equal(f.scripts.length,0);
  const blocked=fixture();blocked.win.localStorage.setItem=()=>{throw Error('blocked');};
  assert.equal(blocked.analytics.setConsent(true),false);assert.equal(blocked.analytics.getConsent(),false);
  assert.equal(blocked.analytics.getState().reason,'storage');assert.equal(blocked.requests.length,0);
});

test('re-enable after revoke reuses owned SDK and failed SDK is disabled against late execution',async()=>{
  const f=fixture();f.analytics.setConsent(true);await tick();f.scripts[0].onload();
  f.analytics.setConsent(false);assert.equal(f.win.dataLayer.length,0);
  f.analytics.setConsent(true);await tick();assert.equal(f.analytics.phase,'ready');assert.equal(f.scripts.length,1);
  assert.equal(f.analytics.track('scene_ready',{duration_ms:10}),true);
  const failed=fixture();failed.analytics.setConsent(true);await tick();failed.scripts[0].onerror();
  assert.equal(failed.win['ga-disable-G-SYNTHETIC01'],true);assert.equal(failed.win.dataLayer.length,0);
  failed.scripts[0].onload();assert.equal(failed.analytics.phase,'failed');
});

test('new task funnel enum drops request text and unknown task names',()=>{
  assert.deepEqual(sanitizeProductEvent('task_start',{task:'agent_request',prompt:'secret'}),{task:'agent_request'});
  assert.deepEqual(sanitizeProductEvent('task_result',{task:'connection',outcome:'uncertain',duration_ms:32,url:'secret'}),{task:'connection',outcome:'uncertain',duration_ms:32});
});
test('clear storage revokes and app open is emitted only once per document',async()=>{
  const f=fixture();f.analytics.setConsent(true);await tick();f.scripts[0].onload();
  f.values.clear();f.listeners.storage({key:null});assert.equal(f.win['ga-disable-G-SYNTHETIC01'],true);
  f.analytics.setConsent(true);await tick();assert.equal(f.commands().filter(c=>c[0]==='event'&&c[1]==='app_open').length,0);
});
test('SPA navigation observes only bounded view changes, never arbitrary room or hash text',async()=>{
  const f=fixture();let mutation;
  f.win.MutationObserver=class{constructor(callback){mutation=callback;}observe(){}};
  const doc={documentElement:{dataset:{view:'home'}},createElement:()=>({remove(){}}),head:{append:s=>f.scripts.push(s)}};
  const analytics=createProductAnalytics({window:f.win,document:doc,fetch:async()=>({ok:true,json:async()=>({measurementId:'G-SYNTHETIC01'})})});
  analytics.setConsent(true);await tick();f.scripts[0].onload();
  doc.documentElement.dataset.view='spaces';mutation();mutation();
  doc.documentElement.dataset.view='secret-private-room';mutation();
  const events=f.commands().filter(c=>c[1]==='feature_open');assert.equal(events.length,1);assert.equal(events[0][2].feature,'spaces');
  assert.doesNotMatch(JSON.stringify(f.commands()),/secret-private-room/);
});
test('failed opt-out persistence still disables current document and cannot reinitialize itself',async()=>{
  const f=fixture();f.analytics.setConsent(true);await tick();f.scripts[0].onload();
  f.win.localStorage.setItem=()=>{throw Error('blocked');};
  assert.equal(f.analytics.setConsent(false),false);assert.equal(f.analytics.getConsent(),false);
  assert.equal(await f.analytics.initialize(),false);assert.equal(f.win['ga-disable-G-SYNTHETIC01'],true);
});

test('device interaction analytics accept only fixed action categories and discard targets and settings',()=>{
 assert.deepEqual(sanitizeProductEvent('device_command',{outcome:'confirmed',device_type:'media_player',control_action:'source',control_surface:'spatial_panel',source:'Private synthetic source',entity_id:'media_player.synthetic_private',value:25}),{outcome:'confirmed',device_type:'media_player',control_action:'source',control_surface:'spatial_panel'});
 assert.deepEqual(sanitizeProductEvent('device_selected',{device_type:'camera',room:'Synthetic private room',entity_id:'camera.synthetic_private'}),{device_type:'camera'});
 assert.deepEqual(sanitizeProductEvent('device_command',{control_action:'Private synthetic label',control_surface:'https://private.invalid',device_type:'private'}),{});
});
