const {interpretHouseholdQuestion,confirmedIdentity,clean,DAY} = require('../household-history-query');
const {observationDetails,observationSummary}=require('../household-knowledge');
const fail=(message,status)=>Object.assign(Error(message),{status});
const SUPPORTED=new Set(['person.identity.observed','space.occupancy.observed','camera.targets.observed','device.state.changed','environment.observed']);
function createHouseholdHistory({store,getHousehold,resolveMember=()=>null,now=Date.now,retentionDays=30}={}) {
  if(typeof getHousehold!=='function')throw Error('缺少家庭状态读取依赖');
  async function query({question,query:structured,roomId,layout,spaceRefs=[],user,assertAuthorized=()=>{}}={}) {
    const at=now(),actor={id:user?.id,role:user?.role,memberId:user?.memberId};
    const checkRole=()=>{assertAuthorized();if(actor.role!=='admin'||!actor.id||!actor.memberId||user?.id!==actor.id||user?.role!==actor.role||user?.memberId!==actor.memberId)throw fail('请使用已登录的管理员成员账号查询家庭历史',403);};
    checkRole();
    if(!store)throw fail('家庭历史暂不可用，请稍后重试',503);
    const household=getHousehold(),sourceKey=household?.haSourceScope,stamp=JSON.stringify(layout);
    if(typeof sourceKey!=='string'||!sourceKey)throw fail('尚未确认家庭来源，不能查询历史',409);
    const check=()=>{checkRole();if(getHousehold()?.haSourceScope!==sourceKey||JSON.stringify(layout)!==stamp)throw fail('家庭来源或空间已变化，请重新查询',409);};
    const interpreted=interpretHouseholdQuestion({question,query:structured,roomId,rooms:layout?.rooms||[],now:at});
    const base={schemaVersion:1,generatedAt:at,executable:false,observations:[],inferences:[],gaps:[],scope:{roomId:interpreted.roomId||roomId||null},interpretation:interpreted};
    if(interpreted.clarification)return {...base,status:'needs-clarification',answer:interpreted.clarification};
    const savedRooms=layout?.rooms||[];
    if(interpreted.roomId&&savedRooms.filter(row=>row.id===interpreted.roomId).length!==1)throw fail('请选择一个已保存的空间',404);
    const chosen=interpreted.roomId?savedRooms.filter(row=>row.id===interpreted.roomId):savedRooms;
    if(chosen.length>16)throw fail('请先选择一个空间缩小查询范围',400);
    const mappings=[];
    for(const room of chosen){
      const refs=spaceRefs.filter(ref=>ref.roomId===room.id&&ref.registryId===room.spaceId&&typeof ref.canonicalId==='string'&&ref.canonicalId);
      if(!room.spaceId||savedRooms.filter(row=>row.spaceId===room.spaceId).length!==1||refs.length!==1)throw fail('空间关联尚未核对，不能把历史归到该空间',409);
      mappings.push({roomId:room.id,canonicalId:refs[0].canonicalId,name:clean(room.name,64)});
    }
    if(!mappings.length)throw fail('请先保存并关联家庭空间',409);
    if(new Set(mappings.map(row=>row.canonicalId)).size!==mappings.length)throw fail('空间关联存在歧义，请重新核对',409);
    const {since,until,kind}=interpreted,spaceIds=mappings.map(row=>row.canonicalId);
    check();
    const rows=await store.queryEvents({sourceKey,spaceIds,since,until,limit:500,...(kind==='presence'?{types:['person.identity.observed','space.occupancy.observed','camera.targets.observed']}:{})});
    check();
    if(!Array.isArray(rows))throw fail('家庭历史读取失败',503);
    const gaps=[];
    if(since<at-Math.max(1,Number(retentionDays)||30)*DAY)gaps.push({code:'outside-retention',label:`查询日期超出当前约${Math.max(1,Number(retentionDays)||30)}天的事件保留范围；缺少记录不能说明无人或没有发生事件`});
    if(rows.length>=500)gaps.push({code:'bounded-history',label:'查询命中较多，只展示有界片段；请缩小时间或空间，不能据此认为没有其他人在场'});
    const scoped=rows.filter(row=>row?.sourceScope===sourceKey&&spaceIds.includes(row.spaceId)&&Number.isSafeInteger(row.occurredAt)&&row.occurredAt>=since&&row.occurredAt<=until);
    const eventById=new Map(scoped.map(row=>[row.id,row]));
    const observations=[];let identities=0,activePresence=0;
    for(const event of scoped){
      if(!SUPPORTED.has(event.type))continue;
      const mapping=mappings.find(row=>row.canonicalId===event.spaceId),p=event.payload||{};
      const item={id:clean(event.id,120),type:event.type,occurredAt:event.occurredAt,roomId:mapping.roomId,roomName:mapping.name,kind:'observed',evidenceRefs:[clean(event.id,120)]};
      if(event.type==='person.identity.observed') {
        if(!confirmedIdentity(event))continue;
        const memberId=p.memberId||p.personId||event.personId,member=await resolveMember(memberId,{method:p.method});check();
        if(!member?.consentGranted){item.summary='记录了一次成员身份确认，当前身份展示已隐藏';}
        else {item.summary=`${clean(member.name,64)||'已确认成员'}在该空间被${p.method==='manual'?'本人确认':'本地识别确认'}；仅代表该时刻`;identities++;}
      } else {
        const details=observationDetails(event.type,p);item.details=details;item.summary=observationSummary(event.type,details);
        if(event.type==='space.occupancy.observed'&&p.active===true||event.type==='camera.targets.observed'&&p.personCount>0)activePresence++;
      }
      observations.push(item);
    }
    observations.sort((a,b)=>a.occurredAt-b.occurredAt||a.id.localeCompare(b.id));
    const inferences=[];
    if(typeof store.listHypotheses==='function') {
      const hypotheses=await store.listHypotheses({sourceKey,spaceIds,now:at,limit:100,includeHistory:true});check();
      const allCanonical=[...new Set(spaceRefs.filter(ref=>savedRooms.some(room=>room.id===ref.roomId&&room.spaceId===ref.registryId)&&typeof ref.canonicalId==='string'&&ref.canonicalId).map(ref=>ref.canonicalId))].slice(0,16);
      const evidenceIds=[...new Set(hypotheses.filter(row=>row.kind==='cross-room-presence').flatMap(row=>(row.evidence||[]).map(ref=>ref.eventId)))].slice(0,100);
      const supportRows=evidenceIds.length&&typeof store.getEvidenceEvents==='function'?await store.getEvidenceEvents({sourceKey,spaceIds:allCanonical,eventIds:evidenceIds}):[];check();
      const supportById=new Map(supportRows.filter(event=>event?.sourceScope===sourceKey&&allCanonical.includes(event.spaceId)).map(event=>[event.id,event]));
      const latest=new Map();for(const row of hypotheses)if(!latest.has(row.id)||latest.get(row.id).revision<row.revision)latest.set(row.id,row);
      for(const row of hypotheses){
        if(row.kind!=='cross-room-presence'||!['supported','proposed','contested'].includes(row.status))continue;
        const evidence=(row.evidence||[]).filter(ref=>typeof ref.eventId==='string');
        const anchors=evidence.map(ref=>eventById.get(ref.eventId)).filter(Boolean);
        // A historical hypothesis is only shown with a target-space observation in the requested window.
        if(!anchors.some(event=>event.spaceId===row.spaceId&&['space.occupancy.observed','camera.targets.observed'].includes(event.type)))continue;
        if(row.missingEvidence?.length||['missing-evidence','model-changed'].includes(row.validity))continue;
        let memberId;try{const match=/^presence-link:[^:]+:(.+)$/.exec(row.id);if(match)memberId=decodeURIComponent(match[1]);}catch{}
        const identity=evidence.map(ref=>supportById.get(ref.eventId)||eventById.get(ref.eventId)).find(event=>confirmedIdentity(event)&&(event.payload.memberId||event.payload.personId||event.personId)===memberId),method=identity?.payload?.method;
        // Identity anchors can be outside the target room/window: do not reveal a name without its checked provenance.
        const member=memberId&&method?await resolveMember(memberId,{method}):null;check();
        const mapping=mappings.find(item=>item.canonicalId===row.spaceId);
        const subsequent=latest.get(row.id),revised=subsequent?.revision>row.revision,withdrawn=revised&&subsequent.status==='retracted';
        const explanation=row.status==='contested'?'跨空间证据存在冲突，不能确认候选':'时空关联证据支持人员可能到达该空间';
        inferences.push({id:clean(row.id,120),revision:row.revision,roomId:mapping?.roomId||null,kind:'inferred',summary:`${member?.consentGranted?clean(member.name,64)+'：':''}${explanation}（历史推断，不能当作身份确认${withdrawn?'；后续已撤回':revised?'；后续已有更新':''}）`,status:row.status,validity:row.validity,confidence:row.confidence,occurredAt:Math.max(...anchors.map(event=>event.occurredAt)),evidenceRefs:evidence.map(ref=>clean(ref.eventId,120)).slice(0,12)});
      }
    }
    if(!observations.length)gaps.push({code:'no-observations',label:'该范围没有可展示的同来源观察；可能未采集、已过保留期或来源曾变化，不能据此断言无人'});
    if(kind==='presence'&&!identities)gaps.push({code:'identity-unconfirmed',label:'活动或人形目标不等于身份确认；没有足够依据确定是谁'});
    if(kind==='incident')gaps.push({code:'causality-unproven',label:'现有记录中的人在场、设备变化或时间接近不能证明谁打破了物品；尚缺直接事故及行为因果证据'});
    let answer;
    if(kind==='incident')answer=`无法根据现有证据确定${interpreted.subject||'该物品'}由谁损坏。${observations.length?'下面列出相关时段的空间观察，供核对；这些观察不能作为责任认定。':'该时段没有足够的事故观察记录。'}`;
    else if(kind==='presence')answer=identities?`找到${identities}条身份确认观察，只能说明对应观察时刻；其他时段及跨房间候选仍需结合推断与证据。`:activePresence?'记录支持该时段有活动或人形目标，但无法可靠确定是谁。':inferences.length?'找到跨房间人员候选推断，尚不能确认身份。':'没有足够的可追溯证据确定该时段谁在场。';
    else answer=observations.length?`找到${observations.length}条可展示的空间观察，按发生时间列出。`:'该时段没有足够的可展示观察，无法还原发生了什么。';
    base.interpretation=interpreted;base.observations=observations.slice(0,80);base.inferences=inferences.slice(0,20);base.gaps=gaps;
    if(observations.length>80||inferences.length>20)base.gaps.push({code:'display-bounded',label:'部分观察或推断已省略，请缩小查询范围'});
    const result={...base,status:kind==='incident'||kind==='presence'&&!identities?'insufficient-evidence':observations.length?'answered':'insufficient-evidence',answer};
    while(Buffer.byteLength(JSON.stringify(result))>48000){if(result.observations.length)result.observations.pop();else if(result.inferences.length)result.inferences.pop();else throw fail('查询结果过大，请缩小范围',413);}
    check();return result;
  }
  return {query};
}
module.exports={createHouseholdHistory};
