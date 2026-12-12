// Authenticated, read-only history question transport. Body text is never a model prompt.
async function handleHome3dHouseholdHistory({req,res,History,store,resolveSpace,assertAuthorized,send,readBody}) {
  const check=()=>{assertAuthorized();if(req.account?.role!=='admin'||!req.account.id||!req.account.memberId)throw Object.assign(Error('请使用已登录的管理员成员账号查询家庭历史'),{status:403});};
  check();
  if(req.method!=='POST')return send(res,405,{error:'请使用历史查询入口提交问题'});
  if(!History)return send(res,503,{error:'家庭历史暂不可用，请稍后重试'});
  const actor=Object.freeze({id:req.account.id,role:req.account.role,memberId:req.account.memberId}),layout=store.get(),stamp=JSON.stringify(layout);
  const projectRefs=()=> (layout.rooms||[]).map(room=>{const space=room.spaceId&&resolveSpace(room.spaceId);return space&&space.sourceArea?.available!==false&&(space.registryId||space.id)===room.spaceId?{roomId:room.id,registryId:room.spaceId,canonicalId:space.canonicalId||space.name}:null;}).filter(Boolean);
  const spaceRefs=projectRefs(),mappingStamp=JSON.stringify(spaceRefs);
  const boundary=()=>{check();if(req.account.id!==actor.id||req.account.memberId!==actor.memberId||JSON.stringify(store.get())!==stamp||JSON.stringify(projectRefs())!==mappingStamp)throw Object.assign(Error('账号或空间已变化，请重新查询'),{status:409});};
  const bytes=await readBody(req,8192);boundary();
  let input;try{input=JSON.parse(bytes.toString('utf8'));}catch{throw Object.assign(Error('历史查询内容无效'),{status:400});}
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['question','query','roomId'].includes(key))||input.roomId!==undefined&&(typeof input.roomId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(input.roomId)))throw Object.assign(Error('历史查询参数无效'),{status:400});
  if(input.question!==undefined&&input.query!==undefined)throw Object.assign(Error('请使用问题或结构化查询其中一种方式'),{status:400});
  const result=await History.query({...input,layout,spaceRefs,user:actor,assertAuthorized:boundary});boundary();
  return send(res,200,result);
}
module.exports={handleHome3dHouseholdHistory};
