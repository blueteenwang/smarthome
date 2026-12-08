const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createTokenUsage, deploymentOf } = require('../lib/services/token-usage');
function fixture(t, config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-bill-'));
  const filePath = path.join(dir, 'usage.sqlite');
  let timestamp = Date.parse('2026-01-31T23:59:59Z');
  const usage = createTokenUsage({ config, filePath, now: () => timestamp });
  assert.equal(fs.existsSync(filePath), false);
  usage.load();
  t.after(() => { usage.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { usage, filePath, setTime(value) { timestamp = Date.parse(value); } };
}
test('usage survives reopening, isolates identical local and remote models and snapshots prices', t => {
  const config = { llmPricing: { 'fixture-model': { in: 1, out: 2 } } };
  const { usage, filePath } = fixture(t, config);
  usage.record('fixture-model', 'vision_analyze', 1000, 500, { deployment: 'local' });
  usage.record('fixture-model', 'vision_analyze', 1000, 500, { deployment: 'remote' });
  config.llmPricing['fixture-model'] = { in: 100, out: 100 };
  usage.close(); usage.load();
  const result = usage.summary();
  assert.equal(result.totalCalls, 2);
  assert.equal(result.estimatedCostCNY, 2);
  assert.equal(result.byModel.length, 2);
  assert.equal(result.byDeployment.find(r => r.deployment === 'local').estimatedCostCNY, 0);
  assert.equal(result.recent[0].inputRate, 1);
  assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
});
test('missing usage, unknown prices, zero usage and error responses remain visible', t => {
  const { usage } = fixture(t);
  usage.recordFromResponse('unpriced-fixture', 'voice_qa', {}, { deployment: 'remote' });
  usage.recordFromResponse('unpriced-fixture', 'voice_qa', { usage: { prompt_tokens: 0, completion_tokens: 0 } }, { deployment: 'remote', statusCode: 429 });
  usage.recordFromResponse('native-fixture', 'voice_qa', { prompt_eval_count: 10, eval_count: 3 }, { deployment: 'local' });
  const result = usage.summary();
  assert.equal(result.totalCalls, 3);
  assert.equal(result.missingUsageCalls, 1);
  assert.equal(result.unpricedCalls, 2);
  assert.equal(result.errorResponses, 1);
  assert.equal(result.totalTokens, 13);
  assert.equal(result.recent[1].cost, null);
});
test('month and source filtering use UTC boundaries and reject malformed filters', t => {
  const { usage, setTime } = fixture(t);
  usage.record('fixture', 'fixture', 10, 5, { deployment: 'local' });
  setTime('2026-02-01T00:00:00Z');
  usage.record('fixture', 'fixture', 20, 5, { deployment: 'remote' });
  assert.equal(usage.summary({ month: '2026-01' }).totalCalls, 1);
  assert.equal(usage.summary({ month: '2026-02', deployment: 'local' }).totalCalls, 0);
  assert.deepEqual(usage.summary().months, ['2026-02', '2026-01']);
  assert.throws(() => usage.summary({ month: '2026-13' }));
  assert.throws(() => usage.summary({ deployment: 'other' }));
});
test('metadata excludes endpoints, credentials and response content; invalid usage cannot produce negative bills', t => {
  const { usage } = fixture(t, { llmPricing: { fixture: { in: 1, out: 1 } } });
  usage.recordFromResponse('fixture', 'fixture', { usage: { input_tokens: -10, output_tokens: Infinity }, choices: [{ message: { content: 'synthetic private content' } }] }, { endpoint: 'https://api.example.invalid/v1', apiKey: 'synthetic-secret' });
  const result = usage.summary();
  assert.equal(result.missingUsageCalls, 1);
  assert.equal(result.unpricedCalls, 1);
  assert.equal(result.recent[0].cost, null);
  for (const value of ['synthetic-secret', 'api.example.invalid', 'synthetic private content']) assert.ok(!JSON.stringify(result).includes(value));
});
test('deployment classification uses endpoint rather than model name with explicit override', () => {
  for (const endpoint of ['http://localhost:11434/v1', 'http://127.0.0.1/v1', 'http://[::1]/v1', 'http://ollama:11434/v1']) assert.equal(deploymentOf(endpoint), 'local');
  assert.equal(deploymentOf('https://cloud.example.invalid/v1'), 'remote');
  assert.equal(deploymentOf('https://selfhost.example.invalid/v1', 'local'), 'local');
  assert.equal(deploymentOf('http://localhost/v1', 'remote'), 'remote');
  assert.equal(deploymentOf(''), 'unknown');
});
test('timing measurements persist across reopening and missing history stays unknown',t=>{
 const {usage}=fixture(t);
 usage.record('fixture','vision_analyze',10,5,{deployment:'local',latencyMs:2400,frameAgeMs:3100});
 usage.record('fixture','voice_qa',10,5,{deployment:'local'});
 usage.close();usage.load();const result=usage.summary();
 assert.equal(result.latencySamples,1);assert.equal(result.averageLatencyMs,2400);
 assert.equal(result.recent[0].latencyMs,null);assert.equal(result.recent[1].frameAgeMs,3100);
});

test('billing pagination exposes all history with stable snapshots and complete chart aggregates',t=>{
 const {usage}=fixture(t,{llmPricing:{'fixture-model':{in:1,out:1}}});
 for(let i=0;i<237;i++)usage.record('fixture-model','vision_analyze',10,5,{deployment:i%2?'local':'remote'});
 const first=usage.summary({page:1,pageSize:50});assert.equal(first.recent.length,50);assert.equal(first.pagination.totalPages,5);assert.equal(first.totalCalls,237);assert.equal(first.trend.reduce((n,r)=>n+r.calls,0),237);assert.equal(first.trend.reduce((n,r)=>n+r.tokens,0),237*15);
 usage.record('fixture-model','vision_analyze',10,5,{deployment:'remote'});
 const ids=[];for(let page=1;page<=5;page++){const result=usage.summary({page,pageSize:50,snapshotId:first.pagination.snapshotId});ids.push(...result.recent.map(r=>r.id));assert.equal(result.totalCalls,237);assert.equal(result.trend[0].calls,237)}assert.equal(ids.length,237);assert.equal(new Set(ids).size,237);assert.equal(usage.summary().totalCalls,238);
 const last=usage.summary({page:999,pageSize:50,snapshotId:first.pagination.snapshotId});assert.equal(last.pagination.page,5);assert.equal(last.recent.length,37);assert.equal(last.pagination.from,201);assert.equal(last.pagination.to,237);assert.equal(last.pagination.hasNext,false);
 const remote=usage.summary({deployment:'remote',pageSize:25});assert.equal(remote.totalCalls,120);assert.ok(remote.recent.every(r=>r.deployment==='remote'));assert.equal(remote.trend[0].remoteCalls,120);assert.equal(remote.trend[0].localCalls,0);
 for(const input of [{page:0},{page:-1},{page:'1.5'},{pageSize:201},{pageSize:0},{snapshotId:'1 OR 1=1'}])assert.throws(()=>usage.summary(input));
});
test('billing charts choose calendar buckets, retain unpriced counts and handle empty history',t=>{const {usage,setTime}=fixture(t);const empty=usage.summary();assert.deepEqual(empty.trend,[]);assert.equal(empty.pagination.from,0);assert.equal(empty.pagination.to,0);assert.equal(empty.pagination.totalPages,1);usage.record('fixture-unpriced','vision_analyze',100,50,{deployment:'remote'});setTime('2026-06-01T00:00:00Z');usage.record('fixture-local','vision_analyze',10,5,{deployment:'local'});const all=usage.summary();assert.equal(all.trendGrain,'month');assert.deepEqual(all.trend.map(r=>r.period),['2026-01','2026-06']);assert.equal(all.trend[0].unpricedCalls,1);assert.equal(all.trend[0].estimatedCostCNY,0);const month=usage.summary({month:'2026-06'});assert.equal(month.trendGrain,'day');assert.equal(month.trend[0].period,'2026-06-01');assert.equal(month.totalCalls,1);});
