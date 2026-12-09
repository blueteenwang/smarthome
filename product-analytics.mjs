// Product events have a closed vocabulary. Never pass household data to this module.
const CONSENT_KEY = 'homesense.product-analytics.v1';
const SURFACES = ['overview','home3d','account','spaces','cameras','preferences','usage','other'];
const TASKS=['settings_save','connection','space_setup','device_binding','automation','agent_request','camera_open','account_setup'];
const SCHEMAS = {
  task_start: {task:TASKS},
  task_result: {task:TASKS,outcome:['success','failure','cancelled','uncertain'],duration_ms:'duration'},
  app_open: {surface: SURFACES},
  feature_open: {feature: ['overview','spaces','devices','layout','device','camera','automation','agent','settings']},
  layout_save: {outcome: ['success','failure'], duration_ms: 'duration'},
  device_selected: {device_type: ['light','switch','cover','fan','climate','media_player','vacuum','camera','sensor','binary_sensor','fridge','laundry','other']},
  device_command: {control_action:['power','brightness','kelvin','position','temperature','mode','fan','swing','volume','playback','mute','source','open','close','stop','speed','oscillate','color','other'],control_surface:['spatial_panel','shared_controls'],outcome: ['accepted','confirmed','rejected','uncertain','failure'], device_type: ['light','switch','cover','fan','climate','media_player','vacuum','other'], duration_ms: 'duration'},
  scene_ready: {duration_ms: 'duration'},
  scene_error: {reason: ['load','webgl','other']},
};
export function sanitizeProductEvent(name, input = {}) {
  if (!Object.hasOwn(SCHEMAS,name) || !input || typeof input !== 'object') return null;
  const result = {};
  for (const [key,rule] of Object.entries(SCHEMAS[name])) {
    const value = input[key];
    if (rule === 'duration') {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) result[key] = Math.min(300000,Math.round(value));
    } else if (rule.includes(value)) result[key] = value;
  }
  return result;
}
function surfaceFor(pathname) {
  if (pathname === '/' || pathname === '/index-world.html') return 'overview';
  if (pathname.startsWith('/home3d')) return 'home3d';
  const name = pathname.replace(/^\//,'').replace(/\.html$/,'');
  return SURFACES.includes(name) ? name : 'other';
}
export function createProductAnalytics({window:win,document:doc,fetch:request = win.fetch.bind(win)} = {}) {
  let phase='idle', reason='', generation=0, measurementId='', script=null, timer=null, pending=[], ownsTag=false, loaded=false, opened=false, blocked=false;
  const consent=()=>{try{return !blocked && win.localStorage.getItem(CONSENT_KEY)==='enabled';}catch{return false;}};
  const state=()=>({phase,reason,enabled:consent()});
  const update=(next,why='')=>{phase=next;reason=why;if(win.CustomEvent)win.dispatchEvent(new win.CustomEvent('homesense:analytics-status',{detail:state()}));};
  const context=()=>({page_location:'https://homesense.example/'+surfaceFor(win.location.pathname),page_title:'HomeSense',page_referrer:''});
  const opening=()=>{if(!opened){send('app_open',{surface:surfaceFor(win.location.pathname)});opened=true;}};
  const send=(name,params)=>win.gtag('event',name,{...params,...context(),send_to:measurementId});
  const track=(name,params)=>{
    const clean=sanitizeProductEvent(name,params);
    if(!clean || !consent()) return false;
    if(phase==='ready'){send(name,clean);return true;}
    if(phase==='loading' && pending.length<20){pending.push([name,clean]);return true;}
    return false;
  };
  const stop=()=>{
    generation++; update('idle');pending=[];win.clearTimeout(timer);script?.remove();script=null;
    if(measurementId) win['ga-disable-'+measurementId]=true;
    if(ownsTag && Array.isArray(win.dataLayer))win.dataLayer.length=0;
  };
  const initialize=async()=>{
    if(!consent() || phase!=='idle')return false;
    update('loading');const current=++generation;
    try {
      const response=await request('/api/product-analytics/config',{credentials:'same-origin',cache:'no-store'});
      if(!response.ok)throw Error('config');
      const config=await response.json();
      if(current!==generation || !consent())return false;
      if(!/^G-[A-Z0-9]{4,24}$/.test(config.measurementId || '')){update('unconfigured','destination');pending=[];return false;}
      measurementId=config.measurementId;
      // Do not share a queue with unrelated tags which could contain private data.
      if((win.gtag || win.dataLayer) && !ownsTag)throw Error('existing_tag');
      win['ga-disable-'+measurementId]=false;
      win.dataLayer=win.dataLayer || [];win.gtag=win.gtag || function(){win.dataLayer.push(arguments);};ownsTag=true;
      win.gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
      if(!loaded)win.gtag('js',new Date());
      win.gtag('set',context());
      win.gtag('config',measurementId,{...context(),send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,ignore_referrer:true});
      if(loaded){update('ready');opening();for(const [name,params] of pending)send(name,params);pending=[];return true;}
      script=doc.createElement('script');script.async=true;script.referrerPolicy='no-referrer';
      script.src='https://www.googletagmanager.com/gtag/js?id='+measurementId;
      const fail=()=>{if(current!==generation)return;win.clearTimeout(timer);update('failed','network');pending=[];win['ga-disable-'+measurementId]=true;if(ownsTag)win.dataLayer.length=0;script?.remove();};
      script.onerror=fail;
      script.onload=()=>{
        if(current!==generation || !consent() || phase!=='loading')return;
        win.clearTimeout(timer);loaded=true;update('ready');opening();
        for(const [name,params] of pending)send(name,params);
        pending=[];
      };
      timer=win.setTimeout(fail,12000);doc.head.append(script);return true;
    } catch {
      if(current===generation){update('failed','configuration_or_network');pending=[];}
      return false;
    }
  };
  const setConsent=enabled=>{
    if(enabled!==true)blocked=true;
    try {win.localStorage.setItem(CONSENT_KEY,enabled===true?'enabled':'disabled');}catch{if(enabled!==true)stop();update(phase,'storage');return false;}
    if(enabled===true){blocked=false;void initialize();}else stop();
    return true;
  };
  win.addEventListener?.('storage',event=>{if((event.key===CONSENT_KEY || event.key===null) && !consent())stop();});
  if(win.MutationObserver && doc.documentElement){
    const views={home:'overview',spaces:'spaces',home3d:'layout',automations:'automation',settings:'settings'};
    let previous=doc.documentElement.dataset.view;
    const observer=new win.MutationObserver(()=>{const next=doc.documentElement.dataset.view;if(next===previous)return;previous=next;if(Object.hasOwn(views,next))track('feature_open',{feature:views[next]});});
    observer.observe(doc.documentElement,{attributes:true,attributeFilter:['data-view']});
  }
  return {initialize,track,setConsent,getConsent:consent,getState:state,get phase(){return phase;}};
}
let instance;
function client(){
  if(!instance && typeof window!=='undefined')instance=createProductAnalytics({window,document});
  return instance;
}
export const trackProductEvent=(name,params)=>client()?.track(name,params) ?? false;
export const getProductAnalyticsConsent=()=>client()?.getConsent() ?? false;
export const setProductAnalyticsConsent=enabled=>client()?.setConsent(enabled) ?? false;
export const getProductAnalyticsState=()=>client()?.getState() ?? {phase:'idle',reason:'',enabled:false};
export const initializeProductAnalytics=()=>client()?.initialize() ?? Promise.resolve(false);
if(typeof window!=='undefined'){window.HomeSenseAnalytics={track:trackProductEvent};void initializeProductAnalytics();}
