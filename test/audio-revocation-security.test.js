const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPeriodicTasks } = require('../lib/lifecycle/periodic-tasks');
const { createVoicePipeline } = require('../lib/services/voice-pipeline');
const settle = () => new Promise(resolve => setImmediate(resolve));
function periodicFixture(t) {
  const intervals = [], timeouts = [];
  let complete, uploads = 0;
  const config = { camera: { captureIntervalSec: 60 }, audio: { enabled: true } };
  const timers = { setInterval(fn, delay) { const item = { fn, delay }; intervals.push(item); return item; },
    clearInterval() {}, setTimeout(fn, delay) { const item = { fn, delay }; timeouts.push(item); return item; }, clearTimeout() {} };
  const task = createPeriodicTasks({ config, timers,
    SNAPSHOT_PATH: require('node:path').join(require('node:os').tmpdir(), 'synthetic-' + require('node:crypto').randomUUID() + '.jpg'),
    MediaHub: { status: () => ({ running: true, configured: false }) }, Vision: {},
    refreshSnapshot: async () => false, sampleEnvHistory: async () => {},
    captureAll: () => new Promise(resolve => { complete = resolve; }),
    transcribeAudio: async () => { uploads++; } });
  task.start(); t.after(() => task.stop());
  return { config, task, intervals, timeouts, uploads: () => uploads,
    capture: () => intervals.find(item => item.delay === 60000).fn(), complete: () => complete({ video: true, audio: true }) };
}
test('audio revoked during capture cannot schedule or send the completed recording', async t => {
  const f = periodicFixture(t); f.capture(); f.config.audio.enabled = false; f.complete(); await settle();
  for (const timer of f.timeouts.filter(item => item.delay === 2000)) timer.fn();
  await settle(); assert.equal(f.uploads(), 0);
});
test('audio revoked after capture but before its upload callback cannot be uploaded', async t => {
  const f = periodicFixture(t); f.capture(); f.complete(); await settle();
  f.config.audio.enabled = false;
  for (const timer of f.timeouts.filter(item => item.delay === 2000)) timer.fn();
  await settle(); assert.equal(f.uploads(), 0);
});
test('audio capture from a stopped generation cannot upload after loops restart', async t => {
  const f = periodicFixture(t); f.capture(); f.task.stop(); f.task.start(); f.complete(); await settle();
  for (const timer of f.timeouts.filter(item => item.delay === 2000)) timer.fn();
  await settle(); assert.equal(f.uploads(), 0);
});
function voiceFixture(t, ...values) {
  const enabled = values.length ? values[0] : true;
  const children = []; let uploads = 0;
  const config = { voiceControl: { audioSource: 'local', wakeWords: ['synthetic'],
    ...(enabled === undefined ? {} : { enabled }), vad: { minSpeechMs: 100, partialIntervalMs: 100 } } };
  const pipeline = createVoicePipeline({ config, media: {}, conversation: {}, commands: {},
    speech: { pcmToWav: () => Buffer.from('synthetic-wave'), asrTranscribe: async () => { uploads++; return ''; } },
    spawn() { const child = new EventEmitter(); child.pid = children.length + 1;
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
      children.push(child); return child; } });
  t.after(() => { config.voiceControl.enabled = false; pipeline.stop(); });
  return { config, pipeline, children, uploads: () => uploads };
}
test('voice missing or nonboolean enabled never starts a recording pipeline', t => {
  for (const enabled of [undefined, false, 'false', 1]) {
    const f = voiceFixture(t, enabled);
    assert.equal(f.pipeline.start('local'), false);
    assert.equal(f.children.length, 0);
  }
});
test('voice stop while an automatic restart is queued prevents that old callback from recording', t => {
  const callbacks = [];
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => { const timer = { fn, delay }; callbacks.push(timer); return timer; });
  const f = voiceFixture(t); assert.equal(f.pipeline.start('local'), true);
  f.children[0].emit('exit', 1);
  assert.equal(f.pipeline.running, false);
  f.config.voiceControl.enabled = false; f.pipeline.stop();
  for (const timer of callbacks.filter(item => item.delay === 5000)) timer.fn();
  assert.equal(f.children.length, 1);
  assert.equal(f.pipeline.running, false);
});
test('stale PCM callbacks after voice stop cannot initiate partial or final ASR', async t => {
  const f = voiceFixture(t); assert.equal(f.pipeline.start('local'), true);
  const old = f.children[0];
  f.config.voiceControl.enabled = false; f.pipeline.stop();
  const frame = Buffer.alloc(3200); for (let i = 0; i < frame.length; i += 2) frame.writeInt16LE(20000, i);
  old.stdout.emit('data', frame); old.stdout.emit('data', frame); old.stdout.emit('data', frame);
  await settle(); assert.equal(f.uploads(), 0);
});
test('manual audio capture requires the same explicit opt-in before any recording', async () => {
  const { createVoiceRoutes } = require('../lib/routes/voice');
  for (const enabled of [undefined, false, 'true']) {
    let captures = 0, uploads = 0, code;
    const config = enabled === undefined ? {} : { audio: { enabled } };
    const routes = createVoiceRoutes({ config, captureAll: async () => { captures++; return { audio: true }; }, transcribeAudio: async () => { uploads++; } });
    const req = { method: 'POST' }, pathname = '/api/audio/capture';
    await routes.find(route => route.matches(req, pathname)).handle(req, { writeHead(status) { code = status; }, end() {} }, { pathname });
    assert.equal(code, 409); assert.equal(captures, 0); assert.equal(uploads, 0);
  }
});
test('manual audio capture cannot upload from its delayed callback after opt-in is withdrawn', async t => {
  const { createVoiceRoutes } = require('../lib/routes/voice');
  const callbacks = [];
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => { const timer = { fn, delay }; callbacks.push(timer); return timer; });
  let uploads = 0;
  const config = { audio: { enabled: true } };
  const routes = createVoiceRoutes({ config, captureAll: async () => ({ audio: true }), transcribeAudio: async () => { uploads++; } });
  const req = { method: 'POST' }, pathname = '/api/audio/capture';
  await routes.find(route => route.matches(req, pathname)).handle(req, { writeHead() {}, end() {} }, { pathname });
  await settle(); config.audio.enabled = false;
  for (const timer of callbacks.filter(item => item.delay === 500)) timer.fn();
  await settle(); assert.equal(uploads, 0);
});
function transcriptionFixture(t, enabled) {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-audio-transcription-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'synthetic.wav'); fs.writeFileSync(file, Buffer.from('synthetic-audio-bytes'));
  const config = { audio: { enabled }, ai: { apiKey: 'synthetic-token' } };
  const bills = [], matches = [];
  const engine = { promptFragment: () => '', updateMatches: (...args) => matches.push(args) };
  const transcription = require('../lib/services/audio-transcription').createAudioTranscription({ AUDIO_PATH: file,
    config, AutomationEngine: engine, TokenUsage: { recordFromResponse: (...args) => bills.push(args) } });
  return { config, engine, bills, matches, transcription };
}
test('central audio transcription never creates HTTPS requests without explicit opt-in', async t => {
  let requests = 0;
  t.mock.method(require('node:https'), 'request', () => { requests++; throw Error('unexpected real transport'); });
  for (const enabled of [undefined, false, 'true', 1]) {
    const f = transcriptionFixture(t, enabled);
    await assert.rejects(f.transcription.transcribeAudio(), { code: 'AUDIO_ANALYSIS_DISABLED' });
    assert.equal(f.bills.length, 0); assert.equal(f.matches.length, 0); assert.deepEqual(f.transcription.transcripts, []);
  }
  assert.equal(requests, 0);
});
test('central audio transcription rechecks opt-in before creating and writing the upload', async t => {
  let requests = 0, writes = 0, destroyed = 0;
  const f = transcriptionFixture(t, true);
  t.mock.method(require('node:https'), 'request', () => {
    requests++; f.config.audio.enabled = false;
    const req = new EventEmitter(); req.write = () => { writes++; }; req.end = () => {};
    req.destroy = () => { destroyed++; }; return req;
  });
  f.engine.promptFragment = () => { f.config.audio.enabled = false; return ''; };
  await assert.rejects(f.transcription.transcribeAudio(), { code: 'AUDIO_ANALYSIS_DISABLED' });
  assert.equal(requests, 0);
  f.config.audio.enabled = true; f.engine.promptFragment = () => '';
  await assert.rejects(f.transcription.transcribeAudio(), { code: 'AUDIO_ANALYSIS_DISABLED' });
  assert.equal(requests, 1); assert.equal(writes, 0); assert.equal(destroyed, 1);
});
test('audio withdrawn after send remains billable but cannot retain a transcript or trigger rules', async t => {
  const f = transcriptionFixture(t, true); let receive, writes = 0, ended = 0;
  t.mock.method(require('node:https'), 'request', (_options, callback) => {
    receive = callback; const req = new EventEmitter(); req.write = () => { writes++; }; req.end = () => { ended++; }; return req;
  });
  const work = f.transcription.transcribeAudio();
  const rejected = assert.rejects(work, { code: 'AUDIO_ANALYSIS_DISABLED' });
  assert.equal(writes, 1); assert.equal(ended, 1);
  f.config.audio.enabled = false;
  const res = new EventEmitter(); res.statusCode = 200; receive(res);
  res.emit('data', JSON.stringify({ usage: { input_tokens: 12, output_tokens: 5 }, output: { choices: [{ message: { content: [{ text: JSON.stringify({ has_speech: true, text: 'Synthetic private words', matched_rules: ['synthetic-rule'] }) }] } }] } }));
  res.emit('end'); await rejected;
  assert.equal(f.bills.length, 1);
  assert.equal(f.bills[0][1], 'audio_transcribe');
  assert.deepEqual(f.bills[0][2].usage, { input_tokens: 12, output_tokens: 5 });
  assert.equal(f.bills[0][3].deployment, 'remote');
  assert.equal(f.matches.length, 0); assert.deepEqual(f.transcription.transcripts, []);
});
test('explicitly enabled central audio transcription retains its normal result and rule evaluation', async t => {
  const f = transcriptionFixture(t, true); let receive;
  t.mock.method(require('node:https'), 'request', (_options, callback) => {
    receive = callback; const req = new EventEmitter(); req.write = () => {}; req.end = () => {}; return req;
  });
  const work = f.transcription.transcribeAudio(), res = new EventEmitter(); res.statusCode = 200; receive(res);
  res.emit('data', JSON.stringify({ output: { choices: [{ message: { content: [{ text: JSON.stringify({ has_speech: false, text: 'Synthetic sound', matched_rules: [] }) }] } }] } }));
  res.emit('end');
  assert.equal((await work).text, 'Synthetic sound');
  assert.equal(f.transcription.transcripts.length, 1);
  assert.equal(f.bills.length, 1); assert.equal(f.matches.length, 1);
});
