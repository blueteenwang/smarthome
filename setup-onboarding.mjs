// First-use page only; account and connection data retain their existing owners.
const HA_ERRORS={HA_INVALID_INPUT:'请检查 HA 地址与令牌后重试。',HA_INVALID_TOKEN:'访问令牌格式无效，请重新粘贴完整令牌。',HA_MISSING_URL:'请填写 Home Assistant 地址。',HA_MISSING_TOKEN:'请填写 Home Assistant 长期访问令牌。',HA_INVALID_URL:'请填写完整的 http:// 或 https:// 地址。',HA_DNS_FAILED:'服务器无法解析 HA 地址，请检查主机名。',HA_CONNECTION_REFUSED:'HA 拒绝连接，请检查服务是否启动以及端口。',HA_NETWORK_UNREACHABLE:'HomeSense 无法访问 HA 所在网络，请检查部署机器的网络。',HA_NETWORK_ACCESS_DENIED:'访问 HA 被系统拒绝，请检查网络权限或防火墙。',HA_TIMEOUT:'连接 HA 超时，请检查地址和网络后重试。',HA_TLS_ERROR:'HA 证书验证失败，请检查 HTTPS 证书。',HA_AUTH_FAILED:'HA 令牌验证未通过，请检查令牌和权限。',HA_HTTP_ERROR:'HA 返回异常响应，请检查服务地址。',HA_INVALID_RESPONSE:'地址返回的不是有效 HA 设备列表，请核对服务地址。',HA_NETWORK_ERROR:'无法连接 HA，请检查网络后重试。',HA_REDIRECT_REJECTED:'HA 地址发生跳转，请填写最终地址后重试。'};
const normalizedUrl=value=>String(value||'').trim().replace(/\/$/,'');
export function connectionTestMessage(result){return HA_ERRORS[result?.code]||([401,403].includes(result?.status)?HA_ERRORS.HA_AUTH_FAILED:'连接测试未通过，请核对 HA 地址、令牌与网络。');}
export async function requestSetupJson(path,{method='GET',body,signal}={},fetchRequest=globalThis.fetch){
 const controller=new AbortController();let expired=false;
 const abort=()=>controller.abort();if(signal?.aborted)controller.abort();else signal?.addEventListener?.('abort',abort,{once:true});
 const timer=setTimeout(()=>{expired=true;controller.abort();},15000);let response;
 try{
  try{response=await fetchRequest(path,{method,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:controller.signal});}
  catch(error){if(error?.name==='AbortError'&&!expired)throw error;throw Object.assign(Error(expired?'请求超时，请重新检查连接。':'请求没有完成，请检查服务连接后重试。'),{network:true});}
  let data;try{data=await response.json();}catch{throw Object.assign(Error('服务返回了无效响应，请重新检查。'),{status:response.status});}
  if(!response.ok)throw Object.assign(Error(response.status===401?'登录已失效，请重新登录后继续。':response.status===403?'当前请求未获授权，请核对初始化码或管理员权限。':response.status===409?'初始化状态已变化，请重新检查后继续。':response.status===429?'尝试过于频繁，请稍后重试。':response.status===400?'提交内容无效，请检查填写内容。':'服务暂时无法完成请求，请稍后重试。'),{status:response.status});
  return data;
 }finally{clearTimeout(timer);signal?.removeEventListener?.('abort',abort);}
}

