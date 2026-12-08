// Reusable appliance presentation: exact registry grouping owns all service targets.
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const diagnostic=d=>['diagnostic','config'].includes(d.entityCategory||d.entity_category||d.attributes?.entity_category)||/故障|诊断|信号|累计|版本|firmware|diagnostic|signal|total|version/i.test(d.attributes?.friendly_name||'');
export function laundryPanel(group,{model,controls}={}){
 if(group?.kind!=='laundry'||!model||typeof controls!=='function')return '';
 const members=group.members||[],name=d=>model.describe(d).name;
 const states=members.filter(d=>/^(sensor|binary_sensor)\./.test(d.entity_id)&&!diagnostic(d));
 const priority=d=>/剩余|remaining/i.test(name(d))?0:/状态|运行|state|status|operation/i.test(name(d))?1:/进度|progress/i.test(name(d))?2:3;
 states.sort((a,b)=>priority(a)-priority(b));
 const actions=members.filter(d=>{const c=model.panelControls(d);return !diagnostic(d)&&[c.actions,c.ranges,c.selects].some(rows=>rows?.length);});
 const dryer=/干衣机|烘干机|dryer/i.test(group.name),label=d=>name(d).replace(group.name,'').replace(/^\s*[-·_:：]\s*/, '').trim()||'设备状态';
 return `<section class="h3-laundry-panel" aria-label="${esc(group.name+' 状态与控制')}"><div class="h3-laundry-identity"><svg viewBox="0 0 80 96" aria-hidden="true"><rect x="10" y="4" width="60" height="86" rx="7"/><path d="M10 23h60M19 14h13"/><circle cx="40" cy="55" r="22"/><circle cx="40" cy="55" r="17"/>${dryer?'<path d="M30 51c-5 5 5 7 0 12m10-12c-5 5 5 7 0 12m10-12c-5 5 5 7 0 12"/>':'<path d="M25 58q8-6 15 0t15 0"/>'}</svg><p>${dryer?'独立干衣机':'独立洗衣机'}<small>状态以设备回报为准</small></p></div><div class="h3-laundry-status">${states.slice(0,4).map(d=>`<div><span>${esc(label(d))}</span><strong data-laundry-state="${esc(d.entity_id)}">${esc(model.describe(d).value)}</strong></div>`).join('')||'<p>运行状态尚未报告</p>'}</div><div class="h3-laundry-actions">${actions.map(d=>`<div><h3>${esc(label(d))}</h3>${controls(d)}</div>`).join('')||'<p>尚未报告可用控制</p>'}</div><p class="h3-laundry-note">电源开关不代表启动程序；仅展示设备已提供的控制。</p></section>`;
}
