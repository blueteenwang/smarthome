import {retainRoomConnections} from '../home3d/room-connections.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { layoutUuid } from '../home3d/layout-id.mjs';
import G from '../home-layout-model.js';
import { createHomeLayoutStore } from '../lib/services/home-layout-store.js';
import { reviewCandidates } from '../home3d/plan-recognition.mjs';
import { calibrateLayout } from '../home3d/plan-calibration.mjs';
import { snapVertex, snapDrawPoint } from '../home3d/modeling-snap.mjs';
import { reconcileSave } from '../home3d/display-policy.mjs';

const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
const context = vm.createContext({ retainRoomConnections, HomeLayout: G, JSON, structuredClone, console, crypto: webcrypto, layoutUuid,
  reviewCandidates, calibrateLayout, snapVertex, snapDrawPoint, reconcileSave,
  HomeUI: { confirm: async () => true, close() {}, error() {} } });
vm.runInContext(source + '\nglobalThis.App=Home3DApp;', context);
const square = (x0, z0, x1, z1) => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-plan-recovery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createHomeLayoutStore({ dataDir: dir }); store.load();
  const png = Buffer.alloc(33); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
  png.write('IHDR', 12); png.writeUInt32BE(200, 16); png.writeUInt32BE(100, 20);
  const image = store.upload(png);
  const layout = G.validate({ ...G.empty(), plan: { imageId: image.id, x: 0, z: 0, width: 20, depth: 10, rotation: 0, opacity: 0.7 },
    rooms: [{ id: 'synthetic-existing-room', name: '示例原有空间', spaceId: 'synthetic-ha-space', x: -6, z: 0, rotation: 0,
      height: 2.7, points: square(-2, -2, 2, 2), openings: [],
      decor: { kind: 'none', floor: 'stone', items: [{ id: 'synthetic_manual_table', model: 'table', name: '示例人工桌', x: 0.3, z: 0, rotation: 15, scale: 1.1 }] } }],
    devices: [{ entityId: 'light.synthetic_existing', roomId: 'synthetic-existing-room', x: -0.5, z: 0, y: 1, rotation: 15 }],
    hiddenDevices: ['switch.synthetic_hidden'] });
  const saved = store.save(layout, 0), messages = [], writes = [];
  const app = Object.create(context.App.prototype);
  Object.assign(app, { active: true, edit: true, busy: false, snap: false, pendingProperties: false, root: {dataset:{}}, layout: structuredClone(saved),
    saved: structuredClone(saved), undo: [], redo: [], catalog: { spaces: [{ id: 'synthetic-ha-space', name: '示例原有空间' }], devices: [] },
    render() {}, renderScene() {}, renderProperties() {}, renderButtons() {}, status: value => messages.push(value),
    setEdit(value) { this.edit = value; }, select(value) { this.selected = value; }, el: () => ({setAttribute(){}}),
    scene: { fit() {}, setDraft() {}, setGuides() {} },
    api: async (uri, options) => {
      assert.equal(uri, '/api/home3d/layout'); assert.equal(options.method, 'PUT');
      const body = JSON.parse(options.body); writes.push(uri); return store.save(body.layout, body.revision);
    } });
  return { app, store, dir, messages, writes, original: structuredClone(saved) };
}

