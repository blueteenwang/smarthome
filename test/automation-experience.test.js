const HomeOverviewState=require('../home-overview-state');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index-world.html', 'utf8');
function app(api, confirm = async () => true) {
  const nodes = new Map(), state = {}, messages = [];
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, { value: 'all', textContent: '', innerHTML: '', hidden: false,
      setAttribute() {}, disabled: false });
    return nodes.get(id);
  };
  const readApi=api;api=async(url,...args)=>{const d=await readApi(url,...args);if(url.startsWith('/api/automation/timeline')&&d&&!Object.hasOwn(d,'definitionId'))return {...d,definitionId:new URL(url,'http://synthetic.invalid').searchParams.get('definitionId')};return d;};
 const context = vm.createContext({HomeOverviewState, state, $, api, HomeUI: { confirm }, toast: x => messages.push(x),
    esc: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;') });
  const historyStart = html.indexOf('function activityStatus(');
  const historyEnd = html.indexOf('\nfunction homeMetricLabel(', historyStart);
  assert.ok(historyStart >= 0 && historyEnd > historyStart, 'history fixture requires ordered JavaScript boundaries');
  vm.runInContext(html.slice(historyStart, historyEnd), context);
  return { state, $, messages, context, load: options => context.loadHistory(options), render: () => context.renderHistory() };
}
const row = n => ({ id: 'synthetic-' + n, ts: 100000 + n, name: '虚构记录 ' + n,
  source: n % 2 ? 'voice' : 'manual', status: 'success', outcomeLabel: '仅受理，状态未验证', steps: [] });

test('loads over 100 unified records without duplicates, retains legacy sources and ends at null', async () => {
  const all = Array.from({ length: 137 }, (_, i) => row(137 - i)), calls = [];
  const ui = app(async url => {
    calls.push(url); const before = new URL(url, 'http://synthetic.invalid').searchParams.get('before');
    const offset = before ? Number(before) : 0;
    return { timeline: all.slice(offset, offset + 50), nextCursor: offset + 50 < all.length ? String(offset + 50) : null };
  });
  await ui.load(); await ui.load({ more: true }); await ui.load({ more: true });
  assert.equal(ui.state.history.length, 137); assert.equal(new Set(ui.state.history.map(x => x.id)).size, 137);
  assert.equal(ui.state.historyCursor, null); assert.equal(ui.$('#historyMore').hidden, true);
  await ui.load({ more: true }); assert.equal(calls.length, 3);
  assert.match(ui.$('#timeline').innerHTML, /语音/); assert.match(ui.$('#timeline').innerHTML, /手动/);
  assert.match(ui.$('#timeline').innerHTML, /仅受理，状态未验证/);
  ui.$('#historySource').value = 'voice'; ui.render();
  assert.match(ui.$('#historyCount').textContent, /已加载 137 条/);
});

test('first read and older-page failures show retry while preserving records, filter and cursor', async () => {
  let phase = 0;
  const ui = app(async () => {
    if (phase === 0 || phase === 2) throw Error('虚构连接失败');
    if (phase === 1) return { timeline: [row(2)], nextCursor: 'older' };
    return { timeline: [row(2), row(1)], nextCursor: null };
  });
  assert.equal(await ui.load(), false); assert.match(ui.$('#historyPageStatus').textContent, /刷新失败/);
  assert.equal(ui.state.historyLoaded, undefined);
  phase = 1; await ui.load(); ui.$('#historySource').value = 'manual'; phase = 2;
  await ui.load({ more: true }); assert.equal(ui.state.history.length, 1); assert.equal(ui.state.historyCursor, 'older');
  assert.equal(ui.$('#historyMore').hidden, false); assert.equal(ui.$('#historySource').value, 'manual');
  phase = 3; await ui.load({ more: true }); assert.equal(ui.state.history.length, 2);
  assert.equal(ui.state.historyCursor, null);
});

test('duplicate cursors fail visibly rather than looping or falsely declaring history complete', async () => {
  const ui = app(async () => ({ timeline: [row(1)], nextCursor: 'repeated' }));
  await ui.load(); assert.equal(await ui.load({ more: true }), false);
  assert.equal(ui.state.historyCursor, 'repeated'); assert.equal(ui.state.history.length, 1);
  assert.match(ui.$('#historyPageStatus').textContent, /翻页暂不可用/);
});

test('overlapping clicks issue one read and leave accessible busy state restored', async () => {
  let finish, reads = 0;
  const ui = app(async () => { reads++; return new Promise(resolve => { finish = resolve; }); });
  const first = ui.load(); assert.equal(await ui.load(), false); assert.equal(reads, 1);
  finish({ timeline: [], nextCursor: null }); await first;
  assert.equal(ui.$('#historyRefresh').disabled, false); assert.equal(ui.state.historyBusy, false);
});

test('old-page lock acknowledgement refreshes depth and retries only remaining targets', async () => {
  let targets = ['light.synthetic-a', 'light.synthetic-b'], fail = true;
  const posted = [], all = Array.from({ length: 65 }, (_, i) => row(65 - i));
  const ui = app(async (url, options) => {
    if (options?.method === 'POST') {
      const input = JSON.parse(options.body); posted.push(input.entityId);
      assert.equal(input.acknowledge, true); assert.equal(input.runId, all[64].id);
      if (input.entityId.endsWith('-b') && fail) throw Error('虚构请求尚在进行');
      targets = targets.filter(x => x !== input.entityId); return { acknowledged: true };
    }
    const offset = url.includes('before=') ? 50 : 0;
    return { timeline: all.slice(offset, offset + 50).map(x => ({ ...x, lockedTargets: x.id === all[64].id ? [...targets] : [] })), nextCursor: offset ? null : 'older' };
  });
  await ui.load(); await ui.load({ more: true });
  const button = { disabled: false, dataset: { ackRun: all[64].id } }, event = { target: { closest: () => button } };
  await ui.$('#timeline').onclick(event); assert.equal(ui.state.history.length, 65);
  assert.deepEqual([...ui.state.history[64].lockedTargets], ['light.synthetic-b']);
  fail = false; await ui.$('#timeline').onclick(event);
  assert.deepEqual(posted, ['light.synthetic-a', 'light.synthetic-b', 'light.synthetic-b']);
  assert.equal(button.disabled, false); assert.equal(ui.state.historyAckBusy, false);
});

test('cancelled lock acknowledgement sends no writes', async () => {
  let writes = 0;
  const ui = app(async (url, options) => { if (options) writes++; return { timeline: [{ ...row(1), lockedTargets: ['light.synthetic'] }], nextCursor: null }; }, async () => false);
  await ui.load(); await ui.$('#timeline').onclick({ target: { closest: () => ({ disabled: false, dataset: { ackRun: row(1).id } }) } });
  assert.equal(writes, 0);
});

 test('refreshing loaded depth retains the older boundary when new records arrive', async () => {
  let all = Array.from({ length: 100 }, (_, i) => row(100 - i));
  const ui = app(async url => {
    const before = new URL(url, 'http://synthetic.invalid').searchParams.get('before');
    const offset = before ? Number(before) : 0;
    return { timeline: all.slice(offset, offset + 50), nextCursor: offset + 50 < all.length ? String(offset + 50) : null };
  });
  await ui.load(); await ui.load({ more: true });
  all = [row(101), ...all]; await ui.load({ preserveDepth: true });
  assert.equal(ui.state.history.length, 101); assert.equal(ui.state.history.at(-1).id, row(1).id);
});

test('actual loadCore and fifteen-second refresh preserve loaded history snapshot and active filters', async () => {
  let reads = 0, all = Array.from({ length: 138 }, (_, i) => row(138 - i));
  const ui = app(async url => {
    reads++;
    const before = new URL(url, 'http://synthetic.invalid').searchParams.get('before');
    const offset = before ? Number(before) : 0;
    return { timeline: all.slice(offset, offset + 50), nextCursor: offset + 50 < all.length ? String(offset + 50) : null };
  });
  for (const name of ['loadConfig', 'loadAnalysis', 'loadEnv', 'loadDevices', 'loadPulseState', 'loadRules', 'loadMemory', 'loadUsage']) ui.context[name] = async () => {};
  ui.context.HomeOnboarding=require('../home-onboarding');
  ui.context.homeConnection={haConfig:null,restAt:null,live:false,cameraKind:'unknown',sourceEpoch:0};ui.state.rooms=[];
  const historyApi=ui.context.api,historyNode=ui.context.$;
  ui.context.api=(url,...args)=>url==='/api/settings'?Promise.resolve({homeAssistant:{url:'',hasToken:false}}):historyApi(url,...args);
  ui.context.$=id=>id==='#homeOnboarding'?null:historyNode(id);
  vm.runInContext(html.slice(html.indexOf('let homeSettingsRead=null;'),html.indexOf('function toast(t)')),ui.context);
  const loadCore = html.match(/^async function loadCore\(\).*$/m);
  assert.ok(loadCore, 'loadCore fixture requires the actual application function');
  vm.runInContext(loadCore[0], ui.context);
  let periodic;
  ui.context.setInterval = callback => { periodic = callback; };
  const timerStart = html.indexOf('setInterval(()=>Promise.allSettled');
  const timerEnd = html.indexOf(';setInterval(loadAnalysis', timerStart);
  assert.ok(timerStart >= 0 && timerEnd > timerStart, 'periodic refresh fixture requires ordered JavaScript boundaries');
  vm.runInContext(html.slice(timerStart, timerEnd), ui.context);
  await ui.context.loadCore(); await ui.load({ more: true }); await ui.load({ more: true });
  assert.equal(reads, 3); assert.equal(ui.state.history.length, 138); assert.equal(ui.state.historyCursor, null);
  ui.$('#historyStatus').value = 'success'; ui.render();
  all = [row(139), ...all];
  await periodic(); await ui.context.loadCore(); ui.render();
  assert.equal(reads, 3); assert.equal(ui.state.history.length, 138); assert.equal(ui.state.historyCursor, null);
  assert.equal(ui.$('#historyMore').hidden, true); assert.match(ui.$('#historyCount').textContent, /已加载 138 条/);
  assert.equal(ui.$('#historyStatus').value, 'success');
  // An explicit refresh does update current results and retains the old boundary.
  await ui.load(); assert.equal(ui.state.history.length, 139); assert.equal(ui.state.history.at(-1).id, row(1).id);
});

test('single-definition history requires a scoped read and returning to all restores the broad snapshot',async()=>{
 const all=[{...row(2),definitionId:'synthetic-definition'},{...row(1),definitionId:'another-definition'}];
 const ui=app(async url=>({timeline:new URL(url,'http://synthetic.invalid').searchParams.has('definitionId')?[all[0]]:all,nextCursor:null}));
 await ui.load();ui.state.historyDefinitionId='synthetic-definition';ui.render();
 assert.match(ui.$('#timeline').innerHTML,/当前范围尚未读取成功/);assert.equal(ui.state.history.length,2);
 await ui.load();assert.match(ui.$('#timeline').innerHTML,/虚构记录 2/);assert.doesNotMatch(ui.$('#timeline').innerHTML,/虚构记录 1/);
 ui.state.historyDefinitionId=null;await ui.load();assert.match(ui.$('#timeline').innerHTML,/虚构记录 1/);assert.equal(ui.state.history.length,2);
});

test('history renders only the backend link for the exact own lighting experience',async()=>{
 const expected='/account?runId=synthetic-run#care-experience';const ui=app(async()=>({timeline:[{...row(1),id:'synthetic-run',kind:'lighting',feedbackUrl:expected},{...row(2),kind:'rule',feedbackUrl:expected},{...row(3),kind:'lighting',feedbackUrl:'https://outside.invalid/feedback'}],nextCursor:null}));await ui.load();const html=ui.$('#timeline').innerHTML;assert.equal((html.match(/评价这次体验/g)||[]).length,1);assert.ok(html.includes(expected));assert.doesNotMatch(html,/outside\.invalid/);
});
