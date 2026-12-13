// Selected-device presentation only. Transport, authorization and readback stay
// with the existing shared DeviceControls controller.
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const valueText=(range,device)=>range.value===null?'当前值未报告':(device?.available===false||device?.stateObservation?.status==='stale'||['unknown','unavailable'].includes(device?.state)?'上次报告 ':'设备报告 ')+range.value+range.unit;
const progress=(range,value)=>Number.isFinite(Number(value))&&range.max>range.min?Math.max(0,Math.min(100,(Number(value)-range.min)/(range.max-range.min)*100)):0;
export function deviceOperationGoal(record,device,range,{now=Date.now()}={}) {
  if(!record||record.id!==device?.entity_id||record.actionKey!==range?.key||!['pending','accepted','warning','error'].includes(record.phase)||!Number.isFinite(record.at)||record.at<=0||record.at>now)return null;
  const value=record.value;
  if(typeof value!=='number'||!Number.isFinite(value)||!(range.step>0)||value<range.min||value>range.max||Math.abs((value-range.min)/range.step-Math.round((value-range.min)/range.step))>1e-6)return null;
  return {value,label:record.phase==='error'?'未完成目标':record.phase==='warning'?'待核对目标':'待确认目标'};
}
const rangeText=(range,device,draft,goal)=>(draft!==undefined?'拟设 '+draft+range.unit+' · ':'')+valueText(range,device)+(goal?' · '+goal.label+' '+goal.value+range.unit:'');
const actionLabel=(name,label)=>name+' · '+label;
const refreshBindings=new WeakMap(),cancelBindings=new WeakMap();
const updateRange=(root,input,range,device,draft,goal)=>{
  const label=rangeText(range,device,draft,goal);
  const cancel=root.querySelector(`[data-panel-cancel="${range.key}"]`);if(cancel)cancel.hidden=draft===undefined;
  input.setAttribute('aria-valuetext',label);input.style?.setProperty('--h3-range-progress',progress(range,input.value)+'%');
  const output=root.querySelector(`[data-panel-output="${range.key}"]`);if(output)output.textContent=label;
};
export function deviceOperationText(record,device,{model=globalThis.DeviceModel,now=Date.now()}={}) {
  if(!record||record.id!==device?.entity_id||!['pending','accepted','warning','error'].includes(record.phase)||!Number.isFinite(record.at)||record.at<=0||record.at>now||typeof record.goalLabel!=='string')return '';
  const controls=model?.panelControls?.(device);if(!controls||controls.ranges.some(range=>range.key===record.actionKey))return '';
  const value=typeof record.goalValue==='string'?(model?.modes?.[record.goalValue]||record.goalValue):typeof record.goalValue==='boolean'?(record.goalValue?'开启':'关闭'):'';
  return (record.phase==='error'?'未完成目标':record.phase==='warning'?'待核对目标':'待确认目标')+' · '+record.goalLabel.slice(0,100)+(value?' · '+String(value).slice(0,100):'');
}
const kindNames={light:'灯光',cover:'窗帘',climate:'温控',fan:'风扇',media_player:'影音',vacuum:'清洁',camera:'摄像头',sensor:'环境读数',binary_sensor:'状态感知',switch:'开关',select:'功能选项'};
const states={cleaning:'正在清扫',returning:'正在回充',docked:'已回充电座',paused:'已暂停',idle:'待机',error:'需要检查',recording:'录像中',streaming:'画面传输中'};
const numeric=(value,min=-Infinity,max=Infinity)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max?value:null;
/** Reported facts only. This never creates capabilities or sends commands. */
export function devicePanelFacts(device,{model=globalThis.DeviceModel}={}) {
 const m=model?.describe?.(device)||{},a=device?.attributes||{},domain=m.domain||String(device?.entity_id||'').split('.')[0];
 const unknown=domain==='binary_sensor'&&['occupancy','presence','motion'].includes(a.device_class)&&!['on','off'].includes(device.state)||!m.available||['unknown','unavailable','none','null',''].includes(String(device?.state??'').trim().toLowerCase()),stale=device?.stateObservation?.status==='stale';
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
 const presence=domain==='binary_sensor'&&['occupancy','presence','motion'].includes(a.device_class)?(device.state==='on'?(a.device_class==='motion'?'检测到活动':'检测到在场'):(a.device_class==='motion'?'未检测到活动':'未检测到在场')):null;
 const status=unknown?'状态未报告':presence||(['light','fan','climate','media_player'].includes(domain)?stateLabel||m.value:states[device.state]||m.value||String(device.state));
 return {domain,kind:kindNames[domain]||m.kind||'设备',status,caption:device?.available===false||device?.state==='unavailable'?'设备离线，暂不可操作':unknown?'等待有效设备状态':stale?'上次报告 · 状态待更新':'设备报告',stale,available:!unknown&&!stale,facts};
}
/** Receipt time is different from HA's last state-change timestamp. */
export function deviceObservationDetails(device,{now=Date.now()}={}){
 const at=device?.stateObservation?.confirmedAt??device?.observationAt;
 const confirmedAt=typeof at==='number'&&Number.isFinite(at)&&at>0&&at<=now?at:null;
 const domain=String(device?.entity_id||'').split('.')[0],kind=device?.attributes?.device_class;
 const note=domain==='camera'?'摄像头在线不代表已检测到人员；人员位置与姿态取决于有效画面和定位证据。':domain==='binary_sensor'&&['occupancy','presence','motion'].includes(kind)?'仅反映传感器覆盖范围，不能据此确定具体人员或人数。':'显示设备报告的读数，不根据一次读数推断整个房间状态。';
 const elapsed=confirmedAt?Math.floor((now-confirmedAt)/1000):null,relativeTime=elapsed===null?'尚无确认时间':elapsed<10?'刚刚确认':elapsed<60?elapsed+'秒前确认':elapsed<3600?Math.floor(elapsed/60)+'分钟前确认':elapsed<86400?Math.floor(elapsed/3600)+'小时前确认':Math.floor(elapsed/86400)+'天前确认';
 return {confirmedAt,relativeTime,time:confirmedAt?new Date(confirmedAt).toLocaleString('zh-CN',{hour12:false}):'尚未提供确认时间',note};
}
function observationMarkup(device){const info=deviceObservationDetails(device);return `<div class="h3-panel-observation"><span>最近确认</span><time data-panel-observed-at>${esc(info.time)}</time><p>${esc(info.note)}</p></div>`;}
function summaryMarkup(device,model,busy=false){
 const p=devicePanelFacts(device,{model});
 const status=p.domain==='light'&&p.available&&device.state==='on'?'已开启':p.domain==='climate'&&p.available?(model.modes?.[device.state]||p.status):p.status;
 const visibleFacts=p.domain==='cover'?[]:p.domain==='climate'?p.facts.filter(f=>f.label!=='目标温度'):p.domain==='light'&&p.facts.length===1&&p.facts[0].label==='亮度'?[]:p.facts;
 const glyph={light:'☼',cover:'▥',climate:'❄',fan:'✣',media_player:'▷',vacuum:'◎',camera:'◉',sensor:'◌',binary_sensor:'◇',switch:'⏻',select:'≡'}[p.domain]||'◌';
 const refresh=['light','cover','climate','fan'].includes(p.domain)&&!p.available?`<button type="button" data-panel-refresh ${busy?'disabled':''}>刷新状态</button>`:'';
 const receipt=['light','cover','climate','fan'].includes(p.domain)?`<small class="h3-panel-receipt" data-panel-receipt>${esc(p.available?deviceObservationDetails(device).relativeTime:deviceObservationDetails(device).relativeTime.replace(/确认$/,'回报'))}</small>`:'';
 return `<div class="h3-panel-summary-top"><span class="h3-panel-glyph" aria-hidden="true">${glyph}</span><div><span>${esc(p.kind)}</span><strong>${esc(status)}</strong><small>${esc(p.caption)}</small>${receipt}${refresh}</div></div>${visibleFacts.length?`<div class="h3-panel-facts">${visibleFacts.map(f=>`<div><span>${esc(f.label)}</span><strong>${esc(f.value)}</strong></div>`).join('')}</div>`:''}`;
}
function coverMarkup(device,controls,model,busy){
 const range=controls.ranges.find(r=>r.key==='position'),known=controls.available&&device.stateObservation?.status!=='stale'&&typeof controls.position==='number'&&Number.isFinite(controls.position);
 const values=range?[25,50,75].filter(value=>value>=range.min&&value<=range.max&&Math.abs((value-range.min)/range.step-Math.round((value-range.min)/range.step))<1e-7):[];
 return `<div class="h3-panel-cover-track" data-cover-known="${known}" aria-hidden="true"><span class="h3-panel-cover-fill" style="width:${known?controls.position:0}%"></span></div>${values.length?`<div class="h3-panel-presets" aria-label="快捷设置${controls.kind==='晾衣架'?'下降程度':'开度'}">${values.map(value=>`<button type="button" data-panel-preset="position" data-panel-value="${value}" ${busy||!model.panelActionAllowed(device,'position',value)?'disabled':''} aria-label="${esc(controls.name+' · 设置'+value+'%')}" aria-pressed="${known&&controls.position===value}">${value}%</button>`).join('')}</div>`:''}`;
}
const mediaPrimaryAction=(action,controls,device)=>action.key==='playback'&&!['off','standby'].includes(device.state)||action.key==='power'&&(['off','standby'].includes(device.state)||!controls.actions.some(row=>row.key==='playback'));
export function devicePanelMarkup(device,{model=globalThis.DeviceModel,busy=false,presentation='compact',operation=null}={}) {
  if(!device||!model?.panelControls)return '';
  const controls=model.panelControls(device);
  if(!controls.actions.length&&!controls.ranges.length&&!controls.selects.length&&presentation!=='full')return '';
  const disabled=(key,value)=>!model.panelActionAllowed(device,key,value)||busy&&key!=='stop';
  const actionMarkup=action=>`<button type="button" data-panel-action="${esc(action.key)}" aria-label="${esc(actionLabel(controls.name,action.label))}" ${disabled(action.key)?'disabled':''}>${esc(action.label)}</button>`;
  const media=presentation==='full'&&controls.domain==='media_player';
  const mediaPrimary=action=>mediaPrimaryAction(action,controls,device);
  const actions=controls.actions.filter(action=>!media||mediaPrimary(action)).map(actionMarkup).join('');
  const mediaActions=media?controls.actions.filter(action=>!mediaPrimary(action)).map(actionMarkup).join(''):'';
  const rangeMarkup=range=>{
    const id='h3-panel-'+device.entity_id+'-'+range.key,goal=deviceOperationGoal(operation,device,range),label=rangeText(range,device,undefined,goal),displayed=goal?.value??range.value??range.min;
    const steps=range.key==='temperature'?`<div class="h3-panel-temperature"><button type="button" data-panel-step="-1" data-panel-key="temperature" aria-label="${esc(actionLabel(controls.name,'降低目标温度'))}" ${range.value===null||disabled(range.key,range.value-range.step)?'disabled':''}>−</button><strong data-panel-temperature-value>${esc(range.value===null?'—':range.value+range.unit)}</strong><button type="button" data-panel-step="1" data-panel-key="temperature" aria-label="${esc(actionLabel(controls.name,'提高目标温度'))}" ${range.value===null||disabled(range.key,range.value+range.step)?'disabled':''}>＋</button></div>`:'';
    return `<div class="h3-panel-range" data-panel-priority="${range.key==='kelvin'?'secondary':'primary'}"><div class="h3-panel-range-label"><label for="${esc(id)}">${esc(range.label)}</label><output data-panel-output="${esc(range.key)}">${esc(label)}</output></div>${steps}<input id="${esc(id)}" type="range" style="--h3-range-progress:${progress(range,displayed)}%" data-panel-range="${esc(range.key)}" min="${range.min}" max="${range.max}" step="${range.step}" value="${displayed}" aria-valuetext="${esc(label)}" ${!controls.available||device.stateObservation?.status==='stale'||busy?'disabled':''}><button type="button" data-panel-cancel="${range.key}" hidden aria-label="${esc('取消'+range.label+'未提交输入')}">取消输入</button></div>`;
  };
  const selectMarkup=select=>`<label class="h3-panel-mode">${esc(select.label)}<select data-panel-select="${esc(select.key)}" ${!controls.available||device.stateObservation?.status==='stale'||busy?'disabled':''}><option value="" disabled ${select.options.includes(select.value)?'':'selected'}>当前${controls.domain==='select'?'选项':'模式'}未报告</option>${select.options.map(value=>`<option value="${esc(value)}" ${value===select.value?'selected':''}>${esc(controls.domain==='select'?value:model.modes[value]||value)}</option>`).join('')}</select></label>`;
  const full=presentation==='full',special=full&&['light','cover','climate','fan','media_player'].includes(controls.domain);
  const primaryRanges=controls.ranges.filter(r=>!special||r.key!=='kelvin'),secondaryRanges=controls.ranges.filter(r=>special&&r.key==='kelvin');
  const secondaryKey=key=>['fan','swing','source'].includes(key)||controls.domain==='fan'&&['direction','preset'].includes(key);
  const primarySelects=controls.selects.filter(r=>!special||!secondaryKey(r.key)),secondarySelects=controls.selects.filter(r=>special&&secondaryKey(r.key));
  const ranges=primaryRanges.map(rangeMarkup).join(''),selects=primarySelects.map(selectMarkup).join('');
  const secondary=(mediaActions?`<div class="device-inline-actions">${mediaActions}</div>`:'')+secondaryRanges.map(rangeMarkup).join('')+secondarySelects.map(selectMarkup).join('');
  const goalText=deviceOperationText(operation,device,{model});
  const cover=full&&controls.domain==='cover'?coverMarkup(device,controls,model,busy):'';
  const content=controls.domain==='climate'&&special?`${ranges}<div class="device-inline-actions h3-panel-primary">${actions}</div>${selects}`:`<div class="device-inline-actions ${special?'h3-panel-primary':''}">${actions}</div>${cover}${ranges}${selects}`;
  return `<section class="h3-panel-device-controls" data-panel-controls data-device-id="${esc(device.entity_id)}" data-domain="${esc(controls.domain)}" data-presentation="${presentation==='full'?'full':'compact'}" data-reported-on="${controls.available&&device.stateObservation?.status!=='stale'&&device.state==='on'}" data-moving="${controls.available&&device.stateObservation?.status!=='stale'&&['opening','closing'].includes(device.state)?device.state:''}" aria-label="${esc(controls.name+' 常用操作')}" aria-busy="${busy}">${presentation==='full'?`<div class="h3-panel-summary" data-panel-summary>${summaryMarkup(device,model,busy)}${['camera','sensor','binary_sensor'].includes(controls.domain)?observationMarkup(device):''}</div>`:''}<p class="h3-panel-operation" data-panel-operation role="status" aria-live="polite" ${goalText?'':'hidden'}>${esc(goalText)}</p>${content}${secondary?`<details class="h3-panel-more"><summary>${controls.domain==='light'?'色温设置':controls.domain==='media_player'?'更多影音设置':controls.domain==='fan'?'更多风扇设置':'风速与摆风'}</summary><div class="h3-panel-secondary">${secondary}</div></details>`:''}${presentation==='full'&&!actions&&!ranges&&!selects?`<p class="h3-panel-readonly">${controls.domain==='camera'?'画面可从房间实景入口查看；这里只显示设备报告状态。':'当前仅提供设备状态。'}</p>`:''}</section>`;
}

