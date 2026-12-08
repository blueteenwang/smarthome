import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../home-layout-model.js';
import { LayoutSchemes } from '../home3d/layout-schemes.mjs';

globalThis.HomeLayout = Model;
function deferred() { let resolve; return { promise: new Promise(done => { resolve = done; }), resolve: value => resolve(value) }; }
function fixture() {
  const actions = { renders: 0, closes: 0, cleans: 0, loads: 0, activates: 0, errors: [], requests: [] };
  globalThis.HomeUI = {
    error(_dialog, value) { if (value) actions.errors.push(value); },
    clean() { actions.cleans++; }, busy() {},
    close(dialog) { actions.closes++; dialog.open = false; },
  };
  const raw = { name: 'height', dataset: { prop: 'height' }, value: '2.7', checked: false };
  const app = { layout: Model.empty(), saved: Model.empty(), catalog: { devices: [], spaces: [] },
    active: true, pendingProperties: false, busy: false, undo: [], redo: [], selected: { type: 'room', id: 'synthetic-room' },
    render() { actions.renders++; raw.value = 'overwritten-by-properties-render'; },
    renderScene() {}, renderSpaces() {}, renderLabels() {}, renderButtons() {}, status() {},
    el() { return { querySelectorAll() { return [raw]; } }; },
    api(path, options) { actions.requests.push({ path, options }); return Promise.resolve({}); },
  };
  Object.defineProperty(app, 'dirty', { get() { return this.pendingProperties || JSON.stringify(this.layout) !== JSON.stringify(this.saved); } });
  const nodes = new Map();
  const node = name => { if (!nodes.has(name)) nodes.set(name, { hidden: false, disabled: false, textContent: '', innerHTML: '', setAttribute() {}, replaceChildren() {}, scrollIntoView() {} }); return nodes.get(name); };
  const manager = new LayoutSchemes({ app, createScene() { return { setLayout() {}, setActive() {}, dispose() {} }; } });
  manager.dialog = { open: true, dataset: {}, querySelector: node };
  manager.form = { elements: { name: { value: '虚构新方案' } }, reportValidity: () => true };
  manager.el = node;
  manager.library = () => {};
  manager.load = async () => { actions.loads++; };
  return { manager, app, actions, raw };
}
const receipt = (layout, revision = 1) => ({ layout: { ...structuredClone(layout), revision }, activeId: '11111111-1111-4111-8111-111111111111' });

test('save acknowledgement preserves later raw property input without rebuilding its form', () => {
  const f = fixture(), submitted = structuredClone(f.app.layout), stamp = f.manager.editStamp();
  f.raw.value = '3.14159'; f.app.pendingProperties = true;
  const accepted = f.manager.accept(receipt(submitted), submitted, '虚构已保存', stamp, f.manager.session);
  assert.equal(accepted.preserved, true);
  assert.equal(f.raw.value, '3.14159');
  assert.equal(f.app.pendingProperties, true);
  assert.equal(f.actions.renders, 0);
  assert.equal(f.app.newSchemeDraft, true);
});

test('save-then-switch stops when newer edits arrive while the first save is pending', async () => {
  const f = fixture(), pending = deferred(), submitted = structuredClone(f.app.layout);
  f.app.api = () => pending.promise;
  f.manager.switchAfterSave = '22222222-2222-4222-8222-222222222222';
  f.manager.activate = async () => { f.actions.activates++; };
  const task = f.manager.create();
  f.app.layout = { ...f.app.layout, name: '虚构后续修改' };
  f.app.undo.push(submitted);
  pending.resolve(receipt(submitted)); await task;
  assert.equal(f.actions.activates, 0);
  assert.equal(f.app.layout.name, '虚构后续修改');
  assert.equal(f.app.undo.length, 1);
  assert.equal(f.app.busy, false);
  assert.ok(f.actions.errors.some(value => value.includes('尚未切换')));
});

test('late save receipt cannot close or render a newly opened task after navigation', async () => {
  const f = fixture(), pending = deferred(), submitted = structuredClone(f.app.layout);
  f.app.api = () => pending.promise;
  const task = f.manager.create();
  f.app.active = false; f.manager.suspend();
  f.app.active = true; f.manager.session++; f.manager.dialog.open = true;
  f.manager.form.elements.name.value = '虚构另一个任务';
  pending.resolve(receipt(submitted)); await task;
  assert.equal(f.actions.closes, 1);
  assert.equal(f.actions.renders, 0);
  assert.equal(f.actions.cleans, 0);
  assert.equal(f.manager.dialog.open, true);
  assert.equal(f.manager.form.elements.name.value, '虚构另一个任务');
  assert.equal(f.app.newSchemeDraft, true);
  assert.equal(f.app.saved.revision, 1);
});

for (const method of ['rename', 'remove']) test(`late ${method} acknowledgement preserves pending edits and does not update a closed task`, async () => {
  const f = fixture(), pending = deferred();
  f.manager.renameId = f.manager.selectedId = '22222222-2222-4222-8222-222222222222';
  f.manager.activeId = '11111111-1111-4111-8111-111111111111'; f.manager.target = Model.empty();
  f.app.pendingProperties = true; f.raw.value = '3.14159';
  f.app.api = () => pending.promise;
  const task = f.manager[method]();
  f.app.active = false; f.manager.suspend();
  pending.resolve(receipt(f.app.layout)); await task;
  assert.equal(f.actions.loads, 0);
  assert.equal(f.actions.cleans, 0);
  assert.equal(f.actions.renders, 0);
  assert.equal(f.raw.value, '3.14159');
  assert.equal(f.app.pendingProperties, true);
  assert.equal(f.app.saved.revision, 1);
});

test('comparison uses isolated scene objects and callbacks cannot select, edit or control devices', () => {
  const f = fixture(), original = JSON.stringify(f.app.layout), history = f.app.undo;
  f.manager.snapshot = structuredClone(f.app.layout); f.manager.sourceSaved = structuredClone(f.app.saved);
  f.manager.target = { ...Model.empty(), name: '虚构预览' }; f.manager.targetName = '虚构预览'; f.manager.mode = 'library';
  let callbacks;
  f.manager.createScene = (_host, supplied) => { callbacks = supplied; return {
    setLayout(layout) { layout.name = 'preview-only-mutation'; }, setActive() {}, dispose() {},
  }; };
  f.manager.preview('selected');
  for (const key of ['select', 'control', 'point', 'finishDrawing', 'drag', 'hover', 'frame']) callbacks[key]({ type: 'device', id: 'light.synthetic' });
  assert.equal(JSON.stringify(f.app.layout), original);
  assert.equal(f.manager.target.name, '虚构预览');
  assert.equal(f.app.undo, history);
  assert.equal(f.actions.requests.length, 0);
});
