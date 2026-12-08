import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {coverState,isCurtainEntity,coverVisualStyle} from '../home3d/cover-state.mjs';
import {devicePresentations,modelAxisScale} from '../home3d/device-presentation.mjs';

function sceneClass(file, name) {
  const source = fs.readFileSync(new URL('../home3d/' + file, import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\n/gm, '').replace('export class ' + name, 'class ' + name);
  const context = vm.createContext({THREE, HomeLayout: Layout, performance,coverState,isCurtainEntity,coverVisualStyle,devicePresentations,modelAxisScale});
  vm.runInContext(source + '\nglobalThis.Scene=' + name + ';', context);
  return context.Scene;
}
const HomeScene = sceneClass('scene.mjs', 'HomeScene');
const FlatScene = sceneClass('flat-scene.mjs', 'FlatScene');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

function fixture(Scene, {rotation = 0, y = 0, direction = [6, 9, 7], distance = 35} = {}) {
  const room = Object.freeze({id: 'synthetic-room', x: 12, z: -5, rotation});
  const placement = Object.freeze({entityId: 'light.synthetic', roomId: room.id, x: 2, z: -1, y});
  const layout = Object.freeze({rooms: Object.freeze([room]), devices: Object.freeze([placement])});
  const selected = Object.freeze({type: 'room', id: room.id});
  const catalog = Object.freeze({devices: Object.freeze([{entity_id: placement.entityId, state: 'off'}])});
  const scene = Object.assign(Object.create(Scene.prototype), {
    layout, selected, catalog, host: {clientWidth: 900, clientHeight: 600},
    cb: new Proxy({}, {get() {throw Error('focus must not select, write, or execute');}}),
    center: {x: 0, z: 0}, scale: 24, draw() {},
  });
  if (Scene === HomeScene) {
    scene.camera = new THREE.PerspectiveCamera(38, 1.5, .05, 220);
    scene.controls = {target: new THREE.Vector3(1, .3, 2), minDistance: 3};
    scene.camera.position.copy(scene.controls.target).add(new THREE.Vector3(...direction).normalize().multiplyScalar(distance));
    scene.camera.lookAt(scene.controls.target);
  }
  return {scene, placement, room, layout, selected, catalog};
}

test('3D device focus preserves view direction and places rotated, elevated models at requested canvas point', () => {
  for (const rotation of [0, 90, -37]) for (const y of [0, 2.6]) {
    for (const direction of [[6, 9, 7], [0, 1, .001], [-5, 4, -7]]) {
      const {scene, placement, room, layout, selected, catalog} = fixture(HomeScene, {rotation, y, direction});
      const before = JSON.stringify({layout, catalog}), original = scene.camera.position.clone().sub(scene.controls.target).normalize();
      const screenPoint = {x: 270, y: 410};
      assert.equal(scene.focusDevice(placement.entityId, {screenPoint}), true);
      const tween = scene.tween;
      scene.camera.position.copy(tween.toCamera);
      scene.controls.target.copy(tween.toTarget);
      scene.camera.lookAt(scene.controls.target);
      scene.camera.updateMatrixWorld(true);
      const world = Layout.localToWorld(room, placement), projected = new THREE.Vector3(world.x, y, world.z).project(scene.camera);
      near((projected.x + 1) * 450, screenPoint.x);
      near((1 - projected.y) * 300, screenPoint.y);
      near(scene.camera.position.clone().sub(scene.controls.target).normalize().distanceTo(original), 0);
      const distance = scene.camera.position.distanceTo(scene.controls.target);
      assert.ok(distance >= 5 && distance <= 8.000001);
      assert.equal(scene.selected, selected);
      assert.equal(scene.catalog, catalog);
      assert.equal(JSON.stringify({layout, catalog}), before);
    }
  }
});

test('3D uses the rendered model world height when present and default center when no point is supplied', () => {
  const {scene, placement, room} = fixture(HomeScene, {rotation: 90, y: 2});
  const world = Layout.localToWorld(room, placement), model = new THREE.Group();
  model.position.set(world.x, 2.4, world.z);
  scene.deviceNodes = new Map([[placement.entityId, model]]);
  assert.equal(scene.focusDevice(placement.entityId), true);
  near(scene.tween.toTarget.y, 2.4);
  near(scene.tween.toTarget.x, world.x);
  near(scene.tween.toTarget.z, world.z);
});

test('flat focus projects rotated rooms to offset point and changes only viewport state', () => {
  for (const rotation of [0, 90, -37]) for (const scale of [5, 45, 100]) {
    const {scene, placement, room, layout, selected, catalog} = fixture(FlatScene, {rotation, y: 2.6});
    scene.scale = scale;
    const before = JSON.stringify({layout, catalog}), screenPoint = {x: 220, y: 390};
    assert.equal(scene.focusDevice(placement.entityId, {screenPoint}), true);
    const point = scene.project(Layout.localToWorld(room, placement));
    near(point.x, screenPoint.x); near(point.y, screenPoint.y);
    assert.ok(scene.scale >= 36 && scene.scale <= 60);
    assert.equal(scene.selected, selected);
    assert.equal(JSON.stringify({layout, catalog}), before);
  }
});

test('both scenes reject missing placement, missing room and invalid position without changing viewport', () => {
  for (const Scene of [HomeScene, FlatScene]) {
    const {scene, placement} = fixture(Scene);
    const center = scene.center;
    assert.equal(scene.focusDevice('light.missing'), false);
    for (const layout of [{rooms: [], devices: [placement]}, {rooms: scene.layout.rooms, devices: [{...placement, x: NaN}]}]) {
      scene.layout = layout;
      assert.equal(scene.focusDevice(placement.entityId), false);
      assert.equal(scene.tween, undefined);
      assert.equal(scene.center, center);
      assert.equal(scene.scale, 24);
    }
    scene.layout = null;
    assert.equal(scene.focusDevice(placement.entityId), false);
  }
});

test('flat room focus preserves selection when requested and retains normal room selection by default',()=>{
 const Flat=FlatScene;
 const chosen=[],room={id:'synthetic-room-focus',x:0,z:0,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
 const f={host:{clientWidth:800,clientHeight:600},layout:{rooms:[room]},cb:{select:s=>chosen.push(s)},draw(){}};
 Flat.prototype.focusRoom.call(f,room.id,{select:false});assert.equal(chosen.length,0);
 Flat.prototype.focusRoom.call(f,room.id);assert.equal(chosen.length,1);assert.equal(chosen[0].type,'room');
});
