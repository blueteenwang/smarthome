const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { applySettingsPatch } = require('../lib/settings-patch');
const source = fs.readFileSync('index-world.html', 'utf8');
const start = source.indexOf('let settingsSavePending=false;');
const end = source.indexOf('\nconst closeRestartConfirm=', start);
assert.ok(start >= 0 && end > start, 'exercise the actual settings save handler');
function fixture(panel, intercept = async () => {}) {
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { value: '', checked: false, disabled: false, textContent: '保存当前设置', dataset: {} });
    return nodes.get(selector);
  };
  node('.settings-nav button.active').dataset.settings = panel;
  const values = { haUrl: 'https://synthetic-new.invalid', haToken: 'synthetic-ha-new', aiKey: 'synthetic-ai-new',
    aiBaseUrl: 'https://synthetic-model.invalid/v1', modelDeployment: 'local', visionModel: 'synthetic-vision',
    commandModel: 'synthetic-command', asrModelAI: 'synthetic-asr', analysisIntervalVision: '30',
    analysisPrompt: 'Synthetic vision prompt', qaPrompt: 'Synthetic QA prompt' };
  for (const [id, value] of Object.entries(values)) node('#' + id).value = value;
  const state = { settings: {
    homeAssistant: { url: 'https://synthetic-old.invalid', configured: true },
    llm: { baseUrl: 'https://synthetic-old-model.invalid', deployment: 'remote', visionModel: 'synthetic-old', analysisIntervalSec: 60 },
    camera: { previewFps: 10 }, availableModels: ['synthetic-readonly'], pricing: { synthetic: {} },
  } };
  let config = { homeAssistant: { url: 'https://synthetic-old.invalid', token: 'synthetic-ha-old' },
    ai: { apiKey: 'synthetic-ai-old', model: 'synthetic-old', analysisIntervalSec: 60 },
    perception: { enabled: false }, voiceControl: { enabled: false } };
  const calls = [], messages = [];
  const api = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, method: options.method, body });
    await intercept(url, body, calls.length);
    if (url === '/api/settings') config = applySettingsPatch(config, body);
    return { saved: true, message: '设置已保存，正在重新核对HA设备归属；自动化需重新授权' };
  };
  const context = vm.createContext({ $, state, api, toast: message => messages.push(message),
    document: { getElementById: id => node('#' + id) } });
  vm.runInContext(source.slice(start, end), context);
  // Run the real integration wrapper too: it disables the button before
  // calling the inner handler, so disabled cannot serve as an in-flight guard.
  const integration = fs.readFileSync('ui-integration.js', 'utf8');
  const wrapperStart = integration.indexOf('  const globalSave = document.getElementById("saveSettings"),');
  const wrapperEnd = integration.indexOf('\n  selectSetting(', wrapperStart);
  assert.ok(wrapperStart >= 0 && wrapperEnd > wrapperStart);
  vm.runInContext(integration.slice(wrapperStart, wrapperEnd), context);
  function $(selector) { return node(selector); }
  return { node, state, calls, messages, config: () => config, save: () => node('#saveSettings').onclick() };
}

test('family connection saves only HA fields; model drafts and read-only GET fields stay out', async () => {
  const f = fixture('connect');
  await f.save();
  assert.deepEqual(f.calls, [{ url: '/api/settings', method: 'PUT', body: { homeAssistant: { url: 'https://synthetic-new.invalid', token: 'synthetic-ha-new' } } }]);
  assert.equal(f.config().ai.apiKey, 'synthetic-ai-old');
  assert.equal(f.node('#aiKey').value, 'synthetic-ai-new');
  assert.equal(f.node('#haToken').value, '');
  assert.equal(f.config().perception.enabled, false);
  assert.match(f.messages[0], /重新授权/);
});

