const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('index-world.html', 'utf8');
function setup(api, confirm = async () => true) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {
      disabled: false, attrs: {}, textContent: '', innerHTML: '',
      setAttribute(key, value) { this.attrs[key] = value; },
      removeAttribute(key) { delete this.attrs[key]; },
    });
    return nodes.get(id);
  };
  const state = {}, messages = [];
  const context = vm.createContext({ state, api, $: node, toast: value => messages.push(value),
    HomeAutomations: {create: () => ({load: async () => {const data=await api('/api/automations');node('#automationWorkspace').innerHTML=(data.definitions||[]).map(d=>d.name).join(' ');return true;}})}, esc: String, HomeUI: { confirm }, document: { querySelectorAll: () => [] }, renderHistory() {} });
  const loadStart = source.indexOf('function renderAutomationControl(');
  const loadEnd = source.indexOf('let voiceEvents=', loadStart);
  const actionStart = source.indexOf("$('#automationToggle').onclick=async()=>{");
  const actionEnd = source.indexOf(";$('#memoryRefresh').onclick=", actionStart);
  const historyStart = source.indexOf('async function loadHistory(){');
  const historyEnd = source.indexOf('\nfunction homeMetricLabel(', historyStart);
  for (const [name, start, end] of [['control', loadStart, loadEnd], ['control action', actionStart, actionEnd], ['history', historyStart, historyEnd]])
    assert.ok(start >= 0 && end > start, `${name} fixture requires ordered JavaScript boundaries`);
  vm.runInContext(source.slice(loadStart, loadEnd) + '\n' + source.slice(actionStart, actionEnd) +
    '\n' + source.slice(historyStart, historyEnd), context);
  return { context, state, messages, node, loadRules: () => context.loadRules(),
    click: () => node('#automationToggle').onclick() };
}
const rules = { definitions: [{ id: 'synthetic-rule', name: '演示自动化', mode: 'suggest', revision: 1 }] };

test('control failure preserves rule display and offers read-only retry', async () => {
  let reads = 0, posts = 0;
  const app = setup(async (url, options) => {
    if (options?.method === 'POST') posts++;
    if (url === '/api/automations') return rules;
    if (++reads === 1) throw Error('synthetic connection failure');
    return { paused: false, revision: 1 };
  });
  await app.loadRules();
  assert.match(app.node('#automationWorkspace').innerHTML, /演示自动化/);
  assert.equal(app.state.automationControl, null);
  assert.equal(app.node('#automationToggle').textContent, '重试自动化连接');
  await app.click();
  assert.equal(posts, 0);
  assert.equal(app.node('#automationToggle').textContent, '暂停家庭自动化');
});

test('slow control requests never delay rendering the available rules', async () => {
  let release;
  const app = setup(async url => url === '/api/automations' ? rules : new Promise(resolve => { release = resolve; }));
  const pending = app.loadRules();
  await new Promise(setImmediate);
  assert.match(app.node('#automationWorkspace').innerHTML, /演示自动化/);
  release({ paused: true, revision: 2 }); await pending;
});

test('cancelled resume sends no state change and retains paused state', async () => {
  let posts = 0;
  const app = setup(async (url, options) => {
    if (options?.method === 'POST') posts++;
    return url === '/api/automations' ? rules : { paused: true, revision: 2 };
  }, async () => false);
  await app.loadRules(); await app.click();
  assert.equal(posts, 0); assert.equal(app.state.automationControl.paused, true);
  assert.equal(app.node('#automationToggle').disabled, false);
});

test('revision conflict never retries the write and refreshes current state', async () => {
  let posts = 0;
  const app = setup(async (url, options) => {
    if (options?.method === 'POST') { posts++; throw Error('状态已变化，请刷新'); }
    return url === '/api/automations' ? rules : { paused: true, revision: 3 };
  });
  await app.loadRules(); await app.click();
  assert.equal(posts, 1); assert.equal(app.state.automationControl.revision, 3);
  assert.match(app.messages.join(' '), /状态已变化/);
});

test('successful state change distinguishes a subsequent rule refresh failure', async () => {
  let reads = 0;
  const app = setup(async (url, options) => {
    if (url === '/api/automations') { if (++reads > 1) throw Error('synthetic list failure'); return rules; }
    return { paused: options?.method === 'POST', revision: options?.method === 'POST' ? 2 : 1 };
  });
  await app.loadRules(); await app.click();
  assert.match(app.messages.join(' '), /已暂停/);
  assert.match(app.messages.join(' '), /运行状态已更新，但自动化列表未刷新/);
});

test('partial acknowledgement failure refreshes targets so retry skips already acknowledged ones', async () => {
  let remaining = ['light.synthetic-a', 'light.synthetic-b'], fail = true;
  const posted = [];
  const app = setup(async (url, options) => {
    if (url.includes('timeline')) return { definitionId:null,timeline: [{ id: 'synthetic-run', lockedTargets: [...remaining] }] };
    const input = JSON.parse(options.body); posted.push(input.entityId);
    if (input.entityId.endsWith('-b') && fail) throw Error('请求尚未完成');
    remaining = remaining.filter(id => id !== input.entityId);
    return { acknowledged: true };
  });
  await app.context.loadHistory();
  const button = { disabled: false, dataset: { ackRun: 'synthetic-run' } };
  const event = { target: { closest: () => button } };
  await app.node('#timeline').onclick(event);
  assert.deepEqual([...app.state.history[0].lockedTargets], ['light.synthetic-b']);
  fail = false; await app.node('#timeline').onclick(event);
  assert.deepEqual(posted, ['light.synthetic-a', 'light.synthetic-b', 'light.synthetic-b']);
  assert.equal(button.disabled, false);
});
