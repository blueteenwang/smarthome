const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('household-care.js', 'utf8');
function setup(respond) {
  const nodes = new Map(), requests = [], errors = [], closes = [], opens = [];
  function element(tag = 'div') {
    return {tag, value: '', textContent: '', hidden: false, disabled: false, children: [], options: [],
      append(...items) {this.children.push(...items); if (this.tag === 'select') this.options.push(...items);},
      replaceChildren(...items) {this.children = []; this.options = []; this.append(...items);},
      setAttribute() {}, scrollIntoView() {this.scrolled = true;},
    };
  }
  const node = id => {if (!nodes.has(id)) nodes.set(id, element(id === 'careVerdict' ? 'select' : 'div')); return nodes.get(id);};
  node('careVerdict').options = [{textContent: ''}];
  const context = vm.createContext({document: {createElement: element, body: {append() {}},
    getElementById: id => id === 'careWorkspace' ? null : node(id)},
    URLSearchParams, location: {hash: '#care-experience', href: ''}, encodeURIComponent,
    AbortSignal: {timeout: () => undefined}, CustomEvent: function() {}, window: {dispatchEvent() {}},
    HomeUI: {find: node, open: id => opens.push(id), close: id => closes.push(id), busy() {},
      error: (id, value) => errors.push(value), confirm: async () => true},
    fetch: async (url, options = {}) => {
      const input = options.body ? JSON.parse(options.body) : undefined; requests.push({url, input});
      return respond(url, input);
    }});
  vm.runInContext(source.replace('  memberSettings();',
    '  globalThis.experience = {openOutcome,memberSettings,feedbackMessage,preferenceLink};'), context);
  return {context, requests, errors, closes, opens, node, experience: context.experience,
    submit: () => node('careOutcomeForm').onsubmit({preventDefault() {}})};
}
const ok = data => ({ok: true, json: async () => data});
const session = {id: 'synthetic-session', runId: 'synthetic-run', spaceId: 'synthetic-space',
  mode: 'execute', verified: true, endedAt: 1700000001000, startedAt: 1700000000000, brightness: 45};
function response(url) {
  if (url.endsWith('/profile')) return ok({displayName: '示例成员', features: {face: {enabled: false, samples: 0}, voice: {enabled: false, samples: 0}}, providers: {face: false, voice: false}});
  if (url.endsWith('/spaces')) return ok({spaces: [{id: 'synthetic-space', name: '示例空间'}]});
  if (url.endsWith('/sessions')) return ok({sessions: [session]});
  return ok({});
}

test('feedback identifies the same run and pending candidate without changing preference', async () => {
  const app = setup((url, input) => url.endsWith('/feedback') ? ok({candidateState: 'pending', candidateId: 'synthetic-candidate', preferenceChanged: false}) : response(url));
  app.experience.openOutcome(session); app.node('careVerdict').value = 'adjust'; app.node('careValue').value = '55';
  await app.submit();
  assert.deepEqual(app.requests[0].input, {runId: session.runId, sessionId: session.id, verdict: 'adjust', value: 55});
  assert.match(app.node('status').textContent, /已有待确认建议.*长期偏好未改变/);
  assert.equal(app.requests.some(item => item.url.endsWith('/candidate')), false);
});

test('temporary feedback cannot be presented as learning or a pending candidate', async () => {
  const app = setup(url => url.endsWith('/feedback') ? ok({candidateState: 'pending', preferenceChanged: false}) : response(url));
  app.experience.openOutcome(session); app.node('careVerdict').value = 'temporary'; await app.submit();
  assert.match(app.node('status').textContent, /临时需要，不参与学习/);
  assert.doesNotMatch(app.node('status').textContent, /待确认/);
});

test('legacy feedback omits fabricated run IDs and failure keeps form inputs', async () => {
  const app = setup(() => ({ok: false, json: async () => ({error: '示例连接失败'})}));
  app.experience.openOutcome({...session, runId: undefined});
  app.node('careVerdict').value = 'adjust'; app.node('careValue').value = '62'; await app.submit();
  assert.equal(app.requests[0].input.runId, undefined); assert.equal(app.requests[0].input.sessionId, session.id);
  assert.equal(app.node('careVerdict').value, 'adjust'); assert.equal(app.node('careValue').value, '62');
  assert.equal(app.closes.length, 0); assert.match(app.errors[0], /示例连接失败/);
});

test('feedback status distinguishes collecting evidence from memory unavailable', () => {
  const app = setup(response);
  assert.match(app.experience.feedbackMessage({candidateState: 'collecting'}, 'adjust'), /系统会自动整理.*当前无需操作/);
  assert.match(app.experience.feedbackMessage({candidateState: 'unavailable'}, 'adjust'), /反馈已保存，记忆暂时不可用/);
});

