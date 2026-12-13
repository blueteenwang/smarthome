/* One device-control implementation; DOM and transport are explicit dependencies. */
(function(root){
 const trackProduct=(name,params)=>{try{root.HomeSenseAnalytics?.track?.(name,params);}catch{}};
 const analyticsCall=(method,...args)=>{try{return root.HomeSenseAnalytics?.[method]?.(...args);}catch{}};
 const analyticsDomain=domain=>["light","switch","cover","fan","climate","media_player","vacuum"].includes(domain)?domain:"other";
 const paths={light:'M9 18h6M10 21h4M8 14a7 7 0 1 1 8 0l-1 2H9z',cover:'M3 3h18M4 4v17l7-3V4M20 4v17l-7-3V4M8 5v11M16 5v11',climate:'M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9 5l3 3 3-3M9 19l3-3 3 3',fan:'M12 10c-6-8 4-11 4-5 0 3-3 5-4 5m2 3c10-2 8 8 3 5-3-1-4-4-3-5m-4 1c-4 10-11 2-6-1 3-2 5-1 6 1M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4',media_player:'M4 4h16v13H4zM8 21h8M12 17v4M10 8l5 3-5 3z',switch:'M12 3v9M7 5a8 8 0 1 0 10 0',sensor:'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0M12 8v10',binary_sensor:'M5 4h14v16H5zM15 12h1',vacuum:'M4 12a8 8 0 1 0 16 0 8 8 0 0 0-16 0M8 7h8M7 17h10M10 4v3m4-3v3',camera:'M3 6h13v13H3zM16 10l5-3v12l-5-3M7 10h5M8 14h3',select:'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4'};
 function icon(domain){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[domain]?'<path d="'+paths[domain]+'"/>':'<circle cx="12" cy="12" r="8"/>')+'</svg>'}
 const panelKinds={light:'灯光',cover:'窗帘与开合',climate:'温控',fan:'风扇',media_player:'影音',vacuum:'清洁设备',camera:'摄像头',sensor:'环境读数',binary_sensor:'状态感知',switch:'开关',select:'设备选项'};
 function reportedFacts(d,m){
  const a=d.attributes||{},rows=[],missing=!m.available;
  const number=(label,value,unit='',min=-Infinity,max=Infinity)=>{if(typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max)rows.push({label,value:missing?'—':value+unit});};
  if(m.domain==='light'){if(m.ranges.some(r=>r.key==='brightness'))number('亮度',m.level,'%',0,100);if(m.ranges.some(r=>r.key==='kelvin'))number('色温',m.ranges.find(r=>r.key==='kelvin')?.value,' K',1);}
  else if(m.domain==='cover')rows.push({label:m.kind==='晾衣架'?'下降程度':'设备回报开度',value:m.position===null||missing?'—':m.position+'%'});
  else if(m.domain==='climate'){number('目标温度',a.temperature,m.unit);number('当前湿度',a.current_humidity,'%',0,100);}
  else if(m.domain==='fan'){number('设备回报风速',a.percentage,'%',0,100);if(typeof a.oscillating==='boolean')rows.push({label:'摇头',value:missing?'—':a.oscillating?'已开启':'已关闭'});}
  else if(m.domain==='media_player'){number('设备回报音量',m.ranges.find(r=>r.key==='volume')?.value,'%',0,100);if(typeof a.is_volume_muted==='boolean')rows.push({label:'静音',value:missing?'—':a.is_volume_muted?'已开启':'已关闭'});}
  else if(m.domain==='vacuum'){if(typeof a.battery_level==='number'&&a.battery_level>=0&&a.battery_level<=100)number('电量',a.battery_level,'%');if(typeof a.cleaning_status==='string'&&a.cleaning_status.trim())rows.push({label:'清洁任务',value:missing?'—':a.cleaning_status});}
  else if(m.domain==='camera'&&typeof a.motion_detection==='boolean')rows.push({label:'移动侦测',value:missing?'—':a.motion_detection?'已开启':'已关闭'});
  return rows;
 }
 function create({getDevices,request,refresh,onToast,dialog,sheet,onBusy=()=>{},onResult=()=>{},canPanelControl=()=>false,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),timeoutMs=12000,now=()=>Date.now()}){
  const model=root.DeviceModel,esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let selected=null,poll=null,polling=false,lastCommand=null,message='',phase='',revision=0,rendered='';
  let contextScope=verificationScope();
  const currentContext=scope=>scope===contextScope&&!scope.cancelled;
  const analyticsAttempts=new Map(),analyticsUnconfirmed=new Map(),analyticsFailures=new Map(),analyticsBlocked=new Map();
  const busy=new Set(),queuedStops=new Set(),queuedPanelStops=new Set(),unconfirmed=new Map(),results=new Map(),operationEpoch=new Map(),feedbackTimers=new Map(),verificationScopes=new Map();
  // This comparison stays in memory; neither command payload nor goal is telemetry.
  const analyticsGoal=command=>JSON.stringify([command.domain,command.service,command.body]);
  const recoverAnalyticsFailure=(id,command)=>{const failure=analyticsFailures.get(id);if(!failure||failure.goal!==analyticsGoal(command)||now()-failure.at>600000)return;analyticsCall('recover',failure.handle,{recovery_method:'retry',outcome:'resolved'});analyticsFailures.delete(id);};
  const recordBlocked=id=>{const previous=analyticsBlocked.get(id),count=previous&&now()-previous.at<2000?previous.count+1:1;analyticsBlocked.set(id,{at:now(),count});if(count===3)analyticsCall('friction',analyticsAttempts.get(id),{signal_type:'repeated_action'});};
  const panelContext=id=>{try{return canPanelControl(id)===true;}catch{return false;}};
  function drainStop(id,cancelled=false){
   const panel=queuedPanelStops.delete(id);if(!queuedStops.delete(id))return;
   if(cancelled||panel&&!panelContext(id)){emit(id,'停止操作已取消；设备状态待确认','warning',{retryKind:'read'});return;}
   act(id,'stop',undefined,panel?'panel':'details');
  }
  function verificationScope(){
   const scope={cancelled:false,listeners:new Set()};
   scope.cancel=()=>{scope.cancelled=true;for(const cancel of [...scope.listeners])cancel();};return scope;
  }
  const media=root.TelevisionMedia?.create({request,getDevice:id=>device(id),refresh:refreshObserved,onBusy:(id,active,{cancelled=false}={})=>{if(active)busy.add(id);else busy.delete(id);onBusy(id,active);if(selected===id&&device(id))lock(model.describe(device(id)).available);if(!active)drainStop(id,cancelled);}});
  // Standalone consumers without the shared script keep the same quiet semantics.
  function notice(record,id){
   if(root.DeviceFeedbackPolicy)return root.DeviceFeedbackPolicy.notice(record,device(id),{now:now(),delayMs:1500});
   if(!record||record.phase==='confirmed')return null;
   const waiting=['pending','accepted'].includes(record.phase)&&record.settled===false;
   if(waiting&&now()-record.startedAt<1500)return null;
   return {phase:record.phase,text:record.message,retryKind:waiting?null:record.retryKind,busy:waiting};
  }
  function clearFeedbackTimer(id){const timer=feedbackTimers.get(id);if(timer){if(typeof clearTimeout==='function')clearTimeout(timer);else timer.close?.();feedbackTimers.delete(id);}}
  function projectFeedback(record,id){
   const info=notice(record,id),node=sheet.querySelector('[data-device-feedback]');
   if(node){node.textContent=info?.text||'';node.dataset.phase=info?.phase||'';node.hidden=!info;}
  }
  function operationGoal(command,value){
   const scalar=value=>typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value);
   const expected=Object.values(command.expected||{});
   return {goalLabel:String(command.label||'').slice(0,120),goalValue:scalar(value)?value:expected.length===1&&scalar(expected[0])?expected[0]:undefined};
  }
  function emit(id,text,kind,detail={}){
   const previous=results.get(id)||{};
   const record={...previous,settled:true,...detail,id,message:text,phase:kind,at:now()};
   results.delete(id);results.set(id,record);clearFeedbackTimer(id);
   if(results.size>256){const oldest=results.keys().next().value;clearFeedbackTimer(oldest);results.delete(oldest);}
   onResult(id,text,kind,{...record});
   if(record.settled===false){
    const drawerRevision=revision;
    const timer=setTimeout(()=>{
     feedbackTimers.delete(id);
     if(results.get(id)!==record||record.settled||!busy.has(id))return;
     onResult(id,record.message,record.phase,{...record});
     if(dialog.open&&selected===id&&revision===drawerRevision)projectFeedback(record,id);
    },Math.max(0,1500-(now()-record.startedAt)));
    timer?.unref?.();feedbackTimers.set(id,timer);
   }
   return record;
  }
  function bounded(task,cancellation,context=contextScope){
   const controller=typeof AbortController==='function'?new AbortController():null;
   let timer;
   const scopes=[...new Set([context,cancellation].filter(Boolean))];
   const interruption=()=>Object.assign(Error('设备操作上下文已结束'),{verificationInterrupted:true});
   let interrupt;
   const interrupted=new Promise((_,reject)=>{interrupt=()=>{controller?.abort();reject(interruption());};for(const scope of scopes){scope.listeners.add(interrupt);if(scope.cancelled)interrupt();}});
   const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller?.abort();reject(Object.assign(Error('设备操作超时'),{controlTimeout:true}));},Math.max(1,Math.min(60000,timeoutMs)));timer?.unref?.();});
   const operation=Promise.resolve().then(()=>{if(!currentContext(context)||scopes.some(scope=>scope.cancelled))throw interruption();return task(controller?.signal);});
   return Promise.race([operation,timeout,interrupted]).then(value=>{if(!currentContext(context)||scopes.some(scope=>scope.cancelled))throw interruption();return value;}).finally(()=>{for(const scope of scopes)scope.listeners.delete(interrupt);if(typeof clearTimeout==='function')clearTimeout(timer);else timer?.close?.();});
  }

  function matches(id,command){const d=device(id);return d?.stateObservation?.status!=='stale'&&model.confirms(d,command);}
  function finalText(id,command,confirmed){
   const d=device(id),m=d&&model.describe(d);
   if(confirmed){const target=command.domain==='climate'?command.body?.temperature:null;return '状态已回读 · '+command.label+(Number.isFinite(target)?' '+target+(m?.unit||'°C'):'');}
   if(command.domain==='cover'&&['opening','closing'].includes(d?.state))return m.value+'，等待设备回报结果';
   return '指令已受理 · 设备尚未确认完成';
  }
  let traceSequence=0;
  const trace=(step,data={})=>root.console?.info('[DeviceControl] '+JSON.stringify({step,...data}));
  const device=id=>getDevices().find(d=>d.entity_id===id);
  async function refreshObserved(id,options={}){
   const version=revision,context=contextScope;
   const result=options.signal?await refresh(id,options):await bounded(signal=>refresh(id,{...options,signal}),undefined,context);
   if(!currentContext(context)||options.signal?.aborted)return;
   if(dialog.open&&selected===id&&revision===version)media?.observe?.(device(id));return result;
  }
  function feedback(text,kind=''){message=text;phase=kind;const current=results.get(selected);projectFeedback(current?.phase===kind?current:{id:selected,message:text,phase:kind,startedAt:now(),settled:!['pending','accepted'].includes(kind)},selected)}
  function appearance(d,m){
   const running=m.available&&d.stateObservation?.status!=='stale'&&d.state!=='off'&&!['closed','paused','idle','standby'].includes(d.state);
   if(m.domain==='cover')return `<div class="curtain-stage ${m.available&&d.stateObservation?.status!=='stale'&&['opening','closing'].includes(d.state)?'moving':''}" style="--curtain-half:${m.position===null?50:(100-m.position)/2}%" aria-hidden="true"><div class="curtain-window"><i></i><i></i></div><div class="curtain-panel left"></div><div class="curtain-panel right"></div><span>${esc(m.positionLabel||(m.position===null?'位置未报告':m.position+'% 打开'))}</span></div>`;
   if(m.domain==='climate')return `<div class="climate-stage"><span>当前温度</span><strong>${m.temperature??'—'}<small>${esc(m.unit)}</small></strong><span>${esc(model.modes[d.state]||d.state)}</span></div>`;
   if(m.domain==='media_player')return `<div class="media-stage ${m.available&&d.stateObservation?.status!=='stale'&&d.state==='playing'?'playing':''}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>${m.title?'<p class="media-title">'+esc(m.title)+'</p>':''}`;
   return `<div style="--device-tint:${m.domain==='light'&&m.rgb?'rgb('+m.rgb.join(',')+')':'var(--mint)'}" class="device-stage ${running?'running':''} ${m.domain==='fan'?'fan-stage':''}">${icon(m.domain)}</div>`;
  }
  function factsHtml(d,m){const rows=reportedFacts(d,m);return rows.length?`<div class="device-fact-grid" aria-label="设备报告"><span class="device-fact-source">${d.stateObservation?.status==='stale'?'上次报告 · 状态待更新':!m.available?'等待有效设备状态':'设备报告'}</span>${rows.map(r=>`<div><span>${esc(r.label)}</span><strong>${esc(r.value)}</strong></div>`).join('')}</div>`:'';}
  function reportedState(d,m){const label={cleaning:'正在清扫',returning:'正在回充',docked:'已回充电座',recording:'录像中',streaming:'画面传输中'}[d.state]||m.value;return d.stateObservation?.status==='stale'?'上次报告 · '+label:label;}
  function rangeHtml(r){const v=r.value??r.min,id='control-'+r.key;return `<div class="device-control-block"><div class="device-control-label"><label for="${id}">${esc(r.label)}</label><output data-output="${r.key}">${r.reportLabel?esc(r.reportLabel):r.value===null?'当前值未报告':esc(r.value+r.unit)}</output></div>${r.key==='temperature'?`<div class="temperature-controls"><button type="button" data-step="-1" data-range-key="${r.key}" aria-label="降低目标温度">−</button><strong>${r.value===null?'—':esc(r.value+r.unit)}</strong><button type="button" data-step="1" data-range-key="${r.key}" aria-label="提高目标温度">+</button></div>`:''}<input id="${id}" data-range="${r.key}" type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${v}" aria-valuetext="${r.reportLabel?esc(r.reportLabel):r.value===null?'当前值未报告':esc(r.value+r.unit)}"><div class="range-ends"><span>${r.key==='position'?'合拢':esc(r.min+r.unit)}</span><span>${r.key==='position'?'全开':esc(r.max+r.unit)}</span></div>${r.key==='brightness'?'<p class="device-control-hint">调节亮度将点亮灯光。</p>':''}</div>`}
  // Observation timestamps advance even when displayed controls are unchanged.
  function displaySignature(d){return JSON.stringify({entity_id:d.entity_id,state:d.state,available:d.available,attributes:d.attributes,coverSemantics:d.coverSemantics,observationStatus:d.stateObservation?.status});}
  function render(){
   const d=device(selected);if(!d)return;const m=model.describe(d),info=notice(results.get(selected),selected),group=root.HomeDeviceGroups?.groupForDevice(getDevices(),d);
   const drawerId=selected,drawerRevision=revision,ownsNode=node=>dialog.open&&selected===drawerId&&revision===drawerRevision&&node?.isConnected!==false;
   const active=sheet.contains(sheet.ownerDocument.activeElement)?sheet.ownerDocument.activeElement:null;
   const mediaFocus=active?.closest?.('.device-tv-media')?active:null;
   const previousHalf=rendered&&JSON.parse(rendered).entity_id===selected?sheet.querySelector('.curtain-stage')?.style.getPropertyValue('--curtain-half'):null;
   const focusKey=active?.classList.contains('device-close')?'__close':active?.dataset.range||active?.dataset.action||active?.dataset.select;
   const scrollTop=sheet.querySelector('.device-control-body')?.scrollTop||0;
   // Keep the library folder, preview and focus intact during device refreshes.
   sheet.querySelector('.device-tv-media')?.remove();
   sheet.innerHTML=`<header class="device-control-head"><div><span class="device-kind">${esc(panelKinds[m.domain]||m.kind)}</span><h2>${esc(group?.name||m.name)}</h2></div><button type="button" class="device-close" aria-label="关闭设备面板">×</button></header><div class="device-control-body" data-device-domain="${esc(m.domain)}"><div class="device-appearance" data-domain="${m.domain}" data-available="${m.available}">${appearance(d,m)}</div><p class="device-live-state">${esc(reportedState(d,m))}</p>${factsHtml(d,m)}<p data-device-feedback data-phase="${info?.phase||''}" role="status" aria-live="polite" ${info?'':'hidden'}>${esc(info?.text||'')}</p>${info?.retryKind?`<button type="button" class="device-result-retry" data-result-retry>${results.get(selected).retryKind==='read'?'刷新状态':'重试操作'}</button>`:''}${m.available?'':'<p class="device-unavailable">设备暂不可用，控制已暂停。</p>'}${m.actions.length?'<h3 class="device-section-label">常用操作</h3>':''}<div class="device-control-actions">${m.actions.map(a=>`<button type="button" data-action="${a.key}" class="${a.key==='stop'?'device-stop':''}">${esc(a.label)}</button>`).join('')}</div>${m.ranges.map(rangeHtml).join('')}${m.color?'<div class="device-control-block"><label for="control-color">灯光颜色</label><input id="control-color" type="color" data-color value="'+(m.rgb?'#'+m.rgb.map(n=>Math.max(0,Math.min(255,n)).toString(16).padStart(2,'0')).join(''):'#70d8af')+'"><p class="device-control-hint">选择颜色后应用到灯光。</p></div>':''}${m.selects.map(s=>`<div class="device-control-block"><label for="control-${s.key}">${esc(s.label)}</label><select id="control-${s.key}" data-select="${s.key}">${s.options.includes(s.value)?'':'<option value="" disabled selected>请选择</option>'}${s.options.map(v=>`<option value="${esc(v)}" ${v===s.value?'selected':''}>${esc(m.domain==='select'?v:model.modes[v]||v)}</option>`).join('')}</select>${s.key==='mode'?'<p class="device-control-hint">切换模式立即生效，可同时开启或关闭温控。</p>':''}</div>`).join('')}${group?`<section aria-label="设备状态与功能"><h3>状态与功能</h3><ul>${group.members.filter(member=>member.entity_id!==selected&&['sensor','binary_sensor'].includes(member.entity_id.split('.')[0])&&/温度|湿度|进度|剩余|temperature|humidity|progress|remaining/i.test(model.describe(member).name+' '+member.attributes?.device_class)).slice(0,4).map(member=>`<li>${esc(model.describe(member).name)} · ${esc(model.describe(member).value)}</li>`).join('')}</ul><details><summary>完整状态与功能（${group.members.length}）</summary><ul>${group.members.map(member=>{const status=model.describe(member);if(!status.actions.length&&!status.ranges.length&&!status.selects.length&&!status.color)return `<li>${esc(status.name)} · ${esc(status.value)}</li>`;return `<li><button type="button" data-group-member="${esc(member.entity_id)}" aria-pressed="${member.entity_id===selected}">${esc(status.name)} · ${esc(status.value)}</button></li>`}).join('')}</ul></details></section>`:''}${m.readonly?'<p class="device-control-hint">'+(['sensor','binary_sensor'].includes(m.domain)?'此设备仅提供状态，不执行控制。':'设备尚未报告可用控制能力。')+'</p>':''}<details class="device-diagnostics"><summary>设备信息</summary><dl><dt>实体标识</dt><dd>${esc(d.entity_id)}</dd><dt>能力来源</dt><dd>Home Assistant</dd></dl></details></div>`;
   sheet.querySelectorAll('[data-group-member]').forEach(button=>button.onclick=()=>{if(!ownsNode(button)||button.dataset.groupMember===selected)return;const target=button.dataset.groupMember,currentGroup=root.HomeDeviceGroups?.groupForDevice(getDevices(),device(selected));if(!currentGroup?.members.some(member=>member.entity_id===target)||!device(target))return;media?.close();revision++;selected=target;lastCommand=unconfirmed.get(target)||null;render();sheet.querySelector('[data-group-member][aria-pressed="true"]')?.focus?.({preventScroll:true});});
   const retryButton=sheet.querySelector('[data-result-retry]');retryButton?.addEventListener?.('click',()=>{if(ownsNode(retryButton))return retry(drawerId);});
   const closeButton=sheet.querySelector('.device-close');closeButton.onclick=()=>{if(ownsNode(closeButton))root.HomeUI.close(dialog);};
   sheet.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>{if(ownsNode(b))return act(drawerId,b.dataset.action);});
   sheet.querySelectorAll('[data-range]').forEach(input=>{
    const r=m.ranges.find(r=>r.key===input.dataset.range);
    input.oninput=()=>{if(!ownsNode(input))return;const value=Number(input.value);input.setAttribute('aria-valuetext',value+r.unit);sheet.querySelector(`[data-output="${r.key}"]`).textContent='拟设 '+value+r.unit;if(r.key==='position'){const stage=sheet.querySelector('.curtain-stage');stage.style.setProperty('--curtain-half',(100-value)/2+'%');stage.dataset.preview='true';stage.querySelector('span').textContent='拟设 '+value+'% 打开'}};
    input.onchange=()=>{if(ownsNode(input))return act(drawerId,r.key,Number(input.value));};
   });
   sheet.querySelectorAll('[data-step]').forEach(button=>button.onclick=()=>{if(!ownsNode(button))return;const r=m.ranges.find(r=>r.key===button.dataset.rangeKey);if(r.value===null)return;const value=Math.max(r.min,Math.min(r.max,Math.round((r.value+Number(button.dataset.step)*r.step)*1000)/1000));return act(drawerId,r.key,value)});
   sheet.querySelectorAll('[data-select]').forEach(input=>input.onchange=()=>{if(ownsNode(input))return act(drawerId,input.dataset.select,input.value);});
   const color=sheet.querySelector('[data-color]');if(color)color.onchange=()=>{if(ownsNode(color))return act(drawerId,'color',color.value.slice(1).match(/../g).map(n=>parseInt(n,16)));};
   const stage=sheet.querySelector('.curtain-stage');
   if(stage&&previousHalf){const target=stage.style.getPropertyValue('--curtain-half');stage.style.setProperty('--curtain-half',previousHalf);stage.getBoundingClientRect();requestAnimationFrame(()=>{if(ownsNode(stage))stage.style.setProperty('--curtain-half',target)})}
   media?.mount(sheet,d);
   mediaFocus?.focus?.({preventScroll:true});
   const body=sheet.querySelector('.device-control-body');if(body)body.scrollTop=scrollTop;
   rendered=displaySignature(d);
   lock(m.available);
   if(focusKey==='__close')sheet.querySelector('.device-close')?.focus({preventScroll:true});
   else if(focusKey)sheet.querySelector(`[data-range="${focusKey}"],[data-action="${focusKey}"],[data-select="${focusKey}"]`)?.focus({preventScroll:true});
  }
  function lock(available=true){available=available&&device(selected)?.stateObservation?.status!=='stale';sheet.querySelectorAll('[data-action],[data-range],[data-select],[data-color],[data-step],[data-result-retry]').forEach(control=>{const readRetry=control.dataset.resultRetry!==undefined&&results.get(selected)?.retryKind==='read';const action=control.dataset.action&&model.describe(device(selected)).actions.find(item=>item.key===control.dataset.action);control.disabled=readRetry?busy.has(selected):!available||Boolean(action?.disabled)||busy.has(selected)&&control.dataset.action!=='stop';})}
  async function pollState(){
   if(polling||!dialog.open||!selected||busy.has(selected)||sheet.querySelector('input:active,select:active'))return;
   polling=true;const context=contextScope,id=selected,version=revision,epoch=operationEpoch.get(id)||0;
   const ownsPoll=()=>currentContext(context)&&dialog.open&&selected===id&&version===revision&&!busy.has(id)&&epoch===(operationEpoch.get(id)||0);
   try{
    await bounded(signal=>refreshObserved(id,{signal}),undefined,context);
    if(!ownsPoll())return;
    if(lastCommand&&matches(id,lastCommand)){if(analyticsUnconfirmed.has(id)){analyticsCall('verify',analyticsUnconfirmed.get(id),{outcome:'confirmed',verification:'confirmed'});analyticsUnconfirmed.delete(id);}message=finalText(id,lastCommand,true);phase='confirmed';unconfirmed.delete(id);emit(id,message,phase,{retryKind:null});projectFeedback(results.get(id),id);lastCommand=null;}
    if(displaySignature(device(id))!==rendered)render();
   }catch{if(ownsPoll())feedback('暂时无法读取最新状态；可刷新后重试。','warning');}
   finally{if(currentContext(context))polling=false;}
  }

  async function act(id,key,value,controlIntent='details'){
   const context=contextScope;
   const d=device(id);if(!d)return;
   if(controlIntent==='panel'&&!panelContext(id))return;
   const drawerRevision=revision,ownsDrawer=()=>currentContext(context)&&dialog.open&&selected===id&&revision===drawerRevision;
   if(d.stateObservation?.status==='stale'){emit(id,'设备状态已过期，请先刷新状态','warning',{retryKind:'read'});if(ownsDrawer())render();return;}
   if(busy.has(id)){recordBlocked(id);trace('blocked_busy',{action:key});if(key==='stop'){queuedStops.add(id);if(controlIntent==='panel')queuedPanelStops.add(id);else queuedPanelStops.delete(id);if(ownsDrawer())feedback('停止指令将在当前请求返回后立即发送。','pending');emit(id,'停止指令将在当前请求返回后立即发送。','pending',{settled:false,retryKind:null});verificationScopes.get(id)?.cancel();}return}
   let command;try{command=model.command(d,key,value)}catch(e){emit(id,e.message,'error',{retryKind:null});if(ownsDrawer())render();return}
   const traceId=++traceSequence,started=now(),analyticsParams={device_type:analyticsDomain(command.domain),control_action:['power','brightness','kelvin','position','temperature','mode','fan','swing','volume','playback','mute','source','open','close','stop','speed','oscillate','color'].includes(key)?key:'other',control_surface:controlIntent==='panel'?'spatial_panel':'shared_controls'},analyticsAttempt=analyticsCall('beginEvent','command',{...analyticsParams,wait_ms:command.domain==='cover'?60000:12000});if(analyticsAttempt)analyticsAttempts.set(id,analyticsAttempt);
   operationEpoch.set(id,(operationEpoch.get(id)||0)+1);
   trace('request',{traceId,domain:command.domain,service:command.service});
   const focused=sheet.ownerDocument.activeElement;const focusKey=focused?.dataset.range||focused?.dataset.action||focused?.dataset.select;
   busy.add(id);onBusy(id,true);emit(id,'正在发送 · '+command.label,'pending',{startedAt:started,settled:false,requestId:traceId,actionKey:key,value,controlIntent,...operationGoal(command,value),retryKind:null});if(ownsDrawer()){lock(model.describe(d).available);feedback('正在发送 · '+command.label,'pending')}
   let accepted=false,confirmation=null,analyticsOutcome=null;
   try{
    const result=await bounded(signal=>{
     if(controlIntent==='panel'&&!panelContext(id))throw Object.assign(Error('当前操作界面已关闭'),{panelCancelled:true,rejected:true});
     return request(`/api/ha/services/${command.domain}/${command.service}`,{method:'POST',headers:{'Content-Type':'application/json','X-HomeSense-Interaction':'manual'},body:JSON.stringify(command.body),...(signal?{signal}:{})});
    },undefined,context);
    if(!currentContext(context))return;
    if(result?.ok===false)throw Object.assign(Error('设备请求被拒绝'),{rejected:true});trace('accepted',{traceId,elapsedMs:now()-started});accepted=true;unconfirmed.set(id,command);
    confirmation=verificationScope();verificationScopes.set(id,confirmation);if(queuedStops.has(id))confirmation.cancel();
    if(confirmation.cancelled)throw Object.assign(Error('状态确认被停止操作打断'),{verificationInterrupted:true});
    emit(id,'指令已发送 · 正在确认设备状态','accepted',{settled:false,retryKind:'read'});
    if(ownsDrawer()){lastCommand=command;feedback('指令已发送，等待读取设备状态。','accepted')}
    await bounded(signal=>refreshObserved(id,{signal}),confirmation,context);
    if(!currentContext(context))return;
    // HA service acceptance can precede the integration's state event.
    for(const delay of [200,400,800]){
     if(matches(id,command))break;
     await bounded(()=>wait(delay),confirmation,context);
     if(!currentContext(context))return;
     if(matches(id,command))break;
     await bounded(signal=>refreshObserved(id,{signal}),confirmation,context);
     if(!currentContext(context))return;
    }
    if(ownsDrawer()){const confirmed=matches(id,command);feedback(confirmed?'状态已回读 · '+command.label:'指令已受理 · 设备尚未确认完成',confirmed?'confirmed':'accepted');if(confirmed)lastCommand=null;render()}
    const confirmed=matches(id,command);
    analyticsOutcome=confirmed?"confirmed":"accepted";
    trace('readback',{traceId,elapsedMs:now()-started,matches:confirmed});
    if(confirmed)unconfirmed.delete(id);
    const resultText=finalText(id,command,confirmed);
    emit(id,resultText,confirmed?'confirmed':'accepted',{retryKind:confirmed?null:'read'});if(ownsDrawer())render();
   }catch(error){
    if(!currentContext(context))return;
    if(error?.verificationInterrupted){analyticsOutcome=accepted?'accepted':null;trace('verification_interrupted',{traceId,elapsedMs:now()-started});return;}
    if(analyticsAttempt&&!error?.panelCancelled){analyticsCall('error',analyticsAttempt,{error_code:error?.controlTimeout?'HA_TIMEOUT':error?.status===403?'PERMISSION_DENIED':'UNKNOWN',severity:'recoverable'});analyticsFailures.set(id,{handle:analyticsAttempt,goal:analyticsGoal(command),at:now()});if(analyticsFailures.size>256)analyticsFailures.delete(analyticsFailures.keys().next().value);}
    const rejected=!accepted&&(error?.rejected===true||Number.isInteger(error?.status)&&error.status>=400&&error.status<500&&error.status!==408&&error.status!==499);
    analyticsOutcome=error?.panelCancelled?null:accepted?"accepted":rejected?"rejected":"uncertain";
    // A transport failure does not prove HA rejected the command. Never offer a blind resend.
    if(!rejected)unconfirmed.set(id,command);
    const kind=rejected&&!error?.panelCancelled?'error':'warning',resultText=error?.panelCancelled?'操作已取消，未向设备发送':rejected?'设备拒绝了操作，请检查后重试':accepted?'指令已发送，状态读取失败':'发送结果待确认，请先刷新设备状态';
    trace('failed',{traceId,elapsedMs:now()-started,accepted,uncertain:!rejected});
    emit(id,resultText,kind,{retryKind:error?.panelCancelled?null:rejected?'action':'read'});
    if(ownsDrawer()){feedback(resultText,kind);render()}
   }finally{
    if(!currentContext(context))return;
    // One terminal product event per actual attempt; acceptance is not physical completion.
    if(analyticsOutcome){
     if(analyticsAttempt){
      if(['accepted','uncertain'].includes(analyticsOutcome)){analyticsUnconfirmed.set(id,analyticsAttempt);if(analyticsUnconfirmed.size>256)analyticsUnconfirmed.delete(analyticsUnconfirmed.keys().next().value);}else analyticsUnconfirmed.delete(id);
      analyticsCall('finish',analyticsAttempt,{outcome:analyticsOutcome,verification:analyticsOutcome==='confirmed'?'confirmed':'unconfirmed',duration_ms:now()-started});
      if(analyticsOutcome==='confirmed')recoverAnalyticsFailure(id,command);
     }else trackProduct('device_command',{...analyticsParams,outcome:analyticsOutcome,duration_ms:now()-started});
    }else if(analyticsAttempt)analyticsCall('finish',analyticsAttempt,{outcome:'cancelled',duration_ms:now()-started});
    analyticsAttempts.delete(id);analyticsBlocked.delete(id);
    if(verificationScopes.get(id)===confirmation)verificationScopes.delete(id);
    busy.delete(id);onBusy(id,false);if(selected===id&&device(id)){lock(model.describe(device(id)).available);if(focusKey&&[sheet.ownerDocument.body,dialog].includes(sheet.ownerDocument.activeElement))sheet.querySelector(`[data-range="${focusKey}"],[data-action="${focusKey}"],[data-select="${focusKey}"]`)?.focus({preventScroll:true})}
    drainStop(id);
   }
  }
  function open(id){if(!device(id))return;if(typeof root.HomeSenseAnalytics?.beginEvent==='function')trackProduct('device_selected',{device_type:analyticsDomain(model.describe(device(id)).domain),control_surface:'shared_controls'});trackProduct("feature_open",{feature:"device"});revision++;selected=id;lastCommand=unconfirmed.get(id)||null;const result=results.get(id);message=result?.message||'';phase=result?.phase||'';render();if(!dialog.open)root.HomeUI.open(dialog);clearInterval(poll);poll=setInterval(pollState,2000)}
  async function guardedAction(id,key,value,panel=false){
   const context=contextScope;
   let expectedCommand=null;
   const allowed=()=>{
    if(!currentContext(context))return false;
    const d=device(id);if(!d)return false;
    if(!panel)return typeof model.quickActionAllowed==='function'?model.quickActionAllowed(d,key,value):d.stateObservation?.status!=='stale'&&model.inlineActions(d).some(a=>a.key===key&&a.value===value);
    if(!panelContext(id)||!model.panelActionAllowed?.(d,key,value))return false;
    const command=model.command(d,key,value),signature=JSON.stringify([command.domain,command.service,command.body]);
    if(expectedCommand===null)expectedCommand=signature;
    return expectedCommand===signature;
   };
   if(!allowed()){emit(id,'此操作需进入设备详情确认，或设备当前不可用','warning',{retryKind:null});return}
   if(busy.has(id)){
    if(key==='stop')return act(id,key,value,panel?'panel':'quick');
    recordBlocked(id);trace('blocked_busy',{action:key});return;
   }
   // Stop must remain available while a movement is waiting for confirmation.
   if(key!=='stop'&&unconfirmed.has(id)){
    const originalPending=unconfirmed.get(id),preflightEpoch=operationEpoch.get(id)||0;
    try{await bounded(signal=>refreshObserved(id,{signal}))}catch{if(!currentContext(context)||(operationEpoch.get(id)||0)!==preflightEpoch||unconfirmed.get(id)!==originalPending||busy.has(id))return;emit(id,'暂时无法确认设备状态，请稍后重试','warning',{retryKind:'read'});return}
    if(!currentContext(context)||(operationEpoch.get(id)||0)!==preflightEpoch||unconfirmed.get(id)!==originalPending||busy.has(id)||panel&&!panelContext(id))return;
    const pending=unconfirmed.get(id);
    const current=device(id),reversing=pending?.domain==='cover'&&current?.available!==false&&current?.stateObservation?.status!=='stale'&&(key==='close'&&current?.state==='opening'||key==='open'&&current?.state==='closing');
    if(pending&&!matches(id,pending)&&!reversing){trace('blocked_unconfirmed');emit(id,'上一条指令尚未确认，正在等待设备回报','warning',{retryKind:'read'});return}
    unconfirmed.delete(id);
   }
   // Revalidate after readback: bounds, availability and the power direction may change.
   if(!allowed()){emit(id,'设备状态已变化，请按最新状态重试','warning',{retryKind:null});return}
   return act(id,key,value,panel?'panel':'quick');
  }
  function quickAction(id,key,value){return guardedAction(id,key,value);}
  function panelAction(id,key,value){return guardedAction(id,key,value,true);}

  async function refreshResult(id,{allowInitial=false}={}){
   const context=contextScope;
   const pending=unconfirmed.get(id),previous=results.get(id),drawerRevision=revision;
   const drawerOwned=dialog.open&&selected===id;
   const ownsReadScope=()=>!allowInitial||(drawerOwned?dialog.open&&selected===id&&revision===drawerRevision:panelContext(id));
   if(!device(id)||!previous&&!allowInitial||!ownsReadScope())return;
   if(busy.has(id))return;
   operationEpoch.set(id,(operationEpoch.get(id)||0)+1);
   const confirmation=verificationScope();verificationScopes.set(id,confirmation);
   busy.add(id);onBusy(id,true);
   emit(id,'正在刷新设备状态','pending',{startedAt:now(),settled:false,retryKind:null});
   if(dialog.open&&selected===id&&revision===drawerRevision){feedback('正在刷新设备状态','pending');lock(model.describe(device(id)).available);}
   try{
    await bounded(signal=>{if(!ownsReadScope())throw Object.assign(Error('状态刷新上下文已结束'),{verificationInterrupted:true});return refreshObserved(id,{signal});},confirmation,context);
    if(!currentContext(context))return;
    if(!ownsReadScope()){emit(id,'状态刷新已取消；当前设备状态待确认','warning',{retryKind:null});return;}
    const current=device(id);
    if(!current||current.stateObservation?.status==='stale'||current.available===false||['unknown','unavailable'].includes(current.state))throw Error('状态仍不可用');
    const confirmed=pending&&matches(id,pending);
    if(confirmed){unconfirmed.delete(id);if(selected===id)lastCommand=null;if(analyticsUnconfirmed.has(id)){analyticsCall('verify',analyticsUnconfirmed.get(id),{outcome:'confirmed',verification:'confirmed'});analyticsUnconfirmed.delete(id);}recoverAnalyticsFailure(id,pending);}
    const text=confirmed?finalText(id,pending,true):pending?finalText(id,pending,false):'设备状态已刷新';
    emit(id,text,confirmed||!pending?'confirmed':'accepted',{retryKind:pending&&!confirmed?'read':null});
    if(dialog.open&&selected===id&&revision===drawerRevision){feedback(text,confirmed||!pending?'confirmed':'accepted');render();}
   }catch(error){if(!currentContext(context)||error?.verificationInterrupted)return;const text='暂时无法确认设备状态，请稍后刷新';emit(id,text,'warning',{retryKind:'read'});if(dialog.open&&selected===id&&revision===drawerRevision){feedback(text,'warning');render();}}
   finally{if(!currentContext(context))return;if(verificationScopes.get(id)===confirmation)verificationScopes.delete(id);busy.delete(id);onBusy(id,false);if(selected===id&&device(id))lock(model.describe(device(id)).available);drainStop(id);}
  }
  function reconcileObservation(id){
   const context=contextScope,command=unconfirmed.get(id),record=results.get(id),current=device(id);
   if(!currentContext(context)||!command||!record||busy.has(id)||record.settled!==true||!['accepted','warning'].includes(record.phase))return false;
   const observation=current?.stateObservation,raw=observation?.confirmedAt;
   const confirmedAt=typeof raw==='number'?raw:typeof raw==='string'&&raw.trim()?Date.parse(raw):NaN;
   if(observation?.status!=='fresh'||current.available===false||['unknown','unavailable'].includes(current.state)||!Number.isFinite(confirmedAt)||!Number.isFinite(record.startedAt)||confirmedAt<record.startedAt||confirmedAt>now()||!model.confirms(current,command))return false;
   unconfirmed.delete(id);if(selected===id)lastCommand=null;
   if(analyticsUnconfirmed.has(id)){analyticsCall('verify',analyticsUnconfirmed.get(id),{outcome:'confirmed',verification:'confirmed'});analyticsUnconfirmed.delete(id);}
   recoverAnalyticsFailure(id,command);
   emit(id,finalText(id,command,true),'confirmed',{retryKind:null});
   if(dialog.open&&selected===id){projectFeedback(results.get(id),id);render();}
   return true;
  }
  function refreshState(id){return refreshResult(id,{allowInitial:true});}
  function retry(id){
   const current=results.get(id);if(!current||busy.has(id))return;
   if(current.retryKind==='read')return refreshResult(id);
   if(current.retryKind==='action')return current.controlIntent==='panel'?panelAction(id,current.actionKey,current.value):quickAction(id,current.actionKey,current.value);
  }
  function toggle(id){
   const d=device(id);if(!d)return;
   if(model.primaryIntent(d)!=='toggle')return open(id);
   return quickAction(id,'power');
  }
  dialog.addEventListener('close',()=>{media?.close();clearInterval(poll);poll=null;selected=null;revision++;lastCommand=null});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearInterval(poll);else if(dialog.open){clearInterval(poll);if(media)render();poll=setInterval(pollState,2000)}});
  root.addEventListener?.('homesense-media-context-reset',()=>{
   contextScope.cancel();contextScope=verificationScope();
   revision++;clearInterval(poll);poll=null;polling=false;selected=null;lastCommand=null;message='';phase='';rendered='';
   queuedStops.clear();queuedPanelStops.clear();
   for(const scope of verificationScopes.values())scope.cancel();verificationScopes.clear();
   for(const id of feedbackTimers.keys())clearFeedbackTimer(id);
   results.clear();unconfirmed.clear();operationEpoch.clear();
   for(const attempt of analyticsAttempts.values())analyticsCall('finish',attempt,{outcome:'uncertain',verification:'unconfirmed'});
   analyticsAttempts.clear();analyticsUnconfirmed.clear();analyticsFailures.clear();analyticsBlocked.clear();
   const oldBusy=[...busy];busy.clear();for(const id of oldBusy)onBusy(id,false);
   media?.close();if(dialog.open)root.HomeUI.close(dialog);
  });
  return {open,toggle,quickAction,panelAction,retry,refreshResult,refreshState,reconcileObservation,result:id=>{const record=results.get(id);return record?{...record,value:Array.isArray(record.value)?[...record.value]:record.value}:null},icon,describe:model.describe,isBusy:id=>busy.has(id)};
 }
 root.DeviceControls={create,icon,reportedFacts};
})(window);
