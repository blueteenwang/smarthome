/** Persistent quality ledger for NOVA decisions, executions and corrections. */
const fs = require('fs');
const path = require('path');

function atomicWrite(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const next = `${filePath}.next`;
  fs.writeFileSync(next, JSON.stringify(value, null, 2));
  fs.renameSync(next, filePath);
}

// Completion/acceptance is distinct from proof that every device action completed.
function fullyVerified(run) {
  if (run.canonicalRunId) return run.verified === true;
  const steps = run.steps || [];
  const verified = steps.filter(step => step.type === 'command.verified');
  const requested = steps.filter(step => step.type === 'command.requested');
  if (!verified.length || steps.some(step => ['command.accepted_unverified', 'command.failed', 'command.skipped'].includes(step.type))) return false;
  const target = step => typeof step.payload?.entityId === 'string' && step.payload.entityId.trim() ? step.payload.entityId : null;
  // Complete verification needs the planned/requested target set. A lone
  // legacy verification event cannot prove no other target was omitted.
  if (!requested.length) return false;
  if (requested.some(step => !target(step)) || verified.some(step => !target(step))) return false;
  const expected = new Set(requested.map(target)), actual = new Set(verified.map(target));
  // This legacy format lacks request/response IDs for matching repeated actions
  // on one target. Do not guess whether all requests were verified.
  return expected.size === requested.length && [...expected].every(id => actual.has(id));
}

// Older writers could label a partial failure successful when another target
// verified later. Repair only the read view; retained evidence stays untouched.
function legacyRunView(run) {
  if (run.canonicalRunId || run.corrected || run.outcome !== 'success') return run;
  const steps = run.steps || [];
  // Stored step order is the event processing order. Only a later explicit
  // whole-rule completion can supersede failure evidence.
  const failedAt = steps.findLastIndex(step => typeof step.type === 'string' && step.type.endsWith('failed'));
  const completedAt = steps.findLastIndex(step => step.type === 'rule.completed');
  if (failedAt < 0 || completedAt > failedAt) return run;
  return { ...run, outcome: 'failed' };
}

class DecisionQualityStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.limit = options.limit || 1000;
    this.now = options.now || Date.now;
    this.ledger = options.ledger || null;
    this.data = { schemaVersion: 1, runs: [], corrections: [], updatedAt: 0 };
    this.load();
  }
  load() {
    try {
      if (this.ledger) {
        this.data.runs = this.ledger.loadDecisionRuns(this.limit);
        this.data.corrections = this.ledger.loadCorrections(this.limit);
        if (!this.data.runs.length && fs.existsSync(this.filePath)) {
          const legacy = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
          this.data = { ...this.data, ...legacy };
          for (const run of this.data.runs) this.ledger.saveDecisionRun(run);
          for (const correction of this.data.corrections) this.ledger.saveCorrection(correction);
        }
      } else if (fs.existsSync(this.filePath)) this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.filePath, 'utf8')) };
    }
    catch (error) { console.warn('[DecisionQuality] load failed:', error.message); }
  }
  connectAutomationRuns(records) { this.automationRuns = records; }
  runs() {
    if (!this.automationRuns) return this.data.runs;
    const current = [];
    let before;
    do {
      const requested = 100;
      const page = this.automationRuns.list({ limit: requested, before });
      current.push(...page.filter(run => run.kind !== "preview"));
      if (page.length < requested || current.length >= this.limit) break;
      before = page.at(-1).id;
    } while (before);
    const ids = new Set(current.map(run => run.id));
    const projected = current.map(run => ({ correlationId: run.id, canonicalRunId: run.id,
      startedAt: run.startedAt, completedAt: run.completedAt, dryRun: run.mode === 'suggest',
      verified: run.mode === 'auto' && run.status === 'succeeded' && run.result?.verified !== false &&
        Array.isArray(run.actions) && run.actions.length > 0 && run.actions.every(action => action.status === 'completed' && action.verified === true),
      ruleId: run.kind === 'rule' ? run.definitionId : null,
      ruleName: run.presentation?.name || (run.kind === 'lighting' ? '照明照顾' : '自动化'),
      outcome: { succeeded: 'success', suggested: 'skipped', conflict: 'skipped', interrupted: 'skipped',
        failed: 'failed', uncertain: 'uncertain' }[run.status],
      corrected: this.data.corrections.some(c => c.correlationId === run.id),
      steps: run.actions.filter(action => action.verified).map(action => ({ type: 'command.verified', occurredAt: action.at })),
    }));
    return [...projected, ...this.data.runs.filter(run => !ids.has(run.correlationId))]
      .sort((a, b) => b.startedAt - a.startedAt).slice(0, this.limit);
  }
  save(run, correction) {
    this.data.updatedAt = Date.now();
    if (this.ledger) {
      if (run && !run.canonicalRunId) this.ledger.saveDecisionRun(run);
      if (correction) this.ledger.saveCorrection(correction);
      return;
    }
    atomicWrite(this.filePath, this.data);
  }
  observe(event) {
    if (!event?.correlationId) return;
    if (this.automationRuns?.get(event.correlationId)) return;
    let run = this.data.runs.find(item => item.correlationId === event.correlationId);
    if (event.type === 'rule.triggered') {
      run = run || { correlationId: event.correlationId, startedAt: event.occurredAt, steps: [] };
      run.ruleId = event.payload?.ruleId;
      run.ruleName = event.payload?.ruleName;
      run.dryRun = !!event.payload?.dryRun;
      run.condition = event.payload?.condition;
      run.action = event.payload?.action;
      if (!this.data.runs.includes(run)) this.data.runs.unshift(run);
    }
    if (!run) return;
    run.steps.push({ type: event.type, occurredAt: event.occurredAt, payload: event.payload });
    run.completedAt = event.occurredAt;
    // One verified target cannot erase another target's failure. Preserve the
    // legacy rule.completed contract as the explicit whole-rule completion.
    if (event.type === 'rule.completed' || (event.type === 'command.verified' &&
        !run.steps.some(step => step.type.endsWith('failed')))) run.outcome = 'success';
    if (event.type.endsWith('failed')) run.outcome = 'failed';
    if (event.type.endsWith('skipped') || event.type === 'rule.observed') run.outcome = 'skipped';
    this.data.runs = this.data.runs.slice(0, this.limit);
    this.save(run);
  }
  recordCorrection(correction) {
    const run = this.runs().find(item => item.correlationId === correction.correlationId);
    const item = { ...correction, ruleId: run?.ruleId || null, ruleName: run?.ruleName || null };
    this.data.corrections.unshift(item);
    this.data.corrections = this.data.corrections.slice(0, this.limit);
    if (run) { run.corrected = true; run.outcome = 'corrected'; }
    this.save(run, item);
    const correctionCount = item.ruleId ? this.data.corrections.filter(entry => entry.ruleId === item.ruleId).length : 0;
    return { item, correctionCount, shouldWarn: correctionCount >= 2, shouldPause: correctionCount >= 3 };
  }
  summary() {
    const runs = this.runs().map(legacyRunView);
    const count = type => runs.filter(item => item.outcome === type).length;
    // Observation-mode matches are learning samples, not execution attempts.
    // Keeping the denominators separate prevents a safe dry-run period from
    // appearing as a 0% automation success rate.
    const observations = runs.filter(item => item.dryRun);
    const executionAttempts = runs.filter(item => !item.dryRun && item.outcome);
    const successfulExecutions = executionAttempts.filter(item => item.outcome === 'success');
    const verifiedExecutions = successfulExecutions.filter(fullyVerified);
    const correctedExecutions = executionAttempts.filter(item => item.outcome === 'corrected' || item.corrected);
    const at = this.now();
    const latency = executionAttempts.filter(item => Number.isFinite(item.startedAt) && Number.isFinite(item.completedAt) &&
      item.completedAt >= item.startedAt && item.startedAt <= at && item.completedAt <= at)
      .map(item => item.completedAt - item.startedAt);
    return {
      updatedAt: this.data.updatedAt,
      metrics: {
        totalDecisions: runs.length,
        observationMatches: observations.length,
        executionAttempts: executionAttempts.length,
        completedExecutions: successfulExecutions.length,
        verifiedExecutions: verifiedExecutions.length,
        completedUnverifiedExecutions: successfulExecutions.length - verifiedExecutions.length,
        success: count('success'), failed: count('failed'), skipped: count('skipped'), uncertain: count('uncertain'), corrected: runs.filter(item => item.corrected || item.outcome === 'corrected').length,
        successRate: executionAttempts.length ? Math.round(successfulExecutions.length / executionAttempts.length * 100) : null,
        verificationRate: successfulExecutions.length ? Math.round(verifiedExecutions.length / successfulExecutions.length * 100) : null,
        correctionRate: executionAttempts.length ? Math.round(correctedExecutions.length / executionAttempts.length * 100) : null,
        averageLatencyMs: latency.length ? Math.round(latency.reduce((a, b) => a + b, 0) / latency.length) : null
      },
      recent: runs.slice(0, 30),
      corrections: this.data.corrections.slice(0, 30)
    };
  }
}
module.exports = { DecisionQualityStore };
