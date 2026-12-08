import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import * as Presentation from '../home3d/device-presentation.mjs';
import DeviceModel from '../device-model.js';
import {bindDevicePin, arrangeDevicePins, pinState, pinIcon} from '../home3d/display-policy.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-device-recognition-'));
const sourceFile = path.join(root, 'home3d/objects.mjs');
const source = fs.readFileSync(sourceFile, 'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,
  (_all, before, spec, after) => before + (spec.startsWith('/vendor/')
    ? pathToFileURL(path.join(root, spec.slice(1))).href
    : spec.startsWith('.') ? pathToFileURL(path.resolve(path.dirname(sourceFile), spec)).href : spec) + after);
fs.writeFileSync(path.join(dir, 'objects.mjs'), source);
const {deviceObject, disposeTree} = await import(pathToFileURL(path.join(dir, 'objects.mjs')));
test.after(() => fs.rmSync(dir, {recursive: true, force: true}));
const entity = (domain, state = 'off', attributes = {}) => ({entity_id: domain + '.synthetic_device', state, attributes});
const placement = (overrides = {}) => ({entityId: 'light.synthetic_device', roomId: 'synthetic-room',
  x: 1.25, z: -1.5, y: .35, rotation: 37.25, ...overrides});
const visual = (device, saved = {}) => Presentation.deviceVisualKind(device, saved);

test('semantic visual kinds distinguish actuators and sensor meanings without modifying catalog records', () => {
  const rows = [['light', {}, 'light'], ['cover', {}, 'cover'], ['climate', {}, 'climate'],
    ['fan', {}, 'fan'], ['camera', {}, 'camera'], ['media_player', {}, 'media'],
    ['binary_sensor', {device_class: 'motion'}, 'motion'], ['binary_sensor', {device_class: 'presence'}, 'presence'],
    ['sensor', {device_class: 'temperature'}, 'temperature'], ['sensor', {device_class: 'humidity'}, 'humidity']];
  for (const [domain, attributes, expected] of rows) {
    const device = entity(domain, 'off', attributes), saved = placement({entityId: device.entity_id}),
      before = JSON.stringify({device, saved}), result = visual(device, saved);
    assert.equal(result.kind, expected);
    assert.ok(result.label.length > 0 && result.label.length <= 20);
    assert.equal(Object.isFrozen(result), true);
    assert.equal(JSON.stringify({device, saved}), before);
  }
});

test('default overview icons use distinct shared visual kinds including sensor meanings', () => {
  const kinds = ['light', 'cover', 'climate', 'fan', 'camera', 'media', 'presence', 'motion', 'temperature', 'humidity'];
  const icons = kinds.map(kind => pinIcon(kind));
  assert.equal(new Set(icons).size, kinds.length);
  for (const icon of icons) {
    assert.match(icon, /^<svg/);
    assert.equal(icon.includes('undefined'), false);
    assert.equal(icon.includes('NaN'), false);
  }
  assert.equal(pinIcon('<script>synthetic</script>'), pinIcon('device'));
});

test('render budget retains every device identity and compact type instead of dropping crowded entities', () => {
  const kinds = ['light', 'cover', 'climate', 'fan', 'camera', 'media_player'];
  const devices = Array.from({length: 181}, (_, i) => placement({entityId: kinds[i % kinds.length] + '.synthetic_' + i,
    x: -10 + (i % 15) * 1.4, z: -10 + Math.floor(i / 15) * 1.4}));
  const layout = {rooms: [{id: 'synthetic-room', height: 3, points: [
    {x: -15, z: -15}, {x: 15, z: -15}, {x: 15, z: 15}, {x: -15, z: 15},
  ]}], devices};
  const before = JSON.stringify(layout), decisions = Presentation.devicePresentations(layout);
  assert.equal(decisions.size, devices.length);
  for (const saved of devices) {
    assert.ok(decisions.has(saved.entityId));
    assert.equal(decisions.get(saved.entityId).markerOnly, true);
    assert.notEqual(visual({entity_id: saved.entityId}, saved).kind, 'device');
  }
  assert.equal(JSON.stringify(layout), before);
});

test('custom appearance changes the visual kind without granting another device control capability', () => {
  const device = entity('switch', 'on'), saved = placement({entityId: device.entity_id, appearance: {model: 'climate', color: '#abc123'}});
  const before = DeviceModel.inlineActions(device);
  assert.equal(visual(device, saved).kind, 'climate');
  const object = deviceObject(device, saved, true, {markerOnly: true, markerRadius: .09});
  try {
    assert.equal(object.userData.id, device.entity_id);
    assert.equal(object.userData.visualKind, 'climate');
    assert.deepEqual(DeviceModel.inlineActions(device), before);
    assert.equal(DeviceModel.primaryIntent(device), 'details');
    assert.equal(device.entity_id.split('.')[0], 'switch');
  } finally {disposeTree(object);}
});

test('compact top-down glyph geometry is distinguishable across major device kinds', () => {
  const signatures = new Set();
  for (const kind of ['light', 'cover', 'climate', 'fan', 'camera', 'media_player']) {
    const device = entity(kind), object = deviceObject(device, placement({entityId: device.entity_id}), true,
      {markerOnly: true, markerRadius: .09});
    try {
      const shapes = [];
      object.traverse(node => {
        if (!node.geometry || node.material?.visible === false) return;
        node.geometry.computeBoundingBox();
        const bounds = node.geometry.boundingBox.getSize(new THREE.Vector3());
        shapes.push([node.geometry.type, node.geometry.attributes.position.count,
          ...bounds.toArray().map(n => +n.toFixed(5))]);
      });
      signatures.add(JSON.stringify(shapes));
      assert.equal(object.userData.id, device.entity_id);
    } finally {disposeTree(object);}
  }
  assert.equal(signatures.size, 6, 'compact objects must not all use one sphere');
});

