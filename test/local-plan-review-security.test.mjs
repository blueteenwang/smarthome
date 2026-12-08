import {retainRoomConnections} from '../home3d/room-connections.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Detector from '../home3d/plan-recognition.mjs';
import Layout from '../home-layout-model.js';
import { LocalPlanReview } from '../home3d/local-plan-review.mjs';
import { createPlanDetectionTask } from '../home3d/plan-detection-task.mjs';
import fs from 'node:fs';
import vm from 'node:vm';

function raster() {
  const width = 320, height = 240, data = new Uint8ClampedArray(width * height * 4).fill(255);
  function wall(x0, z0, x1, z1) { for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) data.set([20, 20, 20, 255], (z * width + x) * 4); }
  function box(x0, z0, x1, z1) { wall(x0, z0, x1, z0 + 4); wall(x0, z1 - 4, x1, z1); wall(x0, z0, x0 + 4, z1); wall(x1 - 4, z0, x1, z1); }
  return { width, height, data, widthMeters: 16, profile: 'small', wall, box };
}
function synthetic({ nested = true, layers = false, attached = false, open = false } = {}) {
  const image = raster(); image.box(20, 20, 300, 220); image.wall(158, 20, 162, 220);
  if (open) for (let z = 0; z < 240; z++) for (let x = 0; x < 28; x++) image.data.set([255, 255, 255, 255], (z * 320 + x) * 4);
  if (nested) image.box(attached ? 20 : 48, 65, 122, 175);
  if (layers) image.box(65, 90, 104, 145);
  return image;
}
function transform(image, { turns = 0, mirror = false, scale = 1 } = {}) {
  const width = (turns % 2 ? image.height : image.width) * scale, height = (turns % 2 ? image.width : image.height) * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let z = 0; z < image.height; z++) for (let x = 0; x < image.width; x++) {
    let u = mirror ? image.width - 1 - x : x, v = z, w = image.width, h = image.height;
    for (let i = 0; i < turns; i++) { [u, v] = [h - 1 - v, u]; [w, h] = [h, w]; }
    for (let dz = 0; dz < scale; dz++) for (let dx = 0; dx < scale; dx++) data.set(image.data.subarray((z * image.width + x) * 4, (z * image.width + x) * 4 + 4), ((v * scale + dz) * width + u * scale + dx) * 4);
  }
  return { width, height, data, widthMeters: image.widthMeters * width / (image.width * scale), profile: image.profile };
}
function all(result) {
  assert.ok(Array.isArray(result.rawRegions)); assert.equal(result.candidateCount, result.rawRegions.length);
  assert.equal(result.recommendedCount, result.regions.length); assert.equal(result.ambiguousCount, result.ambiguousRegions.length);
  assert.deepEqual(new Set([...result.regions, ...result.ambiguousRegions].map(region => region.id)), new Set(result.rawRegions.map(region => region.id)));
  for (const region of result.rawRegions) { assert.ok(region.area > 0); assert.ok(region.points.length >= 3); assert.equal(new Set(region.conflictsWith).size, region.conflictsWith.length); }
  return result.rawRegions;
}

test('rotation, mirror and raster scaling preserve nested candidates without promoting them or assigning semantic identity', () => {
  for (const turns of [0, 1, 2, 3]) for (const mirror of [false, true]) for (const scale of [1, 2]) {
    const image = transform(synthetic(), { turns, mirror, scale }), result = Detector.detectPlan(image); all(result);
    assert.equal(result.regions.length, 2); assert.equal(result.ambiguousRegions.length, 1);
    const child = result.ambiguousRegions[0]; assert.equal(child.recommended, false); assert.equal(child.reason, 'nested-outline'); assert.ok(result.regions.some(region => region.id === child.parentId));
    assert.equal(JSON.stringify(result).includes('furniture'), false);
    const candidates = Detector.reviewCandidates(result, { x: 2, z: -3, width: image.widthMeters, depth: image.widthMeters * image.height / image.width, rotation: 37 }, 'synthetic-review');
    assert.equal(candidates.length, 3); assert.ok(candidates.every(candidate => candidate.room.spaceId === null));
    for (const candidate of candidates) assert.equal(Layout.validate({ ...Layout.empty(), rooms: [candidate.room] }).rooms.length, 1);
  }
});

