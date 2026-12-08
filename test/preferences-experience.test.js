const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('preferences.html', 'utf8');
const script = html.match(/<script>\n([\s\S]*?)<\/script>/)[1].replace('initialize();checkMemoryConnection();', '');
function setup(respond) {
  const nodes = new Map(), requests = [], errors = [], calls = [];
  function element(tag = 'div') {
    return {tag, value: '', textContent: '', hidden: false, disabled: false, children: [], dataset: {}, options: [],
      append(...items) { this.children.push(...items); if (this.tag === 'select') this.options.push(...items); },
      replaceChildren(...items) { this.children = []; this.options = []; this.append(...items); },
      querySelector() { return null; }, addEventListener(type, callback) { this[type] = callback; }, remove() {},
    };
  }
  const node = id => { if (!nodes.has(id)) nodes.set(id, element(id === 'spaceSelect' ? 'select' : 'div')); return nodes.get(id); };
  node('spaceSelect').options = [{value: 'demo-room'}];
  let sequence = 0;
  const context = vm.createContext({document: {createElement: element}, location: {search: ''}, URLSearchParams,
    crypto: {randomUUID: () => '00000000-0000-4000-8000-' + String(++sequence).padStart(12, '0')},
    HomeUI: {find: node, open: id => calls.push(['open', id]), close: id => calls.push(['close', id]),
      busy: (id, value) => calls.push(['busy', value]), error: (id, value) => errors.push(value), confirm: async () => true},
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      requests.push({url, body});
      return respond(url, body, requests.length);
    },
  });
  vm.runInContext(script, context);
  vm.runInContext("canWrite=true; spaceNames.set('demo-room','示例空间')", context);
  return {context, node, requests, errors, calls, run: code => vm.runInContext(code, context),
    submit: () => node('form').onsubmit({preventDefault() {}})};
}
const ok = data => ({ok: true, status: 200, json: async () => data});
const memory = {id: 'demo-current', predicate: 'preference.approved', value: 45, updatedAt: 1700000000000,
  metadata: {context: {spaceId: 'demo-room', scene: 'evening-lighting', attribute: 'brightness'}}};

test('explicit create saves once without propose/approve or member override', async () => {
  const app = setup(async url => ok(url.endsWith('/list') ? {memories: [memory]} : {result: memory}));
  app.run('openEditor()'); app.node('brightnessValue').value = '55'; await app.submit();
  assert.equal(app.requests.length, 2);
  assert.equal(app.requests[0].url, '/api/personal-memory/set');
  assert.deepEqual(app.requests[0].body, {spaceId: 'demo-room', scene: 'evening-lighting', attribute: 'brightness', value: 55,
    expectedMemoryId: null, requestId: '00000000-0000-4000-8000-000000000001'});
  assert.match(app.node('status').textContent, /已保存.*未操作设备/);
});

test('edit carries current version and cancellation retains draft', async () => {
  const app = setup(async url => ok(url.endsWith('/list') ? {memories: [memory]} : {result: memory}));
  app.context.example = memory;
  app.run('memories=[example];openEditor(example)');
  assert.equal(app.node('brightnessValue').value, '45');
  assert.equal(app.node('spaceSelect').disabled, true);
  app.node('brightnessValue').value = '62'; app.node('preferenceEditor')['task-closed']();
  app.run('openEditor(example)'); assert.equal(app.node('brightnessValue').value, '62');
  await app.submit(); assert.equal(app.requests[0].body.expectedMemoryId, memory.id);
});

test('uncertain request preserves ID and fields across close and retry', async () => {
  let writes = 0;
  const app = setup(async url => { if (url.endsWith('/list')) return ok({memories: []});
    if (++writes === 1) throw Error('synthetic disconnect'); return ok({result: memory}); });
  app.run('openEditor()'); app.node('brightnessValue').value = '58'; await app.submit();
  assert.equal(app.node('brightnessValue').value, '58'); assert.equal(app.node('brightnessValue').disabled, true);
  assert.equal(app.node('savePreference').textContent, '重试同一次保存');
  app.node('preferenceEditor')['task-closed'](); app.run('openEditor()'); await app.submit();
  assert.deepEqual(app.requests[0].body, app.requests[1].body);
});

