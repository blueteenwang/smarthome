import test from "node:test";
import assert from "node:assert/strict";
import {
  devicePins,
  pinState,
  arrangeRoomLabels,
} from "../home3d/display-policy.mjs";
test("everyday controls are bounded per room while selected and featured devices remain reachable", () => {
  const placements = Array.from({ length: 12 }, (_, i) => ({
    entityId: "light.synthetic_" + i,
    roomId: i < 9 ? "room-a" : "room-b",
  }));
  const catalog = {
    devices: placements.map((p) => ({ entity_id: p.entityId, state: "off" })),
  };
  const before = JSON.stringify(placements);
  let pins = devicePins(placements, catalog);
  assert.equal(pins.filter((p) => p.roomId === "room-a").length, 4);
  assert.equal(pins.filter((p) => p.roomId === "room-b").length, 3);
  placements[8].featured = true;
  pins = devicePins(placements, catalog, "light.synthetic_7");
  assert.ok(pins.some((p) => p.entityId === "light.synthetic_7"));
  assert.ok(pins.some((p) => p.entityId === "light.synthetic_8"));
  placements[8].featured = undefined;
  delete placements[8].featured;
  assert.equal(JSON.stringify(placements), before);
});
test("controls do not label unavailable data as active and curtain wording follows its state", () => {
  assert.equal(
    pinState({ entity_id: "light.synthetic", state: "unavailable" }).kind,
    "unavailable",
  );
  assert.equal(
    pinState({ entity_id: "light.synthetic", state: "off" }).kind,
    "off",
  );
  assert.equal(
    pinState({ entity_id: "cover.synthetic", state: "closed" }).label,
    "已合拢",
  );
  assert.equal(
    pinState({ entity_id: "cover.synthetic", state: "open" }).label,
    "已打开",
  );
});
test("room names find a clear position around controls instead of disappearing at the first collision", () => {
  const room = { id: "room-a", x: 100, y: 100, width: 70, visible: true };
  const pin = { x: 100, y: 130, width: 40, height: 40, visible: true };
  const [result] = arrangeRoomLabels([room], [pin]);
  assert.equal(result.visible, true);
  assert.notEqual(result.y, 130);
  assert.equal(room.y, 100);
});

test('many lights cannot hide air conditioning or offline fans in the same room', () => {
  const placements = [...Array.from({length: 12}, (_, i) => ({entityId: `light.fixture_${i}`, roomId: 'fixture-room'})),
    {entityId: 'climate.fixture_ac', roomId: 'fixture-room'}, {entityId: 'fan.fixture_offline', roomId: 'fixture-room'}];
  const catalog = {devices: placements.map(p => ({entity_id: p.entityId, state: p.entityId.startsWith('fan.') ? 'unavailable' : 'off'}))};
  const pins = devicePins(placements, catalog);
  assert.ok(pins.some(p => p.entityId === 'climate.fixture_ac'));
  assert.ok(pins.some(p => p.entityId === 'fan.fixture_offline'));
  assert.equal(pins.length, 4);
});

test('3D model single click controls a device; drags and edit mode do not', async () => {
  const {readFile} = await import('node:fs/promises');
  const {runInNewContext} = await import('node:vm');
  const source = (await readFile(new URL('../home3d/scene.mjs', import.meta.url), 'utf8'))
    .replace(/^import[\s\S]*?;\n/gm, '').replace('export class HomeScene', 'class HomeScene');
  let time = 1000;
  const Scene = runInNewContext(source + '\nHomeScene;', {globalThis: {HomeLayout: {}}, performance: {now: () => time}});
  const controls = [], selections = [];
  const scene = Object.create(Scene.prototype);
  Object.assign(scene, {pointer: {x: 10, y: 10}, pick: () => ({type: 'device', id: 'light.fixture'}), cb: {control: id => controls.push(id), select: s => selections.push(s)}});
  scene.pointer={id:1,x:10,y:10,moved:false};scene.up({pointerId:1,button:0,clientX:10,clientY:10});
  assert.deepEqual(controls, ['light.fixture']);
  time += 100;
  scene.pointer={id:1,x:10,y:10,moved:false};scene.up({pointerId:1,button:0,clientX:10,clientY:10});
  assert.equal(controls.length, 1, 'double click must not toggle twice');
  time += 1000;
  scene.pointer={id:1,x:10,y:10,moved:false};scene.up({pointerId:1,button:0,clientX:30,clientY:10});
  assert.equal(controls.length, 1, 'panning must not toggle');
  scene.edit = true;
  scene.pointer={id:1,x:10,y:10,moved:false};scene.up({pointerId:1,button:0,clientX:10,clientY:10});
  assert.equal(controls.length, 1);
  assert.equal(selections.length, 1);
});

test('coincident saved device positions remain accessible as distinct screen markers', async () => {
  const {arrangeDevicePins} = await import('../home3d/display-policy.mjs');
  const pins = Array.from({length:8}, (_,i)=>({id:`fixture-${i}`, x:160, y:180, width:44, height:44, visible:true}));
  const before = JSON.stringify(pins), result = arrangeDevicePins(pins,320,480);
  assert.ok(result.every(p=>p.visible));
  assert.equal(new Set(result.map(p=>`${p.x},${p.y}`)).size,8);
  assert.equal(JSON.stringify(pins),before);
});
