// Closed technical vocabulary only. Household content is never an event parameter.
export const SURFACES=['overview','home3d','account','spaces','cameras','preferences','usage','other'];
export const TASKS=['settings_save','connection','ha_connection','model_connection','space_setup','device_binding','automation','automation_create','automation_authorize','automation_run','agent_request','camera_open','account_setup','layout_import','layout_edit','layout_save','layout_export','spatial_query','memory_query','learning_review','feedback_submit'];
const TYPES=['light','switch','cover','fan','climate','media_player','vacuum','camera','sensor','binary_sensor','fridge','laundry','other'];
const ACTIONS=['power','brightness','kelvin','position','temperature','mode','fan','swing','volume','playback','mute','source','open','close','stop','speed','oscillate','color','other'];
const OUTCOMES=['success','failure','cancelled','uncertain','partial','empty','blocked'];
const COMMAND=['accepted','confirmed','rejected','uncertain','failure','cancelled'];
const ERRORS=['HA_NETWORK_UNREACHABLE','HA_TIMEOUT','HA_AUTH_FAILED','MODEL_TIMEOUT','MODEL_AUTH_FAILED','PERMISSION_DENIED','VALIDATION_FAILED','LAYOUT_CONFLICT','SAVE_FAILED','IMPORT_INVALID','CAMERA_STREAM_FAILED','WEBGL_UNAVAILABLE','WEBGL_CONTEXT_LOST','RESOURCE_LOAD_FAILED','UNKNOWN'];
const STEPS=['request','validate','connect','save','load','render','query','authorize','review','execute','import','export','setup','test','reconnect','none','unknown'];
const CONTROLS=['spatial_panel','shared_controls','device_list','quick_action','other'];
const SIGNALS=['repeated_action','long_wait','repeated_validation','retry_loop','dirty_exit','navigation_backtrack','edit_reversal','render_failure'];
const COMMON={flow_id:'id',attempt_id:'id',attempt_role:['root','step'],parent_attempt_id:'id',episode_id:'id'};
const task={task:TASKS,step:STEPS,...COMMON};
const timing={duration_ms:'duration',duration_capped:'boolean',visible_wait_ms:'duration'};
const device={device_type:TYPES,action_class:ACTIONS,control_action:ACTIONS,control_surface:CONTROLS,...COMMON};
const SCHEMAS={
 app_open:{surface:SURFACES},feature_open:{feature:['overview','spaces','devices','layout','device','camera','automation','agent','settings']},
 task_start:task,task_result:{...task,...timing,outcome:OUTCOMES,result_kind:['answer','empty','blocked','error'],verification:['confirmed','unsupported','unconfirmed']},
 scene_start:{...COMMON,render_mode:['webgl','flat']},scene_result:{...COMMON,...timing,render_mode:['webgl','flat'],outcome:['success','failure','degraded','uncertain']},
 device_selected:{device_type:TYPES,control_surface:CONTROLS},command_start:device,command_result:{...device,...timing,outcome:COMMAND,verification:['confirmed','unsupported','unconfirmed']},
 product_error:{...task,error_code:ERRORS,severity:['blocking','degraded','recoverable'],repeat_bucket:['1','2-3','4-10','11+']},
 friction_signal:{...task,signal_type:SIGNALS},recovery_result:{...COMMON,error_code:ERRORS,recovery_method:['retry','reconnect','correct_input','reload','fallback'],outcome:['resolved','unresolved','uncertain']},
 verification_update:{attempt_id:'id',verification:['confirmed','unconfirmed'],outcome:COMMAND},
 telemetry_health:{generated_bucket:'bucket',dropped_bucket:'bucket',sdk_state:['ready','failed'],window_bucket:['short','medium','long']},
 render_health:{render_mode:['webgl','flat'],fps_bucket:['low','medium','high'],long_frame_bucket:['low','medium','high']},
 install_seen:{first_run_kind:['fresh','upgrade','unknown']},activation:{activation_kind:['verified_device']},
 // Legacy callers remain readable during migration; never emit both old and new paths.
 layout_save:{outcome:['success','failure'],duration_ms:'duration'},device_command:{...device,...timing,outcome:COMMAND},
 scene_ready:{duration_ms:'duration'},scene_error:{reason:['load','webgl','other']}
};
const REQUIRED={app_open:['surface'],feature_open:['feature'],task_start:['task'],task_result:['task','outcome'],scene_start:['render_mode'],scene_result:['render_mode','outcome'],device_selected:['device_type'],command_start:['device_type','action_class','control_surface'],command_result:['outcome'],product_error:['error_code','severity'],friction_signal:['signal_type'],recovery_result:['episode_id','error_code','recovery_method','outcome'],verification_update:['attempt_id','outcome','verification'],telemetry_health:['generated_bucket','dropped_bucket','sdk_state','window_bucket'],render_health:['render_mode','fps_bucket','long_frame_bucket'],install_seen:['first_run_kind'],activation:['activation_kind'],layout_save:['outcome'],device_command:['outcome','device_type'],scene_ready:['duration_ms'],scene_error:['reason']};
export function safeId(value){return typeof value==='string'&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(value)?value:null;}
export function sanitizeProductEvent(name,input={}){
 if(!Object.hasOwn(SCHEMAS,name)||!input||typeof input!=='object'||Array.isArray(input))return null;
 const out={};for(const [key,rule]of Object.entries(SCHEMAS[name])){
  const value=input[key];
  if(rule==='id'){if(safeId(value))out[key]=value;}
  else if(rule==='duration'){if(typeof value==='number'&&Number.isFinite(value)&&value>=0)out[key]=Math.min(3600000,Math.round(value));}
  else if(rule==='boolean'){if(typeof value==='boolean')out[key]=value;}
  else if(rule==='bucket'){if(['0','1','2-3','4-10','11+'].includes(value))out[key]=value;}
  else if(rule.includes(value))out[key]=value;
 }
 if(REQUIRED[name].some(key=>!Object.hasOwn(out,key)))return null;
 if(out.attempt_role==='step'&&!out.parent_attempt_id)return null;
 return out;
}
export function safeRuntimeContext(config={}){
 const version=typeof config.appVersion==='string'&&config.appVersion.length<=64&&/^v?\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/.test(config.appVersion)?config.appVersion:'unknown';
 return {schema_version:2,app_version:version,environment:['production','development','test','demo'].includes(config.environment)?config.environment:'production',release_channel:['stable','beta','dev','test'].includes(config.releaseChannel)?config.releaseChannel:'stable',...(safeId(config.installId)?{install_id:config.installId}:{})};
}
export function normalizeError(code){return ERRORS.includes(code)?code:'UNKNOWN';}
