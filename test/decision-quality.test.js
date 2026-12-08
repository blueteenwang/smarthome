const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { DecisionQualityStore } = require('../lib/decision-quality');

test('decision runs and corrections persist with rule attribution', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-quality-'));
  const file = path.join(dir, 'quality.json');
  const store = new DecisionQualityStore(file);
  store.observe({ type: 'rule.triggered', correlationId: 'run-1', occurredAt: 1000, payload: { ruleId: 'rule-1', ruleName: '测试规则', dryRun: false } });
  store.observe({ type: 'command.verified', correlationId: 'run-1', occurredAt: 1200, payload: { entityId: 'light.study', resultingState: 'on' } });
  const result = store.recordCorrection({ id: 'c1', correlationId: 'run-1', correctedAt: 2000 });
  assert.equal(result.item.ruleId, 'rule-1');
  assert.equal(store.summary().metrics.corrected, 1);
  assert.equal(new DecisionQualityStore(file).summary().corrections.length, 1);
});

test('observation matches are not counted as failed execution attempts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-quality-'));
  const store = new DecisionQualityStore(path.join(dir, 'quality.json'));
  store.observe({ type: 'rule.triggered', correlationId: 'observe-1', occurredAt: 1000, payload: { ruleId: 'rule-1', dryRun: true } });
  store.observe({ type: 'rule.observed', correlationId: 'observe-1', occurredAt: 1100, payload: {} });
  const metrics = store.summary().metrics;
  assert.equal(metrics.observationMatches, 1);
  assert.equal(metrics.executionAttempts, 0);
  assert.equal(metrics.successRate, null);
  assert.equal(metrics.averageLatencyMs, null);
});

test('execution and verification rates use only real execution attempts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-quality-'));
  const store = new DecisionQualityStore(path.join(dir, 'quality.json'));
  store.observe({ type: 'rule.triggered', correlationId: 'run-ok', occurredAt: 1000, payload: { dryRun: false } });
  store.observe({ type: 'command.requested', correlationId: 'run-ok', occurredAt: 1100, payload: {entityId: 'light.synthetic_verified'} });
  store.observe({ type: 'command.verified', correlationId: 'run-ok', occurredAt: 1200, payload: {entityId: 'light.synthetic_verified'} });
  store.observe({ type: 'rule.triggered', correlationId: 'run-fail', occurredAt: 2000, payload: { dryRun: false } });
  store.observe({ type: 'rule.failed', correlationId: 'run-fail', occurredAt: 2400, payload: {} });
  const metrics = store.summary().metrics;
  assert.equal(metrics.executionAttempts, 2);
  assert.equal(metrics.successRate, 50);
  assert.equal(metrics.verificationRate, 100);
  assert.equal(metrics.averageLatencyMs, 300);
});

function canonicalSummary(t, actions, result = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-quality-canonical-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const store = new DecisionQualityStore(path.join(dir, 'quality.json'));
  const run = {id:'synthetic-run',kind:'structured',definitionId:'synthetic-definition',mode:'auto',status:'succeeded',startedAt:1000,completedAt:1200,actions,result};
  store.connectAutomationRuns({list:()=>[run]});
  return store.summary();
}
test('canonical acceptance and a partial multi-device verification never count as full verification', t => {
  for (const actions of [[], [{status:'completed',verified:false}], [{status:'completed',verified:true},{status:'completed',verified:false}], [{status:'completed',verified:true},{status:'uncertain',verified:true}]]) {
    const summary = canonicalSummary(t, actions);
    assert.equal(summary.metrics.successRate,100,'completion remains a distinct compatibility metric');
    assert.equal(summary.metrics.verificationRate,0);
    assert.equal(summary.metrics.verifiedExecutions,0);
    assert.equal(summary.metrics.completedUnverifiedExecutions,1);
    assert.equal(summary.recent[0].verified,false);
  }
});
test('canonical verification requires all completed actions and no explicit negative aggregate evidence',t=>{
  const actions=[{status:'completed',verified:true},{status:'completed',verified:true}];
  assert.equal(canonicalSummary(t,actions).metrics.verificationRate,100);
  assert.equal(canonicalSummary(t,actions,{verified:false}).metrics.verificationRate,0);
});
test('legacy completed multi-device runs cannot borrow a verified event to hide unverified or missing targets',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-legacy-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const terminal of ['command.accepted_unverified',null]){
    const store=new DecisionQualityStore(path.join(dir,String(terminal)+'.json'));
    const emit=(type,at)=>store.observe({type,correlationId:'synthetic-legacy',occurredAt:at,payload:{dryRun:false}});
    emit('rule.triggered',1000);emit('command.requested',1010);emit('command.requested',1020);emit('command.verified',1100);
    if(terminal)emit(terminal,1110);emit('rule.completed',1200);
    assert.equal(store.summary().metrics.verificationRate,0);
    assert.equal(store.summary().metrics.completedUnverifiedExecutions,1);
  }
});

