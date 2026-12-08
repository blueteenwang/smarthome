const { randomUUID } = require('node:crypto');
const { lightingPreviewProjection, lightingPreviewRecords, lightingPreviewStorage } = require('./lighting-preview');

const FOLLOW_UPS = {
  space: { label: '检查空间绑定', href: '/spaces' },
  light: { label: '检查家庭连接', href: '/#settings/connect' },
  dimming: { label: '选择支持调光的灯具', href: '/#home/devices' },
  occupancy: { label: '检查占用来源', href: '/spaces' },
  illuminance: { label: '检查光照来源', href: '/spaces' },
  'light-state': { label: '检查灯具状态', href: '/#home/devices' },
  memory: { label: '查看个人偏好', href: '/preferences' },
  identity: { label: '确认本次偏好主体', href: '/lighting' },
};

class LightingJournal {
  constructor(ledger, { now = Date.now, automationRuntime } = {}) {
    this.ledger = ledger;
    this.now = now;
    this.automationRuntime = automationRuntime;
  }
  record({ memberId, spaceId, entityId, observation }) {
    if (this.automationRuntime) throw Error('preview_result_requires_common_run');
    if (!memberId || !spaceId || !entityId) throw Error('invalid_observation_scope');
    const id = randomUUID(), occurredAt = this.now();
    this.ledger.appendEvents([{ id, occurredAt, type: 'lighting.observed', payload: { memberId, spaceId, entityId, observation } }]);
    return id;
  }
  *records(filter) {
    const legacy = this.ledger.lightingRecords(filter);
    if (!this.automationRuntime) { yield* legacy; return; }
    if (!this.automationRuntime.durable) throw Error('lighting_preview_store_unavailable');
    const previews = lightingPreviewRecords(this.automationRuntime.records(), filter);
    let old = legacy.next(), current = previews.next();
    while (!old.done || !current.done) {
      if (!current.done && (old.done || current.value.occurredAt >= old.value.occurredAt)) {
        const item = current.value;
        yield { ...item, feedback: this.ledger.latestLightingFeedback(filter.memberId, item.id)?.payload.verdict || null };
        current = previews.next();
      } else {
        yield old.value;
        old = legacy.next();
      }
    }
  }
  history(memberId) {
    const history = [];
    for (const item of this.records({ memberId, until: this.now() })) {
      history.push(item);
      if (history.length === 50) break;
    }
    return history;
  }
  review(memberId, { days = 7, spaceId } = {}) {
    if (![1, 7, 30].includes(days) || (spaceId !== undefined && (typeof spaceId !== 'string' || spaceId.length > 200))) throw Error('invalid_report_filter');
    const until = this.now(), since = until - days * 86400000;
    const report = {
      days, since, until, spaceId: spaceId || null,
      retentionDays: this.ledger.retentionDays,
      sampleSize: 0, feedbackCount: 0, correct: 0, incorrect: 0, unsure: 0,
      unreviewed: 0, proposed: 0, noAction: 0, blocked: 0, unchanged: 0,
      reasons: {}, blockers: [], suggestions: [],
      preferenceChanged: false, deviceAction: false,
      limitation: '统计所选时段内仍保留的个人观察，重复采样不是独立会话；无反馈不代表满意，判断符合预期不代表设备执行成功。',
    };
    const blockers = new Map(), groups = new Map();
    for (const item of this.records({ memberId, spaceId, since, until })) {
      const observation = item.payload.observation || {};
      const reason = observation.reason || 'unclassified';
      report.sampleSize++;
      report.reasons[reason] = (report.reasons[reason] || 0) + 1;
      if (['correct', 'incorrect', 'unsure'].includes(item.feedback)) {
        report.feedbackCount++;
        report[item.feedback]++;
      }
      if (observation.effects?.some(effect => effect.type === 'propose-on')) report.proposed++;
      else if (reason === 'no-action-needed') report.noAction++;
      else if (reason === 'duplicate-event') report.unchanged++;
      else report.blocked++;
      const seen = new Set();
      for (const check of observation.readiness?.checks || []) {
        if (check.status === 'ready' || !FOLLOW_UPS[check.key] || seen.has(check.key)) continue;
        seen.add(check.key);
        const entry = blockers.get(check.key) || { key: check.key, label: check.label, count: 0, action: FOLLOW_UPS[check.key] };
        entry.count++;
        blockers.set(check.key, entry);
      }
      if (item.feedback !== 'incorrect') continue;
      const memoryId = observation.evidence?.memoryId || null;
      const key = JSON.stringify([item.payload.spaceId, memoryId]);
      const group = groups.get(key) || { spaceId: item.payload.spaceId, memoryId, count: 0, evidenceIds: [] };
      group.count++;
      if (group.evidenceIds.length < 10) group.evidenceIds.push(item.id);
      groups.set(key, group);
    }
    report.unreviewed = report.sampleSize - report.feedbackCount;
    report.blockers = [...blockers.values()].sort((a, b) => b.count - a.count);
    report.suggestions = [...groups.values()].filter(group => group.count >= 3).map(group => ({
      ...group, status: 'review-required',
      message: '多条判断收到不合适反馈，请核对感知条件与偏好；这些记录可能来自同一会话，不能据此推断新亮度',
      preferenceChanged: false,
    }));
    report.summary = !report.sampleSize ? '还没有可复盘的观察，先完成一次照明观察。'
      : report.blockers.length ? '优先处理「' + report.blockers[0].label + '」，它是本时段最常见的准备缺项。'
      : report.incorrect ? '已有不合适反馈，先核对对应判断依据，再决定是否调整偏好。'
      : !report.feedbackCount ? '已有观察，尚缺你的反馈；暂时不能判断照顾效果。'
      : '反馈已整理，继续积累独立使用会话，暂不据此自动改变偏好。';
    return report;
  }
  feedback({ memberId, observationId, verdict }) {
    if (!['correct', 'incorrect', 'unsure'].includes(verdict)) throw Error('invalid_verdict');
    if (typeof observationId !== 'string' || !observationId || observationId.length > 200 || !memberId) throw Error('invalid_observation_id');
    const run = lightingPreviewStorage(() => {
      if (this.automationRuntime && !this.automationRuntime.durable) throw Error('preview_store_not_durable');
      return this.automationRuntime?.records().get(observationId);
    });
    // A known common run must pass the preview/member boundary; never fall back
    // to an event with the same identifier belonging to another run kind.
    const observation = run ? lightingPreviewProjection(run, memberId)
      : lightingPreviewStorage(() => this.ledger.lightingRecord(memberId, observationId));
    if (!observation) throw Error('observation_not_found');
    const previous = lightingPreviewStorage(() => this.ledger.latestLightingFeedback(memberId, observationId));
    if (previous?.payload.verdict === verdict) return { id: previous.id, verdict, observationId, unchanged: true };
    const id = randomUUID();
    lightingPreviewStorage(() => this.ledger.appendEvents([{ id, occurredAt: this.now(), type: 'lighting.feedback', correlationId: observationId,
      payload: { memberId, verdict, source: run ? 'manual-preview' : 'legacy-observation', learningEligible: false, memoryId: observation.payload.observation.evidence?.memoryId || null, deviceAction: false } }]));
    return { id, verdict, observationId, unchanged: false };
  }
}
module.exports = { LightingJournal };
