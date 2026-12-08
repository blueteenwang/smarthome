// Selected-device presentation only. Transport, authorization and readback stay
// with the existing shared DeviceControls controller.
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const valueText=(range,device)=>range.value===null?'当前值未报告':(device?.available===false||device?.stateObservation?.status==='stale'?'上次报告 ':'设备报告 ')+range.value+range.unit;
const progress=(range,value)=>Number.isFinite(Number(value))&&range.max>range.min?Math.max(0,Math.min(100,(Number(value)-range.min)/(range.max-range.min)*100)):0;
const rangeText=(range,device,draft)=>draft===undefined?valueText(range,device):'拟设 '+draft+range.unit+' · '+valueText(range,device);
const actionLabel=(name,label)=>name+' · '+label;
const updateRange=(root,input,range,device,draft)=>{
  const label=rangeText(range,device,draft);
  input.setAttribute('aria-valuetext',label);input.style?.setProperty('--h3-range-progress',progress(range,input.value)+'%');
  const output=root.querySelector(`[data-panel-output="${range.key}"]`);if(output)output.textContent=label;
};
const kindNames={light:'灯光',cover:'窗帘',climate:'温控',fan:'风扇',media_player:'影音',vacuum:'清洁',camera:'摄像头',sensor:'环境读数',binary_sensor:'状态感知',switch:'开关',select:'功能选项'};
const states={cleaning:'正在清扫',returning:'正在回充',docked:'已回充电座',paused:'已暂停',idle:'待机',error:'需要检查',recording:'录像中',streaming:'画面传输中'};
const numeric=(value,min=-Infinity,max=Infinity)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max?value:null;
/** Reported facts only. This never creates capabilities or sends commands. */
export function devicePanelFacts(device,{model=globalThis.DeviceModel}={}) {
 const m=model?.describe?.(device)||{},a=device?.attributes||{},domain=m.domain||String(device?.entity_id||'').split('.')[0];
 const unknown=!m.available||['unknown','unavailable','none','null',''].includes(String(device?.state??'').trim().toLowerCase()),stale=device?.stateObservation?.status==='stale';
 const range=key=>m.ranges?.find(r=>r.key===key),facts=[];
 const fact=(label,value,unit='')=>facts.push({label,value:unknown||value===null||value===undefined||value===''?'—':String(value)+unit});
 if(domain==='light'){if(range('brightness'))fact('亮度',numeric(m.level,0,100),'%');if(range('kelvin'))fact('色温',numeric(a.color_temp_kelvin),' K');}
 else if(domain==='cover')fact(m.kind==='晾衣架'?'下降程度':'设备回报开度',m.position,'%');
 else if(domain==='climate'){fact('当前温度',numeric(m.temperature),m.unit||'°');if(range('temperature'))fact('目标温度',range('temperature').value,m.unit||'°');}
 else if(domain==='fan'){if(range('speed'))fact('设备回报风速',numeric(m.level,0,100),'%');if(typeof a.oscillating==='boolean')fact('摇头',a.oscillating?'已开启':'已关闭');}
 else if(domain==='media_player'){if(typeof m.title==='string'&&m.title.trim())fact(device.state==='playing'?'正在播放':'媒体内容',m.title);if(range('volume'))fact('设备回报音量',range('volume').value,'%');}
 else if(domain==='vacuum'){if(numeric(a.battery_level,0,100)!==null)fact('电量',a.battery_level,'%');if(typeof a.cleaning_status==='string'&&a.cleaning_status.trim())fact('清洁任务',a.cleaning_status);}
 else if(domain==='camera'){if(typeof a.motion_detection==='boolean')fact('移动侦测',a.motion_detection?'已开启':'已关闭');}

 const stateLabel=model?.modes?.[device?.state]||states[device?.state];
 const status=unknown?'状态未报告':['light','fan','climate','media_player'].includes(domain)?stateLabel||m.value:states[device.state]||m.value||String(device.state);
 return {domain,kind:kindNames[domain]||m.kind||'设备',status,caption:unknown?'等待有效设备状态':stale?'上次报告 · 状态待更新':'设备报告',stale,available:!unknown&&!stale,facts};
}
function summaryMarkup(device,model){
 const p=devicePanelFacts(device,{model});
 const glyph={light:'☼',cover:'▥',climate:'❄',fan:'✣',media_player:'▷',vacuum:'◎',camera:'◉',sensor:'◌',binary_sensor:'◇',switch:'⏻',select:'≡'}[p.domain]||'◌';
 return `<div class="h3-panel-summary-top"><span class="h3-panel-glyph" aria-hidden="true">${glyph}</span><div><span>${esc(p.kind)}</span><strong>${esc(p.status)}</strong><small>${esc(p.caption)}</small></div></div>${p.facts.length?`<div class="h3-panel-facts">${p.facts.map(f=>`<div><span>${esc(f.label)}</span><strong>${esc(f.value)}</strong></div>`).join('')}</div>`:''}`;
}
export function devicePanelMarkup(device,{model=globalThis.DeviceModel,busy=false,presentation='compact'}={}) {
  if(!device||!model?.panelControls)return '';
  const controls=model.panelControls(device);
  if(!controls.actions.length&&!controls.ranges.length&&!controls.selects.length&&presentation!=='full')return '';
  const disabled=(key,value)=>!model.panelActionAllowed(device,key,value)||busy&&key!=='stop';
  const actions=controls.actions.map(action=>`<button type="button" data-panel-action="${esc(action.key)}" aria-label="${esc(actionLabel(controls.name,action.label))}" ${disabled(action.key)?'disabled':''}>${esc(action.label)}</button>`).join('');
  const ranges=controls.ranges.map(range=>{
    const id='h3-panel-'+device.entity_id+'-'+range.key;
    const steps=range.key==='temperature'?`<div class="h3-panel-temperature"><button type="button" data-panel-step="-1" data-panel-key="temperature" aria-label="${esc(actionLabel(controls.name,'降低目标温度'))}" ${range.value===null||disabled(range.key,range.value-range.step)?'disabled':''}>−</button><strong data-panel-temperature-value>${esc(range.value===null?'—':range.value+range.unit)}</strong><button type="button" data-panel-step="1" data-panel-key="temperature" aria-label="${esc(actionLabel(controls.name,'提高目标温度'))}" ${range.value===null||disabled(range.key,range.value+range.step)?'disabled':''}>＋</button></div>`:'';
    return `<div class="h3-panel-range"><div class="h3-panel-range-label"><label for="${esc(id)}">${esc(range.label)}</label><output data-panel-output="${esc(range.key)}">${esc(valueText(range,device))}</output></div>${steps}<input id="${esc(id)}" type="range" style="--h3-range-progress:${progress(range,range.value??range.min)}%" data-panel-range="${esc(range.key)}" min="${range.min}" max="${range.max}" step="${range.step}" value="${range.value??range.min}" aria-valuetext="${esc(valueText(range,device))}" ${!controls.available||device.stateObservation?.status==='stale'||busy?'disabled':''}></div>`;
  }).join('');
  const selects=controls.selects.map(select=>`<label class="h3-panel-mode">${esc(select.label)}<select data-panel-select="${esc(select.key)}" ${!controls.available||device.stateObservation?.status==='stale'||busy?'disabled':''}><option value="" disabled ${select.options.includes(select.value)?'':'selected'}>当前${controls.domain==='select'?'选项':'模式'}未报告</option>${select.options.map(value=>`<option value="${esc(value)}" ${value===select.value?'selected':''}>${esc(controls.domain==='select'?value:model.modes[value]||value)}</option>`).join('')}</select></label>`).join('');
  return `<section class="h3-panel-device-controls" data-panel-controls data-device-id="${esc(device.entity_id)}" data-domain="${esc(controls.domain)}" data-presentation="${presentation==='full'?'full':'compact'}" aria-label="${esc(controls.name+' 常用操作')}" aria-busy="${busy}">${presentation==='full'?`<div class="h3-panel-summary" data-panel-summary>${summaryMarkup(device,model)}</div>`:''}<div class="device-inline-actions">${actions}</div>${ranges}${selects}${presentation==='full'&&!actions&&!ranges&&!selects?`<p class="h3-panel-readonly">${controls.domain==='camera'?'画面可从房间实景入口查看；这里只显示设备报告状态。':'当前仅提供设备状态。'}</p>`:''}</section>`;
}

