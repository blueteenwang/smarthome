const test = require('node:test');
const assert = require('node:assert/strict');
const {SourceTask} = require('../space-management.js');
const view = () => ({revision: 7, managedAreas: false, spaces: [
  {id: '示例书房', registryId: 'space-a', name: '示例书房', sources: [{id: 'area-a', name: '区域甲', available: true}]},
  {id: '示例厨房', registryId: 'space-b', name: '示例厨房', sources: []},
], sourceAreas: [
  {id: 'area-a', name: '区域甲', available: true, spaceId: 'space-a'},
  {id: 'area-b', name: '区域乙', available: true, spaceId: 'space-b', spaceName: '示例厨房'},
  {id: 'area-c', name: '区域丙', available: false},
]});
const preview = {previewToken: 'synthetic-preview', affectedSpaceIds: ['space-a'], proposal: {removedSpaceNames: []}};
async function setup(respond) {
  const calls = [];
  const task = new SourceTask(async (url, body) => {calls.push({url, body: body && structuredClone(body)}); return respond ? respond(url, body, calls) : url.endsWith('/preview') ? preview : view();});
  await task.load(); task.open('space-a'); return {task, calls};
}

test('opening source task uses stable registry ID and current sources without a writable global scope', async () => {
  const {task, calls} = await setup();
  assert.deepEqual(task.draft, {spaceId: 'space-a', areaIds: ['area-a'], revision: 7});
  assert.equal(calls.length, 1); assert.equal(calls[0].body, undefined);
});

test('multi-source save requires a preview and sends its token with exactly the reviewed selection', async () => {
  const {task, calls} = await setup();
  task.choose(['area-a', 'area-c', 'area-c'], true);
  await assert.rejects(task.save(), /预览/);
  await task.inspect(); await task.save();
  assert.deepEqual(calls[1].body, {spaceId: 'space-a', areaIds: ['area-a', 'area-c'], revision: 7});
  assert.deepEqual(calls[2].body, {...calls[1].body, previewToken: 'synthetic-preview'});
});

test('changing selection invalidates the reviewed impact rather than reusing old approval', async () => {
  const {task, calls} = await setup(); await task.inspect();
  task.choose(['area-c'], false);
  await assert.rejects(task.save(), /预览/);
  assert.equal(calls.length, 2); assert.deepEqual(task.draft.areaIds, ['area-c']);
});

test('another space source and unknown source cannot be silently reassigned', async () => {
  const {task} = await setup();
  assert.throws(() => task.choose(['area-b'], false), /归属/);
  assert.throws(() => task.choose(['invented-area'], false), /归属/);
  assert.deepEqual(task.draft.areaIds, ['area-a']);
});

test('409 keeps choices and requires explicit successful reload plus a new preview', async () => {
  let revision = 7;
  const {task, calls} = await setup((url, body) => {
    if (url.endsWith('/preview')) return preview;
    if (body) throw Object.assign(Error('changed'), {status: 409});
    return {...view(), revision};
  });
  task.choose(['area-c'], true); await task.inspect(); await assert.rejects(task.save(), {status: 409});
  assert.deepEqual(task.draft.areaIds, ['area-c']); assert.equal(task.draft.revision, 7);
  await assert.rejects(task.inspect(), /重读/);
  await assert.rejects(task.save(), /预览/);
  revision = 8; await task.reload();
  assert.equal(task.draft.revision, 8); assert.deepEqual(task.draft.areaIds, ['area-c']); assert.equal(Object.hasOwn(task.draft, 'managedAreas'), false);
  await assert.rejects(task.save(), /预览/);
  assert.equal(calls.filter(c => c.body && !c.url.endsWith('/preview')).length, 1);
});