test('legacy repeated verification of one target cannot cover another requested target',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-targets-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const summaries=(requests,verified)=>{
  const store=new DecisionQualityStore(path.join(dir,Math.random()+'.json'));
  const emit=(type,entityId)=>store.observe({type,correlationId:'synthetic-targets',occurredAt:1000,payload:{dryRun:false,...(entityId?{entityId}:{})}});
  emit('rule.triggered');for(const id of requests)emit('command.requested',id);for(const id of verified)emit('command.verified',id);emit('rule.completed');
  return store.summary().metrics.verificationRate;
 };
 assert.equal(summaries(['light.synthetic_a','light.synthetic_b'],['light.synthetic_a','light.synthetic_a']),0);
 assert.equal(summaries(['light.synthetic_a','light.synthetic_b'],['light.synthetic_b','light.synthetic_a']),100);
 assert.equal(summaries(['light.synthetic_a','light.synthetic_a'],['light.synthetic_a','light.synthetic_a']),0);
 assert.equal(summaries([null,null],[null,null]),0);
});
test('latency excludes missing, reversed, invalid and future timestamps instead of inventing zero durations',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-latency-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=new DecisionQualityStore(path.join(dir,'quality.json'),{now:()=>5000});
 const sample=(startedAt,completedAt)=>({startedAt,completedAt,outcome:'success',dryRun:false,steps:[]});
 const invalid=[sample(1000,undefined),sample(1000,900),sample(NaN,2000),sample(1000,6000),sample(6000,7000),sample(1000,null)];
 store.data.runs=invalid;assert.equal(store.summary().metrics.averageLatencyMs,null);
 store.data.runs=[...invalid,sample(1000,1300)];assert.equal(store.summary().metrics.averageLatencyMs,300);
});

test('a lone legacy verified event preserves completion without claiming complete execution verification', t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-no-request-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=new DecisionQualityStore(path.join(dir,'quality.json'));
 store.observe({type:'rule.triggered',correlationId:'synthetic-no-request',occurredAt:1000,payload:{dryRun:false}});
 store.observe({type:'command.verified',correlationId:'synthetic-no-request',occurredAt:1200,payload:{entityId:'light.synthetic_a'}});
 store.observe({type:'rule.completed',correlationId:'synthetic-no-request',occurredAt:1300,payload:{}});
 const metrics=store.summary().metrics;assert.equal(metrics.completedExecutions,1);assert.equal(metrics.successRate,100);assert.equal(metrics.verifiedExecutions,0);assert.equal(metrics.completedUnverifiedExecutions,1);assert.equal(metrics.verificationRate,0);
});

test('legacy partial failures survive a later target verification until explicit rule completion', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-quality-partial-failure-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'quality.json');
  const store = new DecisionQualityStore(file);
  let at = 1000;
  const emit = (type, entityId) => store.observe({type, correlationId: 'synthetic-partial', occurredAt: at++, payload: {entityId, dryRun: false}});
  emit('rule.triggered');
  emit('command.requested', 'light.synthetic_a');
  emit('command.requested', 'light.synthetic_b');
  emit('command.failed', 'light.synthetic_a');
  emit('command.verified', 'light.synthetic_b');
  for (const current of [store, new DecisionQualityStore(file)]) {
    const metrics = current.summary().metrics;
    assert.equal(metrics.failed, 1);
    assert.equal(metrics.successRate, 0);
    assert.equal(metrics.verifiedExecutions, 0);
  }
  emit('rule.completed');
  const metrics = store.summary().metrics;
  assert.equal(metrics.completedExecutions, 1, 'explicit whole-rule completion retains the legacy contract');
  assert.equal(metrics.verifiedExecutions, 0, 'the failed action still precludes full verification');
});