test('compact models keep local position, arbitrary rotation and bounded visible geometry', () => {
  for (const radius of [.018, .045, .09]) for (const kind of ['light', 'cover', 'fan', 'camera']) {
    const device = entity(kind), saved = placement({entityId: device.entity_id}),
      object = deviceObject(device, saved, true, {markerOnly: true, markerRadius: radius});
    try {
      assert.deepEqual(object.position.toArray(), [saved.x, saved.y, saved.z]);
      assert.ok(Math.abs(object.rotation.y - saved.rotation * Math.PI / 180) < 1e-8);
      const visible = new THREE.Box3();
      object.updateMatrixWorld(true);
      object.traverse(node => {
        if (!node.isMesh || node.material?.visible === false) return;
        visible.union(new THREE.Box3().setFromObject(node));
      });
      const size = visible.getSize(new THREE.Vector3());
      assert.ok(size.toArray().every(n => Number.isFinite(n) && n <= .5));
      assert.ok(size.x > 0 && size.z > 0);
    } finally {disposeTree(object);}
  }
});

test('unknown and absent device states never glow as active in detailed or compact objects', () => {
  for (const state of [undefined, null, '', 'unknown', 'unavailable', 'off', 'false', '0']) for (const compact of [false, true]) {
    const device = entity('light', state); if (state === undefined) delete device.state;
    const object = deviceObject(device, placement(), compact,
      compact ? {markerOnly: true, markerRadius: .09} : {});
    try {assert.equal(object.userData.on, false, String(state) + '/' + compact);}
    finally {disposeTree(object);}
  }
});

test('offline flags dominate a cached ON value in both model and visible control state', () => {
  const device = {...entity('light', 'on'), available: false};
  for (const compact of [false, true]) {
    const object = deviceObject(device, placement(), compact, compact ? {markerOnly: true} : {});
    try {assert.equal(object.userData.on, false);}
    finally {disposeTree(object);}
  }
  assert.equal(pinState(device).kind, 'unavailable');
  assert.deepEqual(DeviceModel.inlineActions(device), []);
});

test('unsupported visual kinds use a finite generic fallback instead of inherited object properties', () => {
  for (const domain of ['constructor', '__proto__', 'toString', 'synthetic_unknown']) {
    const device = entity(domain, 'unknown'), saved = placement({entityId: device.entity_id});
    assert.equal(visual(device, saved).kind, 'device');
    const object = deviceObject(device, saved, true, {markerOnly: true});
    try {assert.equal(Number.isFinite(object.userData.color), true);}
    finally {disposeTree(object);}
  }
});

test('compact geometry has a usable pick surface but constructing or selecting it cannot issue commands', () => {
  const device = entity('light', 'on'), saved = placement({rotation: 0}), object = deviceObject(device, saved, true,
    {markerOnly: true, markerRadius: .018});
  try {
    assert.ok(object.userData.hit?.isMesh);
    object.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(saved.x, saved.y + 2, saved.z), new THREE.Vector3(0, -1, 0));
    assert.ok(ray.intersectObject(object, true).length > 0);
    const edgeRay = new THREE.Raycaster(new THREE.Vector3(saved.x + .08, saved.y + 2, saved.z), new THREE.Vector3(0, -1, 0));
    const proxyHit = edgeRay.intersectObject(object, true).find(hit => hit.object === object.userData.hit);
    assert.ok(proxyHit, 'a tiny visible glyph keeps a larger selection surface');
    assert.equal(isRenderedHit(proxyHit), true);
    object.visible = false;
    assert.equal(isRenderedHit(proxyHit), false, 'hidden models cannot intercept pointer actions');
    assert.equal(Object.values(object.userData).some(value => typeof value === 'function'), false);
    assert.equal(device.state, 'on');
  } finally {disposeTree(object);}
});

test('dense projected controls retain entity identity and never rewrite saved device positions', () => {
  const pins = Array.from({length: 30}, (_, i) => ({id: 'light.synthetic_' + i, x: 195, y: 200,
    width: 44, height: 44, visible: true})), before = structuredClone(pins);
  const arranged = arrangeDevicePins(pins, 390, 600), visible = arranged.filter(pin => pin.visible);
  assert.deepEqual(pins, before);
  assert.ok(visible.length > 1);
  assert.equal(new Set(arranged.map(pin => pin.id)).size, pins.length);
  for (const pin of visible) {
    assert.ok(pin.x >= 22 && pin.x <= 368 && pin.y >= 22 && pin.y <= 578);
    assert.ok(pin.width >= 44 && pin.height >= 44);
  }
});

test('dragged, cancelled and secondary marker gestures do not become a device activation', () => {
  for (const mode of ['drag', 'cancel', 'secondary']) {
    let activations = 0;
    const node = {disabled: false, setPointerCapture() {}, releasePointerCapture() {}};
    bindDevicePin(node, {activate: () => activations++, details() {}});
    const event = {button: mode === 'secondary' ? 2 : 0, isPrimary: true, pointerId: 4, clientX: 10, clientY: 10};
    node.onpointerdown(event);
    if (mode === 'drag') node.onpointermove({...event, clientX: 40});
    if (mode === 'cancel') node.onpointercancel();
    node.onpointerup(event);
    assert.equal(activations, 0, mode);
  }
});