export function syncDevicePanelControls(root,{device,model=globalThis.DeviceModel,busy=false,operation=null}={}) {
  if(!root||!device||root.dataset.deviceId!==device.entity_id||!model?.panelControls)return;
  const goalNode=root.querySelector?.('[data-panel-operation]');if(goalNode){const text=deviceOperationText(operation,device,{model});goalNode.hidden=!text;if(goalNode.textContent!==text)goalNode.textContent=text;}
  const controls=model.panelControls(device);root.setAttribute('aria-busy',String(busy));root.dataset.reportedOn=String(controls.available&&device.stateObservation?.status!=='stale'&&device.state==='on');root.dataset.moving=controls.available&&device.stateObservation?.status!=='stale'&&['opening','closing'].includes(device.state)?device.state:'';
  const summary=root.querySelector?.('[data-panel-summary]');if(summary){const html=summaryMarkup(device,model,busy)+(['camera','sensor','binary_sensor'].includes(controls.domain)?observationMarkup(device):'');if(summary.innerHTML!==html)summary.innerHTML=html;}
  const refreshButton=root.querySelector?.('[data-panel-refresh]');if(refreshButton)refreshButton.disabled=busy;
  const target=root.querySelector?.('[data-panel-temperature-value]'),temperature=controls.ranges.find(r=>r.key==='temperature');if(target&&temperature)target.textContent=temperature.value===null?'—':temperature.value+temperature.unit;
  const track=root.querySelector?.('.h3-panel-cover-track'),fill=root.querySelector?.('.h3-panel-cover-fill');
  if(track?.dataset){const known=controls.available&&device.stateObservation?.status!=='stale'&&typeof controls.position==='number'&&Number.isFinite(controls.position);track.dataset.coverKnown=String(known);if(fill)fill.style.width=(known?controls.position:0)+'%';}
  root.querySelectorAll('[data-panel-preset]').forEach(button=>{const key=button.dataset.panelPreset,value=Number(button.dataset.panelValue),range=controls.ranges.find(r=>r.key===key);button.disabled=busy||!model.panelActionAllowed(device,key,value);button.setAttribute?.('aria-pressed',String(Boolean(range&&range.value===value&&controls.available&&device.stateObservation?.status!=='stale')));});
  root.querySelectorAll('[data-panel-action]').forEach(button=>{
    const action=controls.actions.find(row=>row.key===button.dataset.panelAction);
    if(action){button.textContent=action.label;button.setAttribute?.('aria-label',actionLabel(controls.name,action.label));}
    button.disabled=!action||!model.panelActionAllowed(device,action.key)||busy&&action.key!=='stop';
  });
  if(controls.domain==='media_player'&&root.dataset.presentation==='full'){
    const primary=root.querySelector?.('.h3-panel-primary'),secondary=root.querySelector?.('.h3-panel-secondary .device-inline-actions');
    if(primary?.appendChild&&secondary?.appendChild){let movedFocus=false;
      root.querySelectorAll('[data-panel-action]').forEach(button=>{const action=controls.actions.find(row=>row.key===button.dataset.panelAction);if(!action)return;const target=mediaPrimaryAction(action,controls,device)?primary:secondary;if(button.parentElement!==target){movedFocus=movedFocus||root.ownerDocument?.activeElement===button;target.appendChild(button);}});
      if(movedFocus)primary.querySelector('button:not(:disabled)')?.focus?.({preventScroll:true});
    }
  }
  root.querySelectorAll('[data-panel-range]').forEach(input=>{
    const range=controls.ranges.find(row=>row.key===input.dataset.panelRange);
    input.disabled=!range||!controls.available||device.stateObservation?.status==='stale'||busy;
    if(!range)return;
    input.min=String(range.min);input.max=String(range.max);input.step=String(range.step);
    const goal=deviceOperationGoal(operation,device,range),preserveDraft=input.dataset.panelDraft!==undefined&&(input.dataset.panelSubmitted!=='true'||busy||input.matches?.(':active'))&&!(input.dataset.panelSubmitted==='true'&&goal);
    if(!preserveDraft){delete input.dataset.panelDraft;delete input.dataset.panelSubmitted;}
    if(!preserveDraft)input.value=String(goal?.value??range.value??range.min);
    updateRange(root,input,range,device,preserveDraft?input.value:undefined,goal);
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

export function bindDevicePanelControls(root,{getDevice,execute,isBusy=()=>false,model=globalThis.DeviceModel,getOperation=()=>null,refresh=null}={}) {
  if(!root)return;
  const id=root.dataset.deviceId;
  const current=()=>{const device=getDevice();return root.isConnected!==false&&device?.entity_id===id?device:null;};
  const dispatch=(key,value)=>{
    const device=current();if(!device||isBusy(id)&&key!=='stop'||!model.panelActionAllowed(device,key,value))return false;
    execute(key,value);return true;
  };
  let refreshBinding=refreshBindings.get(root);
  if(!refreshBinding){
    refreshBinding={};refreshBindings.set(root,refreshBinding);
    root.addEventListener?.('click',event=>{const button=event.target.closest?.('[data-panel-refresh]'),binding=refreshBindings.get(root);if(button&&root.contains?.(button)&&binding.current()&&!binding.isBusy(binding.id)&&typeof binding.refresh==='function')binding.refresh();});
  }
  Object.assign(refreshBinding,{current,isBusy,id,refresh});
  root.querySelectorAll('[data-panel-preset]').forEach(button=>button.onclick=()=>dispatch(button.dataset.panelPreset,Number(button.dataset.panelValue)));
  root.querySelectorAll('[data-panel-action]').forEach(button=>button.onclick=()=>dispatch(button.dataset.panelAction));
  root.querySelectorAll('[data-panel-range]').forEach(input=>{
    input.oninput=()=>{
      const device=current(),range=device&&model.panelControls(device).ranges.find(row=>row.key===input.dataset.panelRange);if(!range)return;
      delete input.dataset.panelCancelled;delete input.dataset.panelSubmitted;input.dataset.panelDraft=input.value;updateRange(root,input,range,device,input.value,deviceOperationGoal(getOperation(),device,range));
    };
    const cancel=()=>{
      const device=current(),range=device&&model.panelControls(device).ranges.find(row=>row.key===input.dataset.panelRange);
      if(!range||input.dataset.panelDraft===undefined||input.dataset.panelSubmitted==='true')return;
      delete input.dataset.panelDraft;input.dataset.panelCancelled='true';const goal=deviceOperationGoal(getOperation(),device,range);
      input.value=String(goal?.value??range.value??range.min);updateRange(root,input,range,device,undefined,goal);
    };
    const cancelInput=root.querySelector(`[data-panel-cancel="${input.dataset.panelRange}"]`);
    if(cancelInput){
      let binding=cancelBindings.get(cancelInput);
      if(!binding){
        binding={};cancelBindings.set(cancelInput,binding);
        // Cancel before focus moves: native blur/change precedes a button click.
        cancelInput.addEventListener?.('pointerdown',event=>{event.preventDefault();event.stopPropagation?.();binding.cancel();});
        cancelInput.addEventListener?.('click',()=>binding.cancel());
      }
      binding.cancel=cancel;
    }
    input.onpointercancel=cancel;
    input.onkeydown=event=>{if(event.key==='Escape'&&input.dataset.panelDraft!==undefined){event.preventDefault();event.stopPropagation();cancel();}};
    input.onchange=()=>{
      if(input.dataset.panelCancelled==='true'){delete input.dataset.panelCancelled;return;}
      if(!dispatch(input.dataset.panelRange,Number(input.value)))return;
      input.dataset.panelSubmitted='true';
      const device=current(),range=device&&model.panelControls(device).ranges.find(row=>row.key===input.dataset.panelRange),goal=range&&deviceOperationGoal(getOperation(),device,range);
      if(goal){delete input.dataset.panelDraft;delete input.dataset.panelSubmitted;}
      if(range)updateRange(root,input,range,device,goal?undefined:input.dataset.panelDraft,goal);
      const cancelButton=root.querySelector(`[data-panel-cancel="${input.dataset.panelRange}"]`);if(cancelButton)cancelButton.hidden=true;
    };
  });
  root.querySelectorAll('[data-panel-step]').forEach(button=>button.onclick=()=>{
    const device=current(),range=device&&model.panelControls(device).ranges.find(row=>row.key===button.dataset.panelKey);
    if(!range||range.value===null)return false;
    return dispatch(range.key,Math.round((range.value+Number(button.dataset.panelStep)*range.step)*1000)/1000);
  });
  root.querySelectorAll('[data-panel-select]').forEach(input=>input.onchange=()=>dispatch(input.dataset.panelSelect,input.value));
  syncDevicePanelControls(root,{device:current(),model,busy:isBusy(id),operation:getOperation()});
}
