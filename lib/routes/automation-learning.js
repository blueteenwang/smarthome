function createAutomationLearningRoutes({service,accounts,authorizeAdmin,refresh=()=>{},knowledge,background=service.background}) {
 const send=(res,status,data)=>{if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(data));};
 return [{name:'automation learning suggestions',matches:(req,path)=>path==='/api/automation-learning',async handle(req,res){
  try {
   const principal=req.account;
   const assertCurrent=()=>{const current=authorizeAdmin?authorizeAdmin(req,principal):accounts.session(req);if(!current||current.role!=='admin'||current.id!==principal?.id||current.memberId!==principal?.memberId)throw Object.assign(Error('账号权限已变化，请重新登录'),{statusCode:403});};
   if(principal?.role!=='admin'||!principal.id||!principal.memberId)return send(res,403,{error:'仅管理员成员可管理学习建议'});
   assertCurrent();
   if(req.method==='GET'){
    const backgroundState=background?background.status(principal):null;assertCurrent();
    try{
     const rows=knowledge?await knowledge.getKnowledge({user:principal,includeHistory:true,assertCurrent}):[];assertCurrent();
     const candidates=await service.list(principal);assertCurrent();
     const model=service.status?await service.status(principal):undefined;assertCurrent();
     return send(res,200,{candidates,knowledge:rows,...(background?{background:backgroundState}:{}),...(model?{model}:{}),deviceAction:false});
    }catch(error){
     assertCurrent();
     if(!background||(error.statusCode||error.status)!==409)throw error;
     return send(res,200,{candidates:[],knowledge:[],background:backgroundState,model:{available:false,code:'source_unavailable'},message:'家庭来源暂不可用，建议尚未读取；仍可暂停后台学习',deviceAction:false});
    }
   }
   if(req.method!=='POST')return send(res,405,{error:'请求方式不支持'});
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>64*1024)return send(res,413,{error:'提交内容过大'});chunks.push(chunk);}
   assertCurrent();const input=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');let result;
   if(!input||typeof input!=='object'||Array.isArray(input))return send(res,400,{error:'提交格式无效'});
   if(input.action==='background-config'){
    if(!background)return send(res,503,{error:'后台学习暂不可用，请稍后重新读取'});
    const allowed=new Set(['action','enabled','expectedRevision','consent','limits']);
    const limitKeys=new Set(['minIntervalMs','maxAttemptsPerDay','maxTokensPerDay','maxCostPerDay']);
    if(Object.keys(input).some(key=>!allowed.has(key))||typeof input.enabled!=='boolean'||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||input.consent!==undefined&&typeof input.consent!=='boolean'||input.enabled&&input.consent!==true||input.limits!==undefined&&(!input.limits||typeof input.limits!=='object'||Array.isArray(input.limits)||Object.keys(input.limits).some(key=>!limitKeys.has(key)||!Number.isFinite(input.limits[key]))))return send(res,400,{error:'后台学习参数无效；请重新读取后设置'});
    assertCurrent();const configured=await background.configure(principal,input,assertCurrent);assertCurrent();result={background:configured.background||configured,deviceAction:false};
   }
   else if(input.action==='analyze'){
    const allowed=new Set(['action','provider','consent','requestId']);
    if(Object.keys(input).some(key=>!allowed.has(key))||input.provider!==undefined&&!['local','model'].includes(input.provider)||input.consent!==undefined&&typeof input.consent!=='boolean'||input.requestId!==undefined&&(typeof input.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)))return send(res,400,{error:'分析参数无效'});
    if(input.provider==='model'&&(input.consent!==true||!input.requestId))return send(res,400,{error:'请明确同意匿名摘要发送与可能的模型费用'});
    const controller=new AbortController();const abort=()=>controller.abort();req.once('aborted',abort);res.once?.('close',abort);
    try{const value=await service.analyze(principal,assertCurrent,{provider:input.provider||'local',consent:input.consent,requestId:input.requestId,signal:controller.signal});result={...(Array.isArray(value)?{candidates:value}:value),...(knowledge?{knowledge:await knowledge.getKnowledge({user:principal,includeHistory:true,assertCurrent})}:{}),deviceAction:false};}
    finally{req.removeListener('aborted',abort);res.removeListener?.('close',abort);}
   }
   else if(input.action==='knowledge-feedback'){
    if(!knowledge)return send(res,503,{error:'学习结论暂不可用'});
    const allowed=new Set(['action','id','expectedRevision','verdict','requestId']);
    if(Object.keys(input).some(key=>!allowed.has(key))||typeof input.id!=='string'||input.id.length>200||!Number.isSafeInteger(input.expectedRevision)||!['confirmed','retracted'].includes(input.verdict)||typeof input.requestId!=='string'||!/^[0-9a-f-]{36}$/i.test(input.requestId))return send(res,400,{error:'结论反馈参数无效'});
    result=await knowledge.correct({user:principal,id:input.id,expectedRevision:input.expectedRevision,verdict:input.verdict,requestId:input.requestId,assertCurrent});
   }
   else if(input.action==='review'){if(Object.keys(input).some(key=>!['action','candidateId','expectedRevision','draft','mode'].includes(key)))return send(res,400,{error:'审核参数无效'});result=service.review(principal,input,assertCurrent);}
   else if(['authorize','dismiss'].includes(input.action)){const allowed=input.action==='dismiss'?['action','candidateId','expectedRevision','requestId']:['action','candidateId','expectedRevision','requestId','draft','mode','reviewHash','authorization'];if(Object.keys(input).some(key=>!allowed.includes(key)))return send(res,400,{error:'提交参数无效'});result=await service.decide(principal,input,assertCurrent);refresh();}
   else return send(res,400,{error:'操作无效'});
   assertCurrent();return send(res,200,result);
  }catch(error){return send(res,error.statusCode||error.status||(error instanceof SyntaxError?400:503),{error:error.statusCode||error.status?error.message:error instanceof SyntaxError?'提交格式无效':'学习建议暂时不可用，请保留输入并重试'});}
 }}];
}
module.exports={createAutomationLearningRoutes};
