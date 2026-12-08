const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { automationMode } = require('../lib/automation-mode');
const { createAutomationEngine } = require('../lib/services/automation-engine');

function clock() {
  let at = 1000000, sequence = 0, peak = 0;
  const timers = new Map(), errors = [];
  const runtime = createAutomationRuntime({ now: () => at,
    setTimer(fn, delay) {
      const id = ++sequence;
      timers.set(id, { fn, at: at + delay });
      peak = Math.max(peak, timers.size);
      return id;
    }, clearTimer: id => timers.delete(id), onError: error => errors.push(error) });
  return { runtime, errors, peak: () => peak, pending: () => timers.size,
    async advance(ms) {
      at += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= at && timers.delete(id)) timer.fn();
      }
      for (let i = 0; i < 15; i++) await Promise.resolve();
    } };
}
function engine(t, runtime, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-test-'));
  const config = { automation: { enabled: true, rules: [{
    id: 'synthetic-rule', enabled: true, dryRun: true, cooldownSec: 1,
    policy: { durationSec: 1, logic: 'all', conditions: [
      { kind: 'occupancy', space: 'demo', operator: 'eq', value: 'occupied' }] },
  }] } };
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify(config));
  let occupied = true;
  const e = createAutomationEngine({ runtime, config, CONFIG_PATH: file,
    ACTIVITY_HISTORY_PATH: path.join(dir, 'activity.json'),
    HomeState: { emit: event => ({ ...event, id: 'synthetic-event' }),
      snapshot: () => ({ spaces: { demo: { id: 'demo', name: 'demo',
        occupancy: { value: occupied ? 'occupied' : 'vacant', confidence: 1 } } } }) },
    currentAutomationEvidence: () => ({}), ...extra });
  e.load();
  t.after(() => { e.stop(); runtime.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { e, occupy: value => { occupied = value; } };
}

test('modes are fail closed projections and never imply a grant', () => {
  for (const [kind, value] of [['rule', { enabled: true, dryRun: true }],
    ['lighting', { mode: 'observe' }]]) {
    assert.deepEqual(automationMode(kind, value), { mode: 'suggest', canEvaluate: true, canExecute: false });
    assert.equal(automationMode(kind, value, { enabled: false }).mode, 'off');
  }
  for (const [kind, value] of [['rule', { enabled: true, dryRun: false }],
    ['lighting', { mode: 'execute' }]]) {
    assert.equal(automationMode(kind, value).canExecute, true);
    assert.deepEqual(automationMode(kind, value, { blocked: true }),
      { mode: 'auto', canEvaluate: false, canExecute: false });
  }
  for (const [kind, value] of [['rule', { enabled: true }], ['lighting', { mode: 'invalid' }],
    ['lighting', { mode: 'execute', archived: true }], ['unknown', {}]])
    assert.equal(automationMode(kind, value).canExecute, false);
});

test('one scheduler coalesces slow jobs, isolates failure and fences stop/restart', async () => {
  const c = clock(), r = c.runtime;
  let release, calls = 0, valid;
  r.every('lighting:reconcile', 5000, async current => {
    calls++; valid = current;
    await new Promise(resolve => { release = resolve; });
  });
  r.every('other', 5000, () => { throw Error('synthetic'); });
  assert.equal(c.pending(), 0); // construction and registration perform no background work
  r.start(); await c.advance(5000);
  assert.equal(calls, 1); assert.equal(c.errors.length, 1);
  await c.advance(15000); assert.equal(calls, 1);
  const old = r.fence(); r.stop(); r.start();
  assert.equal(valid(), false); assert.equal(old(), false);
  release(); await c.advance(5000);
  assert.equal(calls, 1); assert.equal(c.pending(), 0); assert.equal(c.peak(), 1);
});

test('sustained scenes reset on false and fire once across repeated observations', async () => {
  const c = clock(), r = c.runtime; r.start();
  let runs = 0;
  const update = matched => r.sustain('rule:condition:demo', matched, 1000, () => runs++);
  update(true); await c.advance(500); update(false); await c.advance(1000);
  assert.equal(runs, 0);
  update(true); update(true); await c.advance(1000); update(true); await c.advance(1000);
  assert.equal(runs, 1);
  update(false); update(true); await c.advance(1000); assert.equal(runs, 2);
  assert.equal(c.peak(), 1); r.stop();
});

test('shared runtime deduplicates AI sources and namespaces cooldown claims', () => {
  const r = createAutomationRuntime(); r.start();
  assert.deepEqual(r.entered('rule:vision', ['demo']), ['demo']);
  assert.deepEqual(r.entered('rule:audio', ['demo']), []);
  r.entered('rule:vision', []); r.entered('rule:audio', []);
  assert.deepEqual(r.entered('rule:vision', ['demo']), ['demo']);
  assert.equal(r.claim('rule:demo', 1000), true);
  assert.equal(r.claim('rule:demo', 1000), false);
  assert.equal(r.claim('lighting:demo', 1000), true); r.stop();
});

test('real rule evaluator uses runtime stability and cancels old callbacks on edit or disable', async t => {
  const c = clock(), { e, occupy } = engine(t, c.runtime); c.runtime.start();
  let runs = 0; e._fireRule = async () => { runs++; };
  const event = () => e.handleStateEvent({ type: 'space.occupancy.observed', spaceId:'demo' });
  event(); e.update('synthetic-rule', { enabled: false }); await c.advance(1000);
  assert.equal(runs, 0);
  e.update('synthetic-rule', { enabled: true }); event(); event(); await c.advance(1000);
  assert.equal(runs, 1);
  event(); await c.advance(1000); assert.equal(runs, 1);
  occupy(false); event(); occupy(true); event();
  c.runtime.stop(); await c.advance(1000); assert.equal(runs, 1);
});

test('in-flight rule cannot dispatch after shared runtime stop/restart', async t => {
  const c = clock(); let release, actions = 0;
  const { e } = engine(t, c.runtime, {
    haRequest: () => new Promise(resolve => { release = resolve; }),
    executeServiceSafe: async () => { actions++; return [{ ok: true }]; },
  }); c.runtime.start();
  const rule = e.rules[0]; rule.dryRun = false;
  rule.policy.actionTarget = { entityId: 'light.synthetic', domain: 'light', service: 'turn_on' };
  const pending = e.handleMatches([rule.id], 'synthetic');
  c.runtime.stop(); c.runtime.start(); release({ entity_id: 'light.synthetic', state: 'off' });
  await pending; assert.equal(actions, 0);
});

test('unstructured suggestion calls no HA adapter or speaker', async t => {
  const c = clock(); let models = 0, effects = 0;
  const unexpected = async () => { effects++; throw Error('unexpected effect'); };
  const { e } = engine(t, c.runtime, {
    tryBroadcastIntent: () => ({ matched: false }),
    processNLCommand: async () => { models++; return { understood: true,
      reply: 'synthetic suggestion', actions: [{ domain: 'light', target_keyword: 'synthetic' }] }; },
    haRequest: unexpected, executeServiceSafe: unexpected, speakReply: unexpected,
  }); c.runtime.start(); delete e.rules[0].policy;
  await e.handleMatches(['synthetic-rule'], 'synthetic');
  assert.equal(models, 1); assert.equal(effects, 0);
  assert.equal(e.history[0].dryRun, true);
});


test('event evaluation selects affected policies and ignores snapshot, duplicate, stale or unscoped events', async t => {
  const c = clock(), {e}=engine(t,c.runtime);c.runtime.start();
  e.rules.push({...structuredClone(e.rules[0]),id:'synthetic-other',policy:{conditions:[{kind:'occupancy',space:'other',value:'occupied'}]}});
  const evaluations=[];e.evaluatePolicy=policy=>{evaluations.push(policy.conditions[0].space);return {matched:true,results:[]};};
  let runs=0;e._fireRule=async()=>{runs++;};
  const base={type:'space.occupancy.observed',id:'synthetic-live',spaceId:'demo',occurredAt:Date.now(),observationKind:'change'};
  for(const event of [{...base,observationKind:'snapshot'},{...base,type:'device.state.observed'},{type:'device.state.changed'}])e.handleStateEvent(event);
  assert.equal(c.pending(),0,'snapshot checks may cancel but cannot start a duration');evaluations.length=0;
  e.handleStateEvent(base);e.handleStateEvent(base);e.handleStateEvent({...base,id:'older',occurredAt:base.occurredAt-100});
  assert.deepEqual(evaluations,['demo']);
  await c.advance(1000);assert.equal(runs,1);assert.ok(evaluations.every(space=>space==='demo'));
});
test('event-triggered suggestions remain zero-action and paused runtime cannot execute queued conditions', async t => {
  const c=clock();let effects=0;
  const {e}=engine(t,c.runtime,{haRequest:async()=>{effects++;throw Error('unexpected');},executeServiceSafe:async()=>{effects++;},speakReply:async()=>{effects++;}});c.runtime.start();
  const event=id=>({id,type:'space.occupancy.observed',spaceId:'demo',observationKind:'change',occurredAt:Date.now()});
  e.handleStateEvent(event('first'));await c.advance(1000);assert.equal(e.history[0].dryRun,true);assert.equal(effects,0);
  e.handleStateEvent({...event('vacant'),payload:{value:'vacant'}});
  c.runtime.setPaused(true,c.runtime.records().control().revision);e.handleStateEvent(event('paused'));await c.advance(1000);
  assert.equal(effects,0);
});
test('paused perception cannot re-enter passive model matching paths',async t=>{
  const c=clock(),{e}=engine(t,c.runtime,{config:{perception:{enabled:false},automation:{enabled:true,rules:[{id:'synthetic-vision',enabled:true,dryRun:true,trigger:'vision'}]}}});c.runtime.start();
  let calls=0;e.handleMatches=async()=>{calls++;};
  assert.deepEqual(e.rulesByTrigger('vision'),[]);e.updateMatches('vision',['synthetic-vision'],'synthetic');e.updateMatches('audio',['synthetic-vision'],'synthetic');assert.equal(calls,0);
});


test('snapshot false cancels sustained evidence without allowing snapshot true to start a new duration',async t=>{
  const c=clock(),{e,occupy}=engine(t,c.runtime);e.rules[0].policy.durationSec=10;c.runtime.start();let runs=0;e._fireRule=async()=>{runs++;};
  const change=id=>({id,type:'space.occupancy.observed',spaceId:'demo',observationKind:'change'});
  e.handleStateEvent(change('initial'));await c.advance(3000);occupy(false);e.handleStateEvent({...change('snapshot-false'),observationKind:'snapshot'});
  occupy(true);e.handleStateEvent({...change('snapshot-true'),observationKind:'snapshot'});await c.advance(1000);assert.equal(runs,0);
  e.handleStateEvent(change('new-continuous'));await c.advance(6000);assert.equal(runs,0,'the first 10-second deadline cannot survive a false snapshot');
  await c.advance(4000);assert.equal(runs,1);
});
test('actual identity observations route only to their space without granting member authority',async t=>{
  const c=clock(),{e}=engine(t,c.runtime);c.runtime.start();let evaluations=0;
  e.evaluatePolicy=()=>{evaluations++;return {matched:false,results:[]};};
  e.handleStateEvent({id:'person-identity',type:'person.identity.observed',spaceId:'demo',payload:{personId:'synthetic-unconfirmed'}});
  assert.equal(evaluations,1);assert.equal(e.history.length,0);
  e.handleStateEvent({id:'person-unknown',type:'person.identity.observed',payload:{personId:'synthetic-unconfirmed'}});assert.equal(evaluations,1);
});

test('snapshot invalidation also fences a structured rule already waiting for its target read',async t=>{
  const c=clock();let release,actions=0;
  const {e,occupy}=engine(t,c.runtime,{haRequest:()=>new Promise(resolve=>{release=resolve;}),executeServiceSafe:async()=>{actions++;return [{ok:true}];}});c.runtime.start();
  const rule=e.rules[0];rule.dryRun=false;rule.policy.actionTarget={entityId:'light.synthetic',domain:'light',service:'turn_on'};
  const pending=e.handleMatches([rule.id],'synthetic evidence');assert.equal(typeof release,'function');
  occupy(false);e.handleStateEvent({id:'snapshot-interrupt',type:'space.occupancy.observed',spaceId:'demo',observationKind:'snapshot'});
  release({entity_id:'light.synthetic',state:'off',attributes:{}});await pending;assert.equal(actions,0);
});