test('multiple nested outlines retain every geometry and symmetric ancestor conflicts rather than deleting a possible inner room', () => {
  const result = Detector.detectPlan(synthetic({ layers: true })), regions = all(result); assert.equal(regions.length, 4); assert.equal(result.ambiguousRegions.length, 2);
  for (const child of result.ambiguousRegions) { assert.ok(child.parentId); for (const id of child.conflictsWith) assert.ok(regions.find(region => region.id === id)?.conflictsWith.includes(child.id)); }
  const parentedChild = result.ambiguousRegions.find(region => result.ambiguousRegions.some(parent => parent.id === region.parentId)); assert.ok(parentedChild, 'inner geometry needs nearest parent, not only outermost containment');
});

test('an attached small architectural enclosure remains recommended instead of being confused with a floating outline', () => {
  const result = Detector.detectPlan(synthetic({ attached: true })); all(result); assert.equal(result.regions.length, 3); assert.equal(result.ambiguousRegions.length, 0);
});

test('a missing outer wall cannot erase the still-closed small candidate or claim a nonexistent containing room', () => {
  const result = Detector.detectPlan(synthetic({ open: true })); all(result); assert.equal(result.regions.length, 2); assert.equal(result.ambiguousRegions.length, 0); assert.ok(result.regions.every(region => region.parentId === null));
});

test('recommended conversion never consumes ambiguous geometry or lets candidate filtering silently reindex stable rooms', () => {
  const result = Detector.detectPlan(synthetic()), plan = { x: 0, z: 0, width: 16, depth: 12, rotation: 0 }, before = JSON.stringify(result);
  const candidates = Detector.reviewCandidates(result, plan, 'synthetic-stable'), recommended = Detector.roomsFromDetection(result, plan, 'synthetic-stable');
  assert.deepEqual(new Set(recommended.map(room => room.id)), new Set(candidates.filter(candidate => candidate.recommended).map(candidate => candidate.room.id)));
  assert.equal(candidates.filter(candidate => !candidate.recommended).length, 1); assert.equal(JSON.stringify(result), before); assert.ok(recommended.every(room => room.spaceId === null));
});

test('touching and concave-edge-crossing contours are not mislabeled as strict independent nested rooms', () => {
  const parent = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 70, z: 100 }, { x: 70, z: 30 }, { x: 30, z: 30 }, { x: 30, z: 100 }, { x: 0, z: 100 }];
  for (const points of [[{ x: 20, z: 20 }, { x: 80, z: 20 }, { x: 80, z: 50 }, { x: 20, z: 50 }], [{ x: 0, z: 10 }, { x: 20, z: 10 }, { x: 20, z: 25 }, { x: 0, z: 25 }]]) {
    const result = { width: 100, height: 100, rawRegions: [{ points: parent, area: 7200 }, { points, area: 1800 }], regions: [] };
    const rows = Detector.reviewCandidates(result, { x: 0, z: 0, width: 10, depth: 10, rotation: 0 });
    assert.ok(rows.every(row => row.recommended && row.parentId === null));
    assert.deepEqual(rows[0].conflictsWith, [rows[1].id]); assert.deepEqual(rows[1].conflictsWith, [rows[0].id]);
  }
});

test('zero-area edge or vertex contact does not become a conflict while positive overlap remains explicit', () => {
  const square = (x, z) => [{ x, z }, { x: x + 20, z }, { x: x + 20, z: z + 20 }, { x, z: z + 20 }];
  for (const points of [square(20, 0), square(20, 20)]) {
    const rows = Detector.reviewCandidates({ width: 100, height: 100, regions: [{ points: square(0, 0), area: 400 }, { points, area: 400 }] }, { x: 0, z: 0, width: 10, depth: 10, rotation: 0 });
    assert.ok(rows.every(row => row.recommended && row.parentId === null && row.conflictsWith.length === 0));
  }
});

test('morphological closing cannot erase independent nested provenance when a nearby frame becomes bridged to an outer wall', () => {
  const width = 280, height = 200, data = new Uint8ClampedArray(width * height * 4).fill(255);
  const rect = (x0, z0, x1, z1) => { for (let z = Math.round((z0 + 1) * 20); z < Math.round((z1 + 1) * 20); z++) for (let x = Math.round((x0 + 1) * 20); x < Math.round((x1 + 1) * 20); x++) data.set([20, 20, 20, 255], (z * width + x) * 4); };
  const box = (x0, z0, x1, z1, w) => { rect(x0, z0, x1, z0 + w); rect(x0, z1 - w, x1, z1); rect(x0, z0, x0 + w, z1); rect(x1 - w, z0, x1, z1); };
  box(0, 0, 12, 8, .2); rect(4.8, 0, 5, 8); box(1, 2, 3.6, 4.2, .1);
  for (const turns of [0, 1, 2, 3]) for (const mirror of [false, true]) {
    const image = transform({ width, height, data, widthMeters: 14, profile: 'light' }, { turns, mirror }), result = Detector.detectPlan(image); all(result);
    assert.equal(result.regions.length, 2); assert.equal(result.ambiguousRegions.length, 1); assert.equal(result.ambiguousRegions[0].nestingEvidence.stage, 'pre-closing');
    const candidates = Detector.reviewCandidates(result, { x: 0, z: 0, width: image.widthMeters, depth: image.widthMeters * image.height / image.width, rotation: 0 });
    assert.equal(candidates.filter(candidate => !candidate.recommended).length, 1); assert.equal(candidates.length, 3);
  }
});

