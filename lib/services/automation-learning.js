const {MODEL_LIMITS,buildModelInput,materializeModelOutput}=require('../automation-learning-model');
const {requestAutomationLearningModel,resolvePlanModelSettings}=require('../adapters/automation-learning-model');
const {candidates,hash,fail}=require('../automation-learning');
const {normalize,executablePolicy}=require('../automation-definition-service');
const clone=x=>structuredClone(x);
function createAutomationLearning({db,readSamples,getScope,validateCandidate,authorize,listDefinitions=()=>[],getDefinition=(id)=>listDefinitions().find(d=>d.id===id),now=Date.now,readModelSettings=()=>({}),recordUsage,requestModel=requestAutomationLearningModel,modelRequest,recordConclusions,readKnowledge}) {
 let busy=false,lastAttempt=-Infinity;const requests=new Set();
 db.exec('CREATE TABLE IF NOT EXISTS automation_learning_candidates (id TEXT PRIMARY KEY, source_key TEXT NOT NULL, actor TEXT NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL)');
 function actor(user){if(user?.role!=='admin'||!user.id||!user.memberId)throw fail('仅管理员成员可管理学习建议',403);return hash([user.id,user.memberId]);}
 function scope(user){const s=getScope(user);if(!s?.sourceKey||!Array.isArray(s.spaceIds)||!Number.isSafeInteger(s.modelRevision))throw fail('家庭来源或布局尚未核对');return {...s,spaceIds:[...s.spaceIds].sort()};}
 function boundary(user,a,s,assertCurrent){assertCurrent();if(actor(user)!==a||hash(scope(user))!==hash(s))throw fail('来源或账号已变化');}
 function list(user){const a=actor(user),s=scope(user);return db.prepare("SELECT body,status,revision FROM automation_learning_candidates WHERE source_key=? AND actor=? AND json_extract(body,'$.scopeHash')=? LIMIT 100").all(s.sourceKey,a,hash(s)).map(r=>({...JSON.parse(r.body),status:r.status,revision:r.revision})).filter(r=>r.scopeHash===hash(s)).map(row=>{if(row.status==='suggested'&&existing(row.draft))return {...row,status:'superseded'};if(row.status==='suggested'&&row.expiresAt<=now())return {...row,status:'stale'};if(row.status!=='authorized')return row;const definitionId=row.definitionId||row.definition?.id,definition=getDefinition(definitionId,user);return {...row,definitionId,definition:definition?clone(definition):null,definitionStatus:definition?'current':'missing'};});}
 function existing(draft){return listDefinitions().some(d=>!d.archivedAt&&hash([d.scope,d.policy,d.actions])===hash([draft.scope,draft.policy,draft.actions]));}
 async function analyze(user,assertCurrent=()=>{},options={}){const a=actor(user),s=scope(user),samples=await readSamples(s,user);boundary(user,a,s,assertCurrent);
  function persist(rows){for(const row of rows){if(validateCandidate(clone(row.draft),user)!==true||existing(row.draft))continue;
   const id=hash([a,row.id]).slice(0,32),body={...row,id,scopeHash:hash(s),executable:false,expiresAt:now()+86400000,templateDefaults:{illuminanceLux:80,vacancyDurationSec:120,cooldownSec:300,learned:false}};
   const previous=db.prepare('SELECT revision,status FROM automation_learning_candidates WHERE id=? AND actor=?').get(id,a);
   if(!previous)db.prepare('INSERT OR IGNORE INTO automation_learning_candidates VALUES(?,?,?,1,?,?)').run(id,s.sourceKey,a,'suggested',JSON.stringify(body));
   else if(previous.status==='suggested'||(row.source==='model'&&previous.status==='stale'))db.prepare("UPDATE automation_learning_candidates SET body=?,status='suggested',revision=revision+1 WHERE id=? AND actor=? AND revision=? AND status=?").run(JSON.stringify(body),id,a,previous.revision,previous.status);
  }}
  persist(candidates(samples,s,now()));
  if(options.provider!=='model'){if(options.provider&&options.provider!=='local')throw fail('未知分析来源',400);return list(user);}
  if(options.consent!==true||typeof options.requestId!=='string'||!options.requestId||options.requestId.length>160)throw fail('请明确同意本次匿名模型分析',400);
  if(busy||now()-lastAttempt<MODEL_LIMITS.cooldownMs||requests.has(options.requestId))throw fail('模型分析正在处理或冷却中，请稍后重试',429);
  const packet=buildModelInput(samples,s,now());
  if(!packet.input.samples.length)return {candidates:list(user),model:{status:'failed',code:'insufficient_evidence',requestId:options.requestId}};
  const memory=readKnowledge?await readKnowledge({user,scope:s,assertCurrent}):[];boundary(user,a,s,assertCurrent);packet.input.memory=projectMemory(memory,packet);const memoryFingerprint=hash(memory);
  const check=()=>{boundary(user,a,s,assertCurrent);if(options.consent!==true||options.signal?.aborted)throw fail('模型分析已取消',409);};
  if(busy||now()-lastAttempt<MODEL_LIMITS.cooldownMs||requests.has(options.requestId))throw fail('模型分析正在处理或冷却中，请稍后重试',429);
  busy=true;lastAttempt=now();requests.add(options.requestId);if(requests.size>100)requests.delete(requests.values().next().value);
  try{
   check();const result=await requestModel({settings:readModelSettings(),input:packet.input,signal:options.signal,request:modelRequest,recordUsage,assertAuthorized:check});
   check();const current=await readSamples(s,user);check();if(buildModelInput(current,s,now()).fingerprint!==packet.fingerprint){invalidateModels(a,s);throw fail('学习依据已变化，请重新分析');}
   if(readKnowledge){const currentMemory=await readKnowledge({user,scope:s,assertCurrent:check});check();if(hash(currentMemory)!==memoryFingerprint){invalidateModels(a,s);throw fail('家庭结论已变化，请重新分析');}}
   const rows=materializeModelOutput(result.output,packet,s);for(const row of rows)if(validateCandidate(clone(row.draft),user)!==true)throw fail('模型建议超出设备能力');
   check();persist(rows);if(recordConclusions)await recordConclusions({user,scope:s,candidates:list(user).filter(c=>rows.some(r=>c.id===hash([a,r.id]).slice(0,32))),assertCurrent:check});check();
   return {candidates:list(user),model:{status:'completed',requestId:options.requestId}};
  }catch(error){boundary(user,a,s,assertCurrent);return {candidates:list(user),model:{status:'failed',code:error.code||'model_learning_unavailable',requestId:options.requestId}};}finally{busy=false;}
 }
 function invalidateModels(a,s){db.prepare("UPDATE automation_learning_candidates SET status='stale',revision=revision+1 WHERE actor=? AND source_key=? AND status='suggested' AND json_extract(body,'$.scopeHash')=? AND json_extract(body,'$.source')='model'").run(a,s.sourceKey,hash(s));}
 function projectMemory(memory,packet){return memory.slice(0,40).flatMap(m=>{const matching=[...packet.aliases.entries()].find(([,r])=>r.sample.spaceId===m.claim?.spaceId&&r.sample.entityId===m.claim?.entityId&&r.sample.service===m.claim?.service);if(!matching||!['confirmed','retracted'].includes(m.status))return [];const alias=packet.input.samples.find(r=>r.sample===matching[0]),c=m.claim;return [{room:alias.room,device:alias.device,action:alias.action,status:m.status,...(['occupied','vacant'].includes(c.occupancy)?{occupancy:c.occupancy}:{}),...(Number.isFinite(c.illuminanceBelow)?{luxThreshold:c.illuminanceBelow}:{}),...(Number.isInteger(c.durationSec)?{durationSec:c.durationSec}:{}),...(Number.isInteger(c.cooldownSec)?{cooldownSec:c.cooldownSec}:{})}];});}
 function retracted(memory,draft){const action=draft.actions[0],p=draft.policy.config,occupancy=p.conditions.find(c=>c.kind==='occupancy')?.value,lux=p.conditions.find(c=>c.kind==='environment')?.value;return memory.some(m=>{const c=m.claim;return m.status==='retracted'&&c?.spaceId===draft.scope.spaceIds[0]&&c.entityId===action.entityId&&c.service===action.service&&c.occupancy===occupancy&&c.durationSec===p.durationSec&&c.cooldownSec===draft.constraints.cooldownSec&&(action.service!=='turn_on'||c.illuminanceBelow===lux);});}
 function materializeEvidence(samples,s){const packet=buildModelInput(samples,s,now());return [...new Set([...packet.aliases.values()].map(r=>r.group))];}
 function get(user,input){const row=list(user).find(r=>r.id===(input.candidateId||input.id));if(!row||row.revision!==input.expectedRevision)throw fail('建议已变化，请重新核对');return row;}
 function draftCheck(row,input,user){const d=input.draft,base=row.draft;
  if(!d||!['auto','suggest'].includes(input.mode))throw fail('请核对规则与运行方式',400);
  let normalized;try{normalized=normalize(d);}catch{throw fail('规则格式无效',400);}
  if(hash(normalized)!==hash(d)||!executablePolicy(d)||hash(d.scope)!==hash(base.scope)||hash(d.actions)!==hash(base.actions)||d.policy.type!=='structured')throw fail('仅可编辑原灯具规则的名称、条件与等待设置',400);
  if(Object.keys(d.policy).some(k=>!['type','config'].includes(k)))throw fail('包含不支持的规则字段',400);
  const p=d.policy.config;
  if(Object.keys(p).some(k=>!['schemaVersion','logic','durationSec','confidenceThreshold','conditions'].includes(k))||p.logic!=='all'||p.conditions.length>8||p.conditions.some(c=>Object.keys(c).some(k=>!(c.kind==='occupancy'?['kind','space','operator','value']:['kind','space','metric','operator','value']).includes(k))||!['occupancy','environment'].includes(c.kind)||c.space!==base.scope.spaceIds[0]))throw fail('包含不支持的条件',400);
  if(!p.conditions.some(c=>c.kind==='occupancy'&&c.value===base.policy.config.conditions.find(c=>c.kind==='occupancy')?.value)||validateCandidate(clone(d),user)!==true)throw fail('设备范围或条件已变化');
  return clone(d);
 }
 function review(user,input,assertCurrent=()=>{}){const a=actor(user),s=scope(user),row=get(user,input);if(row.status==='creating'&&row.submission?.draft){boundary(user,a,s,assertCurrent);return {candidate:row,draft:clone(row.submission.draft),mode:row.submission.mode,requestId:row.submission.requestId,reviewHash:row.submission.reviewHash,resume:true};}if(row.status!=='suggested'||row.expiresAt<=now())throw fail('建议已处理或过期');const draft=draftCheck(row,input,user);boundary(user,a,s,assertCurrent);return {candidate:row,draft,mode:input.mode,reviewHash:hash([a,s,row.id,row.revision,draft,input.mode])};}
 async function decide(user,input,assertCurrent=()=>{}){const a=actor(user),s=scope(user),row=get(user,input);boundary(user,a,s,assertCurrent);
  if(input.action==='dismiss'){if(row.status!=='suggested')throw fail('建议已处理');const result=db.prepare("UPDATE automation_learning_candidates SET status='dismissed',revision=revision+1 WHERE id=? AND actor=? AND revision=? AND status='suggested'").run(row.id,a,row.revision);if(result.changes!==1)throw fail('建议已变化');return {candidate:list(user).find(r=>r.id===row.id),deviceAction:false};}
  if(input.action!=='authorize'||input.authorization?.confirmed!==true||typeof input.requestId!=='string'||!input.requestId||input.requestId.length>160)throw fail('请明确确认规则与授权范围',400);
  const draft=draftCheck(row,input,user),binding=hash([a,s,row.id,row.revision,draft,input.mode]);
  if(input.reviewHash!==binding||(row.status==='suggested'&&row.expiresAt<=now())||!['suggested','creating','authorized'].includes(row.status))throw fail('审核已变化或过期');
  const payloadHash=hash([draft,input.mode,input.requestId,input.reviewHash]);
  if(row.submission&&row.submission.payloadHash!==payloadHash)throw fail('重试内容必须与原审核完全一致');
  if(row.status==='authorized'){const definition=getDefinition(row.definitionId||row.definition?.id,user);boundary(user,a,s,assertCurrent);if(!definition)throw fail('原规则已不存在，请查看当前自动化');return {candidate:{...row,definition},definition,deviceAction:false};}
  if(row.status==='suggested'){
   if(existing(draft))throw fail('已有相同规则');
   row.submission={payloadHash,draft:clone(draft),mode:input.mode,requestId:input.requestId,reviewHash:input.reviewHash,definitionRequestId:'learning:'+hash([a,row.id]).slice(0,40)};
   if(db.prepare("UPDATE automation_learning_candidates SET status='creating',body=? WHERE id=? AND actor=? AND revision=? AND status='suggested'").run(JSON.stringify(row),row.id,a,row.revision).changes!==1)throw fail('建议正在处理');
  }
  const currentSamples=await readSamples(s,user);
  boundary(user,a,s,assertCurrent);draftCheck(row,input,user);
  if(row.source==='model'&&readKnowledge){const memory=await readKnowledge({user,scope:s,assertCurrent});boundary(user,a,s,assertCurrent);if(retracted(memory,draft)||retracted(memory,row.draft))throw fail('该模型结论已撤回，请重新分析');}
  if(row.source==='model'&&buildModelInput(currentSamples,s,now()).fingerprint!==row.evidenceFingerprint)throw fail('学习依据已变化，请重新核对');
  const evidenceRows=row.source==='model'?materializeEvidence(currentSamples,s):candidates(currentSamples,s,now());
  const currentEvidence=evidenceRows.find(c=>hash(c.draft.scope)===hash(row.draft.scope)&&hash(c.draft.actions)===hash(row.draft.actions));
  if(!currentEvidence||row.evidence.some(id=>!currentEvidence.evidence.includes(id)))throw fail('学习依据已变化，请重新核对');
  const definition=await authorize(user,{requestId:row.submission.definitionRequestId||row.submission.requestId,draft,mode:input.mode,authorization:{confirmed:true}});
  boundary(user,a,s,assertCurrent);
  const body={...row,definitionId:definition.id,definition};db.prepare("UPDATE automation_learning_candidates SET status='authorized',body=? WHERE id=? AND actor=? AND revision=? AND status='creating'").run(JSON.stringify(body),row.id,a,row.revision);
  return {candidate:list(user).find(r=>r.id===row.id),definition,deviceAction:false};
 }
 function status(user){actor(user);scope(user);try{resolvePlanModelSettings(readModelSettings());return {available:true};}catch{return {available:false};}}
 return {list,analyze,review,decide,status};
}
module.exports={createAutomationLearning};
