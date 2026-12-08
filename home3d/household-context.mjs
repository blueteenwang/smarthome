import {roomPresence} from './spatial-presence.mjs';
import {HouseholdAssistantView} from './household-assistant.mjs';
// Read-only room context shared by schematic, photo, live and scan views.
export function contextFactFresh(fact,now=Date.now()) {
  if(fact?.freshness!=='fresh'||!Number.isFinite(now)||!Number.isFinite(fact.observedAt)||fact.observedAt<=0||fact.observedAt>now)return false;
  const expiry=fact.expiresAt;
  if(expiry!==undefined&&expiry!==null&&(!Number.isFinite(expiry)||expiry<=0))return false;
  return now<Math.min(fact.observedAt+60000,expiry??Infinity);
}
export function roomContextSummary(room, {stale=false,now=Date.now()}={}) {
  if(!room)return {occupancy:'保存布局后显示空间状态',devices:'',people:'',activity:''};
  const fresh=!stale,devices=room.devices||[],available=devices.filter(d=>contextFactFresh(d,now)&&d.available).length;
  const people=fresh?(room.people||[]).filter(p=>contextFactFresh(p,now)&&p.name).map(p=>p.name+(p.identity?.status==='inferred'?'（推测）':'')):[];
  const presence=roomPresence(room,room,{stale,now}),labels={presence:'有人',motion:'检测到移动',held:'可能仍有人',pending:'等待离开确认',conflict:'证据冲突',vacant:'无人'};
  return {occupancy:presence.show&&presence.kind!=='unknown'&&presence.label?presence.label:labels[presence.kind]||'空间状态待确认',devices:devices.length?(fresh?available+' / '+devices.length+' 个设备状态有效':'设备状态待确认'):'暂无关联设备',people:people.join('、'),activity:fresh?(room.activities||[]).filter(a=>contextFactFresh(a,now)).map(a=>a.label).slice(0,2).join(' · '):''};
}
// Count evidence-backed spaces, never people. Shared HA areas count once.
export function homeOccupancyLabel(layout,saved,context,{stale=false,now=Date.now()}={}) {
  if(stale)return '';
  const linked=new Map((saved?.rooms||[]).map(room=>[room.id,room]));
  const evidence=new Map((context?.rooms||[]).map(room=>[room.id,room]));
  const spaces=new Map();
  for(const room of layout?.rooms||[]){
    const prior=linked.get(room.id);if(!prior||prior.spaceId!==room.spaceId)continue;
    const visual=roomPresence(room,evidence.get(room.id),{stale,now});
    if(!['presence','motion','held','pending','conflict'].includes(visual.kind))continue;
    const key=room.spaceId||room.id,rank={conflict:5,presence:4,motion:3,held:2,pending:1};
    if(!spaces.has(key)||rank[visual.kind]>rank[spaces.get(key).kind])spaces.set(key,{kind:visual.kind,label:visual.label,name:room.name||'空间'});
  }
  const labels={presence:'有人',motion:'检测到移动',held:'可能仍有人',pending:'占用待确认',conflict:'感应结果不一致'};
  const priority={conflict:5,presence:4,motion:3,held:2,pending:1},rows=[...spaces.values()].sort((a,b)=>priority[b.kind]-priority[a.kind]);
  return [...rows.slice(0,2).map(row=>row.name+' · '+(row.label||labels[row.kind])),...(rows.length>2?['另 '+(rows.length-2)+' 处']:[])].join('；');
}
// A comparison of the selected room only. Observation clocks and HA source event
// identifiers can change on identical snapshots; meaningful history stays intact.
export function roomBasisSignature(state,roomId){
  const room=state?.rooms?.find(room=>room.id===roomId);if(!room)return null;
  const clocks=new Set(['observedAt','receivedAt','generatedAt','updatedAt','last_changed','last_updated','expiresAt','revision']);
  const clean=(value,inSource=false)=>{
    if(Array.isArray(value))return value.map(item=>clean(item,inSource));
    if(!value||typeof value!=='object')return value;
    return Object.fromEntries(Object.keys(value).sort().filter(key=>!clocks.has(key)&&key!=='recentChanges'&&key!=='activityChanges'&&!(inSource&&key==='eventId')).map(key=>[key,clean(value[key],inSource||key==='sources')]));
  };
  return JSON.stringify({room:clean(room),history:room.recentChanges||[],connection:clean(state.connection||{})});
}
// A submitted operation may itself change device facts. Keep waiting for its
// authoritative response, but never carry it across source or room boundaries.
export function roomHandoffSourceSignature(state,roomId){
  const room=state?.rooms?.find(room=>room.id===roomId);if(!room)return null;
  const adapters=new Set();
  const collect=value=>{if(!value||typeof value!=='object')return;for(const [key,row] of Object.entries(value)){if(key==='sources'&&Array.isArray(row)){for(const source of row)adapters.add(JSON.stringify({adapter:source?.adapter,sourceId:source?.sourceId,sourceKey:source?.sourceKey}));}else if(key!=='recentChanges'&&key!=='activityChanges')collect(row);}};
  collect(room);
  return JSON.stringify({roomId:room.id,spaceId:room.spaceId,geometry:room.geometry,connection:state.connection?.state,source:state.sourceIdentity||state.sourceId||null,adapters:[...adapters].sort(),devices:(room.devices||[]).map(device=>({id:device.entityId,roomId:device.roomId,spaceId:device.spaceId,source:device.source})).sort((a,b)=>String(a.id).localeCompare(String(b.id)))});
}
// Correlation only, never a credential. UUID is unavailable on some LAN HTTP pages.
export function planRequestId(){
  if(typeof globalThis.crypto?.randomUUID==='function')return globalThis.crypto.randomUUID();
  const bytes=new Uint8Array(16);
  if(typeof globalThis.crypto?.getRandomValues==='function')globalThis.crypto.getRandomValues(bytes);
  else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
  return 'plan-'+Date.now().toString(36)+'-'+Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
}
// Presentation only: persisted observations and hypotheses never become controls.
export function localKnowledgeLines(value,{now=Date.now(),scope}={}) {
  if(!value)return [];
  if(value.schemaVersion!==1||!['ready','incomplete','unavailable'].includes(value.state))return ['本地上下文：数据暂不可用，请重新读取。'];
  if(scope&&(value.scope?.roomId!==scope.roomId||value.scope?.spaceId!==scope.spaceId))return ['本地上下文：空间已变化，请重新读取。'];
  if(value.state==='unavailable')return ['本地上下文：暂不可用，请重新读取。'];
  const text=input=>typeof input==='string'?input.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,180):'';
  const rows=['本地结构化上下文'+(value.state==='incomplete'?' · 依据不完整':'')];
  const history=Array.isArray(value.history)?value.history.slice(0,5):[];
  rows.push(...(history.length?history.map(item=>'观察记录：'+text(item.summary||item.type)):['观察记录：暂无可用记录。']));
  const situations=(Array.isArray(value.situations)?value.situations:[]).filter(item=>item.current!==false&&(!item.validity||item.validity==='current')&&Number.isFinite(item.expiresAt)&&item.expiresAt>now&&!['retracted','expired'].includes(item.status)).slice(0,3);
  const confidence={unknown:'证据不足',low:'支持较弱',medium:'部分证据支持',high:'较强证据支持'};
  rows.push(...(situations.length?situations.map(item=>'情境判断（推断 · '+(confidence[item.confidence]||'证据不足')+'）：'+text(item.summary)):['情境判断：暂无有效判断，保留未知。']));
  const tasks=(Array.isArray(value.tasks)?value.tasks:[]).filter(item=>item.executable===false&&item.current!==false&&(!item.validity||item.validity==='current')&&(!Number.isFinite(item.expiresAt)||item.expiresAt>now)&&!['completed','cancelled'].includes(item.status)).slice(0,3);
  rows.push(...tasks.map(item=>'观察任务（不执行）：'+text(item.goal)));
  rows.push(...(Array.isArray(value.gaps)?value.gaps:[]).slice(0,3).map(item=>'缺少依据：'+text(item.label)));
  return rows;
}
const CARE_STATES={proposed:'待核对计划',waiting:'等待更多依据',blocked:'当前不满足条件',submitted:'已提交核对，结果待确认',verifying:'正在核对设备回读',verified:'设备状态已回读验证',uncertain:'结果不确定，需核对已有运行', 'replan-required':'情境已变化，需要重新规划',cancelled:'已停止',expired:'计划已过期'};
// Display data is never an execution receipt or an authorization decision.
export function careCycleLines(value,{now=Date.now()}={}) {
  if(!value)return [];
  if(value.executable!==false||!Object.hasOwn(CARE_STATES,value.state))return ['照顾计划：数据暂不可用，请重新读取。'];
  const text=input=>typeof input==='string'?input.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,180):'';
  const active=['proposed','waiting','blocked','replan-required'].includes(value.state),expired=active&&Number.isFinite(value.expiresAt)&&value.expiresAt<=now;
  const hold=active&&value.judgment?.decision==='hold';
  const lines=['照顾状态：'+(expired?CARE_STATES.expired:hold?'保持现状，无需调整':CARE_STATES[value.state])];
  const decisions={act:'核对授权后再行动',hold:'保持现状，无需调整','gather-evidence':'先补充依据，再判断是否介入',blocked:'当前不适合介入'};
  if(Object.hasOwn(decisions,value.judgment?.decision))lines.push('照顾决策：'+decisions[value.judgment.decision]);
  if(text(value.goal?.summary))lines.push('照顾目标：'+text(value.goal.summary));
  const judgments={supported:'有依据支持',uncertain:'依据不足',conflict:'证据冲突',unavailable:'来源不可用'};
  if(Object.hasOwn(judgments,value.judgment?.status)&&text(value.judgment?.summary))lines.push('情境判断（推断 · '+judgments[value.judgment.status]+'）：'+text(value.judgment.summary));
  const values={occupied:'存在或活动',vacant:'未报告存在',unknown:'未知',on:'开启',off:'关闭'};
  for(const evidence of (Array.isArray(value.judgment?.evidence)?value.judgment.evidence:[]).slice(0,3)){
    const at=evidence?.observedAt,raw=evidence?.value;
    if(!Number.isFinite(at)||at<=0||at>now+5000||!text(evidence?.label)||!(Number.isFinite(raw)||typeof raw==='string'))continue;
    const time=new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}),display=typeof raw==='number'?String(raw):values[raw]||text(raw).slice(0,40);
    lines.push('当时依据：'+text(evidence.label).slice(0,64)+' '+display+text(evidence.unit).slice(0,16)+' · '+time);
  }
  for(const step of (Array.isArray(value.steps)?value.steps:[]).slice(0,6))if(['observe','assess','delegate-authorized','verify'].includes(step?.kind)&&text(step.title))lines.push('计划步骤：'+text(step.title)+(text(step.expectedResult)?'；预期：'+text(step.expectedResult):''));
  for(const criterion of (Array.isArray(value.goal?.successCriteria)?value.goal.successCriteria:[]).slice(0,3))if(text(criterion))lines.push('验证目标：'+text(criterion));
  for(const condition of (Array.isArray(value.goal?.stopConditions)?value.goal.stopConditions:[]).slice(0,3))if(text(condition))lines.push('停止条件：'+text(condition));
  if(text(value.reason))lines.push('处理说明：'+text(value.reason));
  if(value.state==='verified')lines.push('验证边界：设备状态已确认，实际舒适度仍需环境观察或用户反馈。');
  if(['submitted','verifying','uncertain'].includes(value.state))lines.push('已有提交结果待核对，不会自动重试执行。');
  return lines;
}
export class HouseholdContextView {
  constructor(app,after) {
    this.app=app;this.active=app.active===true;this.sequence=0;this.roomId=null;
    this.host=document.createElement('section');this.host.className='hc-room-context';this.host.hidden=true;
    this.host.innerHTML='<div class="hc-context-status" role="status"><strong data-hc-occupancy></strong><span data-hc-people></span><span data-hc-activity></span><button type="button" data-hc-retry hidden>重新读取</button></div><details class="hc-insights" data-hc-insights><summary>空间动态</summary><div class="hc-insights-body"><p data-hc-devices></p><p data-hc-home-people hidden></p><section data-hc-events-section aria-label="空间变化"><p><strong data-hc-events-heading>最近变化</strong> <span data-hc-count></span></p><button type="button" class="hc-event-filter" data-hc-all-events aria-pressed="false">全部变化</button><ol data-hc-events></ol><p class="muted">状态来自设备和感知来源；操作人无法确认时保留未知。</p></section><details data-hc-basis hidden><summary>理解依据</summary><div data-hc-basis-body aria-live="polite"><p data-hc-basis-snapshot hidden></p><p data-hc-basis-headline></p><ul data-hc-basis-lines></ul><ul data-hc-basis-gaps></ul><button type="button" data-hc-basis-retry hidden>重新读取</button><p class="hc-basis-note">仅整理依据，不操作设备</p></div></details><details data-hc-plan hidden><summary>行动建议</summary><div data-hc-plan-body aria-live="polite"><p data-hc-plan-snapshot hidden></p><p data-hc-plan-status>按当前空间资料整理建议，不操作设备。</p><ol data-hc-plan-steps></ol><ul data-hc-plan-gaps></ul><p data-hc-plan-provider></p><p data-hc-plan-handoff-status></p><p data-hc-plan-handoff-result role="status"></p><ul data-hc-care-current></ul><section data-hc-care-history><p><strong>照顾记录</strong></p><p data-hc-care-status role="status"></p><ol data-hc-care-records></ol><button type="button" data-hc-care-refresh>刷新照顾记录</button></section><a data-hc-plan-history href="/#automations/history" hidden>查看运行记录 →</a><a data-hc-plan-automations href="/#automations" hidden>查看现有自动化 →</a></div><div class="hc-plan-actions"><button type="button" data-hc-plan-generate>生成建议</button><button type="button" data-hc-plan-model hidden disabled>补充推理</button><button type="button" data-hc-plan-cancel hidden>取消生成</button><button type="button" data-hc-plan-handoff hidden>交给已授权自动化</button></div><p class="hc-basis-note">生成建议仅观察；交接需再次确认，且不增加设备执行权限。</p></details></div></details><p data-hc-interrupted hidden role="status"><span data-hc-interrupted-message></span> <a data-hc-interrupted-history href="/#automations/history" hidden>查看运行记录 →</a></p>';
    after.after(this.host);this.q=s=>this.host.querySelector(s);
    this.details=this.q('[data-hc-insights]');
    this.assistant=new HouseholdAssistantView(this);
    this.details.addEventListener('toggle',()=>{if(!this.details.open)this.closeDetails();});
    this.q('[data-hc-plan-generate]').onclick=()=>this.loadPlan('local');
    this.q('[data-hc-plan-model]').onclick=()=>this.loadPlan('model');
    this.q('[data-hc-plan-cancel]').onclick=()=>this.cancelPlan();
    this.q('[data-hc-plan-handoff]').onclick=()=>this.loadHandoff();
    this.q('[data-hc-care-refresh]').onclick=()=>this.loadCareHistory({force:true});
    this.q('[data-hc-plan]').addEventListener('toggle',()=>{if(this.q('[data-hc-plan]').open)this.loadCareHistory();else this.resetCareHistory();if(!this.q('[data-hc-plan]').open&&(this.plan||this.planLoading||this.planConfirming||this.handoffLoading||this.handoffConfirming||this.handoffDetached)){this.resetPlan();this.renderPlan();}});
    this.q('[data-hc-retry]').onclick=()=>this.refresh();
    this.q('[data-hc-all-events]').onclick=()=>{this.allEvents=!this.allEvents;this.render();};
    this.q('[data-hc-basis-retry]').onclick=()=>this.loadBasis();
    this.q('[data-hc-basis]').addEventListener('toggle',()=>{
      if(this.q('[data-hc-basis]').open)this.loadBasis();
      else this.resetBasis();
    });
  }
  setCompactChrome(value){
    const compact=Boolean(value);if(this.host.dataset.compactChrome===String(compact))return;
    this.host.dataset.compactChrome=String(compact);this.render();
  }
  renderChromeSummary(){
    if(!this.host.dataset)return;
    const occupancy=this.q('[data-hc-occupancy]'),people=this.q('[data-hc-people]'),activity=this.q('[data-hc-activity]');
    const full=[occupancy.textContent,people.textContent,activity.textContent].filter(Boolean).join(' · ');
    this.fullChromeSummary=full;
    const compact=this.host.dataset.compactChrome==='true';
    occupancy.title=full;occupancy.setAttribute('aria-label',full);
    if(compact){
      const parts=occupancy.textContent.split(' · '),attention=parts.filter(text=>/离线|中断|冲突|未知|待确认/.test(text));
      const selected=[parts[0],...attention.filter(text=>text!==parts[0])].filter(Boolean);
      occupancy.textContent=selected.slice(0,2).join(' · ');
    }
    const summary=this.details?.querySelector('summary');if(summary){summary.textContent=compact?'动态':'空间动态';summary.setAttribute('aria-label','空间动态');}
    let line=this.q('[data-hc-full-status]');
    if(!line&&this.details){line=(this.host.ownerDocument||document).createElement('p');line.dataset.hcFullStatus='';this.q('.hc-insights-body').prepend(line);}
    if(line){line.hidden=!compact;line.textContent=full;}
  }
  closeDetails(){
    this.assistant?.reset();
    if(this.details)this.details.open=false;
    this.resetBasis({close:true});this.resetCareHistory();this.clearCareReplan();this.carePlanningEnabled=false;
    if(this.plan||this.planLoading||this.planConfirming||this.handoffLoading||this.handoffConfirming||this.handoffDetached||this.handoffSubmitted||this.handoffResult)this.resetPlan({close:true});
    else this.q('[data-hc-plan]').open=false;
    this.renderBasis();this.renderPlan();
  }
  selectRoom(id){if(this.roomId!==(id||null)){this.resetCareHistory();this.clearCareReplan();this.carePlanningEnabled=false;if(this.details)this.details.open=false;this.resetBasis({close:true});this.resetPlan({close:true});}this.roomId=id||null;this.render();this.invalidate();}
  setActive(value){const changed=this.active!==Boolean(value);this.active=Boolean(value);if(!value){this.resetCareHistory();this.clearCareReplan();this.carePlanningEnabled=false;if(this.details)this.details.open=false;this.resetBasis({close:true});this.resetPlan({close:true});this.sequence++;clearTimeout(this.timer);this.timer=null;this.refreshing=false;}this.render();if(value&&changed)this.invalidate();}
  invalidate(){
    if(this.plan)this.planHistorical=true;
    if(this.planLoading||this.planConfirming)this.planPendingHistorical=true;
    this.renderPlan();
    if(this.basisLoading)this.resetBasis();
    else if(this.basis){this.basisHistorical=true;this.basisChecking=true;}
    this.renderBasis();if(!this.active||document.hidden )return;if(this.refreshing){this.queued=true;return;}if(this.timer)return;this.timer=setTimeout(()=>{this.timer=null;this.refresh();},200);}
  async refresh(){
    if(!this.active||document.hidden )return;
    if(this.refreshing){this.queued=true;return;}
    this.refreshing=true;const sequence=++this.sequence,previousCareKey=this.careKey();let replanSignature=null;
    try{const value=await this.app.api('/api/home3d/context');if(sequence!==this.sequence||!this.active)return;if(this.basis){
      const signature=roomBasisSignature(value,this.roomId);
      if(!signature||signature!==this.basisSemanticRead||value.connection?.state==='offline')this.resetBasis();
      else this.basisChecking=false;
    }if(this.handoffLoading&&this.handoffSubmitted||this.handoffDetached){
      const source=roomHandoffSourceSignature(value,this.roomId);
      if(!source||source!==this.handoffSourceRead||this.handoffScopeKey!==this.basisKey()||value.connection?.state==='offline')this.resetPlan({message:'空间来源已变化，请在运行记录核对本次提交。'});
      else if(this.handoffLoading&&roomBasisSignature(value,this.roomId)!==this.planSemanticRead)this.detachPendingHandoff();
    }else if(this.plan||this.planLoading||this.planConfirming){
      const signature=roomBasisSignature(value,this.roomId);
      if(!signature||signature!==this.planSemanticRead||value.connection?.state==='offline'){
        if(signature&&signature!==this.planSemanticRead&&value.connection?.state==='online'&&roomHandoffSourceSignature(value,this.roomId)===roomHandoffSourceSignature(this.state,this.roomId)&&this.careReplanAllowed())replanSignature=signature;
        this.resetPlan({message:'空间状态已变化，请重新生成建议。'});
      }
    }this.state=value;this.failed=false;this.checkedAt=Date.now();if(previousCareKey!==this.careKey())this.resetCareHistory();this.render();if(replanSignature)this.scheduleCareReplan(replanSignature);}
    catch{if(sequence!==this.sequence)return;this.resetCareHistory();this.clearCareReplan();this.resetBasis();this.resetPlan({message:'连接中断，请重新读取空间状态后再试。'});this.failed=true;this.render();}
    finally{if(sequence===this.sequence){this.refreshing=false;if(this.queued){this.queued=false;this.invalidate();}}}
  }
  fail(){this.resetCareHistory();this.clearCareReplan();this.resetBasis();this.resetPlan({message:'连接中断，请重新读取空间状态后再试。'});this.failed=true;this.render();}
  tick(){if(this.active)this.render();else{this.renderBasis();this.renderPlan();}}
  basisScope(){
    if(!this.roomId)return null;
    const saved=this.app.saved?.rooms?.find(room=>room.id===this.roomId),draft=this.app.layout.rooms.find(room=>room.id===this.roomId);
    return saved&&draft&&saved.spaceId===draft.spaceId?{roomId:saved.id,spaceId:saved.spaceId}:null;
  }
  basisKey(){return JSON.stringify({scope:this.basisScope(),revision:this.app.saved?.revision,room:this.app.saved?.rooms?.find(room=>room.id===this.roomId)});}
  basisAllowed(){return (!this.details||this.details.open)&&this.active&&!document.hidden&&!this.app.edit&&!this.app.dirty&&Boolean(this.basisScope());}
  resetBasis({close=false}={}){
    this.basisSequence=(this.basisSequence||0)+1;this.basisController?.abort();this.basisController=null;
    clearTimeout(this.basisExpiryTimer);this.basisExpiryTimer=null;this.basis=null;this.basisKeyRead=null;this.basisSemanticRead=null;this.basisHistorical=false;this.basisChecking=false;this.basisLoading=false;this.basisError=false;
    if(close)this.q('[data-hc-basis]').open=false;
  }
  async loadBasis(){
    const details=this.q('[data-hc-basis]');
    if(!details.open||!this.basisAllowed()||this.basisLoading)return;
    this.resetBasis();const sequence=this.basisSequence,scope=this.basisScope(),key=this.basisKey(),semantic=roomBasisSignature(this.state,this.roomId),controller=new AbortController();
    this.basisController=controller;this.basisLoading=true;this.renderBasis();
    try{
      const value=await this.app.api('/api/home3d/agent-context?roomId='+encodeURIComponent(scope.roomId),{signal:controller.signal});
      if(sequence!==this.basisSequence||!details.open||!this.basisAllowed()||key!==this.basisKey()||semantic!==roomBasisSignature(this.state,this.roomId))return;
      const timestamp=input=>typeof input==='number'?input:Date.parse(input),expiry=timestamp(value?.expiresAt),generated=timestamp(value?.generatedAt);
      if(value?.schemaVersion!==1||value.mode!=='observe'||value.executable!==false||value.scope?.roomId!==scope.roomId||value.scope?.spaceId!==scope.spaceId||typeof value.contextId!=='string'||!value.contextId||typeof value.summary?.headline!=='string'||!Array.isArray(value.summary.lines)||!Array.isArray(value.readiness?.gaps)||!Number.isFinite(expiry)||expiry<=Date.now()||!Number.isFinite(generated)||generated>Date.now()+5000||generated>expiry||!['ready','incomplete','unavailable'].includes(value.readiness?.status))throw Error('invalid_context');
      this.basis=value;this.basisKeyRead=key;this.basisSemanticRead=semantic;
      this.basisExpiryTimer=setTimeout(()=>{if(sequence===this.basisSequence){this.resetBasis();this.renderBasis();}},Math.min(2147483647,expiry-Date.now()+10));
    }catch{if(sequence===this.basisSequence&&!controller.signal.aborted)this.basisError=true;}
    finally{if(sequence===this.basisSequence){this.basisLoading=false;this.basisController=null;this.renderBasis();}}
  }
  resetPlan({close=false,message=''}={}){
    this.clearCareReplan();if(close)this.carePlanningEnabled=false;
    const submittedHandoff=Boolean(this.handoffSubmitted||this.handoffResult),interrupted=this.handoffInterrupted;
    const pendingHandoff=this.handoffSubmitted&&(this.handoffLoading||!this.handoffResult||['running','uncertain'].includes(this.handoffResult.status));this.resetHandoff();
    if(submittedHandoff||interrupted)this.handoffInterrupted=true;
    if(pendingHandoff)message=(message?message+' ':'')+'已发出的请求结果待核对，请查看运行记录。';
    else if(submittedHandoff&&message)message+=' 本次提交结果请在运行记录查看。';
    const abortedModel=this.planLoading&&this.planProviderRequested==='model';
    this.planSequence=(this.planSequence||0)+1;this.planController?.abort();this.planController=null;
    clearTimeout(this.planExpiryTimer);this.planExpiryTimer=null;this.plan=null;this.planLoading=false;this.planConfirming=false;
    this.planHistorical=false;this.planPendingHistorical=false;this.planKeyRead=null;this.planCareKeyRead=null;this.planSemanticRead=null;this.planMessage=message;this.planModelUncertain=Boolean(abortedModel);this.planProviderRequested=null;
    if(close)this.q('[data-hc-plan]').open=false;
  }
  cancelPlan(){
    const model=this.planLoading&&this.planProviderRequested==='model';
    this.resetPlan({message:model?'已取消生成；已发出的模型请求仍可能产生费用。':'已取消生成。'});
    this.planModelUncertain=model;this.renderPlan();
  }
  async loadPlan(provider='local'){
    const details=this.q('[data-hc-plan]');
    if(!['local','model'].includes(provider)||!details.open||!this.basisAllowed()||this.planLoading||this.planConfirming||this.handoffLoading||this.handoffConfirming)return;
    if(provider==='model'){
      if(this.plan?.provider?.modelEligible!==true||!this.plan?.steps?.length)return;
      const sequence=this.planSequence||0,key=this.basisKey(),semantic=roomBasisSignature(this.state,this.roomId);
      this.planConfirming=true;this.planSemanticRead=semantic;this.renderPlan();
      let consent=false;
      try{consent=await globalThis.HomeUI.confirm({title:'使用文字模型补充推理？',message:'将当前空间的匿名摘要（仍包含家庭状态信息）和已校验建议发送给当前配置的文字模型。不会发送图片、姓名、原始设备标识或精确坐标。最多调用一次、512 个输出 Token，可能产生费用。仅调整已有建议的顺序，不操作设备。',action:'同意并补充',cancel:'保持本地建议'});}catch{}
      if(sequence!==this.planSequence)return;
      this.planConfirming=false;
      if(!consent){this.renderPlan();return;}
      if(!details.open||!this.basisAllowed()||key!==this.basisKey()||semantic!==roomBasisSignature(this.state,this.roomId)){this.resetPlan({message:'空间资料已变化，请重新生成建议。'});this.renderPlan();return;}
    }
    const fallback=provider==='model'&&this.plan?.provider.kind==='local'?{value:this.plan,key:this.planKeyRead,semantic:this.planSemanticRead}:null;
    this.resetPlan();
    const sequence=this.planSequence,scope=this.basisScope(),key=this.basisKey(),semantic=roomBasisSignature(this.state,this.roomId),careRequestKey=this.careKey(),controller=new AbortController();
    this.planController=controller;this.planLoading=true;this.planProviderRequested=provider;this.planSemanticRead=semantic;this.renderPlan();
    try{
      const value=await this.app.api('/api/home3d/agent-plan',{method:'POST',signal:controller.signal,body:JSON.stringify({roomId:scope.roomId,provider,consent:provider==='model',requestId:planRequestId()})});
      if(sequence!==this.planSequence)return;
      if(!details.open||!this.basisAllowed()||key!==this.basisKey()||careRequestKey!==this.careKey()||semantic!==roomBasisSignature(this.state,this.roomId)){this.resetPlan({message:'空间资料已变化，请重新生成建议。'});this.renderPlan();return;}
      const time=input=>typeof input==='number'?input:Date.parse(input),expiry=time(value?.expiresAt),generated=time(value?.generatedAt);
      if(value?.schemaVersion!==1||value.mode!=='observe'||value.executable!==false||value.scope?.roomId!==scope.roomId||value.scope?.spaceId!==scope.spaceId||typeof value.contextId!=='string'||!value.contextId||typeof value.planId!=='string'||!value.planId||!Number.isFinite(expiry)||expiry<=Date.now()||!Number.isFinite(generated)||generated>Date.now()+5000||generated>expiry||!['local','model'].includes(value.provider?.kind)||!['local','selected','fallback','cached','not-needed'].includes(value.provider?.status)||!Number.isInteger(value.budget?.modelCalls)||value.budget.modelCalls<0||value.budget.modelCalls>1||provider==='local'&&(value.provider.kind!=='local'||value.budget.modelCalls!==0)||!Array.isArray(value.steps)||value.steps.length>8||!value.steps.every(step=>step?.executable===false&&typeof step.id==='string'&&typeof step.title==='string'&&typeof step.reason==='string'&&typeof step.expectedResult==='string'&&Array.isArray(step.evidenceRefs))||!Array.isArray(value.blockers)||!Array.isArray(value.gaps))throw Object.assign(Error('invalid_plan'),{status:409});
      this.plan=value;this.planKeyRead=key;this.planCareKeyRead=careRequestKey;this.planHistorical=this.planPendingHistorical;this.carePlanningEnabled=value.careCycle?.executable===false;if(this.carePlanningEnabled)this.careReplanSeen=semantic;
      this.planExpiryTimer=setTimeout(()=>{if(sequence===this.planSequence){this.resetPlan({message:'建议已过期，请重新生成。'});this.renderPlan();}},Math.min(2147483647,expiry-Date.now()+10));
    }catch(error){
      if(sequence===this.planSequence&&!controller.signal.aborted){
        this.planModelUncertain=provider==='model'&&!error.status;
        const expiry=typeof fallback?.value.expiresAt==='number'?fallback.value.expiresAt:Date.parse(fallback?.value.expiresAt);
        if(this.planModelUncertain&&error.message!=='请先登录'&&fallback&&expiry>Date.now()&&details.open&&this.basisAllowed()&&fallback.key===this.basisKey()&&fallback.semantic===roomBasisSignature(this.state,this.roomId)){
          this.plan=fallback.value;this.planKeyRead=fallback.key;this.planSemanticRead=fallback.semantic;this.planHistorical=true;
          this.planMessage='补充推理未完成，以下为上次本地建议，请重新核对。';
          this.planExpiryTimer=setTimeout(()=>{if(sequence===this.planSequence){this.resetPlan({message:'建议已过期，请重新生成。'});this.renderPlan();}},Math.min(2147483647,expiry-Date.now()+10));
        }else this.planMessage='建议暂时无法生成，请稍后重试；不会自动重试模型。';
      }
    }
    finally{if(sequence===this.planSequence){this.planLoading=false;this.planController=null;this.renderPlan();if(this.plan?.careCycle)this.loadCareHistory({force:true});}}
  }
  resetHandoff(){
    this.handoffSequence=(this.handoffSequence||0)+1;this.handoffController?.abort();this.handoffController=null;
    this.handoffLoading=false;this.handoffConfirming=false;this.handoffSubmitted=false;this.handoffResult=null;this.handoffMessage='';this.handoffInterrupted=false;this.handoffDetached=false;this.handoffHistorical=false;this.handoffSourceRead=null;this.handoffScopeKey=null;
  }
  detachPendingHandoff(){
    if(!this.handoffLoading||!this.handoffSubmitted)return;
    this.plan=null;this.planHistorical=false;this.planPendingHistorical=false;this.handoffDetached=true;
    this.planMessage='空间状态已更新；正在等待本次提交的回读结果。';
  }
  handoffAllowed(){
    const plan=this.plan,receipt=plan?.handoff,time=value=>typeof value==='number'?value:Date.parse(value);
    return Boolean(this.q('[data-hc-plan]').open&&this.basisAllowed()&&plan?.executable===false&&(!plan.careCycle||plan.careCycle.executable===false&&plan.careCycle.state==='proposed'&&this.planCareKeyRead===this.careKey())&&!this.planLoading&&!this.planConfirming&&!this.handoffLoading&&!this.handoffConfirming&&!this.handoffSubmitted&&this.planKeyRead===this.basisKey()&&this.planSemanticRead===roomBasisSignature(this.state,this.roomId)&&receipt?.status==='eligible'&&typeof receipt.receiptId==='string'&&receipt.receiptId&&Number.isFinite(time(receipt.expiresAt))&&time(receipt.expiresAt)>Date.now()&&time(plan.expiresAt)>Date.now());
  }
  async loadHandoff(){
    if(!this.handoffAllowed())return;
    this.handoffSequence??=0;
    const plan=this.plan,receiptId=plan.handoff.receiptId,scopeKey=this.basisKey(),semantic=roomBasisSignature(this.state,this.roomId),sequence=this.handoffSequence||0;
    this.handoffConfirming=true;this.renderPlan();let confirmed=false;
    try{confirmed=await globalThis.HomeUI.confirm({title:'交给已授权的自动化？',message:'将重新核对当前依据与已有授权；通过后可能将固定灯具打开到已确认且在授权范围内的亮度。不会新增授权、改变规则，也不会绕过暂停、人工接管或执行间隔。设备结果以状态回读为准。',action:'确认交接',cancel:'继续观察'});}catch{}
    if(sequence!==this.handoffSequence)return;this.handoffConfirming=false;
    if(!confirmed){this.renderPlan();return;}
    if(this.plan!==plan||!this.handoffAllowed()||scopeKey!==this.basisKey()||semantic!==roomBasisSignature(this.state,this.roomId)){this.handoffMessage='资料或授权核对已变化，请重新生成建议后再交接。';this.renderPlan();return;}
    const controller=new AbortController(),requestSequence=++this.handoffSequence,careResponseKey=this.careKey();
    this.handoffController=controller;this.handoffLoading=true;this.handoffSubmitted=true;this.handoffSourceRead=roomHandoffSourceSignature(this.state,this.roomId);this.handoffScopeKey=scopeKey;this.handoffMessage='正在交给现有自动化；设备结果尚未确认。';this.renderPlan();
    try{
      const result=await this.app.api('/api/home3d/agent-plan/handoff',{method:'POST',signal:controller.signal,body:JSON.stringify({receiptId,requestId:planRequestId(),mode:'execute'})});
      if(requestSequence!==this.handoffSequence)return;
      if(careResponseKey!==this.careKey()||(this.plan!==plan&&!(this.handoffDetached&&this.plan===null))||!this.basisAllowed()||scopeKey!==this.basisKey()||this.handoffSourceRead!==roomHandoffSourceSignature(this.state,this.roomId)||!this.q('[data-hc-plan]').open||[plan.expiresAt,plan.handoff.expiresAt].some(value=>(typeof value==='number'?value:Date.parse(value))<=Date.now())){this.resetPlan({message:'空间资料已变化，已发出的请求结果请在运行记录核对。'});this.handoffInterrupted=true;this.renderPlan();return;}
      if(semantic!==roomBasisSignature(this.state,this.roomId))this.detachPendingHandoff();
      if(!['observe','execute'].includes(result?.mode)||!['waiting','blocked','running','verified','uncertain','already-handled'].includes(result.status)||typeof result.reason!=='string'||typeof result.verified!=='boolean')throw Error('invalid_handoff');
      this.handoffResult=result;
      const labels={waiting:'等待现有自动化条件，设备结果尚未确认。',blocked:'本次未完成交接。',running:'已交给自动化，设备结果尚未确认。',uncertain:'请求结果待核对，请查看运行记录。','already-handled':'已有处理记录，请查看运行记录。'};
      this.handoffHistorical=this.handoffDetached;
      if(this.handoffDetached)this.planMessage='空间状态已更新；以下为本次提交的处理结果。';
      this.handoffMessage=result.mode==='execute'&&result.status==='verified'&&result.verified===true?(this.handoffHistorical?'本次提交已回读确认，当前状态以空间显示为准。':'设备状态已回读验证。'):result.status==='verified'?'设备状态尚未确认，请查看运行记录。':labels[result.status];
      if(result.reason)this.handoffMessage+=' '+result.reason.slice(0,240);
    }catch(error){
      if(requestSequence===this.handoffSequence&&!controller.signal.aborted){
        if([401,403,409].includes(error.status)){
          this.resetPlan({message:'权限或条件已变化，请重新核对；已发出的请求请查看运行记录。'});this.handoffInterrupted=true;this.renderPlan();
        }else this.handoffMessage='请求结果待核对，请查看运行记录；不会自动重试交接。';
      }
    }
    finally{if(requestSequence===this.handoffSequence){this.handoffLoading=false;this.handoffController=null;this.renderPlan();if(this.handoffResult?.careCycle)this.loadCareHistory({force:true});}}
  }
  careKey(){
    const actor=this.app.account||this.app.user||{};
    return JSON.stringify({basis:this.basisKey(),source:roomHandoffSourceSignature(this.state,this.roomId),actor:[actor.id||null,actor.memberId||null,this.app.authRevision||null]});
  }
  careAllowed(){return this.q('[data-hc-plan]').open&&this.basisAllowed();}
  clearCareReplan(){clearTimeout(this.careReplanTimer);this.careReplanTimer=null;}
  careReplanAllowed(){
    const pending=this.handoffResult?.careCycle||this.plan?.careCycle||this.careHistory?.cycles?.[0];
    return this.carePlanningEnabled&&this.careAllowed()&&!this.planLoading&&!this.planConfirming&&!this.handoffLoading&&!this.handoffConfirming&&!this.handoffSubmitted&&!this.handoffInterrupted&&!this.handoffDetached&&!this.planModelUncertain&&!['submitted','verifying','uncertain'].includes(pending?.state);
  }
  scheduleCareReplan(signature){
    if(!this.careReplanAllowed()||signature===this.careReplanSeen)return;
    this.clearCareReplan();const key=this.careKey(),delay=Math.max(250,5000-(Date.now()-(this.careReplanAt||0)));
    this.careReplanTimer=setTimeout(()=>{this.careReplanTimer=null;if(!this.careReplanAllowed()||key!==this.careKey()||signature!==roomBasisSignature(this.state,this.roomId))return;this.careReplanSeen=signature;this.careReplanAt=Date.now();this.loadPlan('local');},delay);
  }
  resetCareHistory(){
    this.careHistorySequence=(this.careHistorySequence||0)+1;this.careHistoryController?.abort();this.careHistoryController=null;
    this.careHistory=null;this.careHistoryLoading=false;this.careHistoryError=false;this.careHistoryKey=null;this.careHistoryReadAt=0;this.careHistoryRenderKey=null;
  }
  async loadCareHistory({force=false}={}){
    if(!this.careAllowed()||this.careHistoryLoading)return;
    const key=this.careKey();if(!force&&this.careHistoryKey===key&&Date.now()-(this.careHistoryReadAt||0)<5000)return;
    this.resetCareHistory();const sequence=this.careHistorySequence,scope=this.basisScope(),controller=new AbortController();
    this.careHistoryController=controller;this.careHistoryLoading=true;this.renderCareHistory();
    try{
      const value=await this.app.api('/api/home3d/care-cycles?roomId='+encodeURIComponent(scope.roomId),{signal:controller.signal});
      if(sequence!==this.careHistorySequence||!this.careAllowed()||key!==this.careKey())return;
      if(value?.schemaVersion!==1||value.scope?.roomId!==scope.roomId||value.scope?.spaceId!==scope.spaceId||!Number.isFinite(value.generatedAt)||value.generatedAt>Date.now()+5000||Date.now()-value.generatedAt>60000||!Array.isArray(value.cycles)||value.cycles.length>20||value.cycles.some(cycle=>cycle?.executable!==false||!Object.hasOwn(CARE_STATES,cycle?.state))||JSON.stringify(value).length>32768)throw Error('invalid_care_history');
      this.careHistory=value;this.careHistoryKey=key;this.careHistoryReadAt=Date.now();
    }catch(error){if(sequence===this.careHistorySequence&&!controller.signal.aborted){this.careHistoryError=true;if([401,403].includes(error.status)){this.clearCareReplan();this.carePlanningEnabled=false;}}}
    finally{if(sequence===this.careHistorySequence){this.careHistoryLoading=false;this.careHistoryController=null;this.renderCareHistory();}}
  }
  renderCareHistory(){
    const host=this.q('[data-hc-care-history]');if(!host)return;
    const allowed=this.careAllowed();host.hidden=!allowed;
    if(!allowed){if(this.careHistory||this.careHistoryLoading)this.resetCareHistory();return;}
    if(this.careHistoryKey&&this.careHistoryKey!==this.careKey())this.resetCareHistory();
    if(this.careHistory&&Date.now()-(this.careHistoryReadAt||0)>=60000){this.resetCareHistory();this.careHistoryError=true;}
    const history=this.careHistory,lines=(history?.cycles||[]).slice(0,5).map(cycle=>{
      const labels=careCycleLines(cycle).filter(label=>!label.startsWith('计划步骤：')&&!label.startsWith('验证目标：')&&!label.startsWith('停止条件：')&&!label.startsWith('当时依据：'));
      if(Number.isFinite(cycle.updatedAt)&&cycle.updatedAt>0&&cycle.updatedAt<=Date.now()+5000)labels.splice(1,0,'记录时间：'+new Date(cycle.updatedAt).toLocaleString());
      return labels.slice(0,7);
    });
    const status=this.careHistoryLoading?'正在读取照顾记录…':this.careHistoryError?'照顾记录暂不可用，请重试。':history?(lines.length?'以下为已有照顾记录；历史计划不能作为新的执行许可。':'暂无照顾记录。'):'展开后可读取此空间的照顾记录。';
    const content={status,lines,loading:this.careHistoryLoading},key=JSON.stringify(content);if(key===this.careHistoryRenderKey)return;this.careHistoryRenderKey=key;
    this.q('[data-hc-care-status]').textContent=status;this.q('[data-hc-care-refresh]').disabled=Boolean(this.careHistoryLoading);
    const list=this.q('[data-hc-care-records]');list.replaceChildren();for(const labels of lines){const li=document.createElement('li');for(const label of labels){const p=document.createElement('p');p.textContent=label;li.append(p);}list.append(li);}
  }
  renderPlan(){
    this.renderCareHistory();
    const details=this.q('[data-hc-plan]');details.hidden=!this.roomId||!this.active||this.app.edit||document.hidden;
    const allowed=this.basisAllowed();
    if(details.hidden){details.open=false;if(this.plan||this.planLoading||this.planConfirming||this.handoffLoading||this.handoffDetached)this.resetPlan({close:true});}
    else if(!allowed&&(this.plan||this.planLoading||this.planConfirming||this.handoffLoading||this.handoffDetached))this.resetPlan();
    if(this.handoffLoading&&this.handoffScopeKey!==this.basisKey())this.resetPlan({message:'布局已变化，请在运行记录核对本次提交。'});
    if(this.plan&&(this.planKeyRead!==this.basisKey()||this.plan.careCycle&&this.planCareKeyRead!==this.careKey()))this.resetPlan({message:'布局已变化，请重新生成建议。'});
    if(this.plan){const expiry=typeof this.plan.expiresAt==='number'?this.plan.expiresAt:Date.parse(this.plan.expiresAt);if(expiry<=Date.now())this.resetPlan({message:'建议已过期，请重新生成。'});}
    const plan=this.plan,busy=Boolean(this.planLoading||this.planConfirming||this.handoffLoading||this.handoffConfirming),text=value=>typeof value==='string'?value.slice(0,320):'';
    let provider='本地整理不调用大模型。';
    if(plan){
      if(plan.provider.status==='not-needed'||plan.provider.modelEligible===false&&plan.budget.modelCalls===0)provider='本地建议 · 无需模型调用。';
      else if(plan.provider.status==='cached')provider='复用已生成的建议；模型调用记录可在账单查看。';
      else if(plan.provider.status==='selected')provider='已由文字模型调整已有建议顺序；仅提供建议。';
      else if(plan.budget.modelCalls)provider='采用本地建议；已尝试补充推理，调用记录可在账单查看。';
      else provider='本地整理 · 未调用大模型。';
    }
    if(!plan&&this.planProviderRequested==='model')provider='补充推理最多调用一次；实际调用情况请查看账单。';
    if(this.planModelUncertain)provider='已发出的补充推理请求可能产生费用，请查看账单。';
    const receipt=plan?.handoff,receiptTime=typeof receipt?.expiresAt==='number'?receipt.expiresAt:Date.parse(receipt?.expiresAt),receiptKnown=['eligible','observe','blocked','unavailable'].includes(receipt?.status);
    const compatibility=receiptKnown?({eligible:'已匹配现有授权 · 本次仅观察',observe:'本次仅观察',blocked:'尚不满足现有授权或条件 · 本次仅观察',unavailable:'暂时无法核对现有自动化 · 本次仅观察'}[receipt.status])+(typeof receipt.reason==='string'&&receipt.reason?' · '+receipt.reason.slice(0,240):''):plan?'本次仅观察；未取得现有授权核对结果。':'';
    const content={handoffStatus:details.hidden?'':compatibility,handoffResult:details.hidden?'':this.handoffConfirming?'等待你确认本次交接。':this.handoffMessage||'',handoffHidden:receipt?.status!=='eligible'||typeof receipt.receiptId!=='string'||!receipt.receiptId||!Number.isFinite(receiptTime)||receiptTime<=Date.now(),handoffDisabled:!this.handoffAllowed(),historyHidden:details.hidden||!this.handoffSubmitted&&!this.handoffInterrupted,automationsHidden:details.hidden||!receiptKnown,hidden:details.hidden,snapshot:plan&&this.planHistorical?'上次生成的建议 · '+new Date(plan.generatedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})+' · 当前状态待重新核对':'',status:details.hidden?'':!allowed?'请先保存并结束布局编辑，再生成建议。':this.planConfirming?'等待你确认本次补充推理。':this.planLoading?(this.planProviderRequested==='model'?'正在补充推理…可随时取消；已发出的请求可能产生费用。':'正在整理空间建议…'):this.planMessage||(plan?(plan.steps.length?'根据本次资料整理，仍需你判断是否采用。':'当前资料还不足以形成行动建议。'):'按当前空间资料整理建议，不操作设备。'),careLines:careCycleLines(this.handoffResult?.careCycle||plan?.careCycle),steps:plan?plan.steps.map(step=>({title:text(step.title),reason:text(step.reason),expected:text(step.expectedResult)})):[],gaps:plan?[...new Set([...plan.blockers,...plan.gaps].map(gap=>text(gap?.label)).filter(Boolean))].slice(0,8):[],provider:details.hidden?'':provider,generateDisabled:!allowed||busy,modelHidden:plan?.provider?.modelEligible!==true,modelDisabled:!allowed||busy||plan?.provider?.modelEligible!==true||!plan?.steps?.length,cancelHidden:!this.planLoading};
    const collapsed=Boolean(this.details&&!this.details.open),interrupted=collapsed&&this.handoffInterrupted,uncertain=collapsed&&this.planModelUncertain;
    this.q('[data-hc-interrupted]').hidden=!interrupted&&!uncertain;
    this.q('[data-hc-interrupted-message]').textContent=interrupted?'已发出的请求结果请在运行记录核对。':uncertain?'已发出的补充推理请求可能产生费用，请查看账单。':'';
    this.q('[data-hc-interrupted-history]').hidden=!interrupted;
    const key=JSON.stringify(content);if(key===this.planRenderKey)return;this.planRenderKey=key;
    const snapshot=this.q('[data-hc-plan-snapshot]');snapshot.hidden=!content.snapshot;snapshot.textContent=content.snapshot;
    this.q('[data-hc-plan-status]').textContent=content.status;this.q('[data-hc-plan-provider]').textContent=content.provider;
    this.q('[data-hc-plan-handoff-status]').textContent=content.handoffStatus;this.q('[data-hc-plan-handoff-result]').textContent=content.handoffResult;this.q('[data-hc-plan-history]').hidden=content.historyHidden;this.q('[data-hc-plan-automations]').hidden=content.automationsHidden;
    const care=this.q('[data-hc-care-current]');if(care){care.replaceChildren();for(const label of content.careLines){const li=document.createElement('li');li.textContent=label;care.append(li);}}
    const steps=this.q('[data-hc-plan-steps]');steps.replaceChildren();
    for(const step of content.steps){const li=document.createElement('li'),title=document.createElement('strong'),reason=document.createElement('p'),expected=document.createElement('p');title.textContent=step.title;reason.textContent=step.reason;expected.textContent='预期：'+step.expected;li.append(title,reason,expected);steps.append(li);}
    const gaps=this.q('[data-hc-plan-gaps]');gaps.replaceChildren();for(const label of content.gaps){const li=document.createElement('li');li.textContent=label;gaps.append(li);}
    this.q('[data-hc-plan-generate]').disabled=content.generateDisabled;this.q('[data-hc-plan-model]').disabled=content.modelDisabled;this.q('[data-hc-plan-model]').hidden=content.modelHidden;this.q('[data-hc-plan-cancel]').hidden=content.cancelHidden;this.q('[data-hc-plan-handoff]').hidden=content.handoffHidden;this.q('[data-hc-plan-handoff]').disabled=content.handoffDisabled;
  }
  paintBasis(content){
    const key=JSON.stringify(content);if(key===this.basisRenderKey)return;this.basisRenderKey=key;
    const snapshot=this.q('[data-hc-basis-snapshot]'),retry=this.q('[data-hc-basis-retry]');
    snapshot.hidden=!content.snapshot;snapshot.textContent=content.snapshot||'';
    this.q('[data-hc-basis-headline]').textContent=content.headline;
    for(const [selector,texts] of [['[data-hc-basis-lines]',content.lines],['[data-hc-basis-gaps]',content.gaps]]){
      const list=this.q(selector);list.replaceChildren();
      for(const text of texts){const li=document.createElement('li');li.textContent=text;list.append(li);}
    }
    retry.hidden=content.retryHidden;retry.disabled=content.retryDisabled;
  }
  renderBasis(){
    const details=this.q('[data-hc-basis]');
    details.hidden=!this.roomId||!this.active||this.app.edit||document.hidden;
    const empty={snapshot:'',headline:'',lines:[],gaps:[],retryHidden:true,retryDisabled:false};
    if(details.hidden){details.open=false;if(this.basis||this.basisLoading)this.resetBasis({close:true});this.paintBasis(empty);return;}
    if(!this.basisAllowed()){
      if(this.basis||this.basisLoading)this.resetBasis();
      this.paintBasis({...empty,headline:'布局尚未保存，请先保存再查看依据。'});return;
    }
    if(this.basis&&this.basisKeyRead!==this.basisKey())this.resetBasis();
    if(this.basis){const expiry=typeof this.basis.expiresAt==='number'?this.basis.expiresAt:Date.parse(this.basis.expiresAt);if(expiry<=Date.now())this.resetBasis();}
    const value=this.basis,textItems=items=>items.filter(text=>typeof text==='string'&&text.trim()).map(text=>text.slice(0,240));
    this.paintBasis({
      snapshot:value&&this.basisHistorical?'上次读取的依据 · '+new Date(value.generatedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})+' · 当前状态待重新核对':'',
      headline:this.basisLoading?'正在整理当前空间的依据…':this.basisError?'暂时无法读取理解依据，请重试。':value?.summary?.headline?.slice(0,160)||'点击重新读取，查看当前依据。',
      lines:[...textItems(Array.isArray(value?.summary?.lines)?value.summary.lines.slice(0,4):[]),...localKnowledgeLines(value?.localKnowledge,{scope:value?.scope})],
      gaps:textItems(Array.isArray(value?.readiness?.gaps)?value.readiness.gaps.slice(0,8).map(gap=>gap.label):[]),
      retryHidden:this.basisLoading||Boolean(value&&!this.basisHistorical),retryDisabled:this.basisLoading,
    });
  }

  activityTarget(event){
    const now=Date.now();
    if(!this.active||this.app.edit||this.app.dirty||document.hidden||this.failed||this.stale||
       !Number.isFinite(this.checkedAt)||this.checkedAt>now||now-this.checkedAt>60000||this.state?.connection?.state==='offline')return null;
    const room=this.app.layout.rooms.find(room=>room.id===event.roomId),saved=this.app.saved?.rooms?.find(room=>room.id===event.roomId);
    const observed=this.state?.rooms?.find(room=>room.id===event.roomId);
    if(!room||!saved||!observed||saved.spaceId!==room.spaceId||observed.spaceId!==room.spaceId)return null;
    if(event.entityId){
      const placed=this.app.visibleDevices?.().some(device=>device.entityId===event.entityId&&device.roomId===room.id);
      return placed&&this.app.scene?.focusDevice?{type:'device',id:event.entityId}:null;
    }
    return this.app.scene?.focusRoom?{type:'room',id:room.id}:null;
  }
  focusActivity(event){
    const selection=this.activityTarget(event);if(!selection)return false;
    if(this.app.select(selection)===false)return false;
    if(this.details)this.details.open=false;
    return selection.type==='device'?this.app.locateDevice(selection.id):this.app.scene.focusRoom(selection.id,{select:false})!==false;
  }
  render(){
    this.assistant?.sync(roomBasisSignature(this.state,this.roomId));
    this.renderBasis();this.renderPlan();
    const now=Date.now(),readStale=this.failed||!Number.isFinite(this.checkedAt)||this.checkedAt>now||now-this.checkedAt>=60000;
    const stale=readStale||!this.active||document.hidden;
    this.app.updateHouseholdContext?.(this.state,{stale});
    this.host.hidden=!this.active||this.app.edit;
    if(this.host.hidden)return;
    let room=this.state?.rooms?.find(r=>r.id===this.roomId);
    const draft=this.app.layout.rooms.find(r=>r.id===this.roomId);
    if(!draft||room?.spaceId!==draft.spaceId||this.app.saved&&this.app.saved.rooms?.find(r=>r.id===this.roomId)?.spaceId!==draft.spaceId)room=null;
    if(room&&this.app.roomObservedRooms)room=this.app.roomObservedRooms.find(r=>r.id===this.roomId&&r.spaceId===draft.spaceId)||null;
    this.stale=readStale;
    const summary=roomContextSummary(room,{stale:this.stale,now});
    let homePeople='';
    if(!this.roomId){
      const people=!this.stale?(this.state?.people||[]).filter(p=>p.source==='ha-person'&&contextFactFresh(p,now)&&p.presence!=='unknown'):[];
      summary.devices='';
      const occupancy=homeOccupancyLabel(this.app.layout,this.app.saved,this.state,{stale,now});
      summary.occupancy=this.app.roomOverviewLabel||occupancy||'空间状态待确认';
      homePeople=people.length?people.map(p=>p.name+' · '+(p.presence==='home'?'在家':'离家')).join('；')+'（HA报告）':'';
      summary.people='';summary.activity='';
    }
    this.q('[data-hc-home-people]').textContent=homePeople;
    this.q('[data-hc-home-people]').hidden=!homePeople;
    for(const key of ['occupancy','devices','people','activity'])this.q('[data-hc-'+key+']').textContent=summary[key];
    this.q('[data-hc-devices]').hidden=!summary.devices;
    if(!this.state&&!this.failed)this.q('[data-hc-occupancy]').textContent='正在读取空间状态…';
    if(this.failed)this.q('[data-hc-occupancy]').textContent='连接中断 · 状态待确认';
    this.q('[data-hc-retry]').hidden=!this.failed;
    this.renderChromeSummary();
    const scope=this.roomId?room:this.state;
    const changes=scope?.activityChanges??scope?.recentChanges??[];
    this.q('[data-hc-events-section]').hidden=!changes.length;
    const hasAlerts=changes.some(event=>event.category==='alert'),showAll=this.allEvents||!hasAlerts;
    const events=changes.filter(event=>showAll||!event.category||event.category==='alert').slice(0,5),list=this.q('[data-hc-events]');list.replaceChildren();
    this.q('[data-hc-events-heading]').textContent=showAll?'最近变化':'需要关注';
    this.q('[data-hc-all-events]').hidden=!hasAlerts;
    this.q('[data-hc-all-events]').textContent=this.allEvents?'只看重要变化':'全部变化';
    this.q('[data-hc-all-events]').ariaPressed=String(Boolean(showAll));
    this.q('[data-hc-count]').textContent=events.length?'· '+events.length+' 条':'';
    for(const event of events){
      const canLocate=Boolean(this.activityTarget(event));
      const li=document.createElement('li'),label=document.createElement(canLocate?'button':'span'),time=document.createElement('time');
      label.textContent=(!this.roomId&&event.roomId?((this.state?.rooms?.find(r=>r.id===event.roomId)?.name||'空间')+' · '):'')+event.label;
      if(canLocate){label.type='button';label.className='hc-event-locate';label.title='在户型中定位';label.onclick=()=>this.focusActivity(event);}
      time.dateTime=new Date(event.occurredAt).toISOString();time.textContent=new Date(event.occurredAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});li.append(label,time);list.append(li);
    }
  }
}