function element(tag = 'div') {
  const attributes = new Map(), selectors = new Map(), listeners = new Map();
  return { tag, children: [], dataset: {}, hidden: false, disabled: false, textContent: '', focus() {}, append(...children) { for(const child of children)child.parentNode=this;this.children.push(...children); }, replaceChildren(...children) { this.children = [];this.append(...children); }, setAttribute(key, value) { attributes.set(key, value); }, getAttribute: key => attributes.get(key), contains(node){return node===this||this.children.some(child=>child.contains(node));},getBoundingClientRect(){return {left:0,top:0,width:320,height:360};}, querySelector(key) { if (!selectors.has(key)) selectors.set(key, element()); return selectors.get(key); }, addEventListener(key, fn) { listeners.set(key, fn); },removeEventListener(key,fn){if(listeners.get(key)===fn)listeners.delete(key);}, dispatch(key) { listeners.get(key)?.(); } };
}
function uiFixture(t) {
  const previous = { document: globalThis.document, fetch: globalThis.fetch, Worker: globalThis.Worker }, errors = []; let external = 0, token = 'synthetic-base';
  globalThis.document = { createElement: element, createElementNS: (ns, tag) => element(tag) };
  globalThis.fetch = () => { external++; throw Error('Local review cannot send'); }; globalThis.Worker = class { constructor() { external++; throw Error('Review cannot call worker/model'); } };
  t.after(() => { for (const [key, value] of Object.entries(previous)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value; });
  const root = element(), ui = { open() {}, clean() {}, busy() {}, error(dialog, message) { if (message) errors.push(message); }, close(dialog) { dialog.dispatch('task-closed'); } };
  const review = new LocalPlanReview({ root, HomeUI: ui });
  const result = Detector.detectPlan(synthetic()), candidates = Detector.reviewCandidates(result, { x: 0, z: 0, width: 16, depth: 12, rotation: 0 }, 'synthetic-local');
  const options = { candidates, preview: { width: 320, height: 240, imageUrl: 'https://image.example.invalid/never-send' }, baseToken: token, getBaseToken: () => token };
  return { review, options, candidates, root, errors, ui, external: () => external, changeToken() { token = 'synthetic-new-base'; } };
}
const tree = node => [node, ...node.children.flatMap(tree)];

test('default review preserves the unselected possible internal room; explicit replacement never silently drops the containing choice', async t => {
  const f = uiFixture(t), promise = f.review.open(f.options), nested = f.candidates.find(row => !row.recommended), parent = f.candidates.find(row => row.id === nested.parentId);
  assert.equal(f.review.task.selected.size, 2); assert.equal(f.review.choose(nested.id, true), false); assert.equal(f.review.task.selected.has(parent.id), true); assert.equal(f.review.task.selected.has(nested.id), false);
  assert.equal(f.review.choose(parent.id, false), true); assert.equal(f.review.choose(nested.id, true), true); f.review.accept(); const result = await promise;
  assert.ok(result.candidateIds.includes(nested.id)); assert.equal(result.candidateIds.includes(parent.id), false); assert.ok(result.rooms.every(room => room.spaceId === null));
  assert.equal(f.review.lastTask.candidates.length, 3); assert.equal(f.external(), 0); assert.equal(tree(f.root).some(node => node.tag === 'image'), false);
});

test('cancellation and reopen preserve all local candidates and explicit choices without accepting or mutating geometry', async t => {
  const f = uiFixture(t), before = JSON.stringify(f.candidates), promise = f.review.open(f.options), recommended = f.candidates.filter(row => row.recommended);
  f.review.choose(recommended[0].id, false); f.ui.close(f.review.dialog); assert.equal(await promise, null); assert.equal(JSON.stringify(f.candidates), before);
  const reopened = f.review.reopen(); assert.equal(f.review.task.selected.has(recommended[0].id), false); assert.equal(f.review.task.candidates.length, 3); f.ui.close(f.review.dialog); assert.equal(await reopened, null); assert.equal(f.external(), 0);
});

test('a stale layout base blocks adoption and retains the full pending task rather than silently applying old geometry', async t => {
  const f = uiFixture(t), promise = f.review.open(f.options), pending = f.review.task, selected = [...pending.selected]; f.changeToken(); f.review.accept();
  assert.equal(f.review.task, pending); assert.deepEqual([...pending.selected], selected); assert.ok(f.errors.some(message => message.includes('布局已变化'))); assert.equal(f.external(), 0);
  f.ui.close(f.review.dialog); assert.equal(await promise, null);
});

test('a newer review retires its old promise and disabled candidates remain visible but never selectable', async t => {
  const f = uiFixture(t), old = f.review.open(f.options), disabledId = f.candidates[0].id;
  const next = f.review.open({ ...f.options, candidates: f.candidates.map(row => row.id === disabledId ? { ...row, disabled: true, reason: 'existing-overlap' } : row) });
  assert.equal(await old, null); assert.equal(f.review.choose(disabledId, true), false); assert.equal(f.review.task.selected.has(disabledId), false); assert.equal(f.review.task.candidates.length, 3);
  assert.ok(tree(f.review.q('[data-candidates]')).some(node => node.tag === 'input' && node.disabled)); f.ui.close(f.review.dialog); assert.equal(await next, null); assert.equal(f.external(), 0);
});

function appFixture(t, choose) {
  const result = Detector.detectPlan({...synthetic(),profile:"structural"}), accesses = [], commits = [], reviews = [], statuses = [], requests = [], image = synthetic();
  const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
  const nodes = new Map(), ui = { busy() {}, close() {}, error(dialog, message) { statuses.push(message); } };
  const context = vm.createContext({ retainRoomConnections, HomeLayout: Layout, reviewCandidates: Detector.reviewCandidates, structuredClone, console: { info() {} }, HomeUI: ui, setTimeout, clearTimeout, AbortController, DOMException, createPlanDetectionTask,
    fetch: async endpoint => { accesses.push(endpoint); assert.match(endpoint, /^\/api\/home3d\/image\//); return { ok: true, blob: async () => ({ synthetic: true }) }; },
    createImageBitmap: async () => ({ width: 320, height: 240, close() {} }), document: { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {}, getImageData: () => image }) }) },
    Worker: class { constructor(endpoint) { accesses.push(endpoint); assert.equal(endpoint, '/home3d/plan-recognition.mjs'); } terminate() {} postMessage(input) { requests.push(input); queueMicrotask(() => this.onmessage({ data: { result: Detector.detectPlan(input) } })); } },
  });
  vm.runInContext(source + '\nglobalThis.App=Home3DApp;', context);
  const app = Object.create(context.App.prototype), layout = Layout.empty(); layout.plan = { imageId: '11111111-1111-4111-8111-111111111111', x: 0, z: 0, width: 16, depth: 12, rotation: 0, opacity: .78, calibration:{method:'segment',start:{u:.25,v:.5},end:{u:.75,v:.5},lengthMeters:8} };
  Object.assign(app, { active: true, layout: Layout.validate(layout), scene: { fit() {} }, renderButtons() {}, el(key) { if (!nodes.has(key)) nodes.set(key, { hidden: true, setAttribute() {} }); return nodes.get(key); }, status(message) { statuses.push(message); }, setEdit(value) { this.edit = value; }, select() {}, commit(next) { this.layout = Layout.validate(next); commits.push(structuredClone(this.layout)); }, api() { throw Error('Recognition cannot call HA or model API'); }, localPlanReview: { async open(options) { reviews.push(options); return choose(options, app); } } });
  return { app, result, commits, reviews, accesses, statuses, requests };
}