test('known rejection preserves input and changed payload uses a new request ID', async () => {
  const app = setup(async () => ({ok: false, status: 400, json: async () => ({error: '示例输入错误'})}));
  app.run('openEditor()'); app.node('brightnessValue').value = '51'; await app.submit(); await app.submit();
  assert.equal(app.requests[0].body.requestId, app.requests[1].body.requestId);
  assert.equal(app.node('brightnessValue').value, '51');
  app.node('brightnessValue').value = '52'; await app.submit();
  assert.notEqual(app.requests[1].body.requestId, app.requests[2].body.requestId);
  assert.equal(app.calls.some(([name]) => name === 'close'), false);
});

test('stale version requires explicit refresh and preserves edited value', async () => {
  const latest = {...memory, id: 'demo-latest', value: 70};
  let writes = 0;
  const app = setup(async url => url.endsWith('/list') ? ok({memories: [latest]}) : ++writes === 1 ?
    {ok: false, status: 409, json: async () => ({error: '偏好已变化'})} : ok({result: latest}));
  app.context.example = memory; app.run('memories=[example];openEditor(example)');
  app.node('brightnessValue').value = '60'; await app.submit(); await app.submit();
  assert.equal(writes, 1); assert.equal(app.node('refreshConflict').hidden, false);
  await app.node('refreshConflict').onclick(); assert.equal(app.node('brightnessValue').value, '60');
  await app.submit(); assert.equal(app.requests[2].body.expectedMemoryId, 'demo-latest');
  assert.notEqual(app.requests[0].body.requestId, app.requests[2].body.requestId);
});

test('successful save reports a separate list refresh failure', async () => {
  const app = setup(async url => {if (url.endsWith('/list')) throw Error('synthetic read failure');return ok({result: memory});});
  app.run('openEditor()'); app.node('brightnessValue').value = '50'; await app.submit();
  assert.match(app.node('status').textContent, /记忆已更新，但列表未刷新/);
  assert.equal(app.calls.some(([name]) => name === 'close'), true);
});

test('candidate remains separate and version history is readable instead of JSON', async () => {
  const previous = {...memory, id: 'demo-previous', value: 30, status: 'superseded'};
  const current = {...memory, supersedesId: previous.id};
  const candidate = {...memory, id: 'demo-candidate', predicate: 'preference.candidate', metadata: {...memory.metadata, evidence: ['synthetic-evidence']}};
  const app = setup(async (url, body) => ok({memory: body.memoryId === previous.id ? previous : current,
    events: [{eventType: 'created', actorType: 'user', occurredAt: 1700000000000}]}));
  app.context.examples = [current, candidate]; app.run('memories=examples;render()');
  assert.equal(app.node('list').children.length, 1); assert.equal(app.node('candidates').children.length, 1);
  assert.match(app.run('source(memories[1])'), /反馈建议 · 1 条证据记录/);
  const card = app.node('list').children[0]; const history = card.children[3].children.find(b => b.textContent === '查看来源与版本');
  await history.onclick(); const tree = JSON.stringify(card);
  assert.match(tree, /45%/); assert.match(tree, /30%/); assert.match(tree, /历史版本/);
  assert.doesNotMatch(tree, /"tag":"pre"/);
});