test('failed reload preserves old draft and blocks stale replay', async () => {
  let outage = false;
  const {task} = await setup(url => {if (outage) throw Error('offline'); return url.endsWith('/preview') ? preview : view();});
  task.choose(['area-c'], false); const before = structuredClone(task.draft); outage = true;
  await assert.rejects(task.reload(), /offline/); assert.deepEqual(task.draft, before);
});

test('unknown save result does not allow changed payload or blind replay before rereading', async () => {
  const {task, calls} = await setup((url, body) => {if (url.endsWith('/preview')) return preview; if (body) throw Error('connection lost'); return view();});
  await task.inspect(); await assert.rejects(task.save(), /connection/);
  assert.equal(task.uncertain, true); assert.deepEqual(task.draft.areaIds, ['area-a']);
  assert.throws(() => task.choose(['area-c'], true), /结果尚未确认/);
  await assert.rejects(task.save(), /预览/);
  assert.equal(calls.length, 3); await task.reload(); assert.equal(task.uncertain, false);
});

test('reload does not silently drop a draft source that another admin has claimed; preview blocks until corrected', async () => {
  let changed = false;
  const {task, calls} = await setup(() => {
    const result = view(); if (changed) result.sourceAreas[2].spaceId = 'space-b'; return result;
  });
  task.choose(['area-c'], false); changed = true; await task.reload();
  assert.deepEqual(task.draft.areaIds, ['area-c']);
  await assert.rejects(task.inspect(), /归属/); assert.equal(calls.length, 2);
  task.choose([], false); assert.deepEqual(task.draft.areaIds, []);
});

test('preview failures retain the selection and never call the write endpoint', async () => {
  const {task, calls} = await setup((url) => {if (url.endsWith('/preview')) throw Object.assign(Error('admin only'), {status: 403}); return view();});
  task.choose(['area-c'], true); await assert.rejects(task.inspect(), {status: 403});
  assert.deepEqual(task.draft.areaIds, ['area-c']); assert.equal(task.preview, null);
  assert.equal(calls.filter(c => c.body && c.url === '/api/spaces/sources').length, 0);
});

