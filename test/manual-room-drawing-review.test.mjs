import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
import {layoutUuid} from '../home3d/layout-id.mjs';
import {snapDrawPoint} from '../home3d/modeling-snap.mjs';
import {mountRoomDrawingTools} from '../home3d/room-drawing-tools.mjs';

function fixture(provider) {
  const messages = [], errors = [], requests = [], rootEvents = new Map();
  const nodes = new Map();
  const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
  const scope = vm.createContext({
    HomeLayout: Layout, structuredClone, clone: structuredClone, layoutUuid: () => layoutUuid(provider),
    snapDrawPoint, crypto: provider, HomeUI: {error: (_, message) => errors.push(message), close() {}},
    document: {hidden: false, addEventListener() {}}, window: {addEventListener() {}},
  });
  vm.runInContext(source + '\nglobalThis.App=Home3DApp;', scope);
  const app = Object.create(scope.App.prototype);
  Object.assign(app, {
    active: true, edit: true, layout: Layout.empty(), saved: Layout.empty(), undo: [], redo: [],
    catalog: {devices: [], spaces: []}, snap: false,
    root: {dataset: {}, addEventListener: (key, handler) => rootEvents.set(key, handler)},
    roomName: {value: '手绘示例'}, roomSpace: {value: ''}, roomMethod: {value: 'draw'},
    roomDialog: {}, roomWidth: {value: '4'}, roomDepth: {value: '3'},
    scene: {drawing: false, setDraft(points) {this.draft = structuredClone(points);}, fit() {}},
    setEdit(value) {this.edit = value;}, select(value) {this.selected = value;},
    render() {this.renders = (this.renders || 0) + 1;}, renderButtons() {}, renderProperties() {}, renderScene() {},
    status(message, error) {messages.push({message, error});},
    el(key) {if (!nodes.has(key)) nodes.set(key, {hidden: true, setAttribute() {}, focus() {}}); return nodes.get(key);},
    async api(path) {requests.push(path); throw Error('Synthetic save failure');},
  });
  return {app, messages, errors, requests, rootEvents};
}
const secure = () => ({getRandomValues(bytes) {bytes.fill(23); return bytes;}});
const triangle = [{x: 0, z: 0}, {x: 4, z: 0}, {x: 0, z: 3}];
function start(f) {f.app.submitRoom(); for (const point of triangle) f.app.addPoint(point);}

test('LAN random bytes permit manual creation without a floorplan; unavailable crypto preserves form inputs', () => {
  const f = fixture(secure());
  assert.equal(f.app.layout.plan, null);
  assert.doesNotThrow(() => f.app.submitRoom());
  assert.ok(f.app.drawing);
  assert.match(f.app.drawing.spec.id, /^[0-9a-f-]{36}$/);
  assert.equal(f.app.scene.drawing, true);
  for (const provider of [null, {}]) {
    const blocked = fixture(provider);
    assert.doesNotThrow(() => blocked.app.submitRoom());
    assert.equal(blocked.app.drawing, undefined);
    assert.equal(blocked.app.roomName.value, '手绘示例');
    assert.equal(blocked.app.roomMethod.value, 'draw');
    assert.match(blocked.errors[0], /标识|随机/);
  }
});

test('valid manual outline commits once, creates no default furniture and remains undoable after save failure', async () => {
  const f = fixture(secure()), original = structuredClone(f.app.layout);
  start(f);
  assert.equal(f.app.finishDrawing(), true);
  assert.equal(f.app.drawing, null);
  assert.equal(f.app.layout.rooms.length, 1);
  assert.equal(f.app.undo.length, 1);
  assert.equal(f.app.layout.devices.length, 0);
  assert.equal(f.app.layout.rooms[0].decor?.items?.length || 0, 0);
  assert.equal(Layout.roomKind(f.app.layout.rooms[0]), 'none');
  const draft = structuredClone(f.app.layout);
  await f.app.save();
  assert.deepEqual(structuredClone(f.app.layout), draft);
  assert.deepEqual(structuredClone(f.app.saved), original);
  assert.equal(f.app.undo.length, 1);
  assert.equal(f.app.busy, false);
  assert.deepEqual(f.requests, ['/api/home3d/layout']);
  f.app.history(-1);
  assert.deepEqual(structuredClone(f.app.layout), original);
});