test('rollback cancellation shows exact previous value and sends no write', async () => {
  const app = setup(async () => ok({memory: {...memory, id: 'demo-previous', value: 25}}));
  let prompt;
  app.context.HomeUI.confirm = async options => {prompt = options; return false;};
  app.context.example = {...memory, supersedesId: 'demo-previous'};
  app.context.button = {disabled: false};
  await app.run("changeMemory('rollback',example,button)");
  assert.match(prompt.message, /45%.*25%/);
  assert.match(prompt.message, /不会操作设备/);
  assert.equal(app.requests.length, 1); assert.equal(app.requests[0].url, '/api/personal-memory/history');
  assert.equal(app.context.button.disabled, false);
});

test('list refresh during an uncertain create does not change retried payload', async () => {
  let writes = 0;
  const app = setup(async url => {if (url.endsWith('/list')) return ok({memories: [memory]});
    if (++writes === 1) throw Error('synthetic disconnect');return ok({result: memory});});
  app.run('openEditor()'); app.node('brightnessValue').value = '58'; await app.submit();
  await app.run('load()'); await app.submit();
  assert.deepEqual(app.requests[0].body, app.requests[2].body);
});

function candidate(extra = {}) {return {...memory, id: 'demo-candidate', value: 65, predicate: 'preference.candidate',
  metadata: {...memory.metadata, evidence: [], ...extra}};}
function actionLabels(card) {return card.children.find(item => item.className === 'preference-actions').children.map(item => item.textContent);}

test('legacy and stale candidates use the same editor to compare and explicitly set, keeping candidate', async () => {
  for (const suggestion of [candidate({legacy: true, versionProtected: false}),
    candidate({baseMemoryId: 'demo-older', versionProtected: true, legacy: false})]) {
    const app = setup(async url => ok(url.endsWith('/list') ? {memories: [memory, suggestion]} : {result: memory}));
    app.context.examples = [memory, suggestion]; app.run('memories=examples;render()');
    const labels = actionLabels(app.node('candidates').children[0]);
    assert.ok(labels.includes('核对并重新保存')); assert.ok(!labels.includes('确认这个建议'));
    assert.ok(labels.includes('拒绝建议')); assert.ok(labels.includes('查看来源与版本'));
    app.run('openCandidateEditor(examples[1])');
    assert.equal(app.node('brightnessValue').value, '65');
    assert.equal(app.node('spaceSelect').disabled, true);
    assert.match(app.node('candidateComparison').textContent, /当前生效：45%.*原建议：65%/);
    assert.equal(app.node('savePreference').textContent, '保存为我的长期偏好');
    await app.submit(); assert.equal(app.requests[0].url, '/api/personal-memory/set');
    assert.equal(app.requests[0].body.expectedMemoryId, memory.id);
    assert.equal(app.requests[0].body.value, 65);
    assert.equal(app.requests.some(r => /approve|reject/.test(r.url)), false);
    assert.equal(app.node('candidates').children.length, 1);
  }
});

test('only explicitly version-protected matching candidates can approve, including null base', async () => {
  for (const base of [memory.id, null]) {
    const app = setup(async url => ok(url.endsWith('/list') ? {memories: []} : {result: memory}));
    app.context.examples = [...(base ? [memory] : []), candidate({baseMemoryId: base, versionProtected: true, legacy: false})];
    app.run('memories=examples;render()');
    const card = app.node('candidates').children[0]; assert.ok(actionLabels(card).includes('确认这个建议'));
    await card.children.find(item => item.className === 'preference-actions').children[0].onclick();
    assert.equal(app.requests[0].url, '/api/personal-memory/approve');
  }
  const app = setup(async () => ok({}));
  app.context.examples = [memory, candidate({baseMemoryId: memory.id})]; app.run('memories=examples;render()');
  assert.ok(actionLabels(app.node('candidates').children[0]).includes('核对并重新保存'));
});