test('actual recognition waits for review and cancellation commits no room or HA association', async t => {
  const f = appFixture(t, () => null), before = JSON.stringify(f.app.layout); await f.app.recognizePlan();
  assert.equal(f.requests[0].profile, "structural"); assert.equal(f.reviews.length, 1); assert.equal(f.commits.length, 0); assert.equal(JSON.stringify(f.app.layout), before); assert.equal(f.app.layout.rooms.length, 0);
  assert.equal(f.accesses.length, 2); assert.ok(f.accesses.every(endpoint => endpoint.startsWith('/api/home3d/image/') || endpoint === '/home3d/plan-recognition.mjs'));
});

test('actual recognition ignores response-supplied geometry and only adopts explicitly chosen original local candidates', async t => {
  const f = appFixture(t, options => { const nested = options.candidates.find(candidate => !candidate.recommended); return { candidateIds: [nested.id], rooms: [{ id: 'forged-room', spaceId: 'forged-ha-source' }] }; }); await f.app.recognizePlan();
  assert.equal(f.commits.length, 1); assert.equal(f.app.layout.rooms.length, 1); assert.equal(f.app.layout.rooms[0].spaceId, null); assert.notEqual(f.app.layout.rooms[0].id, 'forged-room'); assert.equal(f.app.layout.devices.length, 0);
});