export function createSetupController({request=requestSetupJson,onState=()=>{},track=()=>{},now=()=>Date.now(),analytics=()=>globalThis.HomeSenseAnalytics}={}){
 let state={step:'loading',pending:false,error:'',notice:'',requiresSetupToken:false,haUrl:'',hasToken:false,entityCount:null,connectionRefreshFailed:false},revision=0,controller=null,activeTask=null;
 const metric=(name,params)=>{try{track(name,params);}catch{}};
 const analyticsCall=(method,...args)=>{try{return analytics()?.[method]?.(...args);}catch{}};
 const beginTask=(operation,task)=>{const handle=analyticsCall('begin',task,{step:task==='connection'?'test':'save',wait_ms:10000});activeTask={operation,task,handle,started:now(),settled:false};if(!handle)metric('task_start',{task});};
 const finishTask=(operation,outcome)=>{const task=activeTask;if(!task||task.operation!==operation||task.settled)return;task.settled=true;if(outcome==='success'&&validationState?.task===task.task){analyticsCall('recover',validationState.handle,{recovery_method:'correct_input',outcome:'resolved'});validationState=null;}const result={outcome,duration_ms:Math.max(0,Math.min(300000,Math.round(now()-task.started)))};if(task.handle){if(['failure','uncertain'].includes(outcome))analyticsCall('error',task.handle,{error_code:'UNKNOWN',severity:'recoverable'});analyticsCall('finish',task.handle,result);}else metric('task_result',{task:task.task,...result});};
 const interruptTask=()=>{if(activeTask&&!activeTask.settled)finishTask(activeTask.operation,'uncertain');};
 let validationState=null;
 const invalid=(task,message)=>{const at=now(),count=validationState?.task===task&&at-validationState.at<300000?validationState.count+1:1;const handle=validationState?.task===task?validationState.handle:analyticsCall('diagnose',task,{step:'validate',error_code:'VALIDATION_FAILED',severity:'recoverable'});validationState={task,at,count,handle};if(count>=3)analyticsCall('friction',handle,{signal_type:'repeated_validation'});emit({error:message});return false;};
 const emit=patch=>{state={...state,...patch};onState({...state});};
 const valid=operation=>operation===revision&&!controller?.signal.aborted;
 async function readConnection(operation){
  const config=await request('/api/settings');if(!valid(operation))return false;
  const ha=config?.homeAssistant;if(!ha||typeof ha.url!=='string'||typeof ha.hasToken!=='boolean')throw Error('家庭连接信息尚未准备好，请重新检查。');
  emit({step:'connect',pending:false,haUrl:ha.url,hasToken:ha.hasToken,notice:ha.url&&ha.hasToken?'已有连接信息，点击测试并连接即可核对。':''});return true;
 }
 async function initialize(){
  interruptTask();controller?.abort();controller=null;const operation=++revision;emit({step:'loading',pending:false,error:'',notice:''});
  try{
   const setup=await request('/api/auth/setup-status');if(operation!==revision)return false;
   if(typeof setup?.needsSetup!=='boolean'||typeof setup.requiresSetupToken!=='boolean')throw Error('初始化状态无效，请重新检查。');
   if(setup.needsSetup){emit({step:'admin',requiresSetupToken:setup.requiresSetupToken});return true;}
   let actor;try{actor=await request('/api/auth/me');}catch(error){if(operation!==revision)return false;if(error.status===401){emit({step:'signin'});return false;}throw error;}
   if(operation!==revision)return false;
   if(actor?.role!=='admin'){emit({step:'forbidden'});return false;}
   return await readConnection(operation);
  }catch(error){if(operation===revision)emit({step:'error',pending:false,error:error.message||'暂时无法读取初始化状态。'});return false;}
 }
 async function createAdmin({username,password,confirmation,setupToken=''}){
  if(state.step!=='admin'||state.pending)return false;
  if(!/^[A-Za-z0-9_-]{3,40}$/.test(username||'')){return invalid('account_setup','账号需为 3–40 位字母、数字、下划线或短横线。');}
  if(typeof password!=='string'||password.length<8||password.length>256){return invalid('account_setup','密码需为 8–256 位。');}
  if(password!==confirmation){return invalid('account_setup','两次输入的密码不一致，请重新核对。');}
  if(state.requiresSetupToken&&!setupToken.trim()){return invalid('account_setup','请填写启动包提供的一次性初始化码。');}
  const operation=++revision;beginTask(operation,'account_setup');emit({pending:true,error:'',notice:'正在创建管理员…',phase:'creating'});
  try{
   const result=await request('/api/auth/setup',{method:'POST',body:{username,password,...(setupToken.trim()?{setupToken:setupToken.trim()}:{})}});
   if(operation!==revision)return false;if(result?.ok!==true)throw Error('管理员创建结果尚未确认，请重新检查。');
   finishTask(operation,'success');emit({step:'connect',pending:false,phase:'',notice:'管理员已创建并登录。接下来连接 Home Assistant。'});
   // Account creation is already committed: keep the resumable connection step on read failure.
   try{await readConnection(operation);}catch(error){if(operation===revision)emit({step:error.status===401?'signin':'connect',pending:false,error:error.message||'连接信息读取失败，可刷新后继续。',notice:'管理员已创建，不需要再次创建账号。'});}
   return true;
  }catch(error){finishTask(operation,Number.isInteger(error.status)&&error.status>=400&&error.status<500&&error.status!==409&&error.status!==408?'failure':'uncertain');if(operation===revision)emit({step:error.status===409?'signin':'admin',pending:false,error:error.message||'创建未完成，请重新检查。',notice:error.status===409?'管理员已创建，请登录后继续初始化。':''});return false;}
 }
 async function connectHa({url,token=''}){
  if(state.step!=='connect'||state.pending)return false;
  url=normalizedUrl(url);token=String(token).trim();
  try{const parsed=new URL(url);if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash)throw Error();}catch{return invalid('connection','请填写不含账号、密码、查询参数的完整 http:// 或 https:// HA 地址。');}
  if(!token&&!state.hasToken){return invalid('connection','请填写 HA 长期访问令牌。');}
  if(token.includes('*')){return invalid('connection','请粘贴完整的 HA 令牌，不要填写掩码。');}
  controller=new AbortController();const operation=++revision;beginTask(operation,'connection');emit({pending:true,error:'',notice:'正在测试 HA 连接…',phase:'testing'});
  const payload={url,...(token?{token}:{})};let saved=false;
  try{
   const result=await request('/api/settings/test/ha',{method:'POST',body:payload,signal:controller.signal});
   if(!valid(operation))return false;if(result?.ok!==true)throw Error(connectionTestMessage(result));
   emit({phase:'saving',notice:'连接测试通过，正在保存…'});
   const save=await request('/api/settings',{method:'PUT',body:{homeAssistant:payload}});
   if(!valid(operation))return false;if(save?.saved!==true||save.ok!==true)throw Error('保存结果尚未确认，请重新检查连接。');saved=true;
   const config=await request('/api/settings');if(!valid(operation))return false;
   if(normalizedUrl(config?.homeAssistant?.url)!==url||config?.homeAssistant?.hasToken!==true)throw Error('已提交连接设置，但读取结果尚未确认，请重新检查。');
   finishTask(operation,save.connectionRefreshFailed===true?'uncertain':'success');emit({step:'done',pending:false,phase:'',notice:'',haUrl:url,hasToken:true,entityCount:Number.isInteger(result.entityCount)&&result.entityCount>=0?result.entityCount:null,connectionRefreshFailed:save.connectionRefreshFailed===true});return true;
  }catch(error){finishTask(operation,error?.name==='AbortError'?'cancelled':saved||state.phase==='saving'?'uncertain':'failure');if(operation===revision)emit({step:error.status===401?'signin':error.status===403?'forbidden':'connect',pending:false,phase:'',error:error?.name==='AbortError'?'测试已取消，未保存连接。':saved?'连接设置已保存，但状态读取尚未确认。请重新检查，或登录首页查看。':state.phase==='saving'?'保存结果尚未确认，请重新检查后继续，不要反复提交。':error.message||'连接未完成，请重试。',notice:''});return false;}
  finally{if(operation===revision)controller=null;}
 }
 function cancelTest(){if(state.pending&&state.phase==='testing'){finishTask(revision,'cancelled');revision++;controller?.abort();controller=null;emit({pending:false,phase:'',notice:'测试已取消，未保存连接。',error:''});return true;}return false;}
 function dispose(){interruptTask();revision++;controller?.abort();controller=null;}
 return {initialize,createAdmin,connectHa,cancelTest,dispose,getState:()=>({...state})};
}
// Before the administrator exists, only this bounded, fixed-vocabulary queue is used.
// The production module must not initialize against an unauthenticated endpoint.
export function createSetupTelemetry({load=()=>import('/product-analytics.mjs'),limit=12}={}){
 let queue=[],client=null,loading=null,closed=false;
 const clean=(name,input)=>{
  if(!['task_start','task_result'].includes(name)||!['account_setup','connection'].includes(input?.task))return null;
  const params={task:input.task};
  if(name==='task_result'){
   if(!['success','failure','uncertain','cancelled'].includes(input.outcome))return null;params.outcome=input.outcome;
   if(typeof input.duration_ms==='number'&&Number.isFinite(input.duration_ms)&&input.duration_ms>=0)params.duration_ms=Math.min(300000,Math.round(input.duration_ms));
  }
  return params;
 };
 const send=(name,params)=>{try{return client?.trackProductEvent?.(name,params)===true;}catch{return false;}};
 function track(name,input){if(closed)return false;const params=clean(name,input);if(!params)return false;if(client)return send(name,params);if(queue.length<Math.max(1,Math.min(20,limit)))queue.push([name,params]);return true;}
 function enableAfterLogin(){
  if(closed||client||loading)return loading||Promise.resolve(false);
  loading=Promise.resolve().then(load).then(async module=>{
   if(closed)return false;client=module;try{await module.initializeProductAnalytics?.();}catch{}
   if(closed)return false;const pending=queue;queue=[];for(const [name,params] of pending)send(name,params);return true;
  }).catch(()=>{queue=[];return false;});return loading;
 }
 function dispose(){closed=true;queue=[];client=null;}
 return {track,enableAfterLogin,dispose};
}
export function mountSetupPage(doc=globalThis.document){
 const root=doc?.querySelector?.('[data-setup-root]');if(!root)return null;
 const id=value=>doc.getElementById(value);let lastStep='',lastUrl='',lastError='';
 const telemetry=createSetupTelemetry();
 // Bootstrap is public and fixed-vocabulary; no installation identity before login.
 void telemetry.enableAfterLogin();
 const controller=createSetupController({track:telemetry.track,onState:state=>{
  if(['connect','done'].includes(state.step))void telemetry.enableAfterLogin();
  root.setAttribute('aria-busy',String(state.pending||state.step==='loading'));
  root.querySelectorAll('[data-setup-view]').forEach(view=>view.hidden=view.dataset.setupView!==state.step);
  root.querySelectorAll('[data-setup-step]').forEach(item=>{if(item.dataset.setupStep===state.step)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');});
  const code=id('setupCode');id('setupCodeField').hidden=!state.requiresSetupToken;code.required=state.requiresSetupToken;
  for(const form of [id('setupAdminForm'),id('setupHaForm')]){form.querySelectorAll('input,button[type="submit"]').forEach(el=>el.disabled=state.pending);const button=form.querySelector('button[type="submit"]');button.textContent=state.pending?(state.phase==='testing'?'正在测试…':state.phase==='saving'?'正在保存…':'正在处理…'):button.dataset.submitLabel;}
  id('setupCancelTest').hidden=!(state.pending&&state.phase==='testing');
  const url=id('setupHaUrl');if(!url.value||url.value===lastUrl)url.value=state.haUrl;lastUrl=state.haUrl;
  id('setupHaToken').required=!state.hasToken;id('setupHaToken').placeholder=state.hasToken?'已保存，留空保留原令牌':'粘贴 HA 长期访问令牌';id('setupExistingHa').hidden=!(state.haUrl&&state.hasToken);
  const error=id('setupError');error.hidden=!state.error;error.textContent=state.error;const notice=id('setupNotice');notice.hidden=!state.notice;notice.textContent=state.notice;
  if(state.step==='done')id('setupCompleteMessage').textContent=state.connectionRefreshFailed?'连接测试通过，设置已保存；设备实时同步尚待恢复，可进入首页检查。':`连接测试通过，设置已保存${state.entityCount===null?'。':'，HA 报告了 '+state.entityCount+' 个实体。'}`;
  if(state.error&&state.error!==lastError)error.focus();else if(state.step!==lastStep)root.querySelector(`[data-setup-view="${state.step}"] h2`)?.focus();lastError=state.error;lastStep=state.step;
 }});
 id('setupAdminForm').onsubmit=async event=>{event.preventDefault();const ok=await controller.createAdmin({username:id('setupUsername').value.trim(),password:id('setupPassword').value,confirmation:id('setupPasswordConfirm').value,setupToken:id('setupCode').value});if(ok){id('setupPassword').value='';id('setupPasswordConfirm').value='';id('setupCode').value='';}};
 id('setupHaForm').onsubmit=async event=>{event.preventDefault();if(await controller.connectHa({url:id('setupHaUrl').value,token:id('setupHaToken').value}))id('setupHaToken').value='';};
 id('setupRetry').onclick=()=>controller.initialize();id('setupCancelTest').onclick=()=>controller.cancelTest();globalThis.addEventListener?.('pagehide',()=>{controller.dispose();telemetry.dispose();},{once:true});void controller.initialize();return controller;
}
if(typeof document!=='undefined')mountSetupPage();
