// Pure presentation. DeviceControls owns requests, capability checks and readback.
import '../device-feedback-policy.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export function actionFeedback(result,device,options={}) {
  if(!device||device.entity_id!==result?.id)return null;
  if(options.recentConfirmation&&result.phase==='confirmed'){
    const now=options.now??Date.now();
    if(Number.isFinite(result.at)&&result.at<=now&&now-result.at<6000&&device.available!==false&&device.stateObservation?.status!=='stale'&&!['unknown','unavailable'].includes(device.state))
      return {id:result.id,name:device.attributes?.friendly_name||'设备',phase:'confirmed',text:'设备已确认',busy:false,confirmed:true,retryKind:null};
  }
  return globalThis.DeviceFeedbackPolicy.notice(result,device,options.operation?{...options,delayMs:0}:options);
}

export function feedbackMarkup(result,device,options={}) {
  const view=actionFeedback(result,device,options);
  if(!view)return '';
  return `<div class="h3-device-action-feedback" data-phase="${view.phase}" role="status" aria-live="polite"><span><strong>${escape(view.name)}</strong><span>${escape(view.text)}</span></span>${options.viewOnly?`<button type="button" data-device-result-open="${escape(view.id)}" aria-label="${escape('查看'+view.name+'操作结果')}">查看设备</button>`:view.retryKind?`<button type="button" data-device-result-retry="${escape(view.id)}" aria-label="${escape(view.name+' · '+view.retryLabel)}">${view.retryLabel}</button>`:''}</div>`;
}

// A single operation strip survives selection changes; it never dispatches controls.
export function operationFeedbackSelection(records,devices,{selectedIds=[],now=Date.now()}={}) {
  const byId=new Map((devices||[]).map(device=>[device.entity_id,device]));
  const rows=[...(records?.values?.()||[])].filter(record=>record&&Number.isFinite(record.at)&&record.at<=now).map(record=>{
    const device=byId.get(record.id),selected=selectedIds.includes(record.id);
    const options={operation:true,now,recentConfirmation:selected};
    return {record,device,selected,view:actionFeedback(record,device,options)};
  }).filter(row=>row.view);
  const selected=rows.filter(row=>row.selected).sort((a,b)=>b.record.at-a.record.at);
  const pending=rows.filter(row=>!row.selected&&row.view.busy).sort((a,b)=>b.record.at-a.record.at);
  const remaining=rows.filter(row=>!row.selected&&!row.view.busy).sort((a,b)=>b.record.at-a.record.at);
  const chosen=selected.find(row=>!row.view.confirmed)||selected[0]||pending[0]||remaining[0];
  if(!chosen)return null;
  return {...chosen,detached:!chosen.selected,otherCount:rows.filter(row=>row!==chosen&&!row.view.confirmed).length};
}

export function operationFeedbackMarkup(selection,{now=Date.now()}={}) {
  if(!selection)return '';
  const {record,device,detached,otherCount}=selection;
  let html=feedbackMarkup(record,device,{operation:true,now,recentConfirmation:!detached,viewOnly:detached});
  if(otherCount)html+=`<span class="h3-device-feedback-count">另有 ${otherCount} 项操作待查看</span>`;
  return html;
}
