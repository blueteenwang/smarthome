const {LIGHTING_POLICY} = require('./lighting-context');

// A description of a care goal and its checks. This is never an execution grant.
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fresh = (at, now) => finite(at) && at > 0 && at <= now && now - at <= LIGHTING_POLICY.maxAgeMs;
const currentFact = (item, now) => fresh(item?.observedAt,now) &&
  (item.expiresAt == null || finite(item.expiresAt) && item.expiresAt > now);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(value);
const sameScope = (a, b) => a?.roomId === b?.roomId && a?.spaceId === b?.spaceId;

function buildCareCyclePlan({packet, plan, now = Date.now()} = {}) {
  if (!Number.isSafeInteger(now) || now <= 0) throw Error('照顾判断时间无效');
  const scope = {roomId: identifier(packet?.scope?.roomId) ? packet.scope.roomId : null,
    spaceId: identifier(packet?.scope?.spaceId) ? packet.scope.spaceId : null};
  const valid = packet?.schemaVersion === 1 && packet.mode === 'observe' && packet.executable === false &&
    scope.roomId && scope.spaceId && identifier(packet.contextId) && fresh(packet.generatedAt, now) &&
    finite(packet.expiresAt) && packet.expiresAt > now && plan?.schemaVersion === 1 &&
    plan.mode === 'observe' && plan.executable === false && plan.contextId === packet.contextId &&
    identifier(plan.planId) && sameScope(plan.scope, scope) && fresh(plan.generatedAt, now) &&
    finite(plan.expiresAt) && plan.expiresAt > now &&
    Array.isArray(plan.steps) && plan.steps.length <= 8 &&
    plan.steps.every(step => step?.executable === false) &&
    plan.skill?.id === 'contextual-lighting' && plan.skill?.version === 1;
  const missing = [], refs = [], evidence = [];
  const add = value => { if (!missing.includes(value) && missing.length < 8) missing.push(value); };
  const fact = packet?.facts || {}, occupancy = fact.occupancy;
  const conflict = occupancy?.reason === 'conflict' || occupancy?.phase === 'conflict' ||
    (Array.isArray(packet?.localKnowledge?.situations) ? packet.localKnowledge.situations : []).some(item => item?.kind === 'occupancy-context' &&
      item.status === 'contested' && item.current === true && item.expiresAt > now);
  const snapshot = (ref,label,value,item,unit=null) => {
    if (!fresh(item?.observedAt,now) && ref !== 'memory:approved-brightness') return;
    evidence.push({ref,label,value,unit,observedAt:item.observedAt ?? item.updatedAt,
      expiresAt:finite(item.expiresAt)?item.expiresAt:Math.min(packet.expiresAt,now+LIGHTING_POLICY.maxAgeMs),
      sourceEventIds:(Array.isArray(item.sources)?item.sources:[]).slice(0,8)
        .map(source=>source?.eventId).filter(identifier)});
  };
  let status = 'uncertain', action = null, decision = 'gather-evidence';
  if (!valid || packet?.system?.connection !== 'online' || packet?.readiness?.status === 'unavailable') {
    status = 'unavailable'; decision = 'blocked'; add('需要当前来源和空间一致的新鲜上下文');
  } else if (conflict) {
    status = 'conflict'; add('空间在场证据冲突，需要新的独立观察');
  } else {
    const reliablePresence = occupancy?.value === 'occupied' && fresh(occupancy.observedAt, now) &&
      finite(occupancy.confidence) && occupancy.confidence >= .7 && occupancy.confidence <= 1 &&
      (occupancy.expiresAt == null || finite(occupancy.expiresAt) && occupancy.expiresAt > now);
    if (occupancy?.value !== 'occupied' || !fresh(occupancy.observedAt, now) ||
        !finite(occupancy.confidence) || occupancy.confidence < .7 || occupancy.confidence > 1 ||
        occupancy.expiresAt != null && (!finite(occupancy.expiresAt) || occupancy.expiresAt <= now))
      add('尚无足够新鲜的在场依据');
    else {refs.push('fact:occupancy');snapshot('fact:occupancy','空间存在判断',occupancy.value,occupancy);}
    const lux = (Array.isArray(fact.environment) ? fact.environment : []).find(item => item?.metric === 'illuminance');
    const measuredLux = lux && lux.certainty === 'observed' && currentFact(lux,now) &&
      finite(lux.value) && lux.value >= 0 && ['lx','lux'].includes(String(lux.unit||'').toLowerCase());
    if (!measuredLux)
      add('缺少支持补光需求的新鲜实测照度');
    else {refs.push('fact:illuminance');snapshot('fact:illuminance','实测照度',lux.value,lux,'lx');}
    if (!Array.isArray(plan.blockers) || plan.blockers.length) add('当前建议仍存在阻断条件');
    const candidates = plan.steps.filter(step => ['lighting.on','lighting.brightness'].includes(step?.action?.type));
    if (candidates.length !== 1) add('当前尚无唯一可核对的照明行动候选');
    else {
      const candidate = candidates[0], target = (Array.isArray(fact.devices) ? fact.devices : [])
        .filter(device => device?.entityId === candidate.action.targetEntityId);
      if (target.length !== 1 || target[0].domain !== 'light' || target[0].certainty !== 'observed' ||
          !['on','off'].includes(target[0].state) || !currentFact(target[0], now))
        add('行动目标的当前状态尚未确认');
      else {refs.push('device:primary-light');snapshot('device:primary-light','目标灯具状态',target[0].state,target[0]);}
      if (candidate.action.type === 'lighting.brightness') {
        const preference = (Array.isArray(packet.memory?.items) ? packet.memory.items : []).find(item =>
          item?.kind === 'approved-preference' && item.scene === 'evening-lighting' &&
          item.attribute === 'brightness' && item.spaceId === scope.spaceId &&
          item.value === candidate.action.brightness && finite(item.updatedAt) && item.updatedAt <= now &&
          (!item.expiresAt || finite(item.expiresAt) && item.expiresAt > now));
        if (packet.identity?.status !== 'confirmed-self' || packet.identity.isCurrentUser !== true ||
            packet.identity.expiresAt != null && (!finite(packet.identity.expiresAt) || packet.identity.expiresAt <= now) ||
            packet.memory?.status !== 'available' || !preference ||
            !finite(candidate.action.brightness) || candidate.action.brightness < 1 || candidate.action.brightness > 100)
          add('个人化亮度仍需当前本人身份和已批准偏好');
        else {refs.push('memory:approved-brightness');snapshot('memory:approved-brightness','本人批准的目标亮度',preference.value,preference,'%');}
      }
      action = candidate;
    }
    const keep = !plan.blockers?.length && plan.steps.some(step=>step?.id==='keep-current-lighting') &&
      (Array.isArray(fact.devices)?fact.devices:[]).some(device=>device.domain==='light'&&device.state==='on'&&device.certainty==='observed'&&currentFact(device,now));
    if (reliablePresence && measuredLux && (lux.value >= LIGHTING_POLICY.luxThreshold || keep)) {
      status='supported';decision='hold';missing.length=0;action=null;
    } else if (!missing.length) {status = 'supported';decision='act';}
  }
  const supported = status === 'supported' && decision === 'act';
  const summary = decision === 'hold' ? '当前光照已充分或灯具已开启，缺少继续干预的必要；保持现状'
    : supported ? '新鲜在场、低照度和目标设备状态共同支持补光需要；执行仍需核对既有授权'
    : status === 'conflict' ? '来源对当前情境存在冲突，保持现状并等待核对'
      : status === 'unavailable' ? '当前上下文不可用，尚不能形成照顾行动判断'
        : '现有依据不足以支持设备调整，先保持现状';
  const steps = [
    {id:'observe',kind:'observe',title:'核对当前情境',expectedResult:'来源、空间和观察时间一致；未知与冲突明确保留'},
    {id:'assess',kind:'assess',title:'判断是否需要照顾',expectedResult:supported ? '补光需要有证据支持，且现有阻断条件已检查' : '保留现状，等待缺少的观察或用户纠正'},
  ];
  if (supported && action) steps.push(
    {id:'delegate-authorized',kind:'delegate-authorized',title:'交给已有授权自动化重新核对',expectedResult:'原执行器再次核对身份、偏好、暂停、目标和权限；计划本身不授予许可'},
    {id:'verify',kind:'verify',title:'验证设备结果并核对照顾效果',expectedResult:'区分设备已回读、结果不确定和生活目标尚待反馈；条件变化时停止或重新规划'},
  );
  const out = {
    judgment:{status,decision,summary,evidenceRefs:[...new Set(refs)].slice(0,8),evidence:evidence.slice(0,8),missing},
    goal:{kind:supported ? 'lighting-comfort' : 'observe-context',summary:supported ? '在不覆盖人工意图的前提下，为当前空间提供获准的照明照顾' : '取得足够依据后再决定是否介入',scope,
      successCriteria:supported ? ['设备回读符合已有授权的照明目标','舒适度改善仍需后续照度观察或用户反馈确认'] : decision==='hold' ? ['保持现有设备状态，待新情境触发重核'] : ['补齐当前判断所缺少的新鲜观察'],
      stopConditions:['来源或空间变化','依据过期或产生冲突','用户接管或纠正','授权撤回或自动化暂停']},
    steps, expiresAt: valid ? Math.min(packet.expiresAt,plan.expiresAt,now+LIGHTING_POLICY.maxAgeMs) : now,
    executable:false,
  };
  if (Buffer.byteLength(JSON.stringify(out)) > 8192) throw Error('照顾计划描述超限');
  return out;
}
module.exports = {buildCareCyclePlan};
