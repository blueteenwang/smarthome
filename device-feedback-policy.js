/* Shared presentation policy. Requests, verification and permissions stay in DeviceControls. */
(function(root,factory){
 const policy=factory();root.DeviceFeedbackPolicy=policy;
 if(typeof module==='object'&&module.exports)module.exports=policy;
})(typeof globalThis==='object'?globalThis:this,function(){
 const phases=new Set(['pending','accepted','confirmed','warning','error']);
 function notice(record,device,{now=Date.now(),delayMs=1500}={}){
  if(!record||!phases.has(record.phase)||typeof record.id!=='string'||device&&device.entity_id!==record.id)return null;
  if(record.phase==='confirmed')return null;
  const ongoing=record.phase==='pending'||record.phase==='accepted'&&record.settled===false;
  const started=Number.isFinite(record.startedAt)?record.startedAt:record.at;
  if(ongoing&&(!Number.isFinite(started)||now-started<delayMs))return null;
  const stale=device&&(device.stateObservation?.status==='stale'||device.available===false||['unknown','unavailable'].includes(device.state));
  let retryKind=record.retryKind==='read'?'read':record.retryKind==='action'&&record.phase==='error'?'action':null;
  if(ongoing)retryKind=null;
  if(stale&&retryKind==='action')retryKind='read';
  const displayState=record.phase==='error'?'error':'waiting';
  const stateLabel=record.phase==='pending'?'正在发送':record.phase==='accepted'?'等待确认':record.phase==='error'?'操作未完成':'结果待确认';
  const fallback={pending:'正在发送设备指令',accepted:'设备已受理，等待状态回报',warning:'结果尚未确认，请先核对设备状态',error:'操作未完成，请检查设备后重试'};
  let text=String(record.message||fallback[record.phase]||'').slice(0,240);
  if(record.phase==='accepted'&&!ongoing&&!stale&&device?.entity_id.startsWith('cover.')&&['opening','closing'].includes(device.state)){
   const door=['door','garage','gate','window','damper','awning'].includes(device.attributes?.device_class);
   const airer=device.coverSemantics?.kind==='airer';
   text=(airer?(device.state==='opening'?'正在上升':'正在下降'):device.state==='opening'?'正在打开':door?'正在关闭':'正在合拢')+'，等待设备回报结果';
  }
  return {id:record.id,name:device?.attributes?.friendly_name||'设备',phase:record.phase,displayState,stateLabel,text,busy:ongoing,confirmed:false,retryKind,retryLabel:retryKind==='read'?'刷新状态':retryKind==='action'?'重试操作':null};
 }
 return Object.freeze({notice});
});