// Camera positives refine presentation only. They never synthesize absence or execute actions.
export function cameraPresenceRooms(rooms,layout,snapshot,{trusted=false,now=Date.now()}={}){
 if(!trusted||snapshot?.enabled!==true)return rooms;
 const evidence=new Map();
 for(const camera of snapshot.cameras||[]){
  if(camera.status!=='ready'||camera.sourceRevision!==snapshot.sourceRevision||!Number.isFinite(camera.frameAt)||now-camera.frameAt<0||now-camera.frameAt>=3000)continue;
  const tracks=(snapshot.tracks||[]).filter(t=>t.cameraId===camera.id&&t.expiresAt>now&&now-t.frameAt>=0&&now-t.frameAt<3000),targets=camera.roomIds?.length===1?[{roomId:camera.roomIds[0],person:camera.counts?.person,cat:camera.counts?.cat,dog:camera.counts?.dog}]:tracks.filter(t=>Number.isFinite(t.position?.x)&&Number.isFinite(t.position?.z)&&camera.roomIds?.includes(t.roomId)).map(t=>({roomId:t.roomId,[t.kind]:1}));
  for(const target of targets){if(!layout.rooms.some(r=>r.id===target.roomId))continue;const kind=target.person>0?'person':target.cat>0?'cat':target.dog>0?'dog':null;if(!kind)continue;const old=evidence.get(target.roomId);if(!old||kind==='person')evidence.set(target.roomId,{kind,frameAt:camera.frameAt});}
 }
 return rooms.map(room=>{const row=evidence.get(room.id);if(!row||room.occupancy?.reason==='conflict'||room.occupancy?.phase==='conflict'||room.occupancy?.decision?.status==='conflict')return room;return {...room,occupancy:{...room.occupancy,value:'occupied',phase:'presence',peopleConfirmed:row.kind==='person',targetKind:row.kind,freshness:'fresh',observedAt:row.frameAt,expiresAt:row.frameAt+3000,confidence:Math.max(.5,...(snapshot.observations||[]).filter(t=>t.kind===row.kind&&Number.isFinite(t.confidence)&&t.confidence<=1).map(t=>t.confidence)),reason:'camera-observed'}};});
}
