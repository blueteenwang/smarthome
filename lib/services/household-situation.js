const {buildHouseholdSituation,WINDOW_MS,parsePresenceHypothesisId,trustedIdentity}=require('../household-situation');
const fail=(message,status)=>Object.assign(Error(message),{status});
function createHouseholdSituation({store,getHousehold,isMemberAllowed=()=>false,resolveMember=()=>null,now=Date.now}={}) {
  if(!store||typeof getHousehold!=='function')throw Error('缺少情境关联依赖');
  const lastObserved=new Map();
  function inspect({layout,context,roomId,spaceRef,spaceRefs,user,assertAuthorized=()=>{}}={}) {
    const at=now(), actor=JSON.stringify([user?.id,user?.role,user?.memberId]);
    const household=getHousehold(),sourceKey=household?.haSourceScope,stamp=JSON.stringify([household?.revision,sourceKey,layout,context]);
    let checkReferences=()=>{};
    function check(){assertAuthorized();if(!user?.id||user.role!=='admin'||actor!==JSON.stringify([user?.id,user?.role,user?.memberId]))throw fail('仅当前管理员可查看空间关联',403);
      const current=getHousehold();if(stamp!==JSON.stringify([current?.revision,current?.haSourceScope,layout,context]))throw fail('家庭来源或布局已变化',409);checkReferences();}
    check();
    const scope={roomId,spaceId:spaceRef?.registryId||null},empty=label=>({schemaVersion:1,state:'unknown',scope,candidates:[],hypotheses:[],gaps:[label],generatedAt:at,executable:false});
    if(!sourceKey||context?.connection?.state!=='online'||!Number.isSafeInteger(context.generatedAt)||context.generatedAt>at||at-context.generatedAt>60000)return empty('家庭来源未就绪或状态已过期');
    const refs=spaceRefs instanceof Map?spaceRefs:new Map(Array.isArray(spaceRefs)?spaceRefs.map(r=>Array.isArray(r)?r:[r.roomId,r]):[]);
    if(!refs.size&&spaceRef)refs.set(roomId,spaceRef);
    const refStamp=JSON.stringify([...refs]);checkReferences=()=>{if(refStamp!==JSON.stringify([...refs]))throw fail('空间映射已变化',409);};
    const roomBySpace=new Map(),validRooms=[];
    for(const room of layout?.rooms||[]){const ref=refs.get(room.id);
      if(!ref?.canonicalId||ref.registryId!==room.spaceId||(layout.rooms||[]).filter(r=>r.spaceId===room.spaceId).length!==1)continue;
      if(roomBySpace.has(ref.canonicalId))return empty('空间对应关系不唯一');
      roomBySpace.set(ref.canonicalId,room.id);validRooms.push(room.id);
    }
    const selected=refs.get(roomId);
    if(!selected||!validRooms.includes(roomId)||spaceRef&&selected.canonicalId!==spaceRef.canonicalId)return empty('空间对应关系尚未核实');
    const spaceIds=[...roomBySpace.keys()].slice(0,16);
    if(roomBySpace.size>16)return empty('家庭空间超出本轮关联范围');
    const events=store.queryEvents({sourceKey,spaceIds,since:at-WINDOW_MS,until:at,limit:500,types:['person.identity.observed','person.identity.retracted','space.occupancy.observed','camera.targets.observed']});check();
    store.ensureModelRevision({sourceKey,revision:Number.isSafeInteger(layout.revision)?layout.revision:0,observedAt:at});check();
    const result=buildHouseholdSituation({events:events.filter(e=>e.sourceScope===sourceKey&&roomBySpace.has(e.spaceId)),layout,roomId,canonicalId:selected.canonicalId,roomBySpace,now:at,truncated:events.length===500});
    const prior=store.listHypotheses({sourceKey,spaceIds:[selected.canonicalId],now:at,limit:100}).filter(r=>r.kind==='cross-room-presence');
    const activeIds=new Set(),candidates=[];
    for(const candidate of result.candidates){
      if(isMemberAllowed(candidate.memberId,{method:candidate.identityMethod})!==true)continue;
      const id='presence-link:'+encodeURIComponent(roomId)+':'+encodeURIComponent(candidate.memberId);
      if(id.length>160){result.gaps.push('成员或空间标识过长，未保存关联');continue;}
      activeIds.add(id);const previous=prior.find(p=>p.id===id);
      const member=resolveMember(candidate.memberId,{method:candidate.identityMethod});
      const label=member?.consentGranted===true&&typeof member.name==='string'?member.name.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,64):'已确认成员';
      const record={id,sourceKey,spaceId:selected.canonicalId,kind:'cross-room-presence',
        summary:result.candidates.length>1?`${label}是多个可能成员之一，不能确定身份`:`${label}可能到达此处：先前身份观察与当前存在在时间上相接；这不是身份确认`,
        status:result.candidates.length>1?'contested':'supported',confidence:candidate.confidence,
        evidence:candidate.evidenceRefs.map(eventId=>({eventId,relation:'supports'})),createdAt:previous?.createdAt||at,expiresAt:candidate.expiresAt,
        modelRevision:Number.isSafeInteger(layout.revision)?layout.revision:0};
      const signature=r=>JSON.stringify([r?.status,r?.confidence,r?.evidence,r?.expiresAt,r?.summary,r?.modelRevision]);
      let saved=previous;
      if(signature(record)!==signature(previous)){check();saved=store.saveHypothesis({...record,...(previous?{expectedRevision:previous.revision}:{})});}
      candidates.push({...candidate,hypothesisId:id,revision:saved.revision});
    }
    for(const previous of prior){if(activeIds.has(previous.id)||previous.status==='retracted')continue;
      const memberId=parsePresenceHypothesisId(previous.id)?.memberId;
      const contradicted=events.filter(e=>(e.type==='person.identity.retracted'&&(e.payload?.memberId||e.personId||e.payload?.personId)===memberId)||
        (trustedIdentity(e)===memberId&&e.spaceId!==selected.canonicalId&&e.occurredAt>previous.createdAt)||
        (e.type==='space.occupancy.observed'&&e.spaceId===selected.canonicalId&&e.payload?.active===false&&e.occurredAt>=previous.createdAt)).slice(0,8);
      check();store.saveHypothesis({id:previous.id,sourceKey,spaceId:selected.canonicalId,kind:previous.kind,
        summary:'新的观察、过期或证据不足使先前空间身份关联失效',status:'retracted',confidence:'unknown',
        evidence:[...previous.evidence.filter(e=>e.relation==='supports'&&events.some(row=>row.id===e.eventId)),...contradicted.map(e=>({eventId:e.id,relation:'contradicts'}))],createdAt:previous.createdAt,
        expiresAt:Math.max(at+1,previous.expiresAt),expectedRevision:previous.revision,modelRevision:Number.isSafeInteger(layout.revision)?layout.revision:0});
    }
    check();
    return {schemaVersion:1,state:candidates.length===1?'inferred':candidates.length?'ambiguous':'unknown',scope,candidates,
      hypotheses:store.listHypotheses({sourceKey,spaceIds:[selected.canonicalId],now:at,limit:100}).filter(r=>r.kind==='cross-room-presence').slice(0,8).map(r=>({id:r.id,revision:r.revision,status:r.status,confidence:r.confidence,summary:r.summary,evidenceRefs:r.evidence.map(e=>e.eventId),expiresAt:r.expiresAt,current:r.current,validity:r.validity,executable:false})),
      gaps:result.gaps.slice(0,8),generatedAt:at,executable:false};
  }
  function observe({event,layout,spaceRefs,user,assertAuthorized=()=>{}}={}) {
    const household=getHousehold(),at=now();
    if(!event||event.sourceScope!==household?.haSourceScope||event.observationKind==='snapshot'||
      !['space.occupancy.observed','person.identity.observed','person.identity.retracted','camera.targets.observed'].includes(event.type)||
      !Number.isSafeInteger(event.occurredAt)||event.occurredAt>at||at-event.occurredAt>60000)return {processed:0};
    const refs=spaceRefs instanceof Map?spaceRefs:new Map(Array.isArray(spaceRefs)?spaceRefs.map(r=>Array.isArray(r)?r:[r.roomId,r]):[]);
    const rooms=(layout?.rooms||[]).filter(room=>refs.get(room.id)?.registryId===room.spaceId);
    if(rooms.length>16)return {processed:0};
    const sourceRooms=rooms.filter(room=>refs.get(room.id)?.canonicalId===event.spaceId);
    if(sourceRooms.length!==1)return {processed:0};
    const targets=event.type.startsWith('person.identity.')?rooms:sourceRooms;
    let processed=0;
    for(const room of targets){
      const key=JSON.stringify([event.sourceScope,room.id]),signature=JSON.stringify([event.type,event.spaceId,event.payload?.active,event.payload?.personCount,event.personId,event.payload?.memberId,event.payload?.identityStatus,event.payload?.verified,event.payload?.consentGranted,layout.revision]);
      const previous=lastObserved.get(key);
      // Collapse repeated sensor heartbeats, but never discard a changed fact.
      if(previous?.signature===signature&&at-previous.at<1000)continue;
      lastObserved.set(key,{signature,at});
      if(lastObserved.size>64)lastObserved.delete(lastObserved.keys().next().value);
      inspect({layout,context:{generatedAt:at,connection:{state:'online'}},roomId:room.id,spaceRef:refs.get(room.id),spaceRefs:refs,user,assertAuthorized});processed++;
    }
    return {processed};
  }
  return {inspect,observe};
}
module.exports={createHouseholdSituation};