async function browserFixture(respond, {sharedBusy = false} = {}) {
  const vm = require('node:vm'), fs = require('node:fs');
  const nodes = new Map(), calls = [], errors = [], closed = [], cleaned = [];
  function element(tag = 'div') {
    return {tag, listeners: {}, children: [], hidden: false, disabled: false, checked: false, textContent: '',
      append(...children) {this.children.push(...children);}, replaceChildren(...children) {this.children = children;},
      querySelectorAll() {return this.children.flatMap(child => child.children || []).filter(child => child.tag === 'input' && child.checked);},
      setAttribute(name, value) {this[name] = value;}, addEventListener(type, callback) {(this.listeners[type] ||= []).push(callback);}, dispatchEvent(event) {for (const callback of this.listeners[event.type] || []) callback(event);}, focus() {this.focused = true;}, scrollIntoView(options) {this.scrollOptions = options;},
    };
  }
  const node = id => {if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id);};
  const context = vm.createContext({document: {createElement: element}, location: {}, Event,
    FormData: class { constructor(form) { this.rows = Object.entries(form.values || {}); } [Symbol.iterator]() { return this.rows[Symbol.iterator](); } },
    HomeUI: {find: node, open() {}, busy() {}, clean: id => cleaned.push(id), close: id => closed.push(id), error: (id, message) => errors.push(message)},
    fetch: async (url, options = {}) => {
      const body = options.body && JSON.parse(options.body); calls.push({url, body});
      return respond(url, body);
    },
  });
  if (sharedBusy) {
    // Run the real shared task component; its busy(false) restores the disabled
    // states captured at busy(true), including a previously blocked submit.
    const dialog = node('sourceDialog');
    Object.assign(dialog, {id: 'sourceDialog', dataset: {},
      querySelectorAll: selector => selector === 'button' ? [node('sourceSubmit'), node('sourceReload')] : [],
      querySelector: selector => selector === '[data-dialog-body]' ? {toggleAttribute() {}} : null,
      close() {this.open = false; closed.push('sourceDialog'); this.dispatchEvent({type: 'task-closed'});},
    });
    const sharedDocument = {querySelector: () => ({}), querySelectorAll: () => [dialog], getElementById: () => dialog};
    const sharedWindow = {document: sharedDocument, addEventListener() {}};
    const sharedContext = vm.createContext({document: sharedDocument, window: sharedWindow});
    vm.runInContext(fs.readFileSync('interaction.js', 'utf8'), sharedContext);
    context.HomeUI.busy = sharedWindow.HomeUI.busy;
    context.HomeUI.clean = id => {cleaned.push(id); sharedWindow.HomeUI.clean(id);};
    context.HomeUI.open = () => {sharedWindow.HomeUI.clean('sourceDialog'); dialog.open = true;};
  }
  vm.runInContext(fs.readFileSync('space-management.js', 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  return {node, calls, errors, closed, cleaned, submit: () => node('sourceForm').onsubmit({preventDefault() {}})};
}
const response = (data, status = 200) => ({ok: status < 400, status, json: async () => data});
const content = node => node.textContent + (node.children || []).map(content).join('');

test('actual dialog displays ownership/lost sources and server impact before save; partial failure is accurate', async () => {
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response({...preview, affectedSpaceNames: ['示例书房'], proposal: {sourceAreas: [{name: '区域甲'}], removedSpaceNames: ['示例厨房']}}) : body ? response({error: 'write failed', grantsInvalidated: true}, 503) : response(view()));
  ui.node('spaceList').children[0].children.at(-1).onclick();
  const labels = ui.node('sourceAreas').children;
  assert.equal(labels[1].children[0].disabled, true); assert.match(content(labels[1]), /示例厨房/);
  assert.match(content(labels[2]), /失联/); assert.equal(ui.node('managedAreas').checked, false);
  await ui.submit();
  assert.match(content(ui.node('sourceImpact')), /示例厨房/); assert.equal(ui.node('sourceSubmit').textContent, '确认保存');
  assert.equal(ui.calls.filter(c => c.url === '/api/spaces/sources' && c.body).length, 0);
  await ui.submit();
  assert.match(ui.errors.at(-1), /配置未保存.*自动化已转为仅建议/); assert.equal(ui.closed.length, 0);
  assert.equal(ui.node('sourceReload').hidden, false);
});

test('actual page preserves creation success when refreshing the new revision fails', async () => {
  let count = 0;
  const ui = await browserFixture((url, body) => {if (body) return response({}); if (++count > 1) throw Error('offline'); return response(view());});
  ui.node('form').values = {name: '新增示例空间'};
  await ui.node('form').onsubmit({preventDefault() {}, target: ui.node('form')});
  assert.match(ui.node('status').textContent, /空间已添加，列表刷新失败/);
  assert.equal(ui.node('spaceList').children.length, 2);
  assert.deepEqual(ui.calls.find(c => c.body), {url: '/api/spaces', body: {name: '新增示例空间'}});
  assert.deepEqual(ui.closed, ['spaceDialog']);
});

test('unchanged preview and save do not claim grants were invalidated or require authorization', async () => {
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response({...preview, proposal: {noChange: true, requiresReauthorization: false, sourceAreas: [{name: '区域甲'}]}}) : body ? response({...view(), saved: true, unchanged: true, reauthorizationRequired: false, grantsInvalidated: false}) : response(view()));
  ui.node('spaceList').children[0].children.at(-1).onclick();
  await ui.submit();
  assert.match(content(ui.node('sourceImpact')), /关联未变化.*家庭范围保持不变，无需重新授权/);
  assert.doesNotMatch(content(ui.node('sourceImpact')), /自动化将转为|退出家庭范围|受影响空间|本空间来源/);
  assert.equal(ui.node('sourceSubmit').textContent, '确认保存');
  await ui.submit();
  assert.equal(ui.node('status').textContent, '关联未变化，无需重新授权。');
  assert.deepEqual(ui.closed, ['sourceDialog']);
  assert.equal(ui.calls.filter(c => c.url === '/api/spaces/sources' && c.body).length, 1);
});


