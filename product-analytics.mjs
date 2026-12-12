import {SURFACES,sanitizeProductEvent,safeRuntimeContext,safeId} from './product-analytics-schema.mjs';
import {createAnalyticsFlows} from './product-analytics-flow.mjs';
import {createAnalyticsReceipts} from './product-analytics-receipts.mjs';
export {sanitizeProductEvent} from './product-analytics-schema.mjs';
function surfaceFor(pathname,view){
 const views={home:'overview',spaces:'spaces',home3d:'home3d',automations:'overview',settings:'preferences'};
 if(views[view])return views[view];
 if(pathname==='/'||pathname==='/index-world.html')return 'overview';if(pathname.startsWith('/home3d'))return 'home3d';
 const name=pathname.replace(/^\//,'').replace(/\.html$/,'');return SURFACES.includes(name)?name:'other';
}
function randomId(win){
 const crypto=win.crypto||globalThis.crypto;
 if(crypto?.randomUUID)return crypto.randomUUID();
 if(crypto?.getRandomValues){const bytes=crypto.getRandomValues(new Uint8Array(16));return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
 return null;
}
const bucket=n=>n===0?'0':n===1?'1':n<=3?'2-3':n<=10?'4-10':'11+';
export function createProductAnalytics({window:win,document:doc,fetch:request=win.fetch.bind(win),now=Date.now}={}){
 let phase='idle',reason='',generation=0,measurementId='',script=null,timer=null,pending=[],ownsTag=false,loaded=false,opened=false,initialFeature=false;
 const legacyTasks=new Map();
 let runtime={},sessionEpoch=0,contextChecked=-Infinity,contextPromise=null,attempts=0,lastTry=-Infinity,generated=0,dropped=0,lastHealth=false;
 const pageId=randomId(win),id=()=>randomId(win);
 const state=()=>({phase,reason});
 const update=(next,why='')=>{phase=next;reason=why;if(win.CustomEvent)win.dispatchEvent(new win.CustomEvent('homesense:analytics-status',{detail:state()}));};
 const surface=()=>surfaceFor(win.location.pathname,doc.documentElement?.dataset?.view);
 const context=()=>({page_location:'https://homesense.example/'+surface(),page_title:'HomeSense',page_referrer:''});
 const stamp=()=>Number.isFinite(runtime.serverTime)&&Number.isFinite(runtime.receivedAt)?Math.max(0,Math.round(runtime.serverTime+now()-runtime.receivedAt)):0;
 const dispatch=(name,params)=>{
  if(phase!=='ready'||typeof win.gtag!=='function'||!pageId)return false;
  const fields={...safeRuntimeContext(runtime),surface:surface(),origin:['install_seen','telemetry_health','render_health','verification_update'].includes(name)?'system':'user',page_id:pageId,event_id:id(),occurred_ms:stamp(),...params,...context()};
  if(['layout_save','device_command','scene_ready','scene_error'].includes(name))fields.schema_version=1;
  if(!fields.event_id||Object.keys(fields).length>24)return false;
  try{win.gtag('event',name,{...fields,send_to:measurementId});return true;}catch{return false;}
 };
 const receipts=createAnalyticsReceipts({request,send:dispatch,context:()=>runtime,onInvalidSession:()=>clearSession(),now});
 const clearSession=()=>{sessionEpoch++;pending=[];legacyTasks.clear();runtime={appVersion:runtime.appVersion,environment:runtime.environment,releaseChannel:runtime.releaseChannel};contextChecked=-Infinity;receipts.invalidate();flows.clear();};
 const refreshContext=async()=>{
  if(contextPromise)return contextPromise;
  if(now()-contextChecked<60000)return false;contextChecked=now();const epoch=sessionEpoch;
  contextPromise=(async()=>{try{
   const r=await request('/api/product-analytics/context',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(5000)});
   if(!r.ok){if((r.status===401||r.status===403)&&runtime.installId)clearSession();return false;}
   const config=await r.json();if(epoch!==sessionEpoch||!config||typeof config!=='object')return false;
   if(config.enabled===false){disable();return false;}
   if(runtime.installId&&runtime.installId!==config.installId)clearSession();
   runtime={...safeRuntimeContext(config),installId:safeId(config.installId)||undefined,appVersion:config.appVersion,environment:config.environment,releaseChannel:config.releaseChannel,serverTime:Number.isFinite(config.serverTime)?config.serverTime:undefined,receivedAt:now()};
   return true;
  }catch{return false;}finally{contextPromise=null;}})();return contextPromise;
 };
 const service=()=>{if(doc.hidden)return;if(phase==='failed'&&attempts<3&&now()-lastTry>=300000)void initialize();if(phase==='ready')void refreshContext().then(()=>receipts.flush());};
 const track=(name,params)=>{
  if(name==='task_start'&&!params?.attempt_id){const h=flows.begin(params?.task,{step:params?.step||'request'});if(!h)return false;const list=legacyTasks.get(params.task)||[];list.push(h);legacyTasks.set(params.task,list.slice(-20));return true;}
  if(name==='task_result'&&!params?.attempt_id){const h=legacyTasks.get(params?.task)?.shift();return h?flows.finish(h,params):false;}
  const clean=sanitizeProductEvent(name,params);if(clean&&['task_start','task_result','scene_start','scene_result','command_start','command_result'].includes(name)&&(!safeId(clean.attempt_id)||!safeId(clean.flow_id)||!clean.attempt_role))return false;
  if(clean&&['task_start','task_result'].includes(name)&&!clean.step)return false;
  if(clean&&['command_start','command_result'].includes(name)&&(!clean.device_type||!clean.action_class||!clean.control_surface))return false;
  if(!clean){dropped++;return false;}generated++;
  if(phase==='failed')service();
  if(phase==='ready'){service();return dispatch(name,clean);}
  const critical=['task_result','command_result','scene_result','product_error','recovery_result'].includes(name);
  if(['idle','loading'].includes(phase)){
   if(pending.length>=(critical?100:80)){const evict=critical?pending.findIndex(item=>!item.critical):-1;if(evict<0){dropped++;return false;}pending.splice(evict,1);dropped++;}
   pending.push({name,params:clean,at:now(),occurred:stamp(),critical});return true;
  }
  dropped++;service();return false;
 };
 const flows=createAnalyticsFlows({emit:track,id,window:win,document:doc});
 const opening=()=>{if(!opened){opened=dispatch('app_open',{surface:surface()});}const feature=features[doc.documentElement?.dataset?.view];if(!initialFeature&&feature){initialFeature=dispatch('feature_open',{feature});}};
 const flush=()=>{const queue=pending;pending=[];for(const item of queue){if(now()-item.at<=300000)dispatch(item.name,{...item.params,occurred_ms:item.occurred||(stamp()>0?Math.max(0,stamp()-(now()-item.at)):0)});else dropped++;}};
 function disable(){generation++;if(measurementId)win['ga-disable-'+measurementId]=true;win.clearTimeout(timer);script?.remove();pending=[];if(ownsTag)win.dataLayer.length=0;clearSession();update('unconfigured','destination');}
 const initialize=async()=>{
  if(!['idle','failed'].includes(phase)||attempts>=3||now()-lastTry<300000)return false;
  attempts++;lastTry=now();update('loading');const current=++generation;
  try{
   let response=await request('/api/product-analytics/bootstrap',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(5000)});
   if(response.status===404)response=await request('/api/product-analytics/config',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(5000)});
   if(!response.ok)throw Error('config');const config=await response.json();
   runtime={...runtime,appVersion:config.appVersion,environment:config.environment,releaseChannel:config.releaseChannel};if(current!==generation)return false;
   if(!/^G-[A-Z0-9]{4,24}$/.test(config.measurementId||'')){disable();return false;}
   measurementId=config.measurementId;
   if((win.gtag||win.dataLayer)&&!ownsTag)throw Error('existing_tag');
   await refreshContext();if(current!==generation)return false;
   win['ga-disable-'+measurementId]=false;win.dataLayer=win.dataLayer||[];win.gtag=win.gtag||function(){win.dataLayer.push(arguments);};ownsTag=true;
   win.gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
   if(!loaded)win.gtag('js',new Date());win.gtag('set',context());
   win.gtag('config',measurementId,{...context(),send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,ignore_referrer:true});
   const ready=()=>{if(current!==generation||phase!=='loading')return;win.clearTimeout(timer);loaded=true;update('ready');opening();flush();if(!lastHealth&&attempts>1){lastHealth=true;dispatch('telemetry_health',{generated_bucket:bucket(generated),dropped_bucket:bucket(dropped),sdk_state:'ready',window_bucket:'medium'});}if(!doc.hidden)void receipts.flush();};
   if(loaded){ready();return true;}
   script=doc.createElement('script');script.async=true;script.referrerPolicy='no-referrer';script.src='https://www.googletagmanager.com/gtag/js?id='+measurementId;
   const fail=()=>{if(current!==generation||phase!=='loading')return;win.clearTimeout(timer);dropped+=pending.length;pending=[];update('failed','network');win['ga-disable-'+measurementId]=true;if(ownsTag)win.dataLayer.length=0;script?.remove();};
   script.onerror=fail;script.onload=ready;timer=win.setTimeout(fail,12000);doc.head.append(script);return true;
  }catch{if(current===generation){update('failed','configuration_or_network');dropped+=pending.length;pending=[];}return false;}
 };
 const features={home:'overview',spaces:'spaces',home3d:'layout',automations:'automation',settings:'settings'};
 let previous=doc.documentElement?.dataset?.view;if(features[previous])flows.navigation(features[previous]);
 let observer;
 if(win.MutationObserver&&doc.documentElement){observer=new win.MutationObserver(()=>{const next=doc.documentElement.dataset.view;if(next===previous)return;previous=next;if(Object.hasOwn(features,next)){flows.navigation(features[next]);track('feature_open',{feature:features[next]});}});observer.observe(doc.documentElement,{attributes:true,attributeFilter:['data-view']});}
 let channel;try{if(win.BroadcastChannel){channel=new win.BroadcastChannel('homesense-product-session');channel.onmessage=event=>{if(event.data==='changed')clearSession();};}}catch{}
 const sessionChanged=()=>{clearSession();contextChecked=-Infinity;try{channel?.postMessage('changed');}catch{}};
 win.addEventListener?.('homesense:session-changed',sessionChanged);win.addEventListener?.('pagehide',clearSession);
 return {initialize,track,...flows,getState:state,get phase(){return phase;},refreshContext,disable,destroy(){disable();flows.destroy();observer?.disconnect();channel?.close();win.removeEventListener?.('homesense:session-changed',sessionChanged);win.removeEventListener?.('pagehide',clearSession);}};
}
let instance;
function client(){if(!instance&&typeof window!=='undefined')instance=createProductAnalytics({window,document});return instance;}
export const trackProductEvent=(name,params)=>client()?.track(name,params)??false;
export const getProductAnalyticsState=()=>client()?.getState()??{phase:'idle',reason:'',enabled:false};
export const initializeProductAnalytics=()=>client()?.initialize()??Promise.resolve(false);
if(typeof window!=='undefined'){
 window.HomeSenseAnalytics={track:trackProductEvent,...Object.fromEntries(['begin','beginEvent','finish','error','recover','friction','diagnose','verify','scope'].map(name=>[name,(...args)=>client()?.[name](...args)]))};
 void initializeProductAnalytics();
}
