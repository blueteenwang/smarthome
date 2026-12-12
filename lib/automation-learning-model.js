const {candidates,hash,fail}=require('./automation-learning');
const MODEL_LIMITS=Object.freeze({timeoutMs:20000,inputBytes:24000,responseBytes:16000,outputTokens:1800,cooldownMs:60000});
function trustedLearningSample(s,scope,at){
 return s&&s.sourceKey===scope.sourceKey&&s.modelRevision===scope.modelRevision&&scope.spaceIds.includes(s.spaceId)&&
  s.manual===true&&s.origin==='manual'&&s.verified===true&&typeof s.runId==='string'&&!!s.runId&&s.runId.length<=160&&
  s.domain==='light'&&/^light\.[a-z0-9_]+$/.test(s.entityId)&&['turn_on','turn_off'].includes(s.service)&&
  s.params&&typeof s.params==='object'&&!Array.isArray(s.params)&&!Object.keys(s.params).length&&
  Number.isSafeInteger(s.at)&&s.at>0&&s.at<=at&&at-s.at<=30*86400000&&Number.isFinite(s.contextAt)&&s.contextAt<=s.at&&s.at-s.contextAt<=30000&&
  Number.isFinite(s.confidence)&&s.confidence>=.7&&s.confidence<=1&&!s.conflict&&!s.conflicted&&['occupied','vacant'].includes(s.occupancy);
}
function buildModelInput(samples,scope,at){
 const unique=new Map(),ambiguous=new Set();
 for(const sample of samples.slice(0,2000).filter(s=>trustedLearningSample(s,scope,at))){
  const previous=unique.get(sample.runId);
  if(previous&&hash(previous)!==hash(sample))ambiguous.add(sample.runId);
  else unique.set(sample.runId,sample);
 }
 samples=[...unique.values()].filter(sample=>!ambiguous.has(sample.runId));
 // Reuse trusted episode/conflict guards while varying only observed occupancy/lux.
 const grouped=new Map();
 for(const sample of samples.slice(0,2000)){
  if(!['occupied','vacant'].includes(sample.occupancy)||!['turn_on','turn_off'].includes(sample.service))continue;
  const key=hash([sample.spaceId,sample.entityId,sample.service,sample.occupancy]);if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(sample);
 }
 const groups=[];
 for(const rows of grouped.values()){
  const transformed=rows.map(r=>({...r,occupancy:r.service==='turn_on'?'occupied':'vacant',illuminance:r.service==='turn_on'?0:r.illuminance}));
  const opposite=samples.filter(r=>r.service!==rows[0].service);
  for(const group of candidates([...transformed,...opposite],scope,at)){
   if(group.draft.scope.spaceIds[0]!==rows[0].spaceId||group.draft.actions[0].entityId!==rows[0].entityId||group.draft.actions[0].service!==rows[0].service)continue;
   group.id=hash([group.id,rows[0].occupancy]).slice(0,32);group.draft.policy.config.conditions[0].value=rows[0].occupancy;
   if(rows[0].service==='turn_on'&&group.evidence.some(id=>{const r=rows.find(r=>r.runId===id);return !Number.isFinite(r?.illuminance)||r.illuminance<0||r.illuminance>500;}))continue;
   groups.push(group);
  }
 }
 groups.splice(12);const aliases=new Map(),records=[],seenRuns=new Set();
 const rooms=new Map(),devices=new Map();
 for(const group of groups){const d=group.draft,space=d.scope.spaceIds[0],device=d.actions[0].entityId;
  if(!rooms.has(space))rooms.set(space,'room_'+(rooms.size+1));if(!devices.has(device))devices.set(device,'device_'+(devices.size+1));
  const ordered=group.evidence.map(runId=>samples.find(s=>s.runId===runId&&s.spaceId===space&&s.entityId===device&&s.service===d.actions[0].service)).filter(Boolean)
   .sort((a,b)=>b.at-a.at||(a.runId<b.runId?-1:a.runId>b.runId?1:0));
  const selected=ordered.slice(0,12),day=s=>Math.floor((s.at+28800000)/86400000);
  // Continuous learning must see recent choices. Keep an earlier-day anchor
  // when the newest twelve all happened today, without dropping fresh choices.
  if(selected.length&&new Set(selected.map(day)).size===1){const anchor=ordered.find(s=>day(s)!==day(selected[0]));if(anchor){if(selected.length===12)selected.pop();selected.push(anchor);}}
  for(const s of selected){if(seenRuns.has(s.runId)||s.occupancy!==d.policy.config.conditions[0].value)continue;seenRuns.add(s.runId);
   const alias='sample_'+(records.length+1);aliases.set(alias,{sample:s,group});records.push({sample:alias,room:rooms.get(space),device:devices.get(device),action:s.service,day:'day_'+Math.floor((s.at+28800000)/86400000),occupancy:s.occupancy,lux:Number.isFinite(s.illuminance)&&s.illuminance>=0?s.illuminance:null,confidence:s.confidence});
  }
 }
 // Days are ordinal within this request, never wall clock dates.
 const days=[...new Set(records.map(r=>r.day))].sort();for(const r of records)r.day='day_'+(days.indexOf(r.day)+1);
 return {input:{schemaVersion:1,samples:records},aliases,groups,eligibleSamples:samples,fingerprint:hash(groups.map(g=>[g.id,g.evidence,samples.filter(s=>g.evidence.includes(s.runId))]))};
}
function validateModelOutput(output,input){
 const keys=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k));
 if(!keys(output,['proposals'])||!Array.isArray(output.proposals)||output.proposals.length>12)throw fail('模型建议格式无效');
 const seen=new Set();
 for(const p of output.proposals){
  if(!keys(p,['room','device','action','samples','luxThreshold','durationSec','cooldownSec','hypothesis'])||!Array.isArray(p.samples)||p.samples.length<3||p.samples.length>12||new Set(p.samples).size!==p.samples.length)throw fail('模型依据无效');
  const rows=p.samples.map(alias=>input.samples.find(s=>s.sample===alias));
  if(rows.some(s=>!s||s.room!==p.room||s.device!==p.device||s.action!==p.action)||new Set(rows.map(s=>s.day)).size<2)throw fail('模型引用越界');
  if(!Number.isInteger(p.durationSec)||p.durationSec<0||p.durationSec>3600||!Number.isInteger(p.cooldownSec)||p.cooldownSec<1||p.cooldownSec>86400)throw fail('模型等待值越界');
  if(p.action==='turn_on'){if(p.hypothesis!=='occupied_dark'||rows[0].occupancy!=='occupied'||!Number.isFinite(p.luxThreshold)||p.luxThreshold<1||p.luxThreshold>500||rows.some(s=>s.occupancy!==rows[0].occupancy||s.lux===null||s.lux>=p.luxThreshold))throw fail('模型照度假设缺少依据');}
  else if(p.action!=='turn_off'||p.hypothesis!==(rows[0].occupancy==='occupied'?'occupied_rest':'vacant')||p.luxThreshold!==null||rows.some(s=>s.occupancy!==rows[0].occupancy))throw fail('模型动作越界');
  if((input.memory||[]).some(m=>m.status==='retracted'&&m.room===p.room&&m.device===p.device&&m.action===p.action&&(m.occupancy===undefined||m.occupancy===rows[0].occupancy)&&(m.cooldownSec===undefined||m.cooldownSec===p.cooldownSec)&&(m.luxThreshold===undefined||m.luxThreshold===p.luxThreshold)&&(m.durationSec===undefined||m.durationSec===p.durationSec)))throw fail('模型重复已撤回的推断');
  const key=hash([p.room,p.device,p.action]);if(seen.has(key))throw fail('模型建议重复');seen.add(key);
 }return output;
}
function materializeModelOutput(output,packet,scope){validateModelOutput(output,packet.input);return output.proposals.map(p=>{
 const refs=p.samples.map(id=>packet.aliases.get(id)),base=refs[0].group,draft=structuredClone(base.draft);
 if(new Set(refs.map(r=>r.sample.runId)).size!==refs.length||refs.some(r=>r.group!==base))throw fail('模型依据并非独立同类操作');
 const times=refs.map(r=>r.sample.at).sort((a,b)=>a-b);if(times.some((v,i)=>i&&v-times[i-1]<1800000))throw fail('模型依据并非独立操作');
 draft.policy.config.durationSec=p.durationSec;draft.constraints.cooldownSec=p.cooldownSec;
 if(p.action==='turn_on')draft.policy.config.conditions.find(c=>c.kind==='environment').value=p.luxThreshold;
 return {...base,id:hash(['model',base.id]).slice(0,32),draft,evidence:refs.map(r=>r.sample.runId).sort(),count:refs.length,source:'model',modelProposed:true,modelRevision:scope.modelRevision,evidenceFingerprint:packet.fingerprint,observed:{episodes:refs.length,days:new Set(p.samples.map(id=>packet.input.samples.find(s=>s.sample===id).day)).size},hypothesis:p.hypothesis,rationale:'模型根据重复人工操作提出条件假设；阈值和等待时间需人工核对，并非已学习事实。',proposedSettings:{illuminanceLux:p.luxThreshold,durationSec:p.durationSec,cooldownSec:p.cooldownSec,learned:false}};
 });}
module.exports={MODEL_LIMITS,buildModelInput,validateModelOutput,materializeModelOutput};
