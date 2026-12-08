const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { DecisionQualityStore } = require('../lib/decision-quality');
test('manual previews neither inflate automation quality nor hide an older actual run', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  let at = 1;
  const records = createAutomationRunStore({ db, now: () => at++ });
  const automatic = records.begin({ episode: 'synthetic-auto', kind: 'lighting', mode: 'auto' }).run;
  records.finish(automatic.id, 'succeeded');
  for (let i = 0; i < 205; i++) {
    const run = records.begin({ episode: 'synthetic-preview:' + i, kind: 'preview', mode: 'suggest' }).run;
    records.finish(run.id, 'suggested');
  }
  const quality = new DecisionQualityStore('synthetic-nonexistent-quality', { limit: 1,
    ledger: { loadDecisionRuns: () => [], loadCorrections: () => [] } });
  quality.connectAutomationRuns(records);
  const summary = quality.summary();
  assert.equal(summary.metrics.totalDecisions, 1);
  assert.equal(summary.metrics.observationMatches, 0);
  assert.equal(summary.metrics.executionAttempts, 1);
  assert.equal(summary.recent[0].correlationId, automatic.id);
});
