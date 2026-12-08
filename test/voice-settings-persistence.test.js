const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createVoiceRoutes } = require('../lib/routes/voice');
test('failed persistence cannot start recording or claim that a stop was durably saved', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-voice-config-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let starts = 0, stops = 0;
  const config = { voiceControl: { enabled: false } };
  const routes = createVoiceRoutes({ CONFIG_PATH: directory, config, VoicePipeline: {
    start: () => { starts++; }, stop: () => { stops++; return true; }, status: () => ({ enabled: config.voiceControl.enabled }),
  } });
  async function call(pathname) { let status, body; const req = { method: 'POST' };
    await routes.find(r => r.matches(req, pathname)).handle(req, { writeHead: code => { status = code; }, end: text => { body = JSON.parse(text); } }, { pathname });
    return { status, body };
  }
  const start = await call('/api/voice/start');
  assert.equal(start.status, 503); assert.equal(starts, 0); assert.equal(config.voiceControl.enabled, false);
  config.voiceControl.enabled = true;
  const stop = await call('/api/voice/stop');
  assert.equal(stop.status, 503); assert.equal(stops, 1); assert.equal(config.voiceControl.enabled, false);
  assert.equal(stop.body.stopped, true); assert.equal(stop.body.persisted, false);
});