test('approval conflict refreshes and keeps a clear review path even if a stale read repeats', async () => {
  const suggestion = candidate({baseMemoryId: memory.id, versionProtected: true, legacy: false});
  const app = setup(async url => url.endsWith('/list') ? ok({memories: [memory, suggestion]}) :
    {ok: false, status: 409, json: async () => ({error: 'version_conflict'})});
  app.context.examples = [memory, suggestion]; app.run('memories=examples;render()');
  await app.node('candidates').children[0].children.find(item => item.className === 'preference-actions').children[0].onclick();
  assert.match(app.node('status').textContent, /核对当前偏好.*原建议仍保留/);
  assert.ok(actionLabels(app.node('candidates').children[0]).includes('核对并重新保存'));
  assert.equal(app.requests.length, 2);
});

test('candidate review conflict keeps draft and compares latest value after explicit refresh', async () => {
  const suggestion = candidate({legacy: true, versionProtected: false});
  const latest = {...memory, id: 'demo-latest', value: 80}; let writes = 0;
  const app = setup(async url => url.endsWith('/list') ? ok({memories: [latest, suggestion]}) : ++writes === 1 ?
    {ok: false, status: 409, json: async () => ({error: 'version_conflict'})} : ok({result: latest}));
  app.context.examples = [memory, suggestion]; app.run('memories=examples;openCandidateEditor(examples[1])');
  app.node('brightnessValue').value = '63'; await app.submit();
  assert.equal(app.node('refreshConflict').hidden, false); assert.equal(app.node('brightnessValue').value, '63');
  await app.node('refreshConflict').onclick();
  assert.match(app.node('candidateComparison').textContent, /当前生效：80%.*原建议：65%/);
  assert.equal(app.node('brightnessValue').value, '63'); await app.submit();
  assert.equal(app.requests[2].body.expectedMemoryId, latest.id);
  assert.notEqual(app.requests[0].body.requestId, app.requests[2].body.requestId);
});

test('reason text is readable but never promotes source provenance or identity facts', () => {
  const app = setup(async () => ok({}));
  const suggestion = candidate({reason: '观察 已验证结果反馈 本人已同意 ' + '示例长说明'.repeat(50)});
  app.context.examples = [suggestion]; app.run('memories=examples;render()');
  const label = app.run('source(memories[0])');
  assert.doesNotMatch(label, /已验证|真实|本人已同意/); assert.match(label, /无证据记录.*旧建议/);
  const tree = JSON.stringify(app.node('candidates').children[0]);
  assert.match(tree, /原始建议说明（不代表身份或设备事实）/); assert.ok(tree.includes(suggestion.metadata.reason));
});

test('authorized space link opens current personal version without trusting query payload', async () => {
  const app = setup(async url => url === '/api/auth/me' ? ok({role: 'member', username: '示例成员'}) :
    url === '/api/spaces' ? ok({spaces: [{id: 'demo-room', name: '示例空间'}]}) : ok({memories: [memory]}));
  app.context.location.search = '?spaceId=demo-room&memberId=another-member&expectedId=forged&value=99';
  await app.run('initialize()');
  assert.equal(app.node('spaceSelect').value, 'demo-room'); assert.equal(app.node('brightnessValue').value, '45');
  assert.equal(app.calls.filter(([name]) => name === 'open').length, 1);
  assert.equal(app.requests.some(r => r.body), false);
  app.node('brightnessValue').value = '50'; await app.submit();
  const write = app.requests.find(r => r.url.endsWith('/set'));
  assert.equal(write.body.expectedMemoryId, memory.id); assert.equal(write.body.memberId, undefined);
});

test('unknown query space and failed personal list never auto-open an editor', async () => {
  for (const listFails of [false, true]) {
    const app = setup(async url => url === '/api/auth/me' ? ok({role: 'member'}) :
      url === '/api/spaces' ? ok({spaces: [{id: 'demo-room', name: '示例空间'}]}) : listFails ?
        {ok: false, status: 503, json: async () => ({error: '示例服务不可用'})} : ok({memories: [memory]}));
    app.context.location.search = listFails ? '?spaceId=demo-room' : '?spaceId=forged-space&value=99';
    await app.run('initialize()');
    assert.equal(app.calls.some(([name]) => name === 'open'), false);
    assert.equal(app.requests.some(r => r.body), false);
    if (!listFails) {app.run('openEditor()'); assert.equal(app.node('spaceSelect').value, 'demo-room');}
  }
});