test('account experience anchor contains actionable feedback and a scoped preference link', async () => {
  const app = setup(response); await app.experience.memberSettings();
  const history = app.node('identitySettings').children.find(item => item.id === 'care-experience');
  assert.ok(history); assert.equal(history.scrolled, true);
  const row = history.children.at(-1);
  assert.ok(row.children.some(item => item.textContent === '评价这次照顾'));
  const link = row.children.find(item => item.textContent === '设置长期偏好');
  assert.equal(link.href, '/preferences?spaceId=synthetic-space');
  assert.doesNotMatch(source, /整理待审核偏好|整理偏好候选|api\("candidate"|我希望以后采用另一个亮度/);
});

test('empty or failed experience list retains the anchor and useful next action', async () => {
  for (const failed of [false, true]) {
    const app = setup(url => url.endsWith('/sessions') ? failed ? {ok: false, json: async () => ({error: '示例读取失败'})} : ok({sessions: []}) : response(url));
    await app.experience.memberSettings();
    const history = app.node('identitySettings').children.find(item => item.id === 'care-experience');
    assert.ok(history);
    if (failed) assert.ok(history.children.some(item => item.textContent === '重试体验记录'));
    else assert.ok(history.children.some(item => /暂无可评价/.test(item.textContent)));
  }
});

test('handled evidence is distinct from pending and does not request duplicate candidate work', () => {
  const app = setup(response);
  const message = app.experience.feedbackMessage({candidateState: 'handled'}, 'adjust');
  assert.match(message, /建议已处理，不会重复生成.*可直接设置长期偏好/);
  assert.doesNotMatch(message, /待确认建议|整理待审核/);
});

test('legacy feedback is human-readable and read-only with no new learning action', async () => {
  const old = {...session, legacyFeedback: {verdict: 'adjust', value: 60}};
  const app = setup(url => url.endsWith('/sessions') ? ok({sessions: [old]}) : response(url));
  await app.experience.memberSettings();
  const history = app.node('identitySettings').children.find(item => item.id === 'care-experience');
  const row = history.children.at(-1);
  assert.ok(row.children.some(item => /旧反馈，仅供查看，不用于新学习.*60%/.test(item.textContent)));
  assert.equal(row.children.some(item => item.tag === 'button'), false);
  assert.ok(row.children.some(item => item.textContent === '设置长期偏好'));
  const before = app.requests.length; app.experience.openOutcome(old);
  assert.equal(app.node('careOutcomeForm').onsubmit, undefined); assert.equal(app.requests.length, before);
  assert.match(app.node('status').textContent, /旧反馈仅供查看/);
});

test('common-store feedback remains editable while legacy cache stays labeled separately', async () => {
  const current = {...session, legacyFeedback: {verdict: 'temporary'},
    feedback: {id: 'synthetic-feedback', runId: session.runId, verdict: 'adjust', value: 55}};
  const app = setup(url => url.endsWith('/sessions') ? ok({sessions: [current]}) : response(url));
  await app.experience.memberSettings();
  const row = app.node('identitySettings').children.find(item => item.id === 'care-experience').children.at(-1);
  assert.ok(row.children.some(item => /旧反馈，仅供查看，不用于新学习/.test(item.textContent)));
  const edit = row.children.find(item => item.textContent === '修改反馈'); assert.ok(edit); edit.onclick();
  assert.equal(app.node('careVerdict').value, 'adjust'); assert.equal(app.node('careValue').value, 55);
  assert.equal(typeof app.node('careOutcomeForm').onsubmit, 'function');
});

test('presence link selects only an accessible space and never confirms anyone automatically',async()=>{
 for(const spaceId of ['synthetic-space','forged-space']){const app=setup(response);app.context.location.search='?spaceId='+spaceId+'&memberId=another-member';app.context.location.hash='#member-presence';await app.experience.memberSettings();const presence=app.node('identitySettings').children.find(c=>c.id==='member-presence');assert.ok(presence);assert.equal(presence.open,true);assert.equal(presence.scrolled,true);assert.equal(app.requests.some(r=>r.input),false);const select=presence.children.find(c=>c.tag==='label').children[0];if(spaceId==='synthetic-space'){assert.equal(select.value,spaceId);await presence.children.find(c=>c.textContent==='我正在这里').onclick();const write=app.requests.find(r=>r.url.endsWith('/confirm'));assert.deepEqual(write.input,{spaceId});}else assert.ok(presence.children.some(c=>/空间当前不可选/.test(c.textContent)));}
});
test('targeted own run bypasses recent-list limits and opens the existing outcome task only once',async()=>{
 const app=setup(url=>url.includes('/sessions?')?ok({session}):response(url));app.context.location.search='?runId='+session.runId;await app.experience.memberSettings();assert.ok(app.requests.some(r=>r.url==='/api/care/sessions?runId='+session.runId));assert.equal(app.requests.some(r=>r.url==='/api/care/sessions'),false);assert.deepEqual(app.opens,['careOutcome']);assert.equal(typeof app.node('careOutcomeForm').onsubmit,'function');await app.experience.memberSettings();assert.deepEqual(app.opens,['careOutcome']);
});
test('unfinished target is readable but has no feedback task or false verified-device claim',async()=>{
 const app=setup(url=>url.includes('/sessions?')?ok({session:{...session,endedAt:null,verified:false}}):response(url));app.context.location.search='?runId='+session.runId;await app.experience.memberSettings();const history=app.node('identitySettings').children.find(c=>c.id==='care-experience');const text=JSON.stringify(history);assert.match(text,/当前不能评价/);assert.doesNotMatch(text,/已验证亮度|评价这次照顾/);assert.equal(app.opens.length,0);assert.ok(history.children.at(-1).children.some(c=>c.textContent==='刷新这次体验'));
});
test('missing foreign or invalid targets never fall back to evaluating a different recent run',async()=>{
 for(const query of ['?runId=foreign-run','?runId=one&runId=two','?runId=one&memberId=another-member','?runId=bad%2Fid','?runId=']){const app=setup(url=>url.includes('/sessions?')?{ok:false,status:404,json:async()=>({error:'本人记录不存在'})}:response(url));app.context.location.search=query;await app.experience.memberSettings();const history=app.node('identitySettings').children.find(c=>c.id==='care-experience');assert.match(JSON.stringify(history),/本人没有这次可用体验/);assert.equal(app.opens.length,0);assert.equal(app.requests.some(r=>r.url==='/api/care/sessions'),false);assert.ok(history.children.some(c=>c.href==='/account#care-experience'));}
});
test('target read failure preserves a retry path for the same run without opening another task',async()=>{
 const app=setup(url=>url.includes('/sessions?')?{ok:false,status:503,json:async()=>({error:'示例存储不可用'})}:response(url));app.context.location.search='?runId='+session.runId;await app.experience.memberSettings();const history=app.node('identitySettings').children.find(c=>c.id==='care-experience');assert.match(JSON.stringify(history),/体验记录暂时无法读取/);await history.children.find(c=>c.textContent==='重试体验记录').onclick();assert.equal(app.requests.filter(r=>r.url==='/api/care/sessions?runId='+session.runId).length,2);assert.equal(app.opens.length,0);
});

test('opening session A then B replaces read-only room brightness and both times without stale context',async()=>{
 const other={...session,id:'synthetic-session-b',runId:'synthetic-run-b',spaceId:'synthetic-space-b',mode:'observe',verified:false,observedProposal:true,brightness:62,startedAt:1700100000000,endedAt:1700100005000};
 const app=setup(url=>url.endsWith('/spaces')?ok({spaces:[{id:session.spaceId,name:'示例书房'},{id:other.spaceId,name:'示例餐厅'}]}):url.endsWith('/sessions')?ok({sessions:[session,other]}):response(url));
 await app.experience.memberSettings();const history=app.node('identitySettings').children.find(c=>c.id==='care-experience');const rows=history.children.filter(c=>c.tag==='div');assert.match(rows[0].children[0].textContent,/示例书房.*目标亮度45% · 已验证.*开始：.*结束：/);assert.match(rows[1].children[0].textContent,/示例餐厅.*建议亮度（未执行） 62%/);
 app.experience.openOutcome(session);const first=app.node('careOutcomeSummary').textContent;assert.match(first,/示例书房.*目标亮度45% · 已验证/);assert.ok(first.includes(new Date(session.startedAt).toLocaleString()));assert.ok(first.includes(new Date(session.endedAt).toLocaleString()));
 app.experience.openOutcome(other);const second=app.node('careOutcomeSummary').textContent;assert.match(second,/示例餐厅.*建议亮度（未执行） 62%/);assert.ok(second.includes(new Date(other.startedAt).toLocaleString()));assert.ok(second.includes(new Date(other.endedAt).toLocaleString()));assert.doesNotMatch(second,/示例书房|45%|synthetic-space/);await app.submit();const write=app.requests.find(r=>r.url.endsWith('/feedback'));assert.equal(write.input.runId,other.runId);
});
test('unknown session room uses neutral text rather than trusting query names or exposing protocol IDs',async()=>{
 const app=setup(response);app.context.location.search='?spaceId=forged-space&spaceName=伪造房间';await app.experience.memberSettings();app.experience.openOutcome({...session,spaceId:'unmapped-protocol-id'});const summary=app.node('careOutcomeSummary').textContent;assert.match(summary,/^该空间 · 目标亮度45% · 已验证/);assert.doesNotMatch(summary,/unmapped-protocol-id|伪造房间|forged-space/);
});
