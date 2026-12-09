// Reusable appliance presentation: exact registry grouping owns all service targets.
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const diagnostic=d=>['diagnostic','config'].includes(d.entityCategory||d.entity_category||d.attributes?.entity_category)||/故障|诊断|信号|累计|版本|firmware|diagnostic|signal|total|version/i.test(d.attributes?.friendly_name||'');
const unknown=d=>!d||d.available===false||['unknown','unavailable','none','null',''].includes(String(d.state??'').trim().toLowerCase());
const stale=d=>d?.stateObservation?.status==='stale';
const caption=d=>unknown(d)?'尚未报告':stale(d)?'上次报告 · 待更新':'设备报告';
const reading=(d,model)=>unknown(d)?'状态未报告':model.describe(d).value;
const priority=(d,model)=>/阶段|程序|状态|运行|phase|stage|state|status|operation/i.test(model.describe(d).name)?0:/剩余|remaining/i.test(model.describe(d).name)?1:/进度|progress/i.test(model.describe(d).name)?2:3;
function percentage(d){
 if(unknown(d)||stale(d)||d.attributes?.unit_of_measurement!=='%'||!['string','number'].includes(typeof d.state)||String(d.state).trim()==='')return null;
 const value=Number(d.state);return Number.isFinite(value)&&value>=0&&value<=100?value:null;
}
export function laundryPanel(group,{model,controls}={}){
 if(group?.kind!=='laundry'||!model||typeof controls!=='function')return '';
 const owner=group.deviceId||group.primary?.deviceId,members=(group.members||[]).filter(d=>d?.entity_id&&(!owner||d.deviceId===owner)),name=d=>model.describe(d).name;
 const states=members.filter(d=>/^(sensor|binary_sensor)\./.test(d.entity_id)&&!diagnostic(d));
 states.sort((a,b)=>priority(a,model)-priority(b,model));
 const actions=members.filter(d=>{const c=model.panelControls(d);return !diagnostic(d)&&[c.actions,c.ranges,c.selects].some(rows=>rows?.length);});
 const dryer=/干衣机|烘干机|dryer/i.test(group.name),label=d=>name(d).replace(group.name,'').replace(/^\s*[-·_:：]\s*/, '').trim()||'设备状态';
 const stateRow=d=>`<div><span>${esc(label(d))}</span><strong data-laundry-state="${esc(d.entity_id)}">${esc(reading(d,model))}</strong><small data-laundry-caption="${esc(d.entity_id)}">${caption(d)}</small></div>`;
 const controlRow=d=>`<div><h3>${esc(label(d))}</h3>${controls(d)}</div>`;
 const progress=states.find(d=>/进度|progress/i.test(name(d))&&d.attributes?.unit_of_measurement==='%'),value=percentage(progress);
 const progressMarkup=progress?`<div class="h3-laundry-progress" data-laundry-progress="${esc(progress.entity_id)}" data-known="${value!==null}"><span>设备回报进度</span><strong data-laundry-progress-value>${value===null?'进度待确认':value+'%'}</strong><progress max="100" value="${value??0}" ${value===null?'hidden':''} aria-label="设备回报进度"></progress></div>`:'';
 return `<section class="h3-laundry-panel" data-laundry-panel aria-label="${esc(group.name+' 状态与控制')}"><div class="h3-laundry-identity"><svg viewBox="0 0 80 96" aria-hidden="true"><rect x="10" y="4" width="60" height="86" rx="7"/><path d="M10 23h60M19 14h13"/><circle cx="40" cy="55" r="22"/><circle cx="40" cy="55" r="17"/>${dryer?'<path d="M30 51c-5 5 5 7 0 12m10-12c-5 5 5 7 0 12m10-12c-5 5 5 7 0 12"/>':'<path d="M25 58q8-6 15 0t15 0"/>'}</svg><p>${dryer?'独立干衣机':'独立洗衣机'}<small>阶段、剩余与进度以设备回报为准</small></p></div><div class="h3-laundry-status">${states.slice(0,4).map(stateRow).join('')||'<p>运行状态尚未报告</p>'}</div>${progressMarkup}<div class="h3-laundry-actions">${actions.slice(0,2).map(controlRow).join('')||'<p>尚未报告可用控制</p>'}</div>${states.length>4||actions.length>2?`<details class="h3-laundry-more"><summary>更多状态与功能</summary><div class="h3-laundry-status">${states.slice(4).map(stateRow).join('')}</div><div class="h3-laundry-actions">${actions.slice(2).map(controlRow).join('')}</div></details>`:''}<p class="h3-laundry-note">电源开关不代表启动程序；仅展示设备已提供的控制。</p></section>`;
}
/** Update only observations; controls and an open settings section keep their DOM. */
export function syncLaundryPanel(root,{getDevice,model}={}){
 if(!root||typeof getDevice!=='function'||!model?.describe)return;
 root.querySelectorAll('[data-laundry-state]').forEach(node=>{const d=getDevice(node.dataset.laundryState);node.textContent=reading(d,model);});
 root.querySelectorAll('[data-laundry-caption]').forEach(node=>{node.textContent=caption(getDevice(node.dataset.laundryCaption));});
 root.querySelectorAll('[data-laundry-progress]').forEach(node=>{
  const value=percentage(getDevice(node.dataset.laundryProgress));node.dataset.known=String(value!==null);
  const output=node.querySelector('[data-laundry-progress-value]'),bar=node.querySelector('progress');
  if(output)output.textContent=value===null?'进度待确认':value+'%';if(bar){bar.hidden=value===null;bar.value=value??0;}
 });
}