test('preview shows only the two selected sources among four affected sources, and brings consequences into focus', async () => {
  const snapshot = view();
  snapshot.sourceAreas.push({id: 'area-d', name: '另住宅区域', available: true, spaceId: 'space-d'});
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response({...preview, affectedSpaceNames: ['示例书房'], proposal: {sourceAreas: snapshot.sourceAreas, removedSpaceNames: ['另住宅']}}) : response(snapshot));
  ui.node('spaceList').children[0].children.at(-1).onclick();
  const extra = ui.node('sourceAreas').children[2].children[0];
  extra.checked = true; extra.onchange();
  await ui.submit();
  const impact = ui.node('sourceImpact');
  const sourceLine = impact.children.find(child => child.textContent.startsWith('本空间来源：'));
  assert.equal(sourceLine.textContent, '本空间来源：区域甲、区域丙');
  assert.doesNotMatch(sourceLine.textContent, /区域乙|另住宅区域/);
  assert.match(content(impact), /另住宅/);
  assert.doesNotMatch(content(impact), /合并为空间来源/);
  assert.equal(impact.focused, true);
  assert.equal(impact.scrollOptions.block, 'start');
  assert.equal(ui.node('sourceSubmit').textContent, '确认保存');
  extra.checked = false; extra.onchange();
  assert.equal(impact.hidden, true); assert.equal(ui.node('sourceSubmit').textContent, '预览影响');
  assert.equal(ui.calls.filter(call => call.url === '/api/spaces/sources' && call.body).length, 0);
});


test('merged selected sources are distinct from excluded HA areas and authoritative empty exclusion overrides legacy removed cards', async () => {
  for (const excludedAreaNames of [['另住宅区域'], []]) {
    const snapshot = view();
    const ui = await browserFixture(url => url.endsWith('/preview') ? response({...preview, affectedSpaceNames: ['示例书房'], proposal: {
      sourceAreas: snapshot.sourceAreas, mergedSpaceNames: ['原主区', '原餐区'], mergedSpaceIds: ['merged-main', 'merged-dining'],
      excludedAreaNames, excludedAreaIds: excludedAreaNames.length ? ['excluded-other'] : [],
      removedSpaceNames: ['原主区', '原餐区'],
    }}) : response(snapshot));
    ui.node('spaceList').children[0].children.at(-1).onclick();
    const extra = ui.node('sourceAreas').children[2].children[0]; extra.checked = true; extra.onchange();
    await ui.submit();
    const impact = content(ui.node('sourceImpact'));
    assert.match(impact, /合并为空间来源：原主区、原餐区/);
    assert.match(impact, /本空间来源：区域甲、区域丙/);
    assert.match(impact, /自动化将转为“仅建议”/);
    assert.doesNotMatch(impact, /将退出家庭范围的空间：原主区|将退出家庭范围的空间：原餐区/);
    const excludedLine = ui.node('sourceImpact').children.find(child => child.textContent.startsWith('不纳入家庭范围的 HA 区域：'));
    assert.equal(excludedLine.textContent, '不纳入家庭范围的 HA 区域：' + (excludedAreaNames.join('、') || '无'));
  }
});