test('actual review refuses stale, disabled, overlapping or unknown selections without silently dropping any selected room', async t => {
  for (const scenario of ['stale', 'disabled', 'conflict', 'foreign', 'duplicate']) {
    const f = appFixture(t, (options, app) => {
      if (scenario === 'stale') app.layout.name = 'Synthetic later draft';
      if (scenario === 'disabled') options.candidates[0].disabled = true;
      const nested = options.candidates.find(candidate => !candidate.recommended);
      return { candidateIds: scenario === 'conflict' ? [nested.id, nested.parentId] : scenario === 'foreign' ? ['foreign'] : scenario === 'duplicate' ? [options.candidates[0].id, options.candidates[0].id] : [options.candidates[0].id] };
    });
    await f.app.recognizePlan(); assert.equal(f.commits.length, 0, scenario); assert.equal(f.app.layout.rooms.length, 0, scenario);
    if (scenario === 'stale') assert.equal(f.app.layout.name, 'Synthetic later draft');
  }
});

test('actual import cancellation retains only the separately requested bottom image and never adds automatically detected rooms', async t => {
  const f = appFixture(t, () => null); f.app.layout = Layout.empty(); f.app.png = async () => ({ blob: { synthetic: true }, width: 320, height: 240 });
  f.app.planFile = { files: [{ synthetic: true }] }; f.app.planWidth = { value: '16' }; f.app.planDialog = {}; f.app.recognizeChoice = { checked: true }; f.app.calibratePlan=async()=>true;
  const writes = []; f.app.api = async (endpoint, options) => { writes.push({ endpoint, method: options.method }); assert.equal(endpoint, '/api/home3d/image'); return { id: '11111111-1111-4111-8111-111111111111' }; };
  await f.app.submitPlan(); assert.equal(f.requests[0].profile, "structural"); assert.equal(f.commits.length, 1); assert.ok(f.commits[0].plan); assert.equal(f.commits[0].rooms.length, 0); assert.equal(f.app.layout.rooms.length, 0); assert.equal(f.reviews.length, 1); assert.deepEqual(writes, [{ endpoint: '/api/home3d/image', method: 'POST' }]);
});


test('manual recognition defaults to structural walls and explicit legacy modes stay usable', async t => {
  const f = appFixture(t, () => null);
  let html = '';
  const dialog = {}, form = { elements: { profile: { value: 'structural' } } };
  const holder = { set innerHTML(value) { html = value; }, querySelector(selector) { return selector === 'form' ? form : dialog; } };
  // Exercise the real dialog submit path without browser or network configuration.
  f.app.root = { append() {} };
  // The app realm owns document; supply the holder through a tiny injected factory.
  const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8');
  const method = source.slice(source.indexOf('  openRecognitionDialog() {'), source.indexOf('  async prepareHybridPlan('));
  const ctx = vm.createContext({ document: { createElement: () => holder }, HomeUI: { open() {}, close() {} } });
  const open = vm.runInContext('({' + method.trim() + '}).openRecognitionDialog', ctx);
  open.call(f.app);
  assert.match(html, /<option value="structural">墙线识别 · 推荐<\/option><option value="light">/);
  const pending = [];
  f.app.recognizePlan = options => { pending.push(Object.getPrototypeOf(f.app).recognizePlan.call(f.app, options)); };
  form.onsubmit({ preventDefault() {} }); await pending.pop();
  assert.equal(f.requests.at(-1).profile, 'structural');
  form.elements.profile.value = 'light';
  form.onsubmit({ preventDefault() {} }); await pending.pop();
  assert.equal(f.requests.at(-1).profile, 'light');
  assert.equal(f.commits.length, 0);
});
