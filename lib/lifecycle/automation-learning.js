const {createAutomationLearning}=require('../services/automation-learning');
const {createManualLearningEvidence,readLearningSamples}=require('../adapters/automation-learning-evidence');
const {executablePolicy}=require('../automation-definition-service');
const {createHouseholdLearningKnowledge}=require('../services/household-learning-knowledge');
const {createAutomationLearningBackground}=require('../services/automation-learning-background');
// Explicit composition only; the existing definition service owns every grant.
function createAutomationLearningIntegration({ledger,snapshot,getLayout,sourceReady,options,validateScope,definitions,haRequest,emit,accounts,authorizeAdmin,now=Date.now,readModelSettings,recordUsage,requestModel,readPricing,getAccounts=()=>[],canRun=()=>true}) {
 const getScope=()=>{
  const state=snapshot(),layout=getLayout(),spaceIds=options().spaces.map(row=>row.id).sort();
  if(!sourceReady()||!state.haSourceScope||!Number.isSafeInteger(layout?.revision)||spaceIds.length>16)throw Object.assign(Error('家庭来源或空间范围尚未核对，请恢复连接后重试'),{statusCode:409});
  return {sourceKey:state.haSourceScope,modelRevision:layout.revision,spaceIds};
 };
 const readSamples=scope=>readLearningSamples({store:ledger.knowledge,scope,now:now()});
 const knowledge=createHouseholdLearningKnowledge({db:ledger.db,getScope,readSamples,now});
 const service=createAutomationLearning({db:ledger.db,getScope,now,readSamples,readModelSettings,recordUsage,requestModel,
  readKnowledge:input=>knowledge.readKnowledge(input),recordConclusions:input=>knowledge.recordConclusions(input),
  validateCandidate:(draft,user)=>{try{return sourceReady()&&executablePolicy(draft)&&validateScope(draft,user)===true;}catch{return false;}},
  authorize:(user,input)=>definitions.create(user,input),listDefinitions:()=>definitions.list(),
 });
 const background=createAutomationLearningBackground({db:ledger.db,getScope,readSamples,readModelSettings,readPricing,getAccounts,sourceReady,canRun,now,
  analyze:(user,assertCurrent,input)=>service.analyze(user,assertCurrent,input),
 });
 const capture=createManualLearningEvidence({snapshot,getScope,options,haRequest,emit,now,
  onSample:async(actor,assertCurrent)=>{await service.analyze(actor,assertCurrent);background.wake();},
 });
 async function beginManualLearning(req,servicePath,input) {
  const actor=req.account&&structuredClone(req.account);
  const assertCurrent=()=>{
   const current=accounts.session(req);
   if(!authorizeAdmin(req,actor)||!current||current.id!==actor?.id||current.memberId!==actor?.memberId||current.role!=='admin')throw Error('会话已变化');
  };
  try{assertCurrent();return await capture.begin({servicePath,input,actor,assertCurrent});}catch{return null;}
 }
 function recordManualControl(req,servicePath,input) {
  const match=/^light\/(turn_on|turn_off)$/.exec(servicePath);
  const entityId=Array.isArray(input?.entity_id)&&input.entity_id.length===1?input.entity_id[0]:input?.entity_id;
  if(!match||typeof entityId!=='string'||!/^light\.[a-z0-9_]+$/.test(entityId))return;
  emit({type:'command.requested',correlationId:require('node:crypto').randomUUID(),source:{adapter:'manual',sourceId:'authenticated-device-control'},payload:{entityId,domain:'light',service:match[1]}});
 }
 return {service,knowledge,background,beginManualLearning,recordManualControl};
}
module.exports={createAutomationLearningIntegration};