test('invalid geometry and failed commit retain every task point and original layout', () => {
  for (const kind of ['invalid', 'commit-false']) {
    const f = fixture(secure());
    start(f);
    if (kind === 'invalid') f.app.drawing.points = [{x: 0, z: 0}, {x: 1, z: 0}, {x: 2, z: 0}];
    else f.app.commit = () => false;
    const points = structuredClone(f.app.drawing.points), original = structuredClone(f.app.layout);
    assert.equal(f.app.finishDrawing(), false);
    assert.deepEqual(structuredClone(f.app.drawing.points), points);
    assert.deepEqual(structuredClone(f.app.layout), original);
    assert.equal(f.app.scene.drawing, true);
    assert.deepEqual(f.requests, []);
  }
});

test('undo and keyboard actions share task retreat/cancel rather than consuming existing layout history', () => {
  const f = fixture(secure());
  f.app.undo.push({...Layout.empty(), revision: 9});
  start(f);
  f.app.history(-1);
  assert.equal(f.app.drawing.points.length, 2);
  assert.equal(f.app.undo.length, 1);
  f.app.history(1);
  assert.equal(f.app.drawing.points.length, 2);
  f.app.listen();
  const key = key => f.rootEvents.get('keydown')({
    key, target: {matches: () => false, closest: () => null}, preventDefault() {},
  });
  key('Backspace');
  assert.equal(f.app.drawing.points.length, 1);
  key('Escape');
  assert.equal(f.app.drawing, null);
  assert.equal(f.app.scene.drawing, false);
  assert.equal(f.app.layout.rooms.length, 0);
  assert.equal(f.app.undo.length, 1);
  assert.deepEqual(f.requests, []);
  start(f);
  key('Enter');
  assert.equal(f.app.drawing, null);
  assert.equal(f.app.layout.rooms.length, 1);
  assert.equal(f.app.undo.length, 2);
});

function domNode() {
  const children = new Map(), listeners = new Map();
  return {
    hidden: false, disabled: false, listeners, attributes: new Map(),
    setAttribute(key, value) {this.attributes.set(key, value);},
    querySelector(selector) {if (!children.has(selector)) children.set(selector, domNode()); return children.get(selector);},
    addEventListener(key, value) {listeners.set(key, value);}, removeEventListener(key) {listeners.delete(key);},
    remove() {},
  };
}
test('drawing controls retain button nodes and isolate pointer and keyboard actions from the scene', t => {
  const prior = globalThis.document;
  globalThis.document = {createElement: () => domNode()};
  t.after(() => {globalThis.document = prior;});
  let panel, finish = 0, back = 0, cancel = 0;
  const tools = mountRoomDrawingTools({root: {append(value) {panel = value;}},
    onFinish() {finish++;}, onBack() {back++;}, onCancel() {cancel++;}});
  const button = panel.querySelector('[data-drawing-finish]');
  tools.update({drawing: {points: []}});
  assert.equal(button.disabled, true);
  document.activeElement = button;
  tools.update({drawing: {points: triangle}});
  assert.equal(document.activeElement, button);
  assert.equal(panel.querySelector('[data-drawing-finish]'), button);
  assert.equal(button.disabled, false);
  button.onclick();
  assert.equal(finish, 1);
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
    let stopped = false;
    panel.listeners.get(type)({stopPropagation() {stopped = true;}});
    assert.equal(stopped, true);
  }
  for (const key of ['Backspace', 'Escape']) {
    let stopped = false, prevented = false;
    panel.listeners.get('keydown')({key, stopPropagation() {stopped = true;}, preventDefault() {prevented = true;}});
    assert.equal(stopped, true);
    assert.equal(prevented, true);
  }
  assert.equal(back, 1);
  assert.equal(cancel, 1);
  tools.update({drawing: null});
  assert.equal(panel.hidden, true);
  tools.dispose();
  button.onclick();
  assert.equal(finish, 1);
});
