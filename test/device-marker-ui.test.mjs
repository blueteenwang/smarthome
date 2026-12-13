import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {devicePins, pinState, pinIcon, arrangeRoomLabels, arrangeDevicePins, unclutterLabels, deviceSelectionSummary} from '../home3d/display-policy.mjs';
import {deviceVisualKind} from '../home3d/device-presentation.mjs';
import {DeviceChangeFeedback} from '../home3d/device-change-feedback.mjs';
import {roomPresence} from '../home3d/spatial-presence.mjs';
const source = fs.readFileSync('home3d/app.mjs', 'utf8');
const css = fs.readFileSync('home3d/workspace.css', 'utf8');
function fixture({edit = false, presentation = true, narrow = false} = {}) {
  const labels = {children: [], clientWidth: 500, clientHeight: 400,
    append(node) {this.children.push(node);}, replaceChildren() {this.children = [];}};
  const bindings = [];
  function node(tag) {return {tag, dataset: {}, children: [], attrs: {}, style: {}, classList: {toggle() {}},
    append(...children) {this.children.push(...children);}, setAttribute(key, value) {this.attrs[key] = value;}};}
  const context = vm.createContext({LabelPlanCache,document: {createElement: node}, devicePins, pinState, pinIcon,
    arrangeRoomLabels, arrangeDevicePins, unclutterLabels, deviceVisualKind, deviceSelectionSummary, DeviceChangeFeedback, roomPresence,
    bindDevicePin: (element, actions) => {bindings.push({element, actions});},
    matchMedia: () => ({matches: narrow}),
    DeviceModel: {primaryIntent: () => 'details'},
    G: {area: () => 10, interior: () => ({x: 0, z: 0}), localToWorld: (room, point) => point}});
  const start = source.indexOf('  renderLabels() {'), end = source.indexOf('\n  select(selection)', start);
  vm.runInContext(source.slice(source.indexOf('const deviceDisplayName='),source.indexOf('const clone ='))+'globalThis.View = class {' + source.slice(start, end) + '}', context);
  const app = new context.View();
  const device = {entity_id: 'camera.synthetic', state: 'idle', attributes: {friendly_name: '示例摄像头'}};
  const placement = {entityId: device.entity_id, roomId: 'synthetic-room', x: 0, z: 0, featured: true};
  Object.assign(app, {edit, labels: true, scene: {presentation, project: () => ({x: 80, y: 90, visible: true})},
    layout: {rooms: [{id: 'synthetic-room', name: '示例空间', points: []}]}, catalog: {spaces: [], devices: [device]},
    controlBusy: new Set(), visibleDevices: () => [placement], el: () => labels,
    activateDevice() {throw Error('rendering must not actuate');}, openControl() {throw Error('rendering must not open control');}});
  return {app, labels, bindings, placement};
}

test('normal presentation uses typed interactive camera control and existing callbacks', () => {
  const f = fixture(); f.app.renderLabels();
  const pin = f.app.pinNodes[0].node;
  assert.equal(pin.tag, 'button'); assert.equal(pin.dataset.visualKind, 'camera');
  assert.equal(pin.innerHTML, pinIcon('camera')); assert.match(pin.title, /摄像头.*示例摄像头/);
  assert.equal(f.bindings.length, 1); assert.equal(typeof f.bindings[0].actions.activate, 'function');
});

test('editing badges stay passive at their actual projected anchor', () => {
  for (const options of [{edit: true}, {edit: true, narrow: true}]) {
    const f = fixture(options); f.app.renderLabels(); f.app.projectLabels();
    const pin = f.app.pinNodes[0].node;
    assert.equal(pin.tag, 'span'); assert.equal(pin.className, 'h3-device-badge');
    assert.equal(pin.attrs['aria-hidden'], 'true'); assert.equal(f.bindings.length, 0);
    assert.equal(pin.style.left, '80px'); assert.equal(pin.style.top, '90px');
  }
  assert.match(css, /#home3d-root \.h3-device-badge\{pointer-events:none;cursor:default\}/);
});

test('all visual types have distinct glyphs and unknown devices never resemble a power switch', () => {
  const kinds = ['light', 'climate', 'cover', 'fan', 'camera', 'presence', 'motion', 'temperature', 'humidity', 'sensor', 'switch', 'media', 'fridge', 'washer', 'vacuum', 'device'];
  assert.equal(new Set(kinds.map(pinIcon)).size, kinds.length);
  assert.equal(pinIcon('unrecognized'), pinIcon('device'));
  assert.notEqual(pinIcon('unrecognized'), pinIcon('switch'));
  assert.equal(pinState({entity_id: 'light.synthetic', available: false, state: 'on'}).kind, 'unavailable');
});

test('badges and controls share readable rounded-square 40px desktop and 44px narrow targets', () => {
  assert.match(css, /\.h3-device-pin,\.h3-device-badge\{[^}]*width:40px;[^}]*height:40px;[^}]*border-radius:12px!important/);
  assert.match(css, /@media\(max-width:720px\)\{\.h3-device-pin,\.h3-device-badge\{width:44px;height:44px/);
});


test('sensor readings remain neutral and binary sensors describe signals rather than power', () => {
  const reading = pinState({entity_id: 'sensor.synthetic', state: '24', attributes: {unit_of_measurement: '°C'}});
  assert.deepEqual(reading, {kind: 'off', label: '24°C'});
  for (const [deviceClass, on, off] of [['motion', '检测到移动', '未检测到移动'],
    ['presence', '检测到在场', '未检测到在场'], ['occupancy', '检测到在场', '未检测到在场']]) {
    for (const active of [true, false]) {
      const state = pinState({entity_id: 'binary_sensor.synthetic', state: active ? 'on' : 'off', attributes: {device_class: deviceClass}});
      assert.equal(state.label, active ? on : off);
      assert.doesNotMatch(state.label, /已关闭|运行中|当前无人/);
    }
  }
  for (const entity_id of ['sensor.synthetic', 'binary_sensor.synthetic']) {
    assert.equal(pinState({entity_id, state: 'unavailable'}).kind, 'unavailable');
    assert.equal(pinState({entity_id, state: '24', available: false}).kind, 'unavailable');
  }
  const bounded = pinState({entity_id: 'sensor.synthetic', state: 'x'.repeat(1000), attributes: {unit_of_measurement: 'y'.repeat(1000)}});
  assert.ok(bounded.label.length <= 100);
});

test('normal perspective and flat read views retain keyboard-accessible typed controls',()=>{const f=fixture({presentation:false});f.app.renderLabels();assert.equal(f.app.pinNodes[0].node.tag,'button');assert.equal(f.bindings.length,1);});

test('compact selected labels retain full measured width and do not alternate visibility in narrow gaps',()=>{
 const f=fixture();f.app.renderLabels();const pin=f.app.pinNodes[0];f.app.selected={type:'device',id:pin.placement.entityId};pin.node.dataset.selected='true';
 Object.defineProperty(pin.node,'offsetWidth',{get(){return this.hidden?0:160;}});
 f.app.projectLabels();assert.equal(pin.widthCache,160);
 f.labels.clientWidth=80;
 for(let frame=0;frame<5;frame++){f.app.projectLabels();assert.equal(pin.node.hidden,false);assert.equal(pin.node.dataset.compact,'true');assert.equal(pin.widthCache,160);}
});