test('version history and rollback use creation time separately from superseded status time', async () => {
  const old = {...memory, id: 'demo-old', value: 52, createdAt: 1600000000000, updatedAt: 1700000000000, status: 'superseded'};
  const current = {...memory, supersedesId: old.id, value: 58, createdAt: 1700000000000};
  const app = setup(async (url, body) => ok({memory: body.memoryId === old.id ? old : current, events: []}));
  let prompt;
  app.context.HomeUI.confirm = async options => {prompt = options;return false;};
  app.context.example = current; app.context.button = {disabled: false};
  await app.run("changeMemory('rollback',example,button)");
  assert.ok(prompt.message.includes('版本创建于 ' + new Date(old.createdAt).toLocaleString()));
  assert.ok(!prompt.message.includes(new Date(old.updatedAt).toLocaleString()));
  app.context.card = {children: [], append(...items) {this.children.push(...items);}, querySelector() {return null;}};
  await app.run('showHistory(example,card,button)');
  const tree = JSON.stringify(app.context.card);
  assert.ok(tree.includes('版本创建于 ' + new Date(old.createdAt).toLocaleString()));
  assert.ok(tree.includes('状态更新于 ' + new Date(old.updatedAt).toLocaleString()));
});

test('legacy version missing creation date labels fallback as status time', () => {
  const app = setup(async () => ok({}));
  app.context.example = {...memory, createdAt: undefined};
  assert.match(app.run('versionTime(example)'), /版本创建时间未记录；状态更新于/);
});

test('withdrawal confirmation names current preference and cancellation sends no request', async () => {
  const app = setup(async () => ok({})); let prompt;
  app.context.HomeUI.confirm = async options => {prompt = options; return false;};
  app.context.example = memory; app.context.button = {disabled: false};
  await app.run('withdrawPreference(example,button)');
  assert.match(prompt.message, /示例空间.*45%.*不再采用.*不会恢复上一版本.*不会操作设备.*授权保持不变/);
  assert.equal(app.requests.length, 0);
});

test('successful withdrawal uses exact memory ID and retains inactive history access after refresh', async () => {
  const withdrawn = {...memory, status: 'forgotten'};
  const app = setup(async url => ok(url.endsWith('/list') ? {memories: []} : url.endsWith('/history') ?
    {memory: withdrawn, events: []} : {result: withdrawn}));
  app.context.example = memory; app.context.button = {disabled: false};
  await app.run('withdrawPreference(example,button)');
  assert.equal(app.requests[0].url, '/api/personal-memory/withdraw');
  assert.deepEqual(app.requests[0].body, {memoryId: memory.id});
  assert.match(app.node('status').textContent, /已撤回.*未恢复旧版本.*授权不变/);
  assert.equal(app.node('withdrawalReceipt').hidden, false);
  const history = app.node('withdrawalReceipt').children.find(item => item.textContent === '查看这一版本的来源与历史');
  await history.onclick();
  assert.equal(app.requests[2].body.memoryId, memory.id);
  assert.match(JSON.stringify(app.node('withdrawalReceipt')), /已撤回版本/);
});