export function syncDevicePanelControls(root,{device,model=globalThis.DeviceModel,busy=false}={}) {
  if(!root||!device||root.dataset.deviceId!==device.entity_id||!model?.panelControls)return;
  const controls=model.panelControls(device);root.setAttribute('aria-busy',String(busy));
  const summary=root.querySelector?.('[data-panel-summary]');if(summary){const html=summaryMarkup(device,model);if(summary.innerHTML!==html)summary.innerHTML=html;}
  const target=root.querySelector?.('[data-panel-temperature-value]'),temperature=controls.ranges.find(r=>r.key==='temperature');if(target&&temperature)target.textContent=temperature.value===null?'—':temperature.value+temperature.unit;
  root.querySelectorAll('[data-panel-action]').forEach(button=>{
    const action=controls.actions.find(row=>row.key===button.dataset.panelAction);
    if(action){button.textContent=action.label;button.setAttribute?.('aria-label',actionLabel(controls.name,action.label));}
    button.disabled=!action||!model.panelActionAllowed(device,action.key)||busy&&action.key!=='stop';
  });
  root.querySelectorAll('[data-panel-range]').forEach(input=>{
    const range=controls.ranges.find(row=>row.key===input.dataset.panelRange);
    input.disabled=!range||!controls.available||device.stateObservation?.status==='stale'||busy;
    if(!range)return;
    input.min=String(range.min);input.max=String(range.max);input.step=String(range.step);
    const preserveDraft=input.dataset.panelDraft!==undefined&&(busy||input.matches?.(':active'));
    if(!preserveDraft){input.value=String(range.value??range.min);delete input.dataset.panelDraft;}
    updateRange(root,input,range,device,preserveDraft?input.value:undefined);
  });
  root.querySelectorAll('[data-panel-step]').forEach(button=>{
    const range=controls.ranges.find(row=>row.key===button.dataset.panelKey),value=range?.value===null?null:range&&Math.round((range.value+Number(button.dataset.panelStep)*range.step)*1000)/1000;
    button.disabled=!range||value===null||!model.panelActionAllowed(device,range.key,value)||busy;
    if(range)button.setAttribute?.('aria-label',actionLabel(controls.name,Number(button.dataset.panelStep)<0?'降低目标温度':'提高目标温度'));
  });
  root.querySelectorAll('[data-panel-select]').forEach(input=>{
    const select=controls.selects.find(row=>row.key===input.dataset.panelSelect);
    input.disabled=!select||!controls.available||device.stateObservation?.status==='stale'||busy;
    if(select){
      const options=JSON.stringify(select.options),changed=input.dataset.panelOptions!==options;
      if(changed){input.innerHTML=`<option value="" disabled>当前${controls.domain==='select'?'选项':'模式'}未报告</option>${select.options.map(value=>`<option value="${esc(value)}">${esc(controls.domain==='select'?value:model.modes[value]||value)}</option>`).join('')}`;input.dataset.panelOptions=options;}
      if(changed||!input.matches?.(':focus'))input.value=select.options.includes(select.value)?select.value:'';
    }
  });
}

