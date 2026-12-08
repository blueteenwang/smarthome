const test = require('node:test'), assert = require('node:assert/strict');
const { createVoicePipeline } = require('../lib/services/voice-pipeline');
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
async function until(predicate) { for (let index = 0; index < 40; index++) { if (predicate()) return; await Promise.resolve(); } assert.fail('synthetic stage was not reached'); }
function fixture(t, changes = {}) {
 const counters = { parse: 0, execute: 0, naturalize: 0, speak: 0, activity: 0, asr: 0 }, guards = [], events = [];
 const config = { voiceControl: { enabled: true, audioSource: 'rtsp', wakeWords: ['Synthetic'], semanticGate: true }, rooms: [] };
 const conversation = { isActive: () => false, start() {}, touch() {}, shouldExit: () => false, end() {}, lastUserText: () => '', addExchange() {}, messages: () => [], status: () => ({}) };
 const commands = {
  AutomationEngine: { recordActivity() { counters.activity++; } },
  answerLocalHomeQuestion: async () => null, answerVisualQuestion: async () => null, chitchatLLM: async () => ({ ok: true, reply: 'Synthetic reply' }),
  looksLikeCommand: () => true, matchWakeWord: () => ({ matched: true, wakeWord: 'Synthetic', remainder: 'Synthetic turn on' }),
  tryBroadcastIntent: () => ({ matched: false }), fuzzyKeywordMatch: () => true,
  processNLCommand: async () => { counters.parse++; return { understood: true, actions: [{ domain: 'light', service: 'turn_on', target_keyword: 'synthetic' }], reply: 'Synthetic accepted' }; },
  haRequest: async () => [{ entity_id: 'light.synthetic_a', attributes: { friendly_name: 'Synthetic A' } }, { entity_id: 'light.synthetic_b', attributes: { friendly_name: 'Synthetic B' } }],
  executeServiceSafe: async action => { counters.execute++; guards.push(action.evidenceGuard); action.evidenceGuard(); return [{ ok: true, verified: true }]; },
  naturalizeReply: async () => { counters.naturalize++; return 'Synthetic result'; },
  ...changes.commands,
 };
 const speech = { pcmToWav: buffer => buffer, asrTranscribe: async () => { counters.asr++; return 'Synthetic turn on'; }, speakReply(_text, _kind, options) { counters.speak++; guards.push(options.guard); }, ...changes.speech };
 const pipeline = createVoicePipeline({ config, commands, conversation, speech, media: { audioUnavailable: false, subscribeAudio() {}, unsubscribeAudio() {} }, spawn() { throw Error('synthetic fixture never opens a microphone'); } });
 pipeline.sseClients.add({ write: data => events.push(data) });
 pipeline.start('rtsp');
 t.after(() => pipeline.stop());
 return { pipeline, config, counters, guards, events, revoke() { config.voiceControl.enabled = false; pipeline.stop(); } };
}
test('a final ASR response cannot resume a stopped and freshly restarted listening generation', async t => {
 const result = deferred(); let asr = 0;
 const f = fixture(t, { speech: { asrTranscribe: () => { asr++; return result.promise; } } });
 const pending = f.pipeline._processUtterance(Buffer.alloc(10)); assert.equal(asr, 1);
 f.revoke(); f.config.voiceControl.enabled = true; assert.equal(f.pipeline.start('rtsp'), true);
 const count = f.events.length; result.resolve('Synthetic turn on'); await pending;
 assert.equal(f.counters.parse, 0); assert.equal(f.counters.execute, 0); assert.equal(f.counters.speak, 0); assert.equal(f.events.length, count);
});
test('stop during command-model parsing prevents every subsequent device query or dispatch', async t => {
 const parsed = deferred(); let entered = false, reads = 0;
 const f = fixture(t, { commands: { processNLCommand: () => { entered = true; return parsed.promise; }, haRequest: async () => { reads++; return []; } } });
 const pending = f.pipeline._processUtterance(Buffer.alloc(10)); await until(() => entered);
 f.revoke(); parsed.resolve({ understood: true, actions: [{ domain: 'light', service: 'turn_on' }] }); await pending;
 assert.equal(reads, 0); assert.equal(f.counters.execute, 0); assert.equal(f.counters.speak, 0); assert.equal(f.pipeline.state, 'idle');
});
test('stop after a state lookup was sent prevents its late result from selecting or operating devices', async t => {
 const states = deferred(); let entered = false;
 const f = fixture(t, { commands: { haRequest: () => { entered = true; return states.promise; } } });
 const pending = f.pipeline._processUtterance(Buffer.alloc(10)); await until(() => entered);
 f.revoke(); states.resolve([{ entity_id: 'light.synthetic', attributes: { friendly_name: 'Synthetic' } }]); await pending;
 assert.equal(f.counters.execute, 0); assert.equal(f.counters.speak, 0);
});
test('a generation guard reaches every physical POST and stops remaining targets after a pending action settles', async t => {
 const completed = deferred(); let started = 0, sentGuard;
 const f = fixture(t, { commands: { executeServiceSafe: action => { started++; sentGuard = action.evidenceGuard; sentGuard(); return completed.promise; } } });
 const pending = f.pipeline._processUtterance(Buffer.alloc(10)); await until(() => started === 1);
 f.revoke(); assert.throws(sentGuard, { code: 'VOICE_CONSENT_REVOKED' });
 completed.resolve([{ ok: true, verified: true }]); await pending;
 assert.equal(started, 1); assert.equal(f.counters.naturalize, 0); assert.equal(f.counters.speak, 0); assert.equal(f.counters.activity, 0);
});
test('late narration cannot emit a reply or record a successful voice activity after consent is stopped', async t => {
 const reply = deferred(); let entered = false;
 const f = fixture(t, { commands: { naturalizeReply: () => { entered = true; return reply.promise; } } });
 const pending = f.pipeline._processUtterance(Buffer.alloc(10)); await until(() => entered);
 f.revoke(); const events = f.events.length; reply.resolve('Synthetic completed'); await pending;
 assert.equal(f.counters.speak, 0); assert.equal(f.counters.activity, 0); assert.equal(f.events.length, events); assert.equal(f.pipeline.state, 'idle');
});
test('enabled must be explicitly true and partial/final ASR cannot be sent while listening is withdrawn', async t => {
 const f = fixture(t); f.revoke();
 assert.equal(f.pipeline.start('rtsp'), false); assert.equal(f.pipeline.start('rtsp', true), false);
 f.config.voiceControl.enabled = undefined; assert.equal(f.pipeline.start('rtsp'), false);
 await f.pipeline._processUtterance(Buffer.alloc(10)); f.pipeline._runPartialAsr(Buffer.alloc(10));
 assert.equal(f.counters.asr, 0); assert.equal(f.counters.parse, 0);
});

test('explicitly enabled listening retains command parsing, guarded device operation and guarded narration', async t => {
 const f = fixture(t);
 await f.pipeline._processUtterance(Buffer.alloc(10));
 assert.equal(f.counters.asr, 1); assert.equal(f.counters.parse, 1); assert.equal(f.counters.execute, 2);
 assert.equal(f.counters.naturalize, 1); assert.equal(f.counters.speak, 1); assert.equal(f.counters.activity, 1);
 assert.equal(f.pipeline.state, 'listening');
 assert.equal(f.guards.length, 3); assert.ok(f.guards.every(guard => typeof guard === 'function'));
 const outputGuard = f.guards[2]; assert.equal(outputGuard(), true);
 f.revoke(); assert.equal(outputGuard(), false);
});