test('real shared busy restoration cannot leave submit disabled after recovering from a partial save fault', async () => {
  let fault = false, writes = 0;
  const ui = await browserFixture((url, body) => {
    if (url.endsWith('/preview')) return response(preview);
    if (body) {
      if (++writes === 1) {fault = true; return response({error: 'synthetic write fault', grantsInvalidated: true}, 503);}
      return response({...view(), saved: true, reauthorizationRequired: true});
    }
    if (fault) return response({error: 'synthetic fault remains'}, 503);
    return response(view());
  }, {sharedBusy: true});
  ui.node('spaceList').children[0].children.at(-1).onclick();
  const extra = ui.node('sourceAreas').children[2].children[0]; extra.checked = true; extra.onchange();
  await ui.submit(); await ui.submit();
  assert.equal(ui.node('sourceSubmit').disabled, true);
  await ui.node('sourceReload').onclick();
  assert.equal(ui.node('sourceSubmit').disabled, true, 'failed reread must keep the unresolved task blocked');
  assert.match(ui.errors.at(-1), /重读失败/);
  fault = false; await ui.node('sourceReload').onclick();
  assert.equal(ui.node('sourceSubmit').disabled, false, 'successful reread must override restored stale disabled state');
  assert.deepEqual(ui.node('sourceAreas').querySelectorAll('input:checked').map(input => input.value), ['area-a', 'area-c']);
  await ui.submit(); assert.equal(ui.node('sourceSubmit').textContent, '确认保存');
  assert.equal(ui.node('sourceSubmit').disabled, false);
  await ui.submit(); assert.deepEqual(ui.closed, ['sourceDialog']); assert.equal(writes, 2);
});

test('global scope has its own operation without an implicit room, while room edits cannot change scope', async () => {
  const {task, calls} = await setup();
  assert.throws(() => task.chooseScope(true), /设置家庭范围/);
  task.openFamilyScope(); assert.deepEqual(task.draft, {operation: 'familyScope', managedAreas: false, revision: 7});
  task.chooseScope(true); await task.inspect(); await task.save();
  assert.deepEqual(calls[1].body, {operation: 'familyScope', managedAreas: true, revision: 7});
  assert.equal(Object.hasOwn(calls[2].body, 'spaceId'), false); assert.equal(Object.hasOwn(calls[2].body, 'areaIds'), false);
});

test('409 rebase of a room edit cannot carry an obsolete global setting into its next preview', async () => {
  let changed = false;
  const {task, calls} = await setup((url, body) => {
    if (url.endsWith('/preview')) {if (!changed) throw Object.assign(Error('changed'), {status: 409}); return preview;}
    return {...view(), revision: changed ? 8 : 7, managedAreas: changed};
  });
  task.choose(['area-c']); await assert.rejects(task.inspect(), {status: 409}); changed = true;
  await task.reload(); await task.inspect();
  assert.deepEqual(calls.at(-1).body, {spaceId: 'space-a', areaIds: ['area-c'], revision: 8});
  assert.equal(task.view.managedAreas, true);
});

test('global 409 rebase preserves only the intentional global draft and never invents room sources', async () => {
  let changed = false;
  const {task, calls} = await setup(url => {
    if (url.endsWith('/preview')) {if (!changed) throw Object.assign(Error('changed'), {status: 409}); return preview;}
    return {...view(), revision: changed ? 8 : 7};
  });
  task.openFamilyScope(); task.chooseScope(true); await assert.rejects(task.inspect(), {status: 409}); changed = true; await task.reload(); await task.inspect();
  assert.deepEqual(calls.at(-1).body, {operation: 'familyScope', managedAreas: true, revision: 8});
});

test('global task shares the same dialog and shows scope impact without a room source editor or fake room payload', async () => {
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response({...preview, proposal: {includedAreaNames: ['恢复纳入区域'], excludedAreaNames: []}}) : body ? response({...view(), managedAreas: false, saved: true}) : response({...view(), managedAreas: true}));
  ui.node('manageScope').onclick({currentTarget: ui.node('manageScope')});
  assert.equal(ui.node('sourceAreaFields').hidden, true); assert.equal(ui.node('sourceScopeFields').hidden, false);
  assert.equal(ui.node('sourceTitle').textContent, '调整使用范围'); assert.equal(ui.node('managedAreas').checked, true);
  ui.node('managedAreas').checked = false; ui.node('managedAreas').onchange(); await ui.submit();
  assert.match(content(ui.node('sourceImpact')), /重新纳入家庭范围的 HA 区域：恢复纳入区域/);
  assert.doesNotMatch(content(ui.node('sourceImpact')), /本空间来源/);
  assert.deepEqual(ui.calls.at(-1).body, {operation: 'familyScope', managedAreas: false, revision: 7});
  await ui.submit(); assert.match(ui.node('status').textContent, /家庭范围已保存/);
});