export function bindDevicePanelControls(root,{getDevice,execute,isBusy=()=>false,model=globalThis.DeviceModel}={}) {
  if(!root)return;
  const id=root.dataset.deviceId;
  const current=()=>{const device=getDevice();return root.isConnected!==false&&device?.entity_id===id?device:null;};
  const dispatch=(key,value)=>{
    const device=current();if(!device||isBusy(id)&&key!=='stop'||!model.panelActionAllowed(device,key,value))return false;
    execute(key,value);return true;
  };
  root.querySelectorAll('[data-panel-action]').forEach(button=>button.onclick=()=>dispatch(button.dataset.panelAction));
  root.querySelectorAll('[data-panel-range]').forEach(input=>{
    input.oninput=()=>{
      const device=current(),range=device&&model.panelControls(device).ranges.find(row=>row.key===input.dataset.panelRange);if(!range)return;
      input.dataset.panelDraft=input.value;updateRange(root,input,range,device,input.value);
    };
    input.onchange=()=>dispatch(input.dataset.panelRange,Number(input.value));
  });
  root.querySelectorAll('[data-panel-step]').forEach(button=>button.onclick=()=>{
    const device=current(),range=device&&model.panelControls(device).ranges.find(row=>row.key===button.dataset.panelKey);
    if(!range||range.value===null)return false;
    return dispatch(range.key,Math.round((range.value+Number(button.dataset.panelStep)*range.step)*1000)/1000);
  });
  root.querySelectorAll('[data-panel-select]').forEach(input=>input.onchange=()=>dispatch(input.dataset.panelSelect,input.value));
  syncDevicePanelControls(root,{device:current(),model,busy:isBusy(id)});
}
