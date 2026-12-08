import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import G from '../home-layout-model.js';
import { reviewCandidates } from '../home3d/plan-recognition.mjs';
import { LocalPlanReview } from '../home3d/local-plan-review.mjs';

const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
const scope = vm.createContext({ HomeLayout: G, structuredClone, console, reviewCandidates });
vm.runInContext(source + '\nglobalThis.App=Home3DApp;', scope);
const box = (a, b, c, d) => [{ x: a, z: b }, { x: c, z: b }, { x: c, z: d }, { x: a, z: d }];
function fixture() {
  const errors = [], app = Object.create(scope.App.prototype), review = Object.create(LocalPlanReview.prototype);
  Object.assign(review, { generation: 0, render() {}, mount() { this.dialog ||= { open: false }; },
    ui: { open(dialog) { dialog.open = true; }, close(dialog) { dialog.open = false; }, clean() {}, busy() {}, error(dialog, message) { if (message) errors.push(message); } } });
  const plan = { imageId: '11111111-1111-4111-8111-111111111111', x: 0, z: 0, width: 20, depth: 10, rotation: 0, opacity: 0.7 };
  const original = G.validate({ ...G.empty(), plan, rooms: [{ id: 'synthetic-existing', name: '示例原房间', spaceId: 'synthetic-ha-space',
    x: -6, z: 0, rotation: 0, height: 2.7, points: box(-2, -2, 2, 2), openings: [],
    decor: { kind: 'none', items: [{ id: 'manual_table', model: 'table', x: 0, z: 0, rotation: 15, scale: 1.1 }] } }],
    devices: [{ entityId: 'light.synthetic', roomId: 'synthetic-existing', x: 0, z: 0, y: 1, rotation: 0 }] });
  Object.assign(app, { active: true, layout: structuredClone(original), saved: structuredClone(original), undo: [], redo: [],
    localPlanReview: review, localReviewButton: {}, render() {}, renderScene() {}, renderProperties() {}, renderButtons() {},
    status() {}, setEdit() {}, select() {}, scene: { fit() {}, setDraft() {} }, el: () => ({ setAttribute() {} }),
    api() { assert.fail('Continuing a review must not request recognition, HA, a model or a save'); } });
  const result = { width: 200, height: 100, rawRegions: [
    { id: 'synthetic-a', points: box(125, 10, 155, 40), area: 9, recommended: true, reason: null, conflictsWith: ['synthetic-inner'] },
    { id: 'synthetic-b', points: box(165, 50, 195, 80), area: 9, recommended: true, reason: null, conflictsWith: [] },
    { id: 'synthetic-inner', points: box(130, 15, 140, 25), area: 1, recommended: false, reason: 'nested-outline', conflictsWith: ['synthetic-a'] },
  ] };
  return { app, review, errors, original, result,
    begin() { return app.reviewLocalRecognition(result, app.layout.plan, JSON.stringify(app.layout)); },
    async first() { const pending = this.begin(); review.choose('synthetic-b', false); review.accept(); await pending; } };
}

test('one reviewed session adopts A then B with stable original geometry, view and existing room contents', async () => {
  const f = fixture(), first = f.begin();
  f.review.choose('synthetic-b', false);
  f.review.task.viewState = { viewBox: [20, 10, 80, 60] };
  const preview = structuredClone(f.review.task.preview), originals = structuredClone(f.review.task.candidates);
  f.review.accept(); await first;
  assert.equal(f.review.lastTask.baseToken, JSON.stringify(f.app.layout));
  assert.equal(f.review.lastTask.candidates.find(row => row.id === 'synthetic-a').disabled, true);
  assert.equal(f.review.lastTask.candidates.find(row => row.id === 'synthetic-inner').disabled, true);
  assert.equal(f.review.lastTask.candidates.find(row => row.id === 'synthetic-b').disabled, false);
  const second = f.app.reopenLocalRecognition();
  assert.deepEqual(f.review.task.viewState, { viewBox: [20, 10, 80, 60] }); assert.deepEqual(f.review.task.preview, preview);
  assert.equal(f.review.choose('synthetic-a', true), false); assert.equal(f.review.choose('synthetic-b', true), true);
  f.review.accept(); await second;
  assert.equal(f.app.layout.rooms.length, 3); assert.equal(f.review.lastTask.baseToken, JSON.stringify(f.app.layout));
  for (const id of ['synthetic-a', 'synthetic-b']) {
    const original = originals.find(row => row.id === id);
    assert.deepEqual(f.app.layout.rooms.find(room => room.id === original.room.id), original.room);
  }
  assert.deepEqual(f.app.layout.rooms[0], f.original.rooms[0]); assert.deepEqual(f.app.layout.devices, f.original.devices);
});

