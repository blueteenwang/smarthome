/** Corrections lower permission through the same aggregate writer as rule edits. */
function createCorrectionHandler({DecisionQuality,readRun,downgrade,onFailure,getEngine}) {
  const production=typeof downgrade==='function';
  if(production&&(typeof readRun!=='function'||typeof onFailure!=='function'))throw Error('自动化纠正保护需要运行记录与故障停止回调');
  function reconcile(){
    if(!production)return [];
    try{
      const groups=new Map();
      for(const correction of DecisionQuality.data.corrections){
        if(typeof correction.correlationId!=='string'||!correction.correlationId)continue;
        const run=readRun(correction.correlationId);
        if(run?.then)throw Error('自动化纠正保护需要同步读取运行证据');
        if(!run||run.id!==correction.correlationId||run.kind!=='rule'||run.mode!=='auto'||run.status!=='succeeded'||run.result?.verified===false||
          typeof run.definitionId!=='string'||correction.ruleId!==run.definitionId||
          !Number.isSafeInteger(run.context?.definitionRevision)||run.context.definitionRevision<1||
          !Number.isSafeInteger(run.context?.authorizationRevision)||run.context.authorizationRevision<1||
          !Array.isArray(run.actions)||!run.actions.length||run.actions.some(action=>action.status!=='completed'||action.verified!==true)||
          typeof correction.entityId!=='string'||!run.actions.some(action=>action.entityId===correction.entityId))continue;
        const proof={definitionId:run.definitionId,expectedRevision:run.context.definitionRevision,expectedAuthorizationRevision:run.context.authorizationRevision};
        const key=JSON.stringify(proof),group=groups.get(key)||{...proof,runIds:new Set()};group.runIds.add(run.id);groups.set(key,group);
      }
      const results=[];
      for(const group of groups.values())if(group.runIds.size>=3)results.push(downgrade({...group,runIds:[...group.runIds].sort()}));
      return results;
    }catch(error){onFailure(error);throw error;}
  }
  const handle=correction=>{
    let quality;
    try{quality=DecisionQuality.recordCorrection(correction);}
    catch(error){if(production)onFailure(error);throw error;}
    if(production)return reconcile();
    // Explicit compatibility for a P1-only engine without the V2 writer.
    if(!quality.shouldPause||!quality.item.ruleId)return;
    const engine=getEngine(),rule=engine.rules.find(r=>r.id===quality.item.ruleId);
    if(!rule?.enabled)return;
    engine.update(rule.id,{enabled:false,pausedReason:`连续检测到 ${quality.correctionCount} 次用户纠正`,pausedAt:new Date().toISOString()});
  };
  handle.reconcile=reconcile;
  return handle;
}
module.exports={createCorrectionHandler};
