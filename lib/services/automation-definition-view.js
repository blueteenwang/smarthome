const { evaluateAutomationPolicy } = require('../automation-policy-evidence');
function lightingReason(value) {
  if (typeof value !== 'string' || !value.trim()) return '等待新的空间、成员与偏好信息，条件可靠后再给出照明建议';
  if (/[\u3400-\u9fff]/.test(value)) return value;
  return ({ 'observed-proposal': '已形成照明建议，未操作设备', verified: '本次照明已完成并验证',
    'human-takeover': '你已手动接管，本次不再自动调整', 'unattributed-takeover': '设备被其他来源调整，本次保持现状',
    'execution-timeout': '执行等待超时，请先核对设备实际状态', 'execution-failed': '本次执行未通过验证，请查看运行结果',
    'await-stability': '等待空间占用持续稳定', 'no-action-needed': '当前无需调整照明',
    'unknown-evidence': '当前依据不完整或已过期，保持现状', 'session-already-handled': '本次占用已处理，不重复调整',
    'invalid-preference': '尚无可用于当前授权范围的已确认偏好', 'identity-mismatch': '当前成员尚未可靠确认，保持现状',
    'not-authorized': '尚未明确允许自动执行，保持现状', 'session-ended': '本次照顾已结束，离开后保持灯具现状',
    'await-verification': '正在核对设备实际状态', verifying: '正在核对设备实际状态', observing: '正在观察当前空间',
    ready: '条件已满足，等待形成照明结果', failed: '本次照明未完成，请查看运行结果',
  })[value] || '本次照明尚未完成，请查看运行结果';
}

/** Read-only explanation of the existing definition, current evidence and canonical run. */
function createAutomationDefinitionView({ service, runtime, Care, snapshot, now = Date.now }) {
  function authorize(user) {
    if (user?.role !== 'admin' || !user.memberId || user.disabled)
      throw Object.assign(Error('仅管理员可查看家庭自动化状态'), { statusCode: 403 });
  }
  function runSummary(run) {
    if (!run) return undefined;
    const verified = run.mode === 'auto' && run.status === 'succeeded' && run.result?.verified !== false &&
      Array.isArray(run.actions) && run.actions.length > 0 && run.actions.every(action => action.status === 'completed' && action.verified === true);
    return { id: run.id, status: run.status, mode: run.mode, startedAt: run.startedAt,
      ...(Number.isFinite(run.completedAt) ? { completedAt: run.completedAt } : {}), verified,
      ...(typeof run.result?.outcome === 'string' ? { outcome: run.result.outcome } : {}) };
  }
  function describe(user, definitions) {
    let records, control, unavailable = false, careState, state;
    try { records = runtime.records(); control = records.control(); }
    catch { unavailable = true; }
    const readCare = () => {
      if (careState === undefined) {
        try { careState = { value: Care.list(user) }; }
        catch { careState = { error: true }; }
      }
      return careState;
    };
    function reason(def) {
      if (unavailable) return { code: 'state-unavailable', reason: '自动化运行状态暂不可用，请稍后刷新' };
      if (control.paused) return { code: 'paused', reason: '家庭自动化已共同暂停，不会自动操作设备' };
      if (def.mode === 'off' || def.archivedAt) return { code: 'off', reason: '这项自动化已关闭，不再评估或自动操作设备' };
      if (def.policy.type === 'legacy-text') return { code: 'legacy-review', reason: '旧版文字行为需要重新核对条件和具体设备动作，暂不自动执行' };
      if (runtime.active === false) return { code: 'not-running', reason: '自动化运行器暂未运行，等待服务恢复' };
      if (def.mode === 'auto' && def.authorization.status !== 'valid') return { code: 'authorization-required', reason: '执行许可已失效，请重新核对并明确允许执行' };
      if (def.policy.type === 'lighting') {
        const current = readCare();
        if (current.error || current.value?.storageError) return { code: 'lighting-unavailable', reason: '照明状态暂时无法读取，保持现状；请稍后刷新' };
        const plan = (current.value?.plans || []).find(plan => plan.automationId === def.id ||
          (!plan.automationId && def.origin?.kind === 'lighting' && plan.id === def.origin.id));
        return { code: 'lighting-state', reason: lightingReason(plan?.state?.reason) };
      }
      try {
        if (state === undefined) state = snapshot();
        const result = evaluateAutomationPolicy(def.policy.config, state, { now: now(), maxAgeMs: 60000 });
        if (result.matched) {
          const duration = def.policy.config.durationSec;
          return { code: 'conditions-met', reason: `当前条件满足${duration > 0 ? `（条件需持续满足 ${duration} 秒）` : ''}；${def.mode === 'suggest' ? '仅提供建议，不会操作设备' : '执行前仍会核对授权和设备状态'}` };
        }
        const unmet = (result.results || []).filter(condition => !condition.matched);
        const unknown = unmet.some(condition => condition.actual === undefined || condition.actual === null || condition.fresh === false);
        const labels = unmet.slice(0, 3).map(condition => condition.label ||
          ({ occupancy: '空间占用', activity: '当前活动', environment: '环境条件', device: '设备状态' })[condition.kind] || '设定条件');
        return { code: unknown ? 'evidence-unavailable' : 'conditions-unmet', reason: `${unknown ? '信息尚不完整或已过期' : '当前条件尚未满足'}${labels.length ? '：' + labels.join('、') : ''}` };
      } catch { return { code: 'state-unavailable', reason: '当前条件暂时无法核对，请稍后刷新；未据此执行设备' }; }
    }
    return definitions.map(def => {
      const status = reason(def);
      if (records) {
        try {
          const kind = def.policy.type === 'lighting' ? 'lighting' : 'rule';
          let run = records.latestForDefinition(def.id, { kind });
          if (!run && def.origin?.id) run = records.latestForDefinition(def.origin.id, { kind });
          const latestRun = runSummary(run);
          if (latestRun) {
            if (kind === 'lighting' && run.memberId === user.memberId && typeof Care.feedbackLink === 'function') {
              try {
                const feedbackUrl = Care.feedbackLink(user, run.id);
                if (feedbackUrl) latestRun.feedbackUrl = feedbackUrl;
              } catch { status.feedbackUnavailable = true; status.reason += '；本人体验记录暂不可用，请稍后重试'; }
            }
            status.latestRun = latestRun;
          }
        } catch { status.historyUnavailable = true; status.reason += '；最近运行记录暂不可用'; }
      }
      return { ...def, status };
    });
  }
  return {
    list(user) { authorize(user); return describe(user, service.list()); },
    get(user, id) { authorize(user); const def = service.get(id); return def ? describe(user, [def])[0] : null; },
  };
}
module.exports = { createAutomationDefinitionView };
