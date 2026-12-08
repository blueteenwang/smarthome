/** Final boundary shared by strategies; a canonical ID alone never authorizes a POST. */
function createAutomationDispatchAuthority({ definitions, records }) {
  return (action, entity) => {
    if (typeof action.automationGuard !== 'function' || !records().owns(action.correlationId, entity.entity_id))
      throw Object.assign(Error('Execution ownership required'), { code: 'AUTOMATION_EXECUTION_OWNERSHIP_REQUIRED' });
    const run = records().get(action.correlationId), definition = definitions.get(action.automationId);
    if (!run || run.status !== 'running' || run.mode !== 'auto' || run.definitionId !== action.automationId ||
        run.kind !== (definition?.policy.type === 'lighting' ? 'lighting' : 'rule') ||
        run.context?.generation !== action.generation || run.context?.definitionRevision !== action.definitionRevision ||
        run.context?.authorizationRevision !== action.authorizationRevision)
      throw Object.assign(Error('Run and grant binding required'), { code: 'AUTOMATION_RUN_GRANT_MISMATCH' });
    action.automationGuard();
    return definitions.assertExecutable(action.automationId, {
      revision: action.definitionRevision, authorizationRevision: action.authorizationRevision, generation: action.generation,
    }, { ...action, entityId: entity.entity_id });
  };
}
/** Persistence health must be checked before the final dispatch authority. */
function createAutomationWriteGuard({assertHealthy,assertAuthority}) {
  return (action,entity)=>{
    assertHealthy();
    return assertAuthority(action,entity);
  };
}
module.exports = { createAutomationDispatchAuthority,createAutomationWriteGuard };
