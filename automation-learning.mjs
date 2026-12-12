// Candidate suggestions only. Authoring and device execution remain in their original owners.
const copy=value=>JSON.parse(JSON.stringify(value));
const text=value=>typeof value==='string'?value.slice(0,500):'';
export async function learningRequest(input,signal) {
 let response,analyticsAttempt;const started=Date.now();try{if(input)analyticsAttempt=globalThis.HomeSenseAnalytics?.begin?.('learning_review',{step:'save',wait_ms:30000});}catch{}
 const metric=(method,...args)=>{try{return globalThis.HomeSenseAnalytics?.[method]?.(...args);}catch{}};
 let outcome='uncertain';
 try{
 signal ||= typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(25000):undefined;
 try {response=await fetch('/api/automation-learning',{method:input?'POST':'GET',signal,headers:{'Content-Type':'application/json'},...(input?{body:JSON.stringify(input)}:{})});}
 catch(error){if(error.name==='AbortError'&&!input)throw error;throw Object.assign(Error(input?'连接中断，结果尚未确认。请重试同一次操作。':'连接中断，请重试读取学习建议。'),{uncertain:Boolean(input)});}
 let data;try{data=await response.json();}catch{throw Object.assign(Error(input?'未能读取提交结果，请重试同一次操作。':'未能读取学习建议，请重试。'),{status:response.status,uncertain:Boolean(input)&&(response.ok||response.status>=500)});}
 if(!response.ok){outcome=response.status>=500?'uncertain':'failure';throw Object.assign(Error(data.error||'学习建议暂不可用，请重试'),{status:response.status,uncertain:response.status>=500});}
 outcome=data?.ok===false||data?.model?.status==='failed'?'failure':'success';return data;
 }finally{if(analyticsAttempt){if(outcome!=='success')metric('error',analyticsAttempt,{error_code:'UNKNOWN',severity:'recoverable'});metric('finish',analyticsAttempt,{outcome,duration_ms:Date.now()-started});}}
}
export class AutomationLearningModel {
 constructor({api=learningRequest,onChange=()=>{},id=()=>crypto.randomUUID()}={}) {this.api=api;this.onChange=onChange;this.id=id;this.rows=[];this.loading=false;this.message='';this.sequence=0;this.stale=false;this.pending=new Map();this.modelStatus=null;this.knowledge=[];this.background=null;}
 cancel(){this.sequence++;this.controller?.abort();this.controller=null;this.loading=false;this.message='已取消等待；已发出的检查可能仍在后台完成，重新读取可查看结果。';this.onChange();}
 async run(action='load',candidate,options={}) {
  if(action==='model'&&options.consent!==true)return false;
  if(action==='background-config'&&options.enabled&&options.consent!==true)return false;
  if(this.loading)return false;
  const seq=++this.sequence;this.controller=new AbortController();this.loading=true;this.message=action==='model'?'正在使用已配置模型分析匿名行为摘要，可取消；不会操作设备…':action==='analyze'?'正在检查本地已验证行为，不会操作设备…':'正在读取学习建议…';this.onChange();
  let input;
  if(action==='background-config')input={action,enabled:options.enabled,expectedRevision:this.background?.revision??0,...(options.consent===true?{consent:true}:{}),...(options.limits?{limits:copy(options.limits)}:{})};
  else if(action==='knowledge-feedback'){const key='knowledge:'+candidate.id+':'+candidate.revision+':'+options.verdict;if(!this.pending.has(key))this.pending.set(key,{action,id:candidate.id,expectedRevision:candidate.revision,verdict:options.verdict,requestId:this.id()});input=this.pending.get(key);}
  else if(action==='dismiss'){
   const key=candidate.id+':'+candidate.revision;
   if(!this.pending.has(key))this.pending.set(key,{action,candidateId:candidate.id,expectedRevision:candidate.revision,requestId:this.id()});
   input=this.pending.get(key);
  }else if(action==='analyze')input={action,requestId:this.id()};
  else if(action==='model')input={action:'analyze',provider:'model',consent:true,requestId:this.id()};
  const controller=this.controller;const timeout=setTimeout(()=>controller.abort(),60000);
  try {
   const value=await this.api(input,this.controller.signal);if(seq!==this.sequence)return false;
   if(action==='background-config'){if(!value.background||!Number.isSafeInteger(value.background.revision))throw Error('后台学习状态不完整，请重新读取');this.background=copy(value.background);this.message=this.background.enabled?'已开启后台学习；达到新样本与预算条件后自动分析，具体规则仍需审核授权。':'后台学习已暂停，不再安排新分析。';}
   else if(action==='knowledge-feedback'){if(!value.knowledge||value.knowledge.id!==candidate.id)throw Error('结论反馈格式不完整，请重新读取');this.pending.delete('knowledge:'+candidate.id+':'+candidate.revision+':'+options.verdict);this.knowledge=this.knowledge.map(row=>row.id===candidate.id?copy(value.knowledge):row);this.message='已记录你的核对结果；没有新增执行权限。';}
   else if(action==='dismiss'){
    this.rows=this.rows.filter(row=>row.id!==candidate.id);this.pending.delete(candidate.id+':'+candidate.revision);this.message='已忽略这条建议，没有创建自动化。';
   }else{
    if(!Array.isArray(value.candidates))throw Error('学习建议格式不完整，请重新读取');
    if(value.background)this.background=copy(value.background);this.modelStatus=value.model||this.modelStatus;if(Array.isArray(value.knowledge))this.knowledge=value.knowledge.slice(0,40).map(copy);
    this.stale=false;this.rows=value.candidates.slice(0,50).filter(row=>row&&typeof row.id==='string'&&Number.isSafeInteger(row.revision)).map(copy);
    this.message=value.model?.status==='failed'?(value.model.code==='insufficient_evidence'?'大模型分析需要更多有效行为样本，本地建议仍可使用。请继续积累跨天独立操作后再分析。':'大模型分析未完成，本地建议仍可使用。请稍后重试，或检查原模型配置。'):text(value.message)||'建议需核对并授权，才会接入现有自动化。';
   }
   return true;
  }catch(error){if(seq!==this.sequence)return false;if(error.name==='AbortError'){this.message='等待已取消或超时，已有建议保留；可重新读取或重试分析。';}else{this.message=text(error.message)||'读取失败，请重试。';if(action==='background-config'&&error.uncertain)this.message='后台学习设置结果尚未确认，请先读取建议核对当前状态，再重新设置。';if(error.status===403){this.rows=[];this.knowledge=[];this.background=null;this.modelStatus=null;this.pending.clear();this.stale=true;}if(error.status===409)this.stale=true;}return false;}
  finally{clearTimeout(timeout);if(seq===this.sequence){this.loading=false;this.controller=null;this.onChange();}}
 }
}
export function templateLine(row){
 const d=row.templateDefaults;
 return d?.learned===false?'阈值说明：照度 '+d.illuminanceLux+' lx、无人持续 '+d.vacancyDurationSec+' 秒、执行间隔 '+d.cooldownSec+' 秒是可调整的模板建议，不是学得的精确参数。':'';
}
export function candidateLines(row) {
 const evidence=row.evidence||{};
 const count=Number.isSafeInteger(evidence.count)?evidence.count:Number.isSafeInteger(row.count)?row.count:Number.isSafeInteger(row.sampleCount)?row.sampleCount:null;
 const days=Number.isSafeInteger(evidence.days)?evidence.days:null;
 const lines=[];
 if(row.source==='model'||row.modelProposed){lines.push('来源：已配置大模型；仅为待核对假设，不代表家庭偏好或执行许可。');if(text(row.rationale))lines.push('模型理由：'+text(row.rationale));const hypotheses={occupied_dark:'有人且光线不足时补光',occupied_rest:'有人时可能需要关闭此灯',vacant:'无人时关闭此灯'};if(hypotheses[row.hypothesis])lines.push('模型假设：'+hypotheses[row.hypothesis]);const settings=row.proposedSettings;if(settings)lines.push('模型提出的待核对参数：'+(Number.isFinite(settings.illuminanceLux)?'照度 '+settings.illuminanceLux+' lx；':'')+'持续 '+settings.durationSec+' 秒；间隔 '+settings.cooldownSec+' 秒。不是已确认偏好。');}else lines.push('来源：本地已验证操作规则');
 if(count!==null)lines.push(`依据：${count}次已验证操作${days!==null?'，跨'+days+'天':''}`);
 if(text(row.summary))lines.push(row.summary);
 if(!row.proposedSettings&&templateLine(row))lines.push(templateLine(row));
 if(row.status==='creating')lines.push('上次保存结果待核对。可手动恢复原审核并再次确认；不会自动重试或扩大范围。');
 if(Number.isFinite(row.firstAt)&&Number.isFinite(row.lastAt))lines.push('观察范围：'+new Date(row.firstAt).toLocaleString()+' — '+new Date(row.lastAt).toLocaleString());
 for(const item of (row.gaps||[]).slice(0,8)){const label=text(typeof item==='string'?item:item?.label);if(label)lines.push('尚需核对：'+label);}
 return lines;
}
export function createLearningSuggestions({mount,onReview,onChanged=()=>{},api=learningRequest,confirmModel=options=>globalThis.HomeUI.confirm(options)}) {
 const doc=mount.ownerDocument||document;
 const node=(tag,label,cls)=>{const e=doc.createElement(tag);if(label!==undefined)e.textContent=label;if(cls)e.className=cls;return e;};
 const header=node('div',undefined,'aw-learning-heading'),title=node('h3','从日常操作学习'),actions=node('div',undefined,'aw-actions');
 const status=node('p','','aw-muted');status.setAttribute('role','status');
 const list=node('div',undefined,'aw-learning-list');const knowledgeList=node('div',undefined,'aw-learning-knowledge');const modelHint=node('p','','aw-muted');
 const model=new AutomationLearningModel({api,onChange:render});
 const backgroundPanel=node('section',undefined,'aw-learning-background');
 const button=(label,fn)=>{const b=node('button',label,'ghost');b.type='button';b.onclick=fn;return b;};
 const refresh=button('读取建议',()=>model.run()),analyze=button('检查可学习的行为',()=>model.run('analyze')),cancel=button('取消等待',()=>model.cancel());
 const modelAnalyze=button('大模型分析',async()=>{if(model.loading)return;modelAnalyze.disabled=true;try{if(await confirmModel({title:'使用大模型分析行为？',message:'本次会把有界、匿名的家庭行为摘要发送至现有配置的模型服务，可能产生费用。不发送图像、姓名或原始设备标识。结果只是待核对假设，不保存偏好、不新增执行权限；后续仍需在原自动化编辑器审核。',action:'同意并分析'}))await model.run('model',null,{consent:true});}finally{modelAnalyze.disabled=model.loading;}});
 actions.append(refresh,analyze,modelAnalyze,cancel);header.append(title,actions);
 mount.classList.add('aw-learning');mount.replaceChildren(header,node('p','系统从本地已验证的重复操作提出建议。学习本身不创建许可、不执行设备；确认后沿用现有自动化运行。','aw-muted'),status,modelHint,backgroundPanel,knowledgeList,list);
 async function enableBackground(limits){
  if(model.loading||!model.background)return;
  const policy=limits||model.background.limits||{};
  const label=text(model.modelStatus?.label)||'当前已配置模型';
  if(await confirmModel({title:'开启后台学习？',message:'授权当前管理员使用'+label+'持续分析有界匿名行为摘要；页面关闭后仍会运行，无需每次确认。每日至多 '+policy.maxAttemptsPerDay+' 次、'+policy.maxTokensPerDay+' tokens、估算人民币 '+policy.maxCostPerDay+' 元，间隔至少 '+policy.minIntervalMs/3600000+' 小时。不发送图像、姓名或原始设备标识，可能产生模型费用；价格不可用时停止分析。账号、模型、来源或布局改变后需重新开启。仅生成待核对建议，具体规则仍须审核授权，可随时暂停。',action:'同意并开启'}))return model.run('background-config',null,{enabled:true,consent:true,...(limits?{limits}:{})});
  return false;
 }
 function adjustBudget(){
  if(model.loading||!model.background)return;
  const ui=globalThis.HomeUI;if(!ui)return;
  const dialog=node('dialog',undefined,'hs-dialog');dialog.id='learningBackgroundBudget';dialog.setAttribute('aria-label','调整后台学习预算');
  const form=node('form');form.method='dialog';const body=node('div',undefined,'hs-dialog-body');
  body.append(node('h3','调整后台学习预算'),node('p','仅可降低系统上限；调整后需重新同意持续分析。取消保留原设置。'));
  const fields=[['minIntervalMs','最短间隔（小时）',6,168,3600000],['maxAttemptsPerDay','每日最多尝试次数',1,2,1],['maxTokensPerDay','每日保守预留 Token 上限（至少27848）',27848,60000,1],['maxCostPerDay','每日估算预留费用上限（人民币元）',0.01,1,1]];
  const controls={};for(const [key,title,min,max,scale] of fields){const label=node('label',title);const input=node('input');input.type='number';input.min=min;input.max=max;input.step=key==='maxCostPerDay'?'0.01':'1';input.required=true;input.value=(model.background.limits?.[key]||min*scale)/scale;label.append(input);body.append(label);controls[key]=input;}
  const error=node('p','','hs-task-error');error.setAttribute('role','alert');body.append(error);
  const footer=node('div',undefined,'hs-dialog-footer');const cancelBudget=button('取消',()=>ui.close(dialog));const save=button('核对并应用',async()=>{if(!form.reportValidity())return;const limits={};for(const [key,,min,max,scale] of fields){const value=Number(controls[key].value);if(!Number.isFinite(value)||value<min||value>max){error.textContent='请在标明范围内填写预算';return;}limits[key]=value*scale;}save.disabled=true;try{if(await enableBackground(limits))ui.close(dialog,{force:true});else error.textContent=model.message||'未应用更改；当前设置保留。';}finally{save.disabled=false;}});footer.append(cancelBudget,save);form.append(body,footer);dialog.append(form);doc.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});ui.open(dialog);
 }
 function renderBackground(){
  backgroundPanel.replaceChildren(node('h4','后台学习'));
  const bg=model.background;if(!bg){backgroundPanel.append(node('p','读取建议后查看后台学习状态；首次安装默认关闭。','aw-muted'));return;}
  const reasons={waiting_for_connection:'等待家庭来源恢复连接；可随时暂停后台学习。',source_unavailable:'等待家庭来源恢复连接；可随时暂停后台学习。',waiting_for_new_evidence:'新有效样本不足，继续积累跨天独立操作；无需反复点击分析。',cooldown:'等待最短分析间隔结束，无需重复操作。',daily_budget_or_cooldown:'今日预算或最短间隔尚未满足，请等待下次检查。',analyzing:'正在分析新样本，可暂停以撤回后续分析。',failed_backoff:'上次分析失败，正在退避等待；检查原模型配置后重新读取。',configuration_changed:'模型、来源或布局已变化，已暂停；核对新范围后重新开启。',authorization_or_model_unavailable:'原管理员权限或模型配置不可用，已暂停；修复原配置后重新开启。',unavailable:'后台学习暂不可用，请稍后重新读取；可先暂停。',disabled:'尚未开启。核对当前模型和预算后开启。',paused:'已暂停；可重新开启。',insufficient_new_data:'新有效样本不足，继续积累跨天独立操作；无需反复点击分析。',insufficient_evidence:'有效样本不足，请继续积累跨天独立操作。',pricing_unavailable:'模型价格不可用，已停止分析；请先在原模型配置补齐价格后重新开启。',budget_exhausted:'今日预算已用完，下一预算周期再检查；也可暂停。',backoff:'上次分析失败，正在退避等待；检查原模型配置后重新读取。',binding_changed:'账号、模型、来源或布局已变化；核对新范围后重新开启。',policy_changed:'授权范围已变化，请核对后重新开启。'};
  backgroundPanel.append(node('p',(bg.enabled?'已开启':'已关闭')+' · '+(reasons[bg.reason]||'按新样本、频率和预算条件检查；不会执行设备。')));
  const date=value=>Number.isFinite(value)?new Date(value).toLocaleString():'暂无';const budget=bg.budget||{},limits=bg.limits||{};
  backgroundPanel.append(node('p','最近尝试：'+date(bg.lastAttemptAt)+'；下次可检查：'+date(bg.nextEligibleAt)));
  backgroundPanel.append(node('p','今日尝试 '+(budget.attempts??0)+' / '+(limits.maxAttemptsPerDay??'未知')+'；保守预留 Token '+(budget.tokens??0)+' / '+(limits.maxTokensPerDay??'未知')+'；估算预留费用人民币 '+(Number.isFinite(budget.estimatedCost)?budget.estimatedCost:'价格未知')+' / '+(limits.maxCostPerDay??'未知')+' 元。'));
  backgroundPanel.append(node('p','页面关闭后仍按预算运行；只生成建议，具体规则仍需审核授权。','aw-muted'));
  const controls=node('div',undefined,'aw-actions');const enable=button(bg.enabled?'重新核对并开启':'开启后台学习',()=>enableBackground());const pause=button('暂停后台学习',()=>model.run('background-config',null,{enabled:false}));const adjust=button('调整预算',adjustBudget);enable.disabled=model.loading;pause.disabled=model.loading||!bg.enabled;adjust.disabled=model.loading;controls.append(enable,pause,adjust);backgroundPanel.append(controls);
 }
 function render(){
  renderBackground();
  status.textContent=model.message;modelHint.textContent=model.modelStatus?.code==='source_unavailable'?'家庭来源暂不可用，请恢复原连接；后台学习仍可暂停。':model.modelStatus?.available===false?'大模型暂不可用，请先在原模型设置完成配置。':(model.modelStatus?.label?'当前模型：'+text(model.modelStatus.label)+'。':'')+'手动大模型分析每次征求同意；后台学习在明确开启后按预算持续分析，可随时暂停。';knowledgeList.replaceChildren();if(model.knowledge.length){knowledgeList.append(node('h4','学习结论'));for(const row of model.knowledge){const card=node('article',undefined,'aw-learning-card');const labels={hypothesis:'待核对假设',confirmed:'用户已确认',retracted:'用户已否定',stale:'依据已失效'};card.append(node('p',(labels[row.status]||'待核对')+' · '+(row.kind==='model_hypothesis'?'模型提出':row.status==='confirmed'?'用户核对结论':'历史核对记录')+'；仅供理解，不授予执行权限。'));const claim=row.claim||{};card.append(node('p','结论：'+(claim.occupancy==='occupied'?'有人时':claim.occupancy==='vacant'?'无人时':'占用情况待核对')+(claim.service==='turn_on'?'可能需要开灯':claim.service==='turn_off'?'可能需要关灯':'存在待核对的灯光规律')+(Number.isFinite(claim.illuminanceBelow)?'；照度低于 '+claim.illuminanceBelow+' lx':'')+(Number.isFinite(claim.durationSec)?'；持续 '+claim.durationSec+' 秒':'')));card.append(node('p','证据：'+(Number.isSafeInteger(row.count)?row.count:'未知')+' 次记录'+(Number.isFinite(row.expiresAt)?'；有效至 '+new Date(row.expiresAt).toLocaleString():'')));if(['hypothesis','confirmed','retracted'].includes(row.status)){const controls=node('div',undefined,'aw-actions');for(const [label,verdict] of (row.status==='retracted'?[['重新确认符合','confirmed']]:[['符合','confirmed'],['不符合','retracted']])){const b=button(label,()=>model.run('knowledge-feedback',row,{verdict}));b.disabled=model.loading||model.stale;controls.append(b);}card.append(controls);}knowledgeList.append(card);}}refresh.disabled=analyze.disabled=modelAnalyze.disabled=model.loading;modelAnalyze.disabled ||= model.modelStatus?.available===false;cancel.hidden=!model.loading;list.replaceChildren();
  if(!model.rows.length&&!model.loading){list.append(node('p','暂无可审核建议。升级后需至少3次独立的已验证人工灯光开关，跨至少2天，并有可靠占用依据；补光还需操作前照度。旧来源不明记录不追认，点击检查不会立即补齐样本。','aw-empty'));return;}
  for(const row of model.rows){
   const card=node('article',undefined,'aw-learning-card');card.append(node('h4',text(row.draft?.name)||text(row.name)||'待核对的自动化建议'));
   for(const line of candidateLines(row))card.append(node('p',line));
   const controls=node('div',undefined,'aw-actions');
   const active=!['authorized','dismissed','superseded','stale'].includes(row.status);
   if(active){
    const review=button(row.status==='creating'?'核对未完成保存':'核对条件与授权',async()=>{if(model.loading)return;review.disabled=true;try{await onReview(copy(row));}catch(error){model.message=text(error.message)||'无法打开建议，请重新读取。';render();}finally{review.disabled=false;}});
    const dismiss=button('忽略这条建议',()=>model.run('dismiss',row));review.disabled=dismiss.disabled=model.loading||model.stale;controls.append(review);if(row.status!=='creating')controls.append(dismiss);
   }else card.append(node('p',row.status==='authorized'?'已接入现有自动化，请在下方列表管理。':'此建议已关闭或依据已变化，请重新检查。','aw-muted'));
   card.append(controls);list.append(card);
  }
 }
 render();
 return {model,load:()=>model.run(),changed:async()=>{await model.run();onChanged();},dispose:()=>model.cancel()};
}
