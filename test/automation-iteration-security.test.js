const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createAutomationRunStore } = require('../lib/automation-run-store');
const { createAutomationRuntime } = require('../lib/lifecycle/automation-runtime');
const { createAutomationEngine } = require('../lib/services/automation-engine');
const { createAutomationControlRoutes } = require('../lib/routes/automation-control');
const { createSpeech } = require('../lib/services/speech');

async function flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
function broadcastFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automation-iteration-'));
  const db = new DatabaseSync(':memory:');
  const journal = createAutomationRunStore({ db });
  const runtime = createAutomationRuntime({ journal });
  const config = { automation: { enabled: true, rules: [{ id: 'synthetic-broadcast',
    name: '演示提醒', enabled: true, dryRun: false, action: 'synthetic reminder' }] },
    xiaoai: { enabled: true, defaultSpeaker: 'notify.synthetic', fallbackToLocalSay: true } };
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify(config));
  let failRequest, posts = 0, playback = 0;
  const speech = createSpeech({ config,
    haRequest: async (method, route) => {
      assert.equal(method, 'POST'); assert.equal(route, '/api/services/notify/send_message');
      posts++;
      return new Promise((resolve, reject) => { failRequest = reject; });
    },
    spawn: () => { playback++; return { on() {} }; },
    getVoicePipeline: () => ({ echoGuard: { begin() {}, end() {} } }),
  });
  const engine = createAutomationEngine({ runtime, config, CONFIG_PATH: configPath,
    ACTIVITY_HISTORY_PATH: path.join(dir, 'activity.json'),
    HomeState: { emit: event => ({ ...event, id: 'synthetic-event' }), snapshot: () => ({}) },
    currentAutomationEvidence: () => ({}), speakReply: speech.speakReply,
    tryBroadcastIntent: () => ({ matched: true, text: 'synthetic reminder' }),
  });
  runtime.start(); engine.load();
  t.after(() => { engine.stop(); runtime.stop(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { engine, runtime, posts: () => posts, playback: () => playback,
    fail: () => failRequest(Error('synthetic failed request')) };
}

for (const boundary of ['common-pause', 'rule-revocation', 'stop-restart']) {
  test(`automatic speech cannot start a delayed fallback after ${boundary}`, async t => {
    const f = broadcastFixture(t);
    const pending = f.engine.trigger('synthetic-broadcast');
    await flush(); assert.equal(f.posts(), 1);
    if (boundary === 'common-pause') {
      f.runtime.setPaused(true, f.runtime.records().control().revision);
      f.runtime.setPaused(false, f.runtime.records().control().revision);
    } else if (boundary === 'rule-revocation') {
      f.engine.update('synthetic-broadcast', { enabled: false });
    } else {
      f.engine.stop(); f.runtime.stop(); f.runtime.start(); f.engine.load();
    }
    f.fail(); await pending.catch(() => {}); await flush();
    assert.equal(f.playback(), 0, 'revoked automatic speech must not fall back to local playback');
  });
}

test('manual speech retains its explicitly configured local fallback', async () => {
  let playback = 0;
  const speech = createSpeech({ config: { xiaoai: { defaultSpeaker: 'notify.synthetic', fallbackToLocalSay: true } },
    haRequest: async () => { throw Error('synthetic'); },
    spawn: () => { playback++; return { on() {} }; },
    getVoicePipeline: () => ({ echoGuard: { begin() {}, end() {} } }),
  });
  await speech.notifyXiaoai('synthetic manual reminder');
  assert.equal(playback, 1);
});

test('failed acknowledgement is atomic and remains quarantined after reopening the journal', t => {
  const db = new DatabaseSync(':memory:');
  let journal = createAutomationRunStore({ db });
  t.after(() => db.close());
  const run = journal.begin({ episode: 'synthetic-ack', kind: 'rule', mode: 'auto' }).run;
  journal.acquire(run.id, 'light.synthetic'); journal.interrupt('synthetic-restart');
  db.exec("CREATE TRIGGER synthetic_ack_failure BEFORE INSERT ON automation_target_history BEGIN SELECT RAISE(ABORT, 'synthetic'); END");
  assert.throws(() => journal.resolve('light.synthetic', run.id));
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM automation_targets WHERE uncertain=1').get().count, 1);
  assert.throws(() => journal.control());
  db.exec('DROP TRIGGER synthetic_ack_failure');
  journal = createAutomationRunStore({ db });
  assert.equal(journal.targets().length, 1);
  assert.equal(journal.get(run.id).acknowledgedAt, undefined);
  assert.equal(journal.get(run.id).status, 'uncertain');
});

test('non-admin routes reject before reading records despite spoofed member and target input', async () => {
  let reads = 0;
  const route = createAutomationControlRoutes({ AutomationRuntime: {
    records() { reads++; throw Error('must not inspect private records'); },
    acknowledge() { reads++; throw Error('must not inspect private targets'); },
    setPaused() { reads++; throw Error('must not change private control'); },
  } })[0];
  for (const pathname of ['/api/automation/control', '/api/automation/runs', '/api/automation/targets/acknowledge']) {
    for (const method of ['GET', 'POST']) {
      let code, headers;
      await route.handle({ account: { role: 'member', memberId: 'synthetic-member' }, method,
        async *[Symbol.asyncIterator]() { throw Error('must not parse member body'); } },
      { writeHead(value, values) { code = value; headers = values; }, end() {} },
      { pathname, query: { memberId: 'synthetic-admin', limit: '100' } });
      assert.equal(code, 403); assert.equal(headers['Cache-Control'], 'private, no-store');
    }
  }
  assert.equal(reads, 0);
});

test('the real care-reservation denial never becomes a verified device action', async t => {
  const { createDeviceActions } = require('../lib/services/device-actions');
  const db = new DatabaseSync(':memory:');
  const journal = createAutomationRunStore({ db });
  const runtime = createAutomationRuntime({ journal }); runtime.start();
  t.after(() => { runtime.stop(); db.close(); });
  let deviceCalls = 0;
  const { executeServiceSafe } = createDeviceActions({ config: {},
    isCareReserved: () => true,
    HomeState: { emit: event => ({ ...event, id: 'synthetic-event' }) },
    haRequest: async () => { deviceCalls++; throw Error('reserved target must not dispatch'); },
  });
  const run = journal.begin({ episode: 'synthetic-reserved-denial', kind: 'rule', mode: 'auto' }).run;
  await runtime.execute(run.id,
    { source: 'automation', domain: 'light', service: 'turn_on', correlationId: run.id },
    { entity_id: 'light.synthetic_reserved', state: 'off', attributes: {} }, executeServiceSafe).catch(() => {});
  assert.equal(deviceCalls, 0);
  assert.equal(journal.get(run.id).actions[0].verified, false,
    'a reservation refusal is not evidence that the requested state was verified');
});

function previewFixture(t) {
  const { saveLightingPreview } = require('../lib/lighting-preview');
  const { LightingJournal } = require('../lib/lighting-journal');
  const db = new DatabaseSync(':memory:');
  let journal = createAutomationRunStore({ db, now: () => 100000 });
  let runtime = createAutomationRuntime({ journal });
  let fallbackReads = 0, writes = 0;
  const ledger = {
    lightingRecord() { fallbackReads++; return { payload: { observation: { evidence: {} } } }; },
    latestLightingFeedback: () => null,
    appendEvents() { writes++; },
  };
  t.after(() => db.close());
  const input = { memberId: 'synthetic-owner', spaceId: 'synthetic-room', entityId: 'light.synthetic',
    observation: { mode: 'observe', deviceAction: false, learningEligible: false,
      reason: 'ready', effects: [{ type: 'propose-on', brightness: 40 }], evidence: {} },
    evidenceKey: ['synthetic-evidence', 1] };
  return { db, input, get journal() { return journal; }, get runtime() { return runtime; },
    save: () => saveLightingPreview({ ...input, automationRuntime: runtime }),
    feedback: value => new LightingJournal(ledger, { automationRuntime: runtime }).feedback(value),
    fallbackReads: () => fallbackReads, writes: () => writes,
    reopen() { journal = createAutomationRunStore({ db, now: () => 100000 }); runtime = createAutomationRuntime({ journal }); } };
}

test('preview feedback rejects another member and care-run collisions without legacy fallback', t => {
  const f = previewFixture(t), preview = f.save();
  assert.throws(() => f.feedback({ memberId: 'synthetic-other', observationId: preview.runId, verdict: 'correct' }));
  const care = f.journal.begin({ episode: 'synthetic-care', kind: 'lighting', memberId: 'synthetic-owner', mode: 'auto' }).run;
  f.journal.finish(care.id, 'succeeded');
  assert.throws(() => f.feedback({ memberId: 'synthetic-owner', observationId: care.id, verdict: 'correct' }));
  assert.equal(f.fallbackReads(), 0); assert.equal(f.writes(), 0);
  f.feedback({ memberId: 'synthetic-owner', observationId: preview.runId, verdict: 'correct' });
  assert.equal(f.writes(), 1);
});

test('manual previews remain non-executable while paused and deduplicate after reopening', async t => {
  const f = previewFixture(t);
  f.runtime.start(); f.runtime.setPaused(true, f.journal.control().revision);
  const preview = f.save(), run = f.journal.get(preview.runId);
  assert.equal(run.kind, 'preview'); assert.equal(run.mode, 'suggest');
  assert.equal(run.status, 'suggested'); assert.equal(run.deviceAction, false);
  assert.equal(run.learningEligible, false); assert.deepEqual(run.actions, []);
  f.reopen();
  assert.equal(f.save().runId, preview.runId); assert.equal(f.journal.list().length, 1);
  let calls = 0;
  f.runtime.start(); f.runtime.setPaused(false, f.journal.control().revision);
  await assert.rejects(f.runtime.execute(preview.runId,
    { domain: 'light', service: 'turn_on' }, { entity_id: 'light.synthetic' },
    async () => { calls++; return [{ ok: true, verified: true }]; }));
  assert.equal(calls, 0); assert.deepEqual(f.journal.get(preview.runId).actions, []);
  f.runtime.stop();
});

test('interrupted preview creation never silently completes or starts a new run after reopening', t => {
  const f = previewFixture(t);
  const original = f.journal.finish;
  f.journal.finish = () => { throw Error('synthetic interruption after begin'); };
  assert.throws(() => f.save());
  f.journal.finish = original;
  assert.equal(f.journal.list().length, 1);
  const old = f.journal.list()[0].id;
  f.reopen();
  assert.throws(() => f.save());
  assert.equal(f.journal.list().length, 1);
  assert.equal(f.journal.get(old).status, 'interrupted');
  assert.deepEqual(f.journal.get(old).actions, []);
});

test('preview rechecks evidence age after an asynchronous preference read for the current account', async t => {
  const { LightingObserver } = require('../lib/lighting-observer');
  let now = new Date(2026, 0, 1, 20).getTime(), release;
  const updatedAt = now, value = v => ({ value: v, updatedAt, since: updatedAt - 20000 });
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const runtime = createAutomationRuntime({ journal: createAutomationRunStore({ db, now: () => now }) });
  const calls = [];
  const observer = new LightingObserver({ automationRuntime: runtime, now: () => now,
    readMemories: async user => {
      calls.push(user.memberId);
      await new Promise(resolve => { release = resolve; });
      return [{ id: 'synthetic-memory', kind: 'preference', status: 'active',
        predicate: 'preference.approved', scopeId: 'synthetic-owner', value: 40,
        metadata: { context: { spaceId: 'synthetic-room', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' } } }];
    },
  });
  const pending = observer.observe({ user: { role: 'admin', memberId: 'synthetic-owner' },
    memberId: 'synthetic-other', mode: 'execute', authorize: true, useMyPreference: true,
    spaceId: 'synthetic-room', entityId: 'light.synthetic',
    snapshot: { revision: 1,
      spaces: { 'synthetic-room': { occupancy: value('occupied'), environment: { illuminance: value(20) } } },
      devices: { 'light.synthetic': { domain: 'light', spaceId: 'synthetic-room', state: value('off'),
        attributes: { supported_color_modes: ['brightness'] } } } },
  });
  await flush(); now += 61000; release();
  const preview = await pending;
  assert.deepEqual(calls, ['synthetic-owner']);
  assert.equal(preview.reason, 'unknown-evidence'); assert.deepEqual(preview.effects, []);
  assert.equal(preview.mode, 'observe'); assert.equal(preview.deviceAction, false);
  const run = runtime.records().get(preview.runId);
  assert.equal(run.memberId, 'synthetic-owner'); assert.equal(run.mode, 'suggest');
  assert.deepEqual(run.actions, []);
});