test('commit rejection, including render failure after layout assignment, never advances the review baseline', async () => {
  for (const failure of ['throw', 'no-change', 'render']) {
    const f = fixture(), before = JSON.stringify(f.app.layout), pending = f.begin();
    if (failure === 'throw') f.app.commit = () => { throw Error('synthetic-commit-failed'); };
    else if (failure === 'no-change') f.app.commit = () => false;
    else f.app.render = () => { throw Error('synthetic-render-failed'); };
    f.review.choose('synthetic-b', false); f.review.accept();
    await assert.rejects(pending);
    assert.equal(f.review.lastTask.baseToken, before); assert.equal(f.app.lastLocalRecognition.base, before);
    assert.notEqual(f.review.lastTask.candidates.find(row => row.id === 'synthetic-a').reason, 'adopted');
  }
});

test('cancel and extra edits, image replacement, undo or inactive workspace cannot silently rebase remaining candidates', async () => {
  for (const mutation of ['edit', 'image', 'undo', 'inactive']) {
    const f = fixture(); await f.first(); const base = f.review.lastTask.baseToken;
    assert.equal(base, JSON.stringify(f.app.layout));
    if (mutation === 'edit') f.app.layout.name = '示例额外手改';
    else if (mutation === 'image') f.app.layout.plan.imageId = '22222222-2222-4222-8222-222222222222';
    else if (mutation === 'undo') f.app.history(-1);
    else f.app.active = false;
    const before = JSON.stringify(f.app.layout), reopened = f.app.reopenLocalRecognition();
    f.review.choose('synthetic-b', true); f.review.accept();
    assert.match(f.errors.at(-1), /布局已变化/); assert.equal(f.review.lastTask.baseToken, base);
    assert.equal(JSON.stringify(f.app.layout), before);
    const task = f.review.task; f.review.task = null; task.resolve(null); await reopened;
  }
});

test('a mutated response room cannot replace original candidate geometry during continued adoption', async () => {
  const f = fixture(); await f.first(); const original = structuredClone(f.review.lastTask.candidates.find(row => row.id === 'synthetic-b').room);
  assert.equal(f.review.lastTask.baseToken, JSON.stringify(f.app.layout));
  const second = f.app.reopenLocalRecognition(); f.review.choose('synthetic-b', true);
  const resolve = f.review.task.resolve;
  f.review.task.resolve = answer => { answer.rooms = [{ id: 'forged-room', spaceId: 'forged-ha', points: box(0, 0, 40, 40) }]; resolve(answer); };
  f.review.accept(); await second;
  assert.deepEqual(f.app.layout.rooms.find(room => room.id === original.id), original);
  assert.equal(f.app.layout.rooms.some(room => room.id === 'forged-room'), false);
});

test('a cancelled task or a missing acceptance object cannot authorize a baseline transition', async () => {
  const f = fixture(), pending = f.begin(), task = f.review.task;
  f.review.task = null; task.resolve(null); await pending;
  assert.equal(f.review.advanceAfterAdoption(undefined, { baseToken: task.baseToken, nextBaseToken: task.baseToken,
    candidates: task.candidates }), false);
  assert.equal(f.review.lastTask.baseToken, task.baseToken);
});

test('adopting the final available room recalculates capacity without deleting or silently selecting the remaining candidates', async () => {
  const f = fixture();
  for (let i = 0; i < 58; i++) f.app.layout.rooms.push({ ...f.original.rooms[0], id: 'synthetic-capacity-' + i,
    name: '示例容量空间' + i, spaceId: null, decor: undefined, points: box(-0.4, -0.4, 0.4, 0.4),
    x: -40 + (i % 10) * 1.5, z: 10 + Math.floor(i / 10) * 1.5 });
  f.app.layout = G.validate(f.app.layout); await f.first();
  assert.equal(f.app.layout.rooms.length, 60);
  const pending = f.review.lastTask.candidates.find(row => row.id === 'synthetic-b');
  assert.equal(pending.disabled, true); assert.equal(pending.reason, 'capacity-limit');
  assert.deepEqual(f.review.lastTask.candidates.map(row => row.id), ['synthetic-a', 'synthetic-b', 'synthetic-inner']);
  const reopened = f.app.reopenLocalRecognition(); assert.equal(f.review.choose('synthetic-b', true), false);
  assert.equal(f.review.task.selected.size, 0);
  const task = f.review.task; f.review.task = null; task.resolve(null); await reopened;
});
