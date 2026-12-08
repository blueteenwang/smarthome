import '../home-appearance-model.js';
// Read-only HA cover presentation. No commands, predicted endpoints or clocks.
export function coverState(entity) {
  const state=String(entity?.state||'unknown');
  const available=entity?.available!==false&&entity?.stateObservation?.status!=='stale'&&!['unknown','unavailable',''].includes(state);
  const raw=entity?.attributes?.current_position;
  const reported=available&&typeof raw==='number'&&Number.isFinite(raw)&&raw>=0&&raw<=100;
  const position=reported?raw:available&&state==='closed'?0:null;
  return {available,known:position!==null,reported,position,fraction:position===null?null:position/100,
    movement:available&&['opening','closing'].includes(state)?state:null,
    status:!available?'unknown':position!==null?'position':state==='open'?'open-without-position':'position-unknown'};
}
export function isCurtainEntity(entity) {
  return String(entity?.entity_id||'').startsWith('cover.')&&!['door','garage','gate','window','damper','awning'].includes(entity.attributes?.device_class);
}

export function coverVisualStyle(entity,placement={}) {
  const explicit=globalThis.HomeObjectAppearance?.deviceModel(placement.appearance)??placement.appearance?.model;
  if(['cover','roller_blind','sheer_curtain'].includes(explicit))return explicit;
  return ['blind','shade','shutter'].includes(entity?.attributes?.device_class)?'roller_blind':'cover';
}

/** A bounded movement cue, separate from HA's numeric position and its interpolation. */
export function coverMotionEvidence(entity,{now,startedAt,maxAgeMs=60000}={}) {
  const state=coverState(entity);
  const reportedAt=entity?.stateObservation?.confirmedAt??entity?.observationAt;
  const observedAt=Number.isFinite(reportedAt)?reportedAt:startedAt;
  const budget=Number.isFinite(maxAgeMs)&&maxAgeMs>0?maxAgeMs:60000;
  const fresh=Number.isFinite(now)&&Number.isFinite(observedAt)&&now>=observedAt&&now-observedAt<=budget;
  return {active:Boolean(state.movement&&fresh),movement:state.movement,observedAt,
    expiresAt:Number.isFinite(observedAt)?observedAt+budget:null,label:state.movement?'运动示意':''};
}
