const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('household-care.js', 'utf8');
function fixture(respond) {
  const nodes = new Map(), calls = [], timers = [];
  function element(tag = 'div') {
    return {tag, value: '', textContent: '', disabled: false, children: [], options: [],
      append(...children) {this.children.push(...children); if (tag === 'select') this.options.push(...children);},
      replaceChildren(...children) {this.children = []; this.append(...children);},
      setAttribute() {}, scrollIntoView() {},
    };
  }
  const node = id => {if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id);};
  const context = vm.createContext({document: {createElement: element, getElementById: node},
    HomeUI: {find: node}, window: {dispatchEvent() {}}, CustomEvent: function() {},
    location: {search: '?spaceId=synthetic-room', hash: '#member-presence'},
    URLSearchParams, encodeURIComponent, AbortSignal: {timeout() {}},
    setTimeout(fn) {timers.push(fn); return timers.length;}, clearTimeout() {},
    fetch: async (url, options = {}) => {
      const body = options.body && JSON.parse(options.body); calls.push({url, body});
      if (url.endsWith('/profile')) return ok({memberId: 'synthetic-self', displayName: '示例成员',
        features: {face: {enabled: false, samples: 0}, voice: {enabled: false, samples: 0}}, providers: {}});
      if (url === '/api/spaces') return ok({spaces: [{id: 'synthetic-room', name: '示例空间'}]});
      if (url.endsWith('/sessions')) return ok({sessions: []});
      return respond(url, body);
    }});
  vm.runInContext(source.replace('  memberSettings();', '  globalThis.memberSettings = memberSettings;'), context);
  const presence = () => node('identitySettings').children.find(e => e.id === 'member-presence');
  const control = text => presence().children.find(e => e.textContent === text);
  return {context, calls, timers, load: () => context.memberSettings(), presence, control,
    status: () => presence().children.find(e => e.id === 'memberPresenceStatus')};
}
const ok = data => ({ok: true, json: async () => data});
const confirmed = () => ({status: 'confirmed', isCurrentUser: true, expiresAt: Date.now() + 10000});

test('reads own selected-space status without confirming and never requests household identities', async () => {
  let reads = 0;
  const app = fixture(() => ok(++reads === 1 ? confirmed() : {status: "unknown"})); await app.load();
  assert.match(app.status().textContent, /已确认本人/);
  assert.ok(app.calls.some(c => c.url === '/api/care/identity/self?spaceId=synthetic-room'));
  assert.equal(app.calls.some(c => c.body || c.url === '/api/care/context'), false);
  await app.timers.at(-1)(); assert.match(app.status().textContent, /当前未确认本人/);
  assert.equal(app.calls.filter(c => c.url.includes("identity/self?")).length, 2);
});

test('ambiguous confirmation is not represented as success; clear submits only selected space', async () => {
  const app = fixture(url => ok(url.endsWith('/confirm') ? {status: 'ambiguous'} : {status: 'unknown'}));
  await app.load(); await app.control('我正在这里').onclick();
  assert.match(app.status().textContent, /多人或身份冲突/); assert.doesNotMatch(app.status().textContent, /已确认本人/);
  await app.control('不是我，撤销确认').onclick();
  const writes = app.calls.filter(c => c.body);
  assert.deepEqual(writes.map(c => c.body), [{spaceId: 'synthetic-room'}, {spaceId: 'synthetic-room'}]);
  assert.match(app.status().textContent, /当前未确认本人/);
});

test('pending task disables both actions and selection; failure retains selected input for retry', async () => {
  let release;
  const app = fixture(url => url.endsWith('/confirm') ? new Promise(resolve => {release = resolve;}) : ok({status: 'unknown'}));
  await app.load(); const pending = app.control('我正在这里').onclick();
  assert.equal(app.control('我正在这里').disabled, true);
  assert.equal(app.control('不是我，撤销确认').disabled, true);
  const select = app.presence().children.find(e => e.tag === 'label').children[0]; assert.equal(select.disabled, true);
  await app.control('不是我，撤销确认').onclick(); assert.equal(app.calls.filter(c => c.body).length, 1);
  release({ok: false, json: async () => ({error: '示例确认失败'})}); await pending;
  assert.equal(select.value, 'synthetic-room'); assert.match(app.status().textContent, /示例确认失败/);
  assert.equal(app.control('我正在这里').disabled, false); assert.equal(select.disabled, false);
});

test('other member or expired identity cannot be shown as own confirmed status', async () => {
  for (const identity of [{status: 'confirmed', memberId: 'synthetic-other', expiresAt: Date.now() + 10000},
    {status: 'confirmed', isCurrentUser: true, expiresAt: Date.now() - 1}]) {
    const app = fixture(() => ok(identity)); await app.load();
    assert.match(app.status().textContent, /当前未确认本人/); assert.doesNotMatch(app.status().textContent, /已确认本人/);
  }
});