test('historical JSON and SQLite partial-failure successes are corrected only in the summary view', t => {
  const { RuntimeLedger } = require('../lib/runtime-ledger');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-quality-history-view-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const at = Date.now();
  const historical = {
    correlationId: 'synthetic-historical-partial', startedAt: at - 100, completedAt: at,
    dryRun: false, outcome: 'success', steps: [
      {type: 'command.failed', payload: {entityId: 'light.synthetic_a'}},
      {type: 'command.verified', payload: {entityId: 'light.synthetic_b'}},
    ],
  };
  for (const storage of ['json', 'sqlite']) {
    const file = path.join(dir, storage + '.json');
    const ledger = storage === 'sqlite' ? new RuntimeLedger(path.join(dir, 'runtime.sqlite')) : null;
    try {
      if (ledger) ledger.saveDecisionRun(historical);
      else fs.writeFileSync(file, JSON.stringify({runs: [historical], corrections: []}));
      const before = ledger ? JSON.stringify(ledger.loadDecisionRuns()) : fs.readFileSync(file, 'utf8');
      const store = new DecisionQualityStore(file, {ledger});
      const summary = store.summary();
      assert.equal(summary.metrics.failed, 1, storage);
      assert.equal(summary.metrics.successRate, 0, storage);
      assert.equal(summary.recent[0].outcome, 'failed', storage);
      assert.equal(store.data.runs[0].outcome, 'success', 'loaded historical evidence remains untouched');
      assert.equal(ledger ? JSON.stringify(ledger.loadDecisionRuns()) : fs.readFileSync(file, 'utf8'), before);
      store.data.runs[0].steps.push({type: 'rule.completed'});
      assert.equal(store.summary().metrics.completedExecutions, 1, 'explicit completion retains its contract');
      store.data.runs[0].steps.pop();
      store.data.runs[0].outcome = 'corrected';
      assert.equal(store.summary().recent[0].outcome, 'corrected', 'correction takes precedence over failure evidence');
      assert.equal(store.summary().metrics.correctionRate, 100);
    } finally { if (ledger) ledger.close(); }
  }
});

test('historical completion only supersedes failures preceding it in stored step order', t => {
  const { RuntimeLedger } = require('../lib/runtime-ledger');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-quality-history-order-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const at = Date.now();
  for (const storage of ['json', 'sqlite']) {
    const file = path.join(dir, storage + '-order.json');
    const ledger = storage === 'sqlite' ? new RuntimeLedger(path.join(dir, 'order.sqlite')) : null;
    try {
      for (const [name, types, expected] of [
        ['completion-before-failure', ['rule.triggered', 'rule.completed', 'command.failed', 'command.verified'], 'failed'],
        ['completion-after-failure', ['rule.triggered', 'command.failed', 'rule.completed', 'command.verified'], 'success'],
      ]) {
        const historical = {correlationId: 'synthetic-' + name, startedAt: at - 400, completedAt: at,
          dryRun: false, outcome: 'success', steps: types.map((type, i) => ({type, occurredAt: at - 400 + i * 100}))};
        if (ledger) ledger.saveDecisionRun(historical);
        else fs.writeFileSync(file, JSON.stringify({runs: [historical], corrections: []}));
        const before = ledger ? JSON.stringify(ledger.loadDecisionRuns()) : fs.readFileSync(file, 'utf8');
        const store = new DecisionQualityStore(file, {ledger});
        const result = store.summary().recent.find(run => run.correlationId === historical.correlationId);
        assert.equal(result.outcome, expected, storage + ':' + name);
        assert.equal(ledger ? JSON.stringify(ledger.loadDecisionRuns()) : fs.readFileSync(file, 'utf8'), before);
      }
    } finally { if (ledger) ledger.close(); }
  }
});