test('a global no-op calls its unchanged scope by name and preserves authorization', async () => {
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response({...preview, proposal: {noChange: true, requiresReauthorization: false}}) : body ? response({...view(), unchanged: true, reauthorizationRequired: false}) : response(view()));
  ui.node('manageScope').onclick({currentTarget: ui.node('manageScope')}); await ui.submit();
  assert.match(content(ui.node('sourceImpact')), /家庭范围未变化/); assert.doesNotMatch(content(ui.node('sourceImpact')), /关联未变化|自动化将/);
  await ui.submit(); assert.equal(ui.node('status').textContent, '家庭范围未变化，无需重新授权。');
});

test('unknown truncated-200 room result cannot be hidden by opening another task; matching reread completes with no second write', async () => {
  const current = view(); let writes = 0;
  const ui = await browserFixture((url, body) => {
    if (url.endsWith('/preview')) return response(preview);
    if (body) {writes++; current.spaces[0].sources = [...current.sourceAreas.filter(a => body.areaIds.includes(a.id))].reverse(); current.revision++; return {ok: true, status: 200, json: async () => {throw Error('synthetic truncated 200');}};}
    return response(current);
  }, {sharedBusy: true});
  ui.node('spaceList').children[0].children.at(-1).onclick();
  const extra = ui.node('sourceAreas').children[2].children[0]; extra.checked = true; extra.onchange();
  await ui.submit(); await ui.submit(); assert.equal(ui.node('sourceSubmit').disabled, true);
  // Reopening either a different room or the global entry must restore the original unresolved task.
  ui.node('spaceList').children[1].children.at(-1).onclick(); ui.node('manageScope').onclick({currentTarget: ui.node('manageScope')});
  assert.match(ui.node('sourceTitle').textContent, /示例书房/); assert.match(ui.errors.at(-1), /恢复原任务/);
  assert.equal(ui.node('sourceScopeFields').hidden, true); assert.equal(ui.node('sourceSubmit').disabled, true);
  await ui.node('sourceReload').onclick();
  assert.match(ui.errors.at(-1), /当前关联已与提交一致，无需再次保存/); assert.doesNotMatch(ui.errors.at(-1), /上次.*成功|上次已保存/);
  assert.equal(ui.node('sourceSubmit').textContent, '完成'); assert.equal(ui.node('sourceSubmit').disabled, false);
  await ui.submit(); assert.deepEqual(ui.closed, ['sourceDialog']); assert.equal(writes, 1);
});

test('unknown uncommitted result retains the draft and permits a fresh reviewed save rather than claiming failure or success', async () => {
  let writes = 0;
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response(preview) : body ? (++writes === 1 ? Promise.reject(Error('synthetic disconnect before commit')) : response({...view(), saved: true})) : response(view()));
  ui.node('spaceList').children[0].children.at(-1).onclick(); const extra = ui.node('sourceAreas').children[2].children[0]; extra.checked = true; extra.onchange();
  await ui.submit(); await ui.submit(); await ui.node('sourceReload').onclick();
  assert.match(ui.errors.at(-1), /草稿已保留.*核对/); assert.doesNotMatch(ui.errors.at(-1), /已经保存|上次未保存/);
  assert.deepEqual(ui.node('sourceAreas').querySelectorAll('input:checked').map(input => input.value), ['area-a', 'area-c']);
  assert.equal(ui.node('sourceSubmit').textContent, '预览影响'); await ui.submit(); await ui.submit(); assert.equal(writes, 2);
});