test('uncertain withdrawal survives list changes and retries original ID without targeting new value', async () => {
  let writes = 0;
  const newer = {...memory, id: 'demo-newer', value: 70};
  const app = setup(async url => {if (url.endsWith('/list')) return ok({memories: [newer]});
    if (++writes === 1) throw Error('synthetic disconnect'); return ok({result: {...memory, status: 'forgotten'}});});
  app.context.example = memory; app.context.newer = newer; app.context.button = {disabled: false};
  await app.run('withdrawPreference(example,button)'); await app.run('load()');
  await app.run('withdrawPreference(newer,button)'); assert.equal(writes, 1);
  const retry = app.node('withdrawalReceipt').children.find(item => item.textContent === '重试撤回这一版本');
  await retry.onclick();
  const posts = app.requests.filter(item => item.url.endsWith('/withdraw'));
  assert.equal(posts.length, 2); assert.deepEqual(posts[0].body, posts[1].body);
  assert.equal(app.node('list').children[0].children[1].textContent, '亮度 70%');
});

test('withdrawal conflict preserves current list and requires read-only refresh without another write', async () => {
  const newer = {...memory, id: 'demo-newer', value: 70};
  const app = setup(async url => url.endsWith('/list') ? ok({memories: [newer]}) :
    {ok: false, status: 409, json: async () => ({error: 'version_conflict'})});
  app.context.example = memory; app.context.button = {disabled: false};
  app.run('memories=[example];render()'); await app.run('withdrawPreference(example,button)');
  assert.match(app.node('status').textContent, /未撤回新版本.*刷新当前偏好/);
  assert.equal(app.node('list').children.length, 1);
  await app.node('withdrawalReceipt').children.find(item => item.textContent === '刷新当前偏好').onclick();
  assert.equal(app.requests.length, 2); assert.equal(app.requests[1].url, '/api/personal-memory/list');
  assert.equal(app.node('list').children[0].children[1].textContent, '亮度 70%');
});

test('known withdrawal failure retains existing data and explicit same-version retry', async () => {
  const app = setup(async () => ({ok: false, status: 403, json: async () => ({error: '示例权限不足'})}));
  app.context.example = memory; app.context.button = {disabled: false}; app.run('memories=[example];render()');
  await app.run('withdrawPreference(example,button)');
  assert.match(app.node('status').textContent, /已有偏好仍保留.*示例权限不足/);
  assert.equal(app.node('list').children.length, 1);
  assert.ok(app.node('withdrawalReceipt').children.some(item => item.textContent === '重试撤回这一版本'));
});

test('replayed set response for a withdrawn version never claims that it became active again', async () => {
  const app = setup(async url => ok(url.endsWith('/list') ? {memories: []} : {result: {...memory, status: 'forgotten'}}));
  app.run('openEditor()'); app.node('brightnessValue').value = '45'; await app.submit();
  assert.match(app.node('status').textContent, /随后已撤回，未重新生效/);
  assert.doesNotMatch(app.node('status').textContent, /长期偏好已保存到本人记忆/);
});

