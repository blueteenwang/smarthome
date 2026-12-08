import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {frameCamera} from '../home3d/display-policy.mjs';

const source = fs.readFileSync(new URL('../home3d/scene.mjs', import.meta.url), 'utf8');
const scope = vm.createContext({THREE, HomeLayout: Layout, frameCamera, performance});
vm.runInContext(source.replace(/^import[\s\S]*?;\n/gm, '').replace('export class HomeScene', 'class HomeScene') + '\nglobalThis.Scene=HomeScene;', scope);

function fixture({width = 40, depth = 40, rotation = 0, x = 0, z = 0, aspect = 390 / 700} = {}) {
  const room = {id: 'synthetic-room', name: 'Synthetic room', spaceId: null, x, z, rotation, height: 2.7, points: [
    {x: -width / 2, z: -depth / 2}, {x: width / 2, z: -depth / 2},
    {x: width / 2, z: depth / 2}, {x: -width / 2, z: depth / 2},
  ]};
  const layout = Layout.validate({...Layout.empty(), rooms: [room]});
  const scene = Object.assign(Object.create(scope.Scene.prototype), {
    layout, world: new THREE.Group(), scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(38, aspect, .05, 220),
    presentation: true, top: false, edit: false,
    host: {clientWidth: aspect * 700, clientHeight: 700},
    renderer: {setSize() {}, domElement: {setAttribute() {}}},
    cb: {select() {}}, viewportWidth: aspect * 700, viewportHeight: 700,
  });
  scene.scene.fog = new THREE.Fog(0x17212c, 45, 125);
  scene.controls = {target: new THREE.Vector3(), mouseButtons: {}, touches: {},
    update() {scene.camera.lookAt(this.target); scene.camera.updateMatrixWorld();}};
  scene.camera.position.set(17, 19, 22);
  return {scene, room: layout.rooms[0]};
}
function corners(room) {
  return room.points.flatMap(point => {
    const world = Layout.localToWorld(room, point);
    return [new THREE.Vector3(world.x, 0, world.z), new THREE.Vector3(world.x, room.height, world.z)];
  });
}
function assertClear(view, points) {
  view.camera.updateMatrixWorld();
  assert.ok(view.scene.fog.near > 0);
  assert.ok(view.scene.fog.far > view.scene.fog.near, 'retain a finite distant fog transition');
  for (const point of points) {
    const depth = -point.clone().applyMatrix4(view.camera.matrixWorldInverse).z;
    if (depth <= view.camera.near) continue;
    assert.ok(depth < view.scene.fog.near, `house depth ${depth} exceeds clear range ${view.scene.fog.near}`);
    assert.ok(depth < view.camera.far, `house depth ${depth} exceeds clip range ${view.camera.far}`);
  }
}

test('a legal forty-metre house remains clear after portrait overview fit instead of becoming selectable fog', () => {
  const {scene, room} = fixture();
  scene.fit();
  assert.ok(scene.camera.position.distanceTo(scene.controls.target) > 125, 'reproduce original fixed-fog failure distance');
  assertClear(scene, corners(room));
});

test('clear house ranges follow arbitrary orientation, layout translation, top view and portrait/landscape resize', () => {
  for (const aspect of [390 / 700, 1600 / 900]) {
    for (const rotation of [0, 29, 90]) {
      const {scene, room} = fixture({width: 65, depth: 18, x: -55, z: 60, rotation, aspect});
      scene.fit();
      assertClear(scene, corners(room));
      scene.setTop(true);
      assertClear(scene, corners(room));
      scene.resizeViewport({width: 390, height: 844});
      assertClear(scene, corners(room));
      scene.focusRoom(room.id, {immediate: true});
      assertClear(scene, corners(room));
    }
  }
});

test('manual pan and zoom update ranges without rebuilding meshes or moving the camera', () => {
  const {scene, room} = fixture();
  scene.fit();
  const object = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 2), new THREE.MeshStandardMaterial());
  object.position.set(35, 2, -10);
  scene.world.add(object);
  scene.updateCameraAtmosphere({rebuild: true});
  const meshPoints = corners(room).concat(new THREE.Vector3(36, 4, -9), new THREE.Vector3(34, 0, -11));
  const held = scene.world.children[0], cachedCorners = scene.atmosphereCorners;
  for (const position of [new THREE.Vector3(200, 170, 200), new THREE.Vector3(-150, 80, 150), new THREE.Vector3(0, 20, 10)]) {
    scene.camera.position.copy(position);
    scene.controls.target.set(4, 0, -3);
    scene.camera.lookAt(scene.controls.target);
    const before = scene.camera.position.clone();
    scene.updateCameraAtmosphere();
    assertClear(scene, meshPoints);
    assert.deepEqual(scene.camera.position.toArray(), before.toArray());
    assert.equal(scene.world.children[0], held);
    assert.equal(scene.atmosphereCorners, cachedCorners, 'navigation reuses cached geometric bounds');
  }
});

test('rotated floorplan-only framing is clear while ordinary small rooms retain distant fog', () => {
  const small = fixture({width: 4, depth: 3, aspect: 1600 / 900});
  small.scene.fit();
  assert.equal(small.scene.scene.fog.near, 45);
  assert.equal(small.scene.scene.fog.far, 125);
  const {scene} = fixture();
  scene.layout = Layout.validate({...Layout.empty(), plan: {
    imageId: '11111111-1111-4111-8111-111111111111', width: 60, depth: 30,
    x: 12, z: -20, rotation: 31, opacity: .7,
  }});
  scene.fit();
  const plan = scene.layout.plan;
  const points = [];
  for (const x of [-plan.width / 2, plan.width / 2]) {
    for (const z of [-plan.depth / 2, plan.depth / 2]) {
      const p = Layout.localToWorld(plan, {x, z});
      points.push(new THREE.Vector3(p.x, 0, p.z));
    }
  }
  assertClear(scene, points);
});
