import {normalizeError} from './product-analytics-schema.mjs';
// Handles contain technical IDs and fixed categories only, never request bodies.
export function createAnalyticsFlows({emit,id,window:win,document:doc,now=()=>win.performance?.now?.()??Date.now()}){
 const active=new Set(),diagnostics=new Map();let errorWindow=0,errorCount=0,lastView=null,navHistory=[];
 const visible=()=>!doc.hidden;
 const elapsed=h=>Math.max(0,Math.round(now()-h.started));
 const common=h=>({flow_id:h.flow_id,...(h.attempt_id?{attempt_id:h.attempt_id,attempt_role:'root'}:{}),...(h.task?{task:h.task,step:h.step}:{})});
 const clear=h=>{if(h.timer)win.clearTimeout(h.timer);h.timer=null;};
 const friction=(h,p={})=>{if(doc.hidden||!h||h.owner!==owner||h.signals.has(p.signal_type))return false;h.signals.add(p.signal_type);return emit('friction_signal',{...common(h),signal_type:p.signal_type});};
 const schedule=h=>{clear(h);if(h.done||!visible())return;const remain=h.waitMs-h.visibleMs-(now()-h.visibleAt);h.timer=win.setTimeout(()=>{if(!h.done&&visible())friction(h,{signal_type:'long_wait'});},Math.max(0,remain));};
 let owner={};
 const beginEvent=(kind,p={})=>{
  if(!['task','scene','command'].includes(kind)||active.size>=100)return null;
  const task=kind==='task'?p.task:undefined,step=p.step||'request';
  const retry=p.retry_of&&p.retry_of.owner===owner&&p.retry_of.done&&['failure','rejected','uncertain','blocked'].includes(p.retry_of.outcome)&&p.retry_of.kind===kind&&p.retry_of.task===task&&now()-p.retry_of.started<300000?p.retry_of:null;
  const h={owner,kind,task,step,retries:retry?(retry.retries||0)+1:0,flow_id:retry?retry.flow_id:id(),attempt_id:id(),started:now(),visibleMs:0,visibleAt:visible()?now():null,signals:new Set(),done:false,timer:null,episode:null};
  h.fields=kind==='command'?{device_type:p.device_type,action_class:p.action_class||p.control_action||'other',control_surface:p.control_surface||'shared_controls'}:kind==='scene'?{render_mode:p.render_mode||'webgl'}:{};
  h.waitMs=Math.min(120000,Math.max(1000,Number.isFinite(p.wait_ms)?p.wait_ms:kind==='scene'?15000:kind==='command'?(p.device_type==='cover'?60000:10000):task==='agent_request'?30000:10000));
  const ok=emit(kind==='task'?'task_start':kind+'_start',{...common(h),...h.fields});if(!ok)return null;
  if(!active.size)navHistory=lastView?[{view:lastView,at:now()}]:[];active.add(h);schedule(h);
  return h;
 };
 const finish=(h,p={})=>{
  if(!h||h.owner!==owner||h.done)return false;h.done=true;h.outcome=p.outcome;clear(h);active.delete(h);
  if(h.retries>=2&&['failure','rejected','uncertain','blocked'].includes(p.outcome))friction(h,{signal_type:'retry_loop'});
  const d=elapsed(h),v=Math.max(0,Math.round(h.visibleMs+(h.visibleAt===null?0:now()-h.visibleAt)));
  return emit(h.kind==='task'?'task_result':h.kind+'_result',{...p,...common(h),...h.fields,duration_ms:d,duration_capped:d>3600000,...(h.kind==='task'?{visible_wait_ms:v}:{})});
 };
 const error=(h,p={})=>{
  if(!h||h.owner!==owner)return false;const t=now();if(t-errorWindow>=60000){errorWindow=t;errorCount=0;}if(errorCount>=20)return false;
  const code=normalizeError(p.error_code);if(h.episode&&h.episode.code===code&&t-h.episode.at<30000)return false;
  h.episode={id:id(),code,at:t};errorCount++;
  return emit('product_error',{...common(h),episode_id:h.episode.id,error_code:code,severity:p.severity||'blocking',repeat_bucket:'1'});
 };
 const recover=(h,p={})=>h&&h.owner===owner&&h.episode?emit('recovery_result',{flow_id:h.flow_id,attempt_id:h.attempt_id,episode_id:h.episode.id,error_code:h.episode.code,recovery_method:p.recovery_method,outcome:p.outcome}):false;
 const visibility=()=>{const t=now();for(const h of active){if(h.visibleAt!==null)h.visibleMs+=Math.max(0,t-h.visibleAt);h.visibleAt=visible()?t:null;schedule(h);}};
 doc.addEventListener?.('visibilitychange',visibility);
 const verify=(h,p={})=>{
  if(!h||h.owner!==owner||h.kind!=='command'||!h.done||h.verified||!['accepted','uncertain'].includes(h.outcome)||p.outcome!=='confirmed'||p.verification!=='confirmed')return false;
  h.verified=true;return emit('verification_update',{attempt_id:h.attempt_id,outcome:'confirmed',verification:'confirmed'});
 };
 const scope=(task,p={})=>({owner,task,step:p.step||'request',flow_id:id(),started:now(),signals:new Set(),episode:null,count:0});
 const navigation=view=>{
  if(!['overview','spaces','layout','automation','settings','devices','device','camera','agent'].includes(view))return false;
  lastView=view;if(!active.size||doc.hidden)return false;const t=now();navHistory=navHistory.filter(item=>t-item.at<=60000);if(navHistory.at(-1)?.view!==view)navHistory.push({view,at:t});navHistory=navHistory.slice(-7);
  if(navHistory.length<7)return false;const base=navHistory[0].view;if(![2,4,6].every(i=>navHistory[i].view===base&&navHistory[i-1].view!==base))return false;
  for(const h of active)friction(h,{signal_type:'navigation_backtrack'});return true;
 };
 const diagnose=(task,p={})=>{
  const key=task+':'+(p.step||'validate'),t=now();let h=diagnostics.get(key);
  if(!h||t-h.started>300000){h=scope(task,{step:p.step||'validate'});diagnostics.set(key,h);if(diagnostics.size>20)diagnostics.delete(diagnostics.keys().next().value);}
  h.count++;error(h,{error_code:p.error_code||'VALIDATION_FAILED',severity:p.severity||'recoverable'});if(h.count>=3)friction(h,{signal_type:'repeated_validation'});return h;
 };
 const clearAll=()=>{for(const h of active)clear(h);active.clear();diagnostics.clear();owner={};navHistory=[];errorCount=0;errorWindow=now();};
 return {navigation,scope,verify,diagnose,begin:(task,p={})=>beginEvent('task',{...p,task}),beginEvent,finish,error,recover,friction,clear:clearAll,destroy(){clearAll();doc.removeEventListener?.('visibilitychange',visibility);}};
}