test('withdrawn evidence blocks retry approval while retaining candidate values and an explicit personal-setting draft', async () => {
  const suggestion = candidate({baseMemoryId: memory.id, versionProtected: true, evidence: [{runId:'synthetic-run',feedbackId:'synthetic-feedback'}]});
  const app = setup(async url => url.endsWith('/list') ? ok({memories:[memory,suggestion]}) :
    {ok:false,status:409,json:async()=>({error:'反馈依据已变化',code:'preference_evidence_conflict'})});
  app.context.examples=[memory,suggestion];app.run('memories=examples;render();openCandidateEditor(examples[1])');
  app.node('brightnessValue').value='63';app.run('rememberInputs()');
  const card=app.node('candidates').children[0];
  await card.children.find(e=>e.className==='preference-actions').children[0].onclick();
  assert.match(app.node('status').textContent,/反馈依据已变化.*原建议不能确认/);
  const labels=actionLabels(app.node('candidates').children[0]);
  assert.ok(!labels.includes('确认这个建议'));assert.ok(labels.includes('重新整理建议'));assert.ok(labels.includes('按我的设置保存'));
  assert.equal(app.node('brightnessValue').value,'63');
  await app.run('load()');
  assert.ok(!actionLabels(app.node('candidates').children[0]).includes('确认这个建议'),'a stale list response must not revive approval');
  app.run('openCandidateEditor(examples[1])');
  assert.equal(app.node('brightnessValue').value,'63');assert.match(app.node('candidateComparison').textContent,/反馈依据已变化.*本人的明确设置.*原建议：65%/);
  assert.equal(app.requests.filter(r=>r.url.endsWith('/approve')).length,1);
  assert.equal(app.requests.some(r=>/\/set|\/reject|\/services\//.test(r.url)),false);
});

test('regenerating invalid evidence uses only the existing scoped candidate endpoint and failure keeps inputs', async () => {
  const suggestion=candidate({baseMemoryId:memory.id,versionProtected:true});
  const app=setup(async url=>({ok:false,status:409,json:async()=>({error:'至少需要三个独立会话',code:'preference_evidence_conflict'})}));
  app.context.examples=[memory,suggestion];app.run("memories=examples;invalidEvidenceCandidates.add(examples[1].id);reviewCandidates.add(examples[1].id);render();openCandidateEditor(examples[1])");
  app.node('brightnessValue').value='61';app.run('rememberInputs()');
  const regenerate=app.node('candidates').children[0].children.find(e=>e.className==='preference-actions').children.find(e=>e.textContent==='重新整理建议');
  await regenerate.onclick();
  assert.equal(app.requests.length,1);assert.equal(app.requests[0].url,'/api/care/candidate');assert.equal(app.requests[0].body.spaceId,'demo-room');
  assert.deepEqual(Object.keys(app.requests[0].body),['spaceId']);
  assert.match(app.node('status').textContent,/至少需要三个独立会话.*原建议及已填写内容仍保留/);
  assert.equal(app.node('brightnessValue').value,'61');assert.equal(app.node('candidates').children.length,1);assert.equal(regenerate.disabled,false);
});

test('successful regeneration refreshes pending suggestions without approving, rejecting or replacing personal input', async () => {
  const suggestion=candidate({baseMemoryId:memory.id,versionProtected:true}),updated={...suggestion,id:'synthetic-new-candidate'};
  const app=setup(async url=>ok(url==='/api/care/candidate'?{result:updated}:{memories:[memory,suggestion,updated]}));
  app.context.examples=[memory,suggestion];app.run("memories=examples;invalidEvidenceCandidates.add(examples[1].id);reviewCandidates.add(examples[1].id);render();openCandidateEditor(examples[1])");
  app.node('brightnessValue').value='62';app.run('rememberInputs()');
  const regenerate=app.node('candidates').children[0].children.find(e=>e.className==='preference-actions').children.find(e=>e.textContent==='重新整理建议');
  await regenerate.onclick();
  assert.deepEqual(app.requests.map(r=>r.url),['/api/care/candidate','/api/personal-memory/list']);
  assert.equal(app.node('brightnessValue').value,'62');assert.equal(app.node('candidates').children.length,2);
  assert.ok(!actionLabels(app.node('candidates').children[0]).includes('确认这个建议'));
  assert.ok(actionLabels(app.node('candidates').children[1]).includes('确认这个建议'));
});

test('uncertain regeneration never claims that no candidate was created or retries automatically',async()=>{
  const suggestion=candidate({baseMemoryId:memory.id,versionProtected:true});
  const app=setup(async()=>{throw Error('synthetic disconnect')});
  app.context.examples=[memory,suggestion];app.run("memories=examples;invalidEvidenceCandidates.add(examples[1].id);reviewCandidates.add(examples[1].id);render()");
  const regenerate=app.node('candidates').children[0].children.find(e=>e.className==='preference-actions').children.find(e=>e.textContent==='重新整理建议');
  await regenerate.onclick();assert.equal(app.requests.length,1);
  assert.match(app.node('status').textContent,/整理结果尚未确认.*刷新偏好.*原建议及已填写内容仍保留/);
  assert.doesNotMatch(app.node('status').textContent,/暂未整理出/);
});
