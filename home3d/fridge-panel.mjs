// Presentation only. The furniture binding supplies one exact HA registry group;
// native controls retain their own permission, service, and readback contracts.
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rawName=d=>d?.attributes?.friendly_name||d?.displayName||d?.name||d?.entity_id||'';
const domain=d=>String(d?.entity_id||'').split('.')[0];
const unknown=d=>!d||d.available===false||['unknown','unavailable','none','null',''].includes(String(d.state??'').trim().toLowerCase());
const stale=d=>d?.stateObservation?.status==='stale';
const advanced=d=>['diagnostic','config'].includes(d.entityCategory||d.entity_category||d.attributes?.entity_category)||/强制|force|故障|诊断|累计|运行时间|关闭时间|版本|firmware|diagnostic|version/i.test(rawName(d));
const label=(d,name)=>rawName(d).replace(name||'\u0000','').replace(/^(冰箱|refrigerator|fridge)\s*[-·_:：]?\s*/i,'').replace(/^\s*[-·_:：]\s*/,'').trim()||'设备状态';
const knownSwitch=d=>domain(d)==='switch'&&!unknown(d)&&!stale(d)&&['on','off'].includes(d.state);
const switchState=d=>unknown(d)?'状态未报告':stale(d)?'状态待更新':d.state==='on'?'已开启':d.state==='off'?'已关闭':'状态未报告';
const doorState=d=>unknown(d)?'状态未报告':!['on','off'].includes(d.state)?'状态未报告':`${stale(d)?'上次报告：':''}${d.state==='on'?'已打开':'已关闭'}`;
function temperatureState(d){
 const numeric=d&&['string','number'].includes(typeof d.state)&&String(d.state).trim()!==''&&Number.isFinite(Number(d.state));
 const value=d&&!unknown(d)&&numeric?String(Number(d.state)):'—';
 const unit=value==='—'?'':d.attributes?.unit_of_measurement||'°C';
 return {value,unit,caption:unknown(d)?'尚未报告':stale(d)?'上次报告':'设备报告'};
}
const temperature=d=>domain(d)==='sensor'&&(/temperature/i.test(d.attributes?.device_class||'')||/温度|temperature/i.test(rawName(d))||/冷藏室$|冷冻室$/.test(rawName(d)))&&!advanced(d);
function findTemperature(members,freeze){
 const match=d=>temperature(d)&&(freeze?/冷冻|freez/i.test(rawName(d)):!/冷冻|freez/i.test(rawName(d))&&/冷藏|refrigerat|fridge/i.test(rawName(d)));
 return members.filter(match).sort((a,b)=>Number(Boolean(b.attributes?.unit_of_measurement))-Number(Boolean(a.attributes?.unit_of_measurement))||a.entity_id.localeCompare(b.entity_id))[0];
}
function membersOf(group){return (group?.members||[]).filter(d=>d?.entity_id&&(!group.deviceId||d.deviceId===group.deviceId));}
function writable(d,model){const c=model.panelControls(d);return [c?.actions,c?.ranges,c?.selects].some(rows=>rows?.length);}
function attentionState(members){
 const doors=members.filter(d=>domain(d)==='binary_sensor'&&(/门|door/i.test(rawName(d))||d.attributes?.device_class==='door'));
 const open=doors.filter(d=>!unknown(d)&&!stale(d)&&d.state==='on');
 const observations=[...doors,...members.filter(temperature)];
 if(open.length)return {state:'open',title:'箱门已打开',detail:open.length+' 处箱门报告打开，请按需要检查。'};
 if(!observations.length||observations.some(d=>unknown(d)||stale(d)||domain(d)==='binary_sensor'&&!['on','off'].includes(d.state)||temperature(d)&&temperatureState(d).value==='—'))return {state:'unknown',title:'部分状态待确认',detail:'箱门或温度信息尚未报告或需要更新，不能据此确认正常。'};
 return {state:'normal',title:'查看设备报告',detail:'温度与箱门状态以设备报告为准。'};
}
function attentionMarkup(members){const a=attentionState(members);return `<div class="h3-fridge-attention" data-fridge-attention data-state="${a.state}" role="status"><span data-fridge-attention-title>${a.title}</span><small data-fridge-attention-detail>${a.detail}</small></div>`;}
export function fridgePanel(group,{model,controls}={}){
 if(group?.kind!=='fridge'||!group.deviceId||!model?.describe||!model?.panelControls||typeof controls!=='function')return '';
 const members=membersOf(group),name=group.name||'冰箱';
 const cold=findTemperature(members,false),freeze=findTemperature(members,true),doors=members.filter(d=>domain(d)==='binary_sensor'&&(/门|door/i.test(rawName(d))||d.attributes?.device_class==='door'));
 const actions=members.filter(d=>writable(d,model)),regular=actions.filter(d=>!advanced(d)),common=regular.slice(0,3),more=[...regular.slice(3),...actions.filter(advanced)];
 const coldRow=(d,title,kind)=>{const t=temperatureState(d);return `<div class="h3-fridge-temperature" data-fridge-temperature="${esc(d?.entity_id||'')}" data-stale="${stale(d)}"><span>${title}</span><strong><b data-fridge-temperature-value>${esc(t.value)}</b><small data-fridge-temperature-unit>${esc(t.unit)}</small></strong><small data-fridge-temperature-caption>${esc(t.caption)}</small><i class="h3-fridge-zone ${kind}" aria-hidden="true"></i></div>`;};
 const controlCard=d=>`<div class="h3-fridge-control" data-fridge-control="${esc(d.entity_id)}" data-active="${knownSwitch(d)&&d.state==='on'}"><div class="h3-fridge-control-heading"><h3>${esc(label(d,name))}</h3>${domain(d)==='switch'?`<span data-fridge-switch-state="${esc(d.entity_id)}">${switchState(d)}</span>`:''}</div>${controls(d)}<div class="h3-fridge-feedback" data-room-feedback="${esc(d.entity_id)}" hidden></div></div>`;
 return `<section class="h3-fridge-panel" data-fridge-panel aria-label="${esc(name+' 状态与操作')}"><div class="h3-fridge-identity"><svg viewBox="0 0 50 68" aria-hidden="true"><rect x="5" y="3" width="40" height="61" rx="5"/><path d="M5 37h40M25 3v34M5 51h40M20 16v9m10-9v9M19 43h12m-12 14h12"/></svg><div><span>冷鲜空间</span><strong>${esc(name)}</strong><small>温度与功能以设备回报为准</small></div><span class="h3-fridge-live">HA 已关联</span></div>${attentionMarkup(members)}<div class="h3-fridge-temperatures">${coldRow(cold,'冷藏室','cold')}${coldRow(freeze,'冷冻室','freeze')}</div>${doors.length?`<div class="h3-fridge-doors" aria-label="箱门状态">${doors.map(d=>`<span data-fridge-door="${esc(d.entity_id)}" data-open="${!unknown(d)&&!stale(d)&&d.state==='on'}"><i aria-hidden="true"></i>${esc(label(d,name))}<b data-fridge-door-value>${esc(doorState(d))}</b></span>`).join('')}</div>`:''}<div class="h3-fridge-section-heading"><h3>常用功能</h3><span>轻点调整</span></div><div class="h3-fridge-controls">${common.map(controlCard).join('')||'<p class="h3-fridge-empty">设备尚未报告可操作功能</p>'}</div>${more.length?`<details class="h3-fridge-advanced"><summary>更多设备功能</summary><div>${more.map(controlCard).join('')}</div></details>`:''}</section>`;
}
/** Refresh reported state without replacing controls or interrupting a select. */
export function syncFridgePanel(root,{group,members=group?.members||[],model}={}){
 if(!root)return;
 const rows=group?membersOf(group):members,byId=new Map(rows.map(d=>[d.entity_id,d]));
 const attention=root.querySelector?.('[data-fridge-attention]');if(attention){const a=attentionState(rows);attention.dataset.state=a.state;const title=attention.querySelector('[data-fridge-attention-title]'),detail=attention.querySelector('[data-fridge-attention-detail]');if(title)title.textContent=a.title;if(detail)detail.textContent=a.detail;}
 root.querySelectorAll('[data-fridge-temperature]').forEach(node=>{const d=byId.get(node.dataset.fridgeTemperature),t=temperatureState(d);node.dataset.stale=String(stale(d));const set=(selector,value)=>{const el=node.querySelector(selector);if(el&&el.textContent!==value)el.textContent=value;};set('[data-fridge-temperature-value]',t.value);set('[data-fridge-temperature-unit]',t.unit);set('[data-fridge-temperature-caption]',t.caption);});
 root.querySelectorAll('[data-fridge-door]').forEach(node=>{const d=byId.get(node.dataset.fridgeDoor);node.dataset.open=String(!unknown(d)&&!stale(d)&&d.state==='on');const value=node.querySelector('[data-fridge-door-value]');if(value)value.textContent=doorState(d);});
 root.querySelectorAll('[data-fridge-control]').forEach(node=>{const d=byId.get(node.dataset.fridgeControl);node.dataset.active=String(knownSwitch(d)&&d.state==='on');const state=node.querySelector('[data-fridge-switch-state]');if(state)state.textContent=switchState(d);});
}
