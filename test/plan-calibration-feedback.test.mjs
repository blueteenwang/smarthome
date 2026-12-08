import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import { calibrateLayout } from '../home3d/plan-calibration.mjs';

const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
const scope = vm.createContext({ HomeLayout: Model, JSON, structuredClone, calibrateLayout, console });
vm.runInContext(source + '\nglobalThis.App=Home3DApp;', scope);
const segment = { start: { u: 0, v: 0.5 }, end: { u: 1, v: 0.5 }, lengthMeters: 20 };

function fixture({ manual = false, boundary = false } = {}) {
  const decor = { kind: 'none' };
  if (manual) decor.items = [{ id: 'manual_table', model: 'table', x: 0, z: 0, scale: 1, rotation: 0 }];
  if (boundary) decor.reconstruction = { items: [{ kind: 'coffee', name: '示例照片茶几', color: '#bbbbbb',
    x: 1.8, z: 0, y: 0, width: 1.2, depth: 0.8, height: 0.4, rotation: 0 }] };
  const layout = Model.validate({ ...Model.empty(),
    plan: { imageId: '11111111-1111-4111-8111-111111111111', x: 0, z: 0, width: 20, depth: 20, rotation: 0, opacity: 0.7 },
    rooms: [{ id: 'synthetic-room', name: '示例空间', spaceId: 'synthetic-ha-space', x: 0, z: 0, rotation: 0, height: 2.7,
      points: [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }], openings: [], decor }],
    devices: [{ entityId: 'light.synthetic', roomId: 'synthetic-room', x: 0, z: 0, y: 1, rotation: 0 }] });
  const messages = [], app = Object.create(scope.App.prototype);
  Object.assign(app, { active: true, edit: true, busy: false, layout: structuredClone(layout), saved: structuredClone(layout),
    undo: [], redo: [], planCalibration: { open: async () => segment }, scene: { fit() {} },
    render() {}, status: message => messages.push(message),
    api() { assert.fail('Feedback must not upload, save, recognize or operate a device'); } });
  return { app, original: layout, messages };
}

test('an in-bounds manual table at factor one requests review without falsely claiming furniture is outside the room', async () => {
  const f = fixture({ manual: true }), result = calibrateLayout(f.original, segment, Model);
  assert.equal(result.factor, 1); assert.deepEqual(result.warnings.map(warning => warning.code), ['manual-furniture-review']);
  assert.equal(await f.app.calibratePlan(), true);
  assert.match(f.messages.at(-1), /家具.*保留.*核对.*占位.*间距/);
  assert.doesNotMatch(f.messages.at(-1), /超出空间|越界/);
  assert.deepEqual(f.app.layout.rooms, f.original.rooms); assert.deepEqual(f.app.layout.devices, f.original.devices);
  assert.equal(f.app.undo.length, 1); assert.deepEqual(f.app.saved, f.original);
});

test('actual photo-furniture boundary warnings remain explicit and do not move or hide the original furniture', async () => {
  const f = fixture({ manual: true, boundary: true }), result = calibrateLayout(f.original, segment, Model);
  assert.equal(result.factor, 1); assert.ok(result.warnings.some(warning => warning.code === 'furniture-boundary'));
  assert.equal(await f.app.calibratePlan(), true); assert.match(f.messages.at(-1), /家具.*超出空间.*核对位置/);
  assert.deepEqual(f.app.layout.rooms, f.original.rooms); assert.deepEqual(f.app.layout.devices, f.original.devices);
  assert.equal(f.app.layout.rooms[0].decor.reconstruction.items[0].x, 1.8);
  assert.equal(f.app.layout.rooms[0].decor.items[0].hidden, false);
});

test('calibration without furniture warnings retains the ordinary successful feedback', async () => {
  const f = fixture(), result = calibrateLayout(f.original, segment, Model);
  assert.deepEqual(result.warnings, []); assert.equal(await f.app.calibratePlan(), true);
  assert.equal(f.messages.at(-1), '尺寸已校准，空间与设备位置已同步；保存后生效。');
});
