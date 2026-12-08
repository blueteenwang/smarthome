import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { observeCatalog, failObservation, displayCatalog } from '../home3d/state-observation.mjs';

const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
const syntheticCatalog = () => ({ spaces: [], devices: [{ entity_id: 'light.synthetic_status', state: 'on' }] });
function fixture(overrides = {}) {
  let timeout, cleared = 0;
  const context = vm.createContext({
    observeCatalog, failObservation, AbortController, Blob,
    document: { activeElement: null }, location: { href: '' },
    setTimeout(fn, delay) { assert.equal(delay, 12000); timeout = fn; return 1; },
    clearTimeout() { cleared++; }, ...overrides,
  });
  vm.runInContext(source + '\nglobalThis.App = Home3DApp;', context);
  const app = Object.create(context.App.prototype);
  const nodes = { status: {}, bar: { dataset: {} }, feedback: { dataset: {}, hidden: true }, properties: { contains: () => false } };
  Object.assign(app, {
    el: key => nodes[key], catalogSource: observeCatalog(syntheticCatalog()),
    projectCatalog() { this.catalog = displayCatalog(this.catalogSource); },
    renderProperties() {}, experience: { context: { invalidate() {} } },
  });
  return { app, nodes, context, timeout: () => timeout(), cleared: () => cleared };
}

test('catalog failure preserves old evidence, hides raw errors, and silent recovery clears only its own error', async () => {
  const { app, nodes } = fixture();
  app.api = async () => { throw Error('synthetic-private-token https://synthetic.invalid/trace'); };
  await app.refresh(false);
  assert.equal(app.catalog.devices[0].state, 'unknown');
  assert.equal(app.catalog.devices[0].stateObservation.lastKnownState, 'on');
  assert.equal(nodes.feedback.hidden, false);
  assert.equal(nodes.bar.dataset.error, 'true');
  assert.match(nodes.status.textContent, /状态待确认/);
  assert.doesNotMatch(nodes.status.textContent, /synthetic-private|https:|trace/);
  app.api = async () => syntheticCatalog();
  await app.refresh(false);
  assert.equal(app.catalog.devices[0].state, 'on');
  assert.equal(nodes.feedback.hidden, true);
  assert.equal(nodes.bar.dataset.error, 'false');
});

test('silent refresh recovery and failures preserve another task error', async () => {
  const { app, nodes } = fixture();
  app.api = async () => { throw Error('synthetic failure'); };
  await app.refresh(false);
  app.status('布局保存失败，请重试。', true);
  app.api = async () => syntheticCatalog();
  await app.refresh(false);
  assert.equal(nodes.status.textContent, '布局保存失败，请重试。');
  assert.equal(nodes.feedback.hidden, false);
  app.api = async () => { throw Error('synthetic failure'); };
  await app.refresh(false);
  assert.equal(nodes.status.textContent, '布局保存失败，请重试。');
});

test('timeout has a safe message and code and clears the request timer', async () => {
  const f = fixture({ fetch: (_path, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(Error('signal is aborted without reason'), { name: 'AbortError' })));
  }) });
  const request = f.app.api('/api/synthetic');
  f.timeout();
  await assert.rejects(request, error => error.code === 'REQUEST_TIMEOUT' && error.name !== 'AbortError' && /超时.*重试/.test(error.message));
  assert.equal(f.cleared(), 1);
});

test('caller abort remains cancellation and does not invalidate observed device state', async () => {
  const f = fixture({ fetch: (_path, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(Error('synthetic cancellation'), { name: 'AbortError' })));
  }) });
  const controller = new AbortController();
  const request = f.app.api('/api/synthetic', { signal: controller.signal });
  controller.abort();
  await assert.rejects(request, error => error.name === 'AbortError' && !error.code);
  assert.equal(f.cleared(), 1);
  const previous = f.app.catalogSource;
  f.app.api = async () => { throw Object.assign(Error('synthetic cancellation'), { name: 'AbortError' }); };
  await f.app.refresh(false);
  assert.equal(f.app.catalogSource, previous);
  assert.equal(f.app.refreshing, false);
  assert.equal(f.nodes.feedback.hidden, true);
});

test('authentication redirect and HTTP status stay intact', async () => {
  const f = fixture({ fetch: async () => ({ status: 401 }) });
  await assert.rejects(f.app.api('/api/synthetic'), error => error.status === 401);
  assert.equal(f.context.location.href, '/login');
  f.context.fetch = async () => ({ status: 403, ok: false, json: async () => ({ error: '示例权限不足' }) });
  await assert.rejects(f.app.api('/api/synthetic'), error => error.status === 403);
});
