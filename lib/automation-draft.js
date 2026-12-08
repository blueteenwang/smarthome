const { compileRuleIntent, attachDeviceGuard } = require('./rule-policy');
/** Compile once into the same editable object. Ambiguous targets stay unbound. */
function compileAutomationDraft(intent, snapshot) {
  const source = attachDeviceGuard(compileRuleIntent(intent), snapshot);
  const spaces = Object.values(snapshot.spaces || {});
  const mentioned = spaces.filter(s => s.name && String(intent).includes(s.name));
  const conditions = source.policy.conditions.map(condition => {
    if (!condition.space) return condition;
    const exact = spaces.find(s => s.id === condition.space || s.name === condition.space);
    const space = exact || (mentioned.length === 1 ? mentioned[0] : null);
    return { ...condition, ...(space ? { space: space.id, label: String(condition.label || '').replace(condition.space, space.name) } : {}) };
  });
  const target = source.policy.actionTarget;
  const { actionTarget, ...config } = source.policy;
  const scope = [...new Set(conditions.map(c => c.space).filter(id => spaces.some(s => s.id === id)))];
  return {
    draft: { name: source.name, scope: { spaceIds: scope, memberIds: [] },
      policy: { type: 'structured', config: { ...config, conditions, trigger: source.trigger,
        condition: source.condition, action: source.action } },
      actions: target ? [{ entityId: target.entityId, domain: target.domain, service: target.service, params: {} }] : [],
      constraints: { cooldownSec: source.cooldownSec, reserved: false } },
    warnings: [
      ...(!scope.length ? ['请选择空间并核对条件'] : []),
      ...(!target ? ['请选择唯一设备和固定动作'] : []),
    ],
    saved: false, deviceAction: false,
  };
}
module.exports = { compileAutomationDraft };
