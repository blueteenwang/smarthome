import {resolveAirerLight} from './airer-link.mjs';

const isAirer=appearance=>{
  if(!appearance)return false;
  if(globalThis.HomeObjectAppearance?.deviceModel){try{return ['drying_rack','concealed_drying_rack'].includes(globalThis.HomeObjectAppearance.deviceModel(appearance));}catch{return false;}}
  if(appearance.model!==undefined)return ['drying_rack','concealed_drying_rack'].includes(appearance.model);
  return appearance.type==='airer'&&['standard','concealed'].includes(appearance.style??'standard')||appearance.type==='cover'&&['airer','airer_concealed'].includes(appearance.style);
};
const fresh=(device,now,maxAgeMs)=>{
  if(device?.available===false||device?.stateObservation?.status==='stale'||['unavailable','unknown',''].includes(String(device?.state??'')))return false;
  const at=device.stateObservation?.confirmedAt??device.observationAt;
  return Number.isFinite(now)&&(at===undefined||Number.isFinite(at)&&at<=now&&now-at<=maxAgeMs);
};
const percent=value=>Math.round(value*10)/10;

// Presentation only: keys, services and numeric ranges belong to DeviceModel.
// The caller dispatches to the original entity through its existing control gate.
export function airerControlModel(device,placement,DeviceModel,{catalog,busy=false,lightBusy=false,now=Date.now(),maxAgeMs=60000}={}) {
  if(!device?.entity_id?.startsWith('cover.')||placement?.entityId!==device.entity_id||!isAirer(placement.appearance)||!DeviceModel?.describe)return null;
  const source=DeviceModel.describe(device),liftMapping=placement.airer?.liftMapping??(device.coverSemantics?.positionDirection==='down'?'open_down':'open_up'),mappingKnown=['open_up','open_down'].includes(liftMapping);
  const commandMapping=placement.airer?.commandMapping??(device.coverSemantics?.openDirection==='down'?'open_down':'open_up'),commandKnown=['open_up','open_down'].includes(commandMapping);
  const available=Boolean(source.available&&fresh(device,now,maxAgeMs)),upKey=commandMapping==='open_down'?'close':'open',downKey=upKey==='open'?'close':'open';
  const raw=device.attributes?.current_position,reported=available&&typeof raw==='number'&&Number.isFinite(raw)&&raw>=0&&raw<=100;
  const heightPercent=reported&&mappingKnown?percent(liftMapping==='open_down'?100-raw:raw):null;
  const moving=available&&commandKnown&&['opening','closing'].includes(device.state),up=String(device.state)===(upKey==='open'?'opening':'closing');
  const statusLabel=!available?'状态未知':moving?(up?'正在上升':'正在下降'):heightPercent===null?'高度未知':'晾杆高度 '+heightPercent+'%';
  const positionLabel=heightPercent===null?'晾杆高度未知':(moving?'最近回报晾杆高度：':'晾杆高度：')+heightPercent+'%（0% 最低，100% 最高）';
  const actions=[upKey,'stop',downKey].flatMap(key=>{
    const original=source.actions.find(action=>action.key===key);if(!original)return [];
    const label=key==='stop'?'停止':key===upKey?'上升':'下降';
    const disabled=Boolean(original.disabled||!available||!commandKnown||busy&&key!=='stop');
    const disabledReason=!available?'状态待确认':!commandKnown?'操作方向未设置':busy&&key!=='stop'?'正在处理':original.disabled?moving?(up?'正在上升':'正在下降'):heightPercent===100&&key===upKey?'已升至最高':heightPercent===0&&key===downKey?'已降至最低':'当前操作不可用':undefined;
    return [{...original,entityId:device.entity_id,label,disabled,...(disabledReason?{disabledReason}:{})}];
  });
  const ranges=source.ranges.filter(range=>range.key==='position').map(range=>({...range,label:liftMapping==='open_down'?'下降程度':'升起程度',value:reported?range.value:null,reportLabel:positionLabel,disabled:Boolean(!available||!mappingKnown||busy)}));
  let light=null;const linked=resolveAirerLight(placement,catalog);
  if(linked){
    const lightSource=DeviceModel.describe(linked),lightAvailable=Boolean(lightSource.available&&fresh(linked,now,maxAgeMs));
    light={entityId:linked.entity_id,available:lightAvailable,on:lightAvailable?linked.state==='on':null,value:!lightAvailable?'照明状态未知':linked.state==='on'?'照明已开启':'照明已关闭',actions:lightSource.actions.filter(action=>action.key==='power').map(action=>({...action,entityId:linked.entity_id,label:linked.state==='off'?'开启照明':'关闭照明',disabled:Boolean(action.disabled||!lightAvailable||lightBusy)}))};
  }
  return {...source,entityId:device.entity_id,kind:'晾衣架',available,value:statusLabel,statusLabel,positionLabel,heightPercent,liftMapping,commandMapping,actions,ranges,selects:[],light};
}