test('AI saves only owned LLM fields plus prompts, including ASR, without HA or perception changes', async () => {
  const f = fixture('ai');
  await f.save();
  assert.deepEqual(f.calls, [
    { url: '/api/settings', method: 'PUT', body: { llm: { deployment: 'local', visionModel: 'synthetic-vision', commandModel: 'synthetic-command', asrModel: 'synthetic-asr', baseUrl: 'https://synthetic-model.invalid/v1', apiKey: 'synthetic-ai-new' } } },
    { url: '/api/prompts', method: 'PUT', body: { analysisPrompt: 'Synthetic vision prompt', qaSystemPrompt: 'Synthetic QA prompt' } },
  ]);
  assert.equal(f.config().voiceControl.asrModel, 'synthetic-asr');
  assert.equal(f.config().homeAssistant.token, 'synthetic-ha-old');
  assert.equal(f.config().perception.enabled, false);
  assert.equal(f.config().voiceControl.enabled, false);
  assert.equal(f.node('#haToken').value, 'synthetic-ha-new');
  assert.equal(f.node('#aiKey').value, '');
  assert.equal(f.state.settings.llm.apiKey, undefined);
});

test('legacy vision saves only interval and cannot change model, credentials or background sensing', async () => {
  const f = fixture('vision');
  await f.save();
  assert.deepEqual(f.calls, [{ url: '/api/settings', method: 'PUT', body: { llm: { analysisIntervalSec: 30 } } }]);
  assert.equal(f.config().ai.model, 'synthetic-old');
  assert.equal(f.config().perception.enabled, false);
  assert.equal(f.node('#aiKey').value, 'synthetic-ai-new');
  assert.equal(f.node('#haToken').value, 'synthetic-ha-new');
});

test('empty or whitespace credential drafts are omitted and preserve existing stored secrets', async () => {
  for (const panel of ['connect', 'ai']) {
    for (const empty of ['', '   ']) {
      const f = fixture(panel);
      f.node(panel === 'connect' ? '#haToken' : '#aiKey').value = empty;
      await f.save();
      const patch = f.calls[0].body;
      assert.equal(Object.hasOwn(patch.homeAssistant || {}, 'token'), false);
      assert.equal(Object.hasOwn(patch.llm || {}, 'apiKey'), false);
      assert.equal(f.config().homeAssistant.token, 'synthetic-ha-old');
      assert.equal(f.config().ai.apiKey, 'synthetic-ai-old');
    }
  }
});

test('failed saves preserve form and cached settings, restore button and can be retried in every panel', async () => {
  for (const panel of ['connect', 'ai', 'vision']) {
    let fail = true;
    const f = fixture(panel, async () => { if (fail) throw Error('Synthetic storage unavailable'); });
    const before = JSON.stringify(f.state.settings);
    await f.save();
    assert.equal(JSON.stringify(f.state.settings), before);
    assert.equal(f.node('#haToken').value, 'synthetic-ha-new');
    assert.equal(f.node('#aiKey').value, 'synthetic-ai-new');
    assert.equal(f.node('#analysisIntervalVision').value, '30');
    assert.equal(f.node('#saveSettings').disabled, false);
    assert.equal(f.node('#saveSettings').textContent, '保存当前设置');
    assert.match(f.messages[0], /保存失败/);
    fail = false;
    await f.save();
    assert.ok(f.calls.length >= 2);
    assert.match(f.messages.at(-1), /已.*保存/);
  }
});

test('partial AI prompt failure is reported truthfully and retains all drafts for retry', async () => {
  let fail = true;
  const f = fixture('ai', async url => { if (url === '/api/prompts' && fail) throw Error('Synthetic prompt write failed'); });
  await f.save();
  assert.match(f.messages[0], /模型设置已保存，提示词未保存/);
  assert.equal(f.node('#aiKey').value, 'synthetic-ai-new');
  assert.equal(f.node('#analysisPrompt').value, 'Synthetic vision prompt');
  fail = false;
  await f.save();
  assert.equal(f.node('#aiKey').value, '');
});

test('saving is single-flight and an invalid vision interval cannot send a write', async () => {
  let release;
  const f = fixture('connect', () => new Promise(resolve => { release = resolve; }));
  const pending = f.save();
  assert.equal(f.node('#saveSettings').disabled, true);
  await f.save();
  assert.equal(f.calls.length, 1);
  release(); await pending;
  for (const value of ['', '0', '9', 'NaN']) {
    const invalid = fixture('vision');
    invalid.node('#analysisIntervalVision').value = value;
    await invalid.save();
    assert.equal(invalid.calls.length, 0);
    assert.match(invalid.messages[0], /至少为 10 秒/);
  }
});
