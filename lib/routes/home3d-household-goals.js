// This transport accepts goals or opaque receipts, never device action payloads.
async function handleHome3dHouseholdGoals({req,res,url,GoalPlanner,readEvidence,store,resolveSpace,assertAuthorized,body,send}) {
  const user=Object.freeze({id:req.account?.id,memberId:req.account?.memberId,role:req.account?.role});
  const check=()=>{
    assertAuthorized();
    if(user.role!=='admin'||!user.id||!user.memberId||req.account?.id!==user.id||req.account?.memberId!==user.memberId||req.account?.role!==user.role)throw Object.assign(Error('请使用当前管理员成员账号'),{status:403});
  };
  check();
  if(!GoalPlanner)return send(res,503,{error:'生活目标规划暂不可用'});
  if(req.method!=='POST')return send(res,405,{error:'请提交一个生活目标'});
  const query=url.searchParams||new URL(req.url,'http://localhost').searchParams;
  if([...query.keys()].length)return send(res,400,{error:'目标规划不接受查询参数'});
  const input=JSON.parse((await body(req,2048)).toString('utf8'));
  const pathname=(url.pathname||url.path||req.url).split('?')[0],handoff=pathname.endsWith('/handoff'),reconcile=pathname.endsWith('/reconcile');
  const allowed=handoff?['receiptId','requestId']:reconcile?['roomId','taskId','acknowledge','requestId']:['roomId','goal','requestId'];
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.includes(key))||typeof input.requestId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(input.requestId))return send(res,400,{error:'请核对生活目标请求'});
  function canonical(roomId) {
    const layout=store.get(),rooms=layout.rooms?.filter(r=>r.id===roomId)||[];
    if(rooms.length!==1||!rooms[0].spaceId||layout.rooms.filter(r=>r.spaceId===rooms[0].spaceId).length!==1)throw Object.assign(Error('请选择唯一关联的已保存空间'),{status:409});
    const space=resolveSpace(rooms[0].spaceId);
    if(!space||space.id!==rooms[0].spaceId||space.sourceArea?.available===false||typeof space.name!=='string'||!space.name)throw Object.assign(Error('空间关联已变化'),{status:409});
    return space.canonicalId||space.name;
  }
  const evidence=async roomId=>{check();const canonicalSpaceId=canonical(roomId),result=await readEvidence({roomId,user,assertAuthorized:check,heartbeat:true});check();if(canonical(roomId)!==canonicalSpaceId)throw Object.assign(Error('空间关联已变化'),{status:409});return {...result,canonicalSpaceId};};
  const controller=new AbortController(),abort=()=>controller.abort(),closed=()=>{if(!res.writableEnded)abort();};
  const boundary=()=>{check();if(controller.signal.aborted)throw Object.assign(Error('请求已断开，请核对运行记录'),{status:409});};
  req.on?.('aborted',abort);res.on?.('close',closed);
  try {
    boundary();
    if(handoff){const result=await GoalPlanner.handoff({...input,user,readEvidence:evidence,assertAuthorized:boundary});boundary();return send(res,200,result);}
    if(reconcile){
      if(typeof input.roomId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(input.roomId))return send(res,400,{error:'请选择需要核对的空间'});
      const result=await GoalPlanner.reconcile({...input,canonicalSpaceId:canonical(input.roomId),user,assertAuthorized:boundary});boundary();return send(res,200,result);
    }
    if(typeof input.roomId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(input.roomId)||typeof input.goal!=='string')return send(res,400,{error:'请选择空间并输入生活目标'});
    const initial=await evidence(input.roomId);boundary();initial.assertCurrent?.();
    const result=GoalPlanner.preview({goal:input.goal,requestId:input.requestId,...initial,user,assertAuthorized:boundary,assertBoundary:()=>{boundary();initial.assertBoundary?.();}});
    boundary();return send(res,200,result);
  }finally{req.off?.('aborted',abort);res.off?.('close',closed);}
}
module.exports={handleHome3dHouseholdGoals};
