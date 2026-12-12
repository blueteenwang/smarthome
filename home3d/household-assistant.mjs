import {HouseholdMemoryView} from './household-memory.mjs';
const clean=value=>typeof value==='string'?value.slice(0,1200):'';
const words=value=>clean(typeof value==='string'?value:value?.summary||value?.label||value?.reason||value?.title);
const timed=row=>(Number.isFinite(row?.occurredAt)?new Date(row.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' · ':'')+words(row);
export function householdAnswerLines(value) {
  if(value?.schemaVersion!==1||value.executable!==false)return ['资料暂不可用，请重新查询。'];
  return [clean(value.answer),...(value.interpretation?.assumptions||[]).map(words),
    ...(value.observations||[]).slice(0,12).map(row=>'观察：'+timed(row)),
    ...(value.inferences||[]).slice(0,8).map(row=>'推断：'+timed(row)),
    ...(value.gaps||[]).slice(0,8).map(row=>'证据边界：'+words(row))].filter(Boolean);
}
export function householdGoalLines(value) {
  if(value?.schemaVersion!==1||value.kind!=='goal-plan'||value.executable!==false)return ['计划暂不可用，请重新生成。'];
  const status={ready:'待核对',blocked:'受阻',satisfied:'已满足'};
  return ['目标：'+words(value.goal?.label),...(value.steps||[]).slice(0,24).map((step,index)=>
    `${index+1}. ${words(step.title)}（${status[step.status]||'待确认'}）`+(step.authorization?.reason?'；'+words(step.authorization.reason):'')),
    ...(value.blockers||[]).slice(0,8).map(row=>'待补充：'+words(row)),
    ...(value.stopConditions||[]).slice(0,8).map(row=>'停止条件：'+words(row)),
    ...(value.memoryBasis?.summary?['规划记忆：'+words(value.memoryBasis.summary)]:[]),
    ...(value.memoryBasis?.observations||[]).slice(0,4).map(row=>'规划记忆依据：'+words(row?.summary||row)),
    ...(value.memoryBasis?.gaps||[]).slice(0,4).map(row=>'记忆边界：'+words(row?.label||row)),
    ...(value.memoryBasis?.usage?['记忆用途：'+words(value.memoryBasis.usage)]:[]),
    '设备回读通过后，实际照顾效果仍需环境观察或用户反馈。'].filter(Boolean);
}
// An ongoing query/planning workspace within the selected room, not a second settings entry.
export class HouseholdAssistantView {
  constructor(owner) {
    this.owner=owner;this.sequence=0;
    const doc=owner.host.ownerDocument||document;
    this.host=doc.createElement('section');this.host.className='hc-assistant';
    this.host.innerHTML='<h4>问家里 · 规划照顾</h4><form data-ha-form><label>问题或生活目标<input data-ha-input maxlength="500" placeholder="例如：今天谁来过这里，或我想在这里阅读" required></label><div class="hc-plan-actions"><button type="submit" data-ha-query>查询历史</button><button type="button" data-ha-plan>规划照顾</button><button type="button" data-ha-cancel hidden>取消</button></div></form><p data-ha-status role="status"></p><ol data-ha-lines></ol><button type="button" data-ha-handoff hidden>交给现有授权逐步核对</button><button type="button" data-ha-reconcile hidden>核对未完成目标</button><button type="button" data-ha-stop hidden>我已人工核对，结束此目标</button><a href="/#automations/history" data-ha-runs hidden>查看运行记录 →</a><a data-ha-manage href="/#automations" hidden>管理自动化许可 →</a><p class="muted">问题与计划在本地处理。推断身份不授予权限；缺少证据时保留未知。</p>';
    owner.q('.hc-insights-body').append(this.host);this.q=s=>this.host.querySelector(s);
    this.q('[data-ha-form]').onsubmit=event=>{event.preventDefault();this.submit('history');};
    this.q('[data-ha-plan]').onclick=()=>this.submit('goal');
    this.q('[data-ha-cancel]').onclick=()=>this.reset('已取消等待。已提交的执行结果请到运行记录核对。');
    this.q('[data-ha-handoff]').onclick=()=>this.handoff();
    this.q('[data-ha-reconcile]').onclick=()=>this.reconcile(false);
    this.q('[data-ha-stop]').onclick=()=>this.reconcile(true);
    this.memory=new HouseholdMemoryView(this);
    this.render();
  }
  key(){return this.owner.careKey();}
  allowed(){return this.owner.basisAllowed()&&!this.owner.failed;}
  reset(message='') {
    this.memory?.reset();
    this.sequence++;this.controller?.abort();this.controller=null;
    clearTimeout(this.expiryTimer);this.expiryTimer=null;
    this.loading=false;this.plan=null;this.recoveryTask=null;this.recoveryNeedsAck=false;this.lines=[];this.message=message;this.render();
  }
  sync(signature){
    this.memory?.sync(signature);
    if(this.readKey&&this.readKey!==this.key())this.reset('空间或账号已变化，请重新查询。');
    else if(this.plan&&this.basisSignature&&signature&&this.basisSignature!==signature)this.reset('当前情境已变化，请重新规划。');
    this.basisSignature=signature;this.render();
  }
  render(){
    if(!this.q)return;
    const allowed=this.allowed();
    for(const field of ['query','plan'])this.q('[data-ha-'+field+']').disabled=this.loading||!allowed;
    this.q('[data-ha-cancel]').hidden=!this.loading;
    this.q('[data-ha-status]').textContent=this.loading?'正在本地核对资料…':this.message||(!allowed?'请选择已保存且已关联的空间，再查询或规划。':'');
    const list=this.q('[data-ha-lines]');list.replaceChildren();
    for(const line of this.lines||[]){const item=this.host.ownerDocument.createElement('li');item.textContent=line;list.append(item);}
    const eligible=this.plan?.handoff?.status==='eligible'&&this.plan?.handoff?.receiptId&&this.plan.expiresAt>Date.now()&&this.readKey===this.key();
    this.q('[data-ha-handoff]').hidden=!eligible;this.q('[data-ha-handoff]').disabled=this.loading||!allowed;
    this.q('[data-ha-manage]').hidden=!this.plan;
    this.q('[data-ha-reconcile]').hidden=!this.recoveryTask;this.q('[data-ha-reconcile]').disabled=this.loading||!allowed;
    this.q('[data-ha-stop]').hidden=!this.recoveryTask||!this.recoveryNeedsAck;this.q('[data-ha-stop]').disabled=this.loading||!allowed;
    this.q('[data-ha-runs]').hidden=!this.recoveryTask&&!this.submitted;
  }
  async submit(kind) {
    const input=clean(this.q('[data-ha-input]').value).trim();
    if(!input||this.loading||!this.allowed())return;
    this.reset();const sequence=this.sequence,key=this.key(),scope=this.owner.basisScope(),signature=this.basisSignature;
    this.readKey=key;this.loading=true;this.controller=new AbortController();this.render();
    try {
      const result=await this.owner.app.api(kind==='history'?'/api/home3d/history-query':'/api/home3d/goals',{
        method:'POST',signal:this.controller.signal,body:JSON.stringify({roomId:scope.roomId,...(kind==='history'?{question:input}:{goal:input,requestId:requestKey()})})});
      if(sequence!==this.sequence||key!==this.key()||!this.allowed())return;
      if(kind==='goal'&&signature!==this.basisSignature){this.message='情境已变化，请重新规划。';return;}
      this.lines=kind==='history'?householdAnswerLines(result):householdGoalLines(result);
      this.plan=kind==='goal'&&result?.kind==='goal-plan'?result:null;
      this.recoveryTask=this.plan?.unresolvedTaskIds?.[0]||null;
      this.message=kind==='history'?'已查询本地记录。':'已生成计划；尚未提交设备执行。';
      if(this.plan){const expiry=Math.min(this.plan.expiresAt||0,this.plan.handoff?.expiresAt||Infinity);if(expiry>Date.now())this.expiryTimer=setTimeout(()=>this.reset('计划已过期，请按新情境重新规划。'),Math.min(2147483647,expiry-Date.now()+10));}
    } catch(error){if(sequence===this.sequence&&error.name!=='AbortError')this.message=clean(error.message)||'读取失败，输入已保留，可以重试。';}
    finally{if(sequence===this.sequence){this.loading=false;this.controller=null;this.render();}}
  }
  async reconcile(acknowledge=false){
    if(this.loading||!this.recoveryTask||!this.allowed())return;
    const taskId=this.recoveryTask,key=this.key(),sequence=this.sequence;
    if(acknowledge){
      this.loading=true;this.render();
      let confirmed=false;
      try{confirmed=await globalThis.HomeUI.confirm({title:'结束已核对的目标？',message:'请先人工核对设备和运行记录。结束只关闭这次目标，保留不确定设备锁和审计，不会补发或重试动作。',action:'我已核对，结束目标',cancel:'继续核对'});}catch{}
      if(sequence!==this.sequence)return;
      this.loading=false;
      if(!confirmed||key!==this.key()||!this.allowed()){this.render();return;}
    }
    this.loading=true;this.controller=new AbortController();this.render();
    try{
      const result=await this.owner.app.api('/api/home3d/goals/reconcile',{method:'POST',signal:this.controller.signal,body:JSON.stringify({roomId:this.owner.basisScope().roomId,taskId,acknowledge,requestId:requestKey()})});
      if(sequence!==this.sequence||key!==this.key())return;
      this.message=words(result.reason);this.recoveryNeedsAck=result.status==='waiting';
      if(!this.recoveryNeedsAck)this.recoveryTask=null;
    }catch(error){if(sequence===this.sequence)this.message=clean(error.message)||'核对失败，请查看运行记录后重试。';}
    finally{if(sequence===this.sequence){this.loading=false;this.controller=null;this.render();}}
  }
  async handoff(){
    const plan=this.plan,key=this.key(),sequence=this.sequence;
    if(this.loading||!this.allowed()||plan?.handoff?.status!=='eligible'||key!==this.readKey)return;
    this.loading=true;this.render();
    let consent=false;
    try{consent=await globalThis.HomeUI.confirm({title:'核对并执行已授权计划？',message:'将依次核对现有自动化条件与许可，每步需设备回读才能继续。条件变化、暂停或结果不确定时停止，不自动重试。',action:'核对并提交',cancel:'保留计划'});}catch{}
    if(sequence!==this.sequence)return;
    if(!consent||key!==this.key()||!this.allowed()){this.loading=false;this.render();return;}
    clearTimeout(this.expiryTimer);this.expiryTimer=null;
    this.submitted=true;this.plan=null;this.controller=new AbortController();this.message='已提交核对，等待实际运行结果。';this.render();
    try{
      const result=await this.owner.app.api('/api/home3d/goals/handoff',{method:'POST',signal:this.controller.signal,body:JSON.stringify({receiptId:plan.handoff.receiptId,requestId:requestKey()})});
      if(sequence!==this.sequence||key!==this.key())return;
      if(result.taskId&&result.status==='uncertain')this.recoveryTask=result.taskId;
      this.message=result.verified===true?'设备步骤已回读验证；实际目标效果仍待观察。':'结果待核对：'+(words(result.reason)||'请查看已有运行，不要重复提交。');
    }catch(error){if(sequence===this.sequence)this.message='提交结果不确定，请先查看运行记录，勿重复提交。';}
    finally{if(sequence===this.sequence){this.loading=false;this.controller=null;this.render();}}
  }
}
function requestKey(){return globalThis.crypto?.randomUUID?.()||'goal-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);}