test('reject one false candidate, adjust an adopted boundary, draw one missing room, calibrate and save without recognition or device calls', async t => {
  const f = fixture(t), { app } = f;
  const regions = [{ id: 'synthetic-good', points: square(130, 20, 170, 60), area: 16, recommended: true, reason: null, conflictsWith: [] },
    { id: 'synthetic-false-annotation', points: square(185, 70, 198, 90), area: 2.6, recommended: true, reason: null, conflictsWith: [] }];
  let reviewed;
  app.localPlanReview = { open: async args => { reviewed = args.candidates; return { candidateIds: [args.candidates[0].id] }; } };
  await app.reviewLocalRecognition({ width: 200, height: 100, rawRegions: regions }, app.layout.plan, JSON.stringify(app.layout));
  assert.equal(reviewed.length, 2); assert.equal(app.layout.rooms.length, 2);
  assert.equal(app.layout.rooms.some(room => room.id === reviewed[1].room.id), false);
  assert.deepEqual(app.layout.rooms[0], f.original.rooms[0]); assert.deepEqual(app.layout.devices, f.original.devices);
  const adopted = app.layout.rooms[1], hit = { type: 'vertex', id: adopted.id, index: 0 };
  const changedPoint = G.localToWorld(adopted, { x: adopted.points[0].x - 0.2, z: adopted.points[0].z });
  app.drag({ phase: 'start', hit }); app.drag({ phase: 'end', hit, point: changedPoint });
  assert.equal(app.layout.rooms[1].points.length, adopted.points.length); assert.notDeepEqual(app.layout.rooms[1].points, adopted.points);
  app.roomName = { value: '示例手动补房' }; app.roomSpace = { value: '' }; app.roomMethod = { value: 'draw' }; app.roomDialog = {};
  app.submitRoom();
  for (const point of square(-1, 1.5, 1, 4)) app.addPoint(point);
  app.finishDrawing(); assert.equal(app.drawing, null); assert.equal(app.layout.rooms.length, 3);
  assert.equal(app.layout.rooms[2].name, '示例手动补房'); assert.equal(f.writes.length, 0);
  app.planCalibration = { open: async () => ({ start: { u: 0.2, v: 0.2 }, end: { u: 0.7, v: 0.2 }, lengthMeters: 12 }) };
  assert.equal(await app.calibratePlan(), true); assert.equal(app.layout.plan.calibration.method, 'segment');
  const existing = app.layout.rooms.find(room => room.id === f.original.rooms[0].id);
  assert.equal(existing.spaceId, 'synthetic-ha-space'); assert.equal(G.furnitureModel(existing.decor.items[0]), 'table');assert.equal(Object.hasOwn(existing.decor.items[0],'model'),false);
  assert.equal(existing.decor.items[0].scale, 1.1); assert.equal(app.layout.devices[0].entityId, 'light.synthetic_existing');
  assert.deepEqual(app.layout.hiddenDevices, f.original.hiddenDevices);
  await app.save(); assert.deepEqual(f.writes, ['/api/home3d/layout']); assert.equal(app.dirty, false);
  const reopened = createHomeLayoutStore({ dataDir: f.dir }); reopened.load();
  assert.deepEqual(reopened.get(), app.layout); assert.equal(reopened.get().rooms.length, 3);
});

test('removing and redrawing an existing room is not a lossless split or boundary replacement; undo restores its own contents', async t => {
  const f = fixture(t), { app } = f; app.selected = { type: 'room', id: f.original.rooms[0].id };
  await app.removeSelected();
  assert.equal(app.layout.rooms.length, 0); assert.equal(app.layout.devices.length, 0);
  assert.deepEqual(app.layout.hiddenDevices, f.original.hiddenDevices);
  assert.deepEqual(app.saved, f.original); assert.equal(f.writes.length, 0);
  app.history(-1); assert.deepEqual(structuredClone(app.layout), f.original);
});

test('remaining candidates from an adopted review cannot be incrementally adopted under the old base token', t => {
  const { app, writes } = fixture(t), base = JSON.stringify(app.layout);
  const candidates = reviewCandidates({ width: 200, height: 100, rawRegions: [
    { id: 'synthetic-first-candidate', points: square(125, 10, 155, 40), area: 9, recommended: true, reason: null, conflictsWith: [] },
    { id: 'synthetic-later-candidate', points: square(165, 50, 195, 80), area: 9, recommended: true, reason: null, conflictsWith: [] },
  ] }, app.layout.plan);
  assert.equal(app.applyLocalRecognition({ candidateIds: [candidates[0].id] }, candidates, base), true);
  const adopted = structuredClone(app.layout);
  assert.throws(() => app.applyLocalRecognition({ candidateIds: [candidates[1].id] }, candidates, base), /布局已变化/);
  assert.deepEqual(app.layout, adopted); assert.equal(writes.length, 0);
});

test('whole-plan rebuild keeps fitting device world coordinates but cannot migrate unnamed old custom furniture or HA mapping', t => {
  const { original } = fixture(t), old = original.rooms[0];
  const replacement = { ...old, id: 'synthetic-renamed-replacement', name: '示例重新划分空间', spaceId: null, decor: undefined };
  const result = G.rebuildRoomLayout(original, [replacement], []);
  assert.equal(result.layout.devices.length, 1);
  const before = G.localToWorld(old, original.devices[0]);
  const after = G.localToWorld(result.layout.rooms[0], result.layout.devices[0]);
  assert.deepEqual(after, before);
  assert.equal(result.layout.rooms[0].spaceId, null); assert.equal(result.layout.rooms[0].decor?.items?.length || 0, 0);
  assert.equal(original.rooms[0].spaceId, 'synthetic-ha-space'); assert.equal(G.furnitureModel(original.rooms[0].decor.items[0]), 'table');
  assert.ok(original.rooms[0].decor.items[0].appearance);assert.equal(Object.hasOwn(original.rooms[0].decor.items[0],'model'),false);
});