test('global unknown result matches only global state and finishes without an arbitrary room write', async () => {
  let writes = 0; const current = view();
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response(preview) : body ? (writes++, current.managedAreas = body.managedAreas, Promise.reject(Error('synthetic lost response'))) : response(current));
  ui.node('manageScope').onclick({currentTarget: ui.node('manageScope')}); ui.node('managedAreas').checked = true; ui.node('managedAreas').onchange();
  await ui.submit(); await ui.submit(); await ui.node('sourceReload').onclick();
  assert.match(ui.errors.at(-1), /当前家庭范围已与提交一致，无需再次保存/); await ui.submit(); assert.equal(writes, 1);
});

test('a room removed by concurrent family scope change keeps its draft but offers return instead of endless invalid submissions', async () => {
  let changed = false;
  const ui = await browserFixture((url, body) => {
    if (body) {changed = true; return response({error: 'changed'}, 409);}
    const current = view(); if (changed) {current.spaces.shift(); current.managedAreas = true; current.revision++;} return response(current);
  }, {sharedBusy: true});
  ui.node('spaceList').children[0].children.at(-1).onclick(); await ui.submit(); await ui.node('sourceReload').onclick();
  assert.match(ui.errors.at(-1), /目标空间已不在当前列表或家庭范围.*草稿已保留/);
  assert.equal(ui.node('sourceSubmit').disabled, true); assert.equal(ui.node('sourceReturn').hidden, false);
  const callsBefore = ui.calls.length; await ui.submit(); assert.equal(ui.calls.length, callsBefore);
  ui.node('sourceReturn').onclick(); assert.deepEqual(ui.closed, ['sourceDialog']);
});

test('unknown write can close via cancel, X or Escape without an unsent-draft warning, while retaining its pending task', async () => {
  let writes = 0;
  const ui = await browserFixture((url, body) => url.endsWith('/preview') ? response(preview) : body ? (writes++, Promise.reject(Error('synthetic response lost'))) : response(view()), {sharedBusy: true});
  ui.node('spaceList').children[0].children.at(-1).onclick();
  const dialog = ui.node('sourceDialog'), extra = ui.node('sourceAreas').children[2].children[0];
  extra.checked = true; extra.onchange(); dialog.dispatchEvent({type: 'input'});
  assert.equal(ui.cleaned.length, 0, 'new unsent edits retain the shared discard guard');
  await ui.submit(); assert.equal(ui.cleaned.length, 0, 'a preview does not mark an unsent draft clean');
  await ui.submit(); assert.equal(ui.cleaned.length, 1);
  assert.equal(ui.node('sourceCancel').textContent, '稍后核对');
  for (const kind of ['cancel-button', 'close-X', 'Escape']) {
    if (kind === 'Escape') dialog.dispatchEvent({type: 'cancel', preventDefault() {}});
    else dialog.dispatchEvent({type: 'click', target: {closest: selector => selector === '[data-dialog-close]' ? {id: kind === 'close-X' ? 'sourceClose' : 'sourceCancel'} : null}});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(dialog.open, false, `${kind} must close without a misleading discard confirmation`);
    assert.match(ui.node('status').textContent, /上次保存结果尚未核对，重新打开会恢复原任务/);
    ui.node('manageScope').onclick({currentTarget: ui.node('manageScope')});
    assert.match(ui.node('sourceTitle').textContent, /示例书房/); assert.equal(ui.node('sourceSubmit').disabled, true);
    assert.equal(ui.node('sourceCancel').textContent, '稍后核对');
    assert.deepEqual(ui.node('sourceAreas').querySelectorAll('input:checked').map(input => input.value), ['area-a', 'area-c']);
  }
  assert.equal(writes, 1); assert.equal(ui.closed.length, 3);
});
