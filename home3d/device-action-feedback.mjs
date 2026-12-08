// Pure presentation. DeviceControls owns requests, capability checks and readback.
import '../device-feedback-policy.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export function actionFeedback(result,device,options={}) {
  if(!device)return null;
  return globalThis.DeviceFeedbackPolicy.notice(result,device,options.operation?{...options,delayMs:0}:options);
}

export function feedbackMarkup(result,device,options) {
  const view=actionFeedback(result,device,options);
  if(!view)return '';
  return `<div class="h3-device-action-feedback" data-phase="${view.phase}" role="status" aria-live="polite"><span><strong>${escape(view.name)}</strong><span>${escape(view.text)}</span></span>${view.retryKind?`<button type="button" data-device-result-retry="${escape(view.id)}" aria-label="${escape(view.name+' · '+view.retryLabel)}">${view.retryLabel}</button>`:''}</div>`;
}
