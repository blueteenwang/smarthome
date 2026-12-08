import test from "node:test";
import assert from "node:assert/strict";
import Model from "../home-layout-model.js";
import {
  roomLighting,
  RoomLighting,
  lampProfile,
} from "../home3d/lighting.mjs";
import * as THREE from "../vendor/three/three.module.min.js";
globalThis.HomeLayout = Model;
const room = {
  id: "room-demo",
  spaceId: "area-demo",
  x: 2,
  z: 3,
  rotation: 0,
  height: 2.7,
  points: [
    { x: 0, z: 0 },
    { x: 4, z: 0 },
    { x: 4, z: 4 },
    { x: 0, z: 4 },
  ],
};
const layout = { rooms: [room], devices: [] };
const lamp = (state = "on", attributes = {}) => ({
  entity_id: "light.demo",
  state,
  space: { id: "area-demo" },
  attributes,
});
test("room illumination follows reported light brightness, color and availability while excluding helper LEDs", () => {
  const catalog = {
    devices: [
      lamp("on", { brightness: 128, rgb_color: [255, 100, 0] }),
      {
        ...lamp(),
        entity_id: "light.indicator",
        attributes: { friendly_name: "指示灯" },
      },
    ],
  };
  let state = roomLighting(layout, catalog)[0];
  assert.equal(state.on, true);
  assert.ok(state.brightness > 0 && state.brightness < 1);
  assert.deepEqual(state.color, [1, 100 / 255, 0]);
  state = roomLighting(layout, { devices: [lamp("off")] })[0];
  assert.equal(state.brightness, 0);
  assert.equal(state.known, true);
  state = roomLighting(layout, { devices: [lamp("unavailable")] })[0];
  assert.equal(state.on, false);
  assert.equal(state.known, false);
});
test("explicit device placement overrides area and duplicate lights do not double illuminate rooms", () => {
  const other = { ...room, id: "second", spaceId: "other-area" };
  const states = roomLighting(
    {
      rooms: [room, other],
      devices: [{ entityId: "light.demo", roomId: "second" }],
    },
    { devices: [lamp()] },
  );
  assert.equal(states[0].on, false);
  assert.equal(states[1].on, true);
});
test("lighting eases to real state, respects reduced motion and releases a fixed room-footprint budget", () => {
  const scene = new THREE.Scene(),
    group = new THREE.Group();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(),
    new THREE.MeshStandardMaterial(),
  );
  floor.userData.roomSurface = true;
  floor.position.set(4,0,5);
  group.add(floor);
  const effect = new RoomLighting(THREE, scene, Model);
  assert.equal(effect.slots.length, 6);
  assert.equal(effect.slots.filter((l) => l.isLight).length, 0);
  assert.ok(effect.slots.every(slot=>slot.userData.lightingFootprint));
  effect.sync(layout, { devices: [lamp("off")] }, new Map([[room.id, group]]));
  effect.tick(0.05);
  assert.equal(floor.material.emissiveIntensity, 0);
  effect.sync(layout, { devices: [lamp()] }, new Map([[room.id, group]]));
  effect.tick(0.05);
  assert.ok(
    floor.material.emissiveIntensity > 0 &&
      floor.material.emissiveIntensity < 0.1,
  );
  effect.reduced = true;
  effect.tick(0.05);
  assert.ok(floor.material.emissiveIntensity > 0 && floor.material.emissiveIntensity <= .035, 'reported lamps give surfaces a restrained bounce without washing out their texture');
  effect.sync(layout, { devices: [lamp("off")] }, new Map([[room.id, group]]));
  effect.tick(0.05);
  assert.equal(effect.slots[0].material.opacity, 0);
  effect.dispose();
  assert.equal(scene.children.length, 0);
  floor.geometry.dispose();
  floor.material.dispose();
});

test("room brightness grows with multiple lights and main lighting fills more than desk or strip lights", () => {
  const light = (id, name, brightness = 255) => ({
    ...lamp("on", { friendly_name: name, brightness }),
    entity_id: "light." + id,
  });
  const read = (devices) => roomLighting(layout, { devices })[0];
  const main = light("main", "示例吸顶主灯"),
    desk = light("desk", "示例台灯"),
    strip = light("strip", "示例灯带");
  assert.ok(read([main]).brightness > read([desk]).brightness * 4);
  assert.ok(read([main]).brightness > read([strip]).brightness * 3);
  assert.ok(read([main, desk, strip]).brightness > read([main]).brightness);
  assert.ok(
    read([light("dim", "示例吸顶主灯", 80)]).brightness <
      read([main]).brightness,
  );
  assert.equal(
    read([
      { ...main, state: "off" },
      { ...desk, state: "off" },
    ]).brightness,
    0,
  );
  assert.equal(lampProfile(desk).type, "desk");
  assert.equal(lampProfile(strip).type, "strip");
  assert.equal(lampProfile(light("spot", "示例筒灯")).type, "downlight");
  assert.equal(lampProfile(light("night", "示例小夜灯")).type, "night");
});
test("partial unknown state never asserts that every lamp is off; repeated catalog entries are deduplicated", () => {
  const known = lamp("off"),
    unknown = { ...lamp("unavailable"), entity_id: "light.other" };
  assert.equal(
    roomLighting(layout, { devices: [known, unknown] })[0].known,
    false,
  );
  assert.equal(
    roomLighting(layout, { devices: [lamp(), lamp()] })[0].lights.length,
    1,
  );
});
test("lamp beams use the placed position and type, furniture dims without compounding shared material colors", () => {
  const scene = new THREE.Scene(),
    group = new THREE.Group(),
    mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const first = new THREE.Mesh(new THREE.BoxGeometry(), mat),
    second = new THREE.Mesh(new THREE.BoxGeometry(), mat);
  first.position.set(3,0,5);second.position.set(3,0,5);
  group.add(first, second);
  const effect = new RoomLighting(THREE, scene, Model, { reduced: true });
  const placed = {
    ...layout,
    devices: [{ entityId: "light.demo", roomId: room.id, x: 1, z: 2 }],
  };
  effect.sync(
    placed,
    { devices: [lamp("on", { friendly_name: "示例台灯" })] },
    new Map([[room.id, group]]),
  );
  effect.tick(0.1);
  assert.equal(effect.slots[0].userData.center.x, 3);
  assert.equal(effect.slots[0].userData.center.z, 5);
  assert.ok(effect.slots[0].userData.height < 1.3);
  assert.equal(mat.color.r,1); // Room-owned copies protect shared templates.
  const lit = first.material.color.r;
  assert.ok(lit < 0.5);
  effect.tick(0.1);
  assert.equal(first.material.color.r, lit);
  effect.sync(placed, { devices: [lamp("off")] }, new Map([[room.id, group]]));
  effect.tick(0.1);
  assert.ok(first.material.color.r < lit);
  assert.equal(effect.slots[0].material.opacity, 0);
  effect.dispose();
  first.geometry.dispose();
  second.geometry.dispose();
  mat.dispose();
});
