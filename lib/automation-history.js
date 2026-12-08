const { randomUUID } = require('node:crypto');
const { buildAutomationTimeline } = require('./automation-timeline');

// This is a query projection, not a second result store. Event retention and
// legacy activity retention remain owned by their original stores.
const earlier = (item, before) => !before || item.ts < before.ts || (item.ts === before.ts && item.id < before.id);
const compare = (a, b) => b.ts - a.ts || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
const invalidCursor = () => Object.assign(Error('运行记录分页位置无效，请刷新记录'), { statusCode: 400 });

function outcome(item, run) {
  if (item.status === 'uncertain') return '结果不确定 · 请核对设备';
  if (item.status === 'failed') return '未完成';
  if (item.status === 'pending') return '处理中';
  if (run?.status === 'interrupted') return '已中断';
  if (item.status === 'skipped') return run?.status === 'suggested' ? '仅建议 · 未操作设备' : '已跳过 · 未完成设备动作';
  if (run) {
    const actions = run.actions || [];
    if (actions.length && actions.every(action => action.verified === true)) return '设备状态已验证';
    if (actions.length) return '仅受理 · 设备状态未验证';
    return '已完成 · 未提供设备验证信息';
  }
  if (item.steps.some(step => step.type === 'command.accepted_unverified')) return '仅受理 · 设备状态未验证';
  if (item.steps.some(step => step.type === 'command.verified')) return '设备状态已验证';
  return '历史记录 · 未提供设备验证信息';
}
function createAutomationHistoryReader({ now = Date.now } = {}) {
  // Ephemeral query snapshots only: no result bodies and no durable second ledger.
  // Keep URLs at 36 bytes regardless of the retained source ID count. A restart,
  // 30 minutes of inactivity, or bounded-cache eviction requires an explicit refresh.
  const cursors = new Map(), ttl = 30 * 60 * 1000, maximum = 128;
  function saveCursor(snapshot, boundary) {
    const token = randomUUID();
    cursors.set(token, { snapshot, boundary, expires: now() + ttl });
    while (cursors.size > maximum) cursors.delete(cursors.keys().next().value);
    return token;
  }
  return function readAutomationHistory({ records, ledger, events = [], activities = [], limit = 50, before, definitionId }) {
  for (const [token, entry] of cursors) if (entry.expires <= now()) cursors.delete(token);
  const scope = definitionId === undefined ? null : definitionId;
  if (scope !== null && (typeof scope !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(scope)))
    throw Object.assign(Error('自动化编号无效，请重新打开运行记录'), { statusCode: 400 });
  if (definitionId === null) throw Object.assign(Error('自动化编号无效，请重新打开运行记录'), { statusCode: 400 });
  let previous;
  if (before !== undefined) {
    if (typeof before !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(before)) throw invalidCursor();
    previous = cursors.get(before);
    if (!previous || previous.snapshot.definitionId !== scope) throw invalidCursor();
    previous.expires = now() + ttl;
  }
  const size = Number(limit);
  if (!Number.isInteger(size) || size < 1 || size > 100) throw Object.assign(Error('每页记录数量需为1至100'), { statusCode: 400 });
  const currentRuns = records?.historyWatermark() || 0, currentEvents = ledger?.automationWatermark() || 0;
  const snapshot = previous ? previous.snapshot : { definitionId: scope, r: currentRuns, e: currentEvents,
    a: scope ? [] : activities.filter(item => !item.runId).map(item => item.id),
    ...(!ledger ? { m: events.map(event => event.id) } : {}) };
  if (snapshot.r > currentRuns || snapshot.e > currentEvents) throw invalidCursor();
  const boundary = previous?.boundary, hasRun = id => records?.historyHas(id, snapshot.r) || false;
  const activityById = new Map(activities.filter(item => !item.runId && snapshot.a.includes(item.id)).map(item => [item.id, item]));
  const memoryGroups = new Map();
  if (!ledger) for (const event of events) {
    if (!snapshot.m?.includes(event.id) || !event.correlationId || !/^(command|rule)\./.test(event.type)) continue;
    const group = memoryGroups.get(event.correlationId) || [];
    group.push(event); memoryGroups.set(event.correlationId, group);
  }
  const groupEvents = id => ledger ? ledger.automationEvents(id, snapshot.e) : memoryGroups.get(id) || [];
  const hasGroup = id => ledger ? ledger.hasAutomationGroup(id, snapshot.e) : memoryGroups.has(id);
  const candidates = [];
  const runs = records?.historyPage({ watermark: snapshot.r, before: boundary, limit: size + 1, ...(scope ? {definitionId: scope} : {}) }) || [];
  for (const run of runs) candidates.push({ id: run.id, ts: run.startedAt, run });
  // Scan only grouped keys until enough noncanonical event candidates have been
  // found. Load explanatory event bodies only for the final page's IDs.
  let eventBoundary = boundary, eventCount = 0;
  while (!scope && eventCount < size + 1) {
    const groups = ledger ? ledger.automationGroups({ watermark: snapshot.e, before: eventBoundary, limit: size + 1 }) :
      [...memoryGroups].map(([id, group]) => ({ id, ts: Math.min(...group.map(event => event.occurredAt)) }))
        .filter(item => earlier(item, eventBoundary)).sort(compare).slice(0, size + 1);
    if (!groups.length) break;
    for (const group of groups) if (!hasRun(group.id)) {
      candidates.push({ id: group.id, ts: Number(group.ts), event: true }); eventCount++;
      if (eventCount >= size + 1) break;
    }
    eventBoundary = groups.at(-1);
    if (groups.length < size + 1) break;
  }
  for (const activity of activityById.values()) {
    if (!hasRun(activity.id) && !hasGroup(activity.id) && earlier(activity, boundary)) candidates.push({ id: activity.id, ts: activity.ts, activity });
  }
  candidates.sort(compare);
  const page = candidates.slice(0, size), targets = records?.targets() || [];
  const timeline = page.map(candidate => {
    const activity = activityById.get(candidate.id);
    const item = buildAutomationTimeline({ events: groupEvents(candidate.id),
      activities: activity ? [activity] : [], runs: candidate.run ? [candidate.run] : [], limit: 1 })[0];
    if (candidate.run?.kind === 'preview') item.source = 'manual';
    return { ...item, outcomeLabel: outcome(item, candidate.run),
      lockedTargets: targets.filter(target => target.runId === item.id && target.uncertain).map(target => target.entityId) };
  });
  return { definitionId: scope, timeline, nextCursor: candidates.length > size ? saveCursor(snapshot,
    { ts: page.at(-1).ts, id: page.at(-1).id }) : null };
  };
}
module.exports = { createAutomationHistoryReader };