const escapeMarkup=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const buttonMarkup=action=>`<button type="button" data-device-action="${escapeMarkup(action.key)}" data-device-id="${escapeMarkup(action.entityId)}" class="h3-airer-action" data-airer-direction="${action.label==='上升'?'up':action.label==='下降'?'down':action.key==='stop'?'stop':'light'}" title="${escapeMarkup(action.disabledReason||action.label)}" ${action.disabled?'disabled':''}>${escapeMarkup(action.label)}</button>`;
export function airerControlsMarkup(controls){
  if(!controls)return '';
  const light=controls.light;
  const height=controls.heightPercent,known=height!==null;
  return `<section class="h3-airer-controls" data-airer-owner="${escapeMarkup(controls.entityId)}" aria-label="晾衣架操作"><div class="h3-airer-heading"><span>晾杆高度</span><strong data-airer-status>${escapeMarkup(controls.statusLabel)}</strong></div><div class="h3-airer-height" data-airer-height role="${known?'meter':'img'}" aria-label="${escapeMarkup(controls.positionLabel)}" ${known?`aria-valuemin="0" aria-valuemax="100" aria-valuenow="${height}" aria-valuetext="${escapeMarkup(controls.positionLabel)}"`:''} data-known="${known}" style="--airer-height:${known?height:0}%"><span></span></div><div class="h3-airer-scale" aria-hidden="true"><span>最低</span><span>最高</span></div><p class="h3-airer-position" data-airer-pct>${escapeMarkup(controls.positionLabel)}</p><div class="device-inline-actions h3-airer-lift" role="group" aria-label="晾衣架升降">${controls.actions.map(buttonMarkup).join('')}</div>${light?`<div class="h3-airer-light" data-airer-light data-on="${light.on===true}" data-known="${light.on!==null}"><span data-airer-light-status>${escapeMarkup(light.value)}</span><div class="device-inline-actions" role="group" aria-label="晾衣架照明">${light.actions.map(buttonMarkup).join('')}</div></div>`:''}</section>`;
}

// No event handlers or service calls: the app owns the original dispatch path.
// Return false when targets/capabilities change, so the caller can replace markup
// and rebind its existing control handlers rather than retain obsolete buttons.
export function syncAirerControls(root,controls){
  if(!root)return false;
  const buttons=[...root.querySelectorAll('[data-device-action]')];
  const disable=()=>{for(const button of buttons)button.disabled=true;return false;};
  if(!controls||root.dataset.airerOwner!==controls.entityId)return disable();
  const actions=[...controls.actions,...(controls.light?.actions||[])];
  const structureMatches=buttons.length===actions.length&&buttons.every(button=>actions.some(action=>action.key===button.dataset.deviceAction&&action.entityId===button.dataset.deviceId));
  for(const button of buttons){
    const action=actions.find(action=>action.key===button.dataset.deviceAction&&action.entityId===button.dataset.deviceId);
    if(!action){button.disabled=true;continue;}
    button.textContent=action.label;button.disabled=Boolean(action.disabled);
    button.setAttribute?.('title',action.disabledReason||action.label);
  }
  const text=(selector,value)=>{const node=root.querySelector(selector);if(node)node.textContent=value;};
  text('[data-airer-status]',controls.statusLabel);text('[data-airer-pct]',controls.positionLabel);text('[data-airer-light-status]',controls.light?.value??'');
  const meter=root.querySelector('[data-airer-height]');
  if(meter){
    const known=controls.heightPercent!==null;
    meter.dataset.known=String(known);meter.style.setProperty('--airer-height',`${known?controls.heightPercent:0}%`);
    if(known)meter.setAttribute('aria-valuetext',controls.positionLabel);else meter.removeAttribute('aria-valuetext');meter.setAttribute('aria-label',controls.positionLabel);meter.setAttribute('role',known?'meter':'img');
    for(const [name,value] of [['aria-valuemin','0'],['aria-valuemax','100']]){if(known)meter.setAttribute(name,value);else meter.removeAttribute(name);}
    if(known)meter.setAttribute('aria-valuenow',String(controls.heightPercent));else meter.removeAttribute('aria-valuenow');
  }
  const lamp=root.querySelector('[data-airer-light]');
  if(lamp){lamp.dataset.on=String(controls.light?.on===true);lamp.dataset.known=String(controls.light?.on!==null&&controls.light?.on!==undefined);}
  return structureMatches;
}
