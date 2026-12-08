const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Layout = require('../home-layout-model');
function element() {
  const attrs = new Map();
  return { hidden: false, inert: false, disabled: false, style: {}, dataset: {}, textContent: '', querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute: (key, value) => attrs.set(key, value), removeAttribute: key => attrs.delete(key), getAttribute: key => attrs.get(key), append(...children){this.children=(this.children||[]).concat(children);},replaceChildren(...children) { this.children = children; }, removeEventListener() {}, remove() {}, focus() {} };
}
async function until(read) { for (let turn = 0; turn < 100; turn++) { if (read()) return; await new Promise(resolve => setImmediate(resolve)); } throw Error('Synthetic handoff deadline'); }
async function fixture(t) {
  const { RoomExperience } = await import('../home3d/room-experience.mjs');
  const { RoomLiveView } = await import('../home3d/room-live.mjs');
  const { RoomOverlayEditor } = await import('../home3d/room-overlay-editor.mjs');
  const oldDocument = globalThis.document, oldUI = globalThis.HomeUI, oldOption = globalThis.Option;
  globalThis.document = { hidden: false,createElement:element }; globalThis.HomeUI = { confirm: async () => true };
  globalThis.Option = function(text, value) { this.text = text; this.value = value; };
  t.after(() => { if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument; if (oldUI === undefined) delete globalThis.HomeUI; else globalThis.HomeUI = oldUI; if (oldOption === undefined) delete globalThis.Option; else globalThis.Option = oldOption; });
  const source = fs.readFileSync(path.resolve(__dirname, '../home3d/app.mjs'), 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
  const context = vm.createContext({ HomeLayout: Layout, structuredClone, HomeUI: globalThis.HomeUI, console: { info() {} } }); vm.runInContext(source + '\nglobalThis.App=Home3DApp;', context);
  const App = context.App, app = Object.create(App.prototype), view = Object.create(RoomExperience.prototype), nodes = new Map(), activity = [], requests = [];
  const layout = Layout.schematic([{ id: 'synthetic-space', name: 'Synthetic room' }]), room = layout.rooms[0];
  Object.assign(app, { active: true, edit: false, layout, saved: structuredClone(layout), undo: [], redo: [], root: { ...element(), dataset: {} }, catalog: { devices: [{ entity_id: 'climate.synthetic_unlocated', attributes: {}, space: { registryId: room.spaceId, provenance: 'user-binding' } }] },
    scene: { setActive(value) { activity.push(value); }, setEdit() {}, setDraft() {}, focusRoom() {} }, experience: view, el() { return element(); }, renderScene() {}, renderSpaces() {}, renderLabels() {}, renderProperties() {}, renderButtons() {}, viewButtons() {}, status() {}, select(selection) { this.selected = selection; },
    render() { view.reconcileLayout({ force: true }); }, api(endpoint, options) { requests.push({ endpoint, options }); return Promise.reject(Error('Unexpected synthetic request')); } });
  Object.assign(view, { app, active: true, mode: 'live', roomId: room.id, sequence: 0, stage: element(), panel: element(), header: element(), navigation: element(), status: element(), selectionBar: element(),
    q(key) { if (!nodes.has(key)) nodes.set(key, element()); return nodes.get(key); }, overlayEditor: { active: false }, render() { throw Error('Old view must not render during edit'); } });
  const video = Object.create(RoomLiveView.prototype), home = {};
  Object.assign(video, { host: view, running: true, generation: 10, image: element(), pins: element(), popover: element(), present() { throw Error('Old video must not present after edit handoff'); } });
  // Camera recovery keeps its own last frame; it no longer reparents the 3D
  // scene into a fallback slot. Editing must retain this original scene home.
  view.stage.parentElement = home; view.video = video;
  view.stage.inert = true; view.stage.setAttribute('aria-busy', 'true'); view.panel.inert = true; view.panel.setAttribute('aria-busy', 'true');
  t.after(() => { clearTimeout(view.poll); clearTimeout(video.timer); clearTimeout(video.snapshotTimer); clearTimeout(video.snapshotDeadline); });
  return { App, RoomOverlayEditor, app, view, video, home, room, activity, requests };
}
function editable(f) {
  assert.equal(f.view.stage.inert, false); assert.equal(f.view.stage.hidden, false); assert.equal(f.view.stage.getAttribute('aria-busy'), undefined);
  assert.equal(f.view.stage.parentElement, f.home); assert.equal(f.view.panel.inert, false); assert.equal(f.view.panel.hidden, true); assert.equal(f.view.panel.getAttribute('aria-busy'), undefined);
  assert.equal(f.view.mode, '3d'); assert.equal(f.app.root.dataset.spaceView, '3d'); assert.equal(f.activity.at(-1), true);
}

test('the actual placement handoff unlocks the scene and actual undo while an earlier room read remains pending', async t => {
  const f = await fixture(t); let release;
  f.app.api = () => new Promise(resolve => { release = resolve; });
  const reading = f.view.chooseRoom(f.room.id, { from3d: true }); assert.equal(f.view.stage.inert, true);
  await f.App.prototype.focusDeviceForPlacement.call(f.app, 'climate.synthetic_unlocated', f.room.id);
  editable(f); assert.equal(f.app.layout.devices.length, 1); assert.equal(f.app.undo.length, 1); assert.equal(f.app.dirty, true);
  f.app.history(-1); editable(f); assert.equal(f.app.layout.devices.length, 0); assert.equal(f.app.redo.length, 1); assert.equal(f.app.dirty, false);
  release({ photos: [{ id: 'synthetic-photo' }], cameras: [], preferences: { mode: 'photo' }, views: [], job: null }); await reading;
  editable(f); assert.equal(f.view.state, null); assert.equal(f.app.layout.devices.length, 0); assert.equal(f.view.poll, null);
});

test('a late actual live-view check cannot move the stage back into fallback or present controls after edit owns it', async t => {
  const f = await fixture(t); let release, requested = false;
  f.video.camera = { id:'synthetic-camera',primary: false }; f.video.validated = { synthetic: 'old validation' };
  f.app.api = () => { requested = true; return new Promise(resolve => { release = resolve; }); };
  const checking = f.video.check(); await until(() => requested);
  const generation = f.video.generation; f.app.edit = true; f.view.reconcileLayout(); editable(f);
  assert.ok(f.video.generation > generation); assert.equal(f.video.running, false);
  assert.equal(f.video.validated, null); assert.equal(f.video.showingLive, false); assert.equal(f.video.playbackAt, null);
  release({ status: 'ready', anchors: [{ entityId: 'climate.synthetic_unlocated' }], checkedAt: Date.now() }); await checking;
  editable(f); assert.equal(f.video.validated, null, 'a late successful check must not restore video authorization after edit invalidates it'); assert.equal(f.video.showingLive, false); assert.equal(f.video.playbackAt, null); assert.equal(f.video.timer, undefined);
});

test('a pending actual photo-anchor save cannot restore a photo panel after edit invalidates its overlay epoch', async t => {
  const f = await fixture(t), editor = Object.create(f.RoomOverlayEditor.prototype); let release, requested = false;
  const controls = new Map();
  Object.assign(editor, { host: f.view, active: true, busy: false, epoch: 2, roomId: f.room.id, photoId: 'synthetic-photo', entityId: 'climate.synthetic_unlocated', video: false,
    point: { x: 0.3, y: 0.4 }, dirty: true, token: 'synthetic-token', markerRevision: 0, path: '/api/home3d/rooms/synthetic/experience/anchor', marker: element(), message: element(), select: element(), stage: element(), oldTabIndex: null,
    bar: { hidden: false, querySelector(key) { if (!controls.has(key)) controls.set(key, element()); return controls.get(key); } } });
  f.view.mode = 'photo'; f.view.photoId = editor.photoId; f.view.overlayEditor = editor;
  f.app.api = () => { requested = true; return new Promise(resolve => { release = resolve; }); };
  const saving = editor.save(); await until(() => requested);
  f.app.edit = true; f.view.reconcileLayout(); editable(f); assert.equal(editor.active, false);
  release({ photos: [], preferences: { mode: 'photo' }, views: [], syntheticLateState: true }); await saving;
  editable(f); assert.equal(f.view.state, null); assert.equal(editor.bar.hidden, true); assert.equal(editor.busy, false);
});

function rendering(f) {
  const buttons = ['3d', 'photo', 'live'].map(mode => Object.assign(element(), { dataset: { mode }, disabled: true }));
  f.view.header.querySelectorAll = () => buttons; f.view.header.querySelector = () => element();
  delete f.view.render;
  for (const name of ['renderNavigation', 'renderPhoto', 'renderDevices', 'renderSelection', 'renderAngles']) f.view[name] = () => {};
  f.view.q('[data-rx-camera]').parentElement = element(); return buttons;
}

test('actual edit exit plus superseding bare refresh restores working photo mode without the old chooseRoom continuation', async t => {
  const f = await fixture(t), buttons = rendering(f), reads = [];
  f.app.api = endpoint => new Promise(resolve => { reads.push({ endpoint, resolve }); });
  await f.app.setEdit(true); editable(f); assert.equal(buttons[0].disabled, false); assert.ok(buttons.slice(1).every(button => button.disabled));
  await f.app.setEdit(false); assert.equal(reads.length, 1); const refreshing = f.view.refresh(); assert.equal(reads.length, 2);
  const state = { photos: [{ id: 'synthetic-photo' }], cameras: [], preferences: { mode: 'live' }, views: [], job: null };
  reads[1].resolve(state); assert.equal(await refreshing, true);
  assert.ok(buttons.every(button => !button.disabled)); assert.equal(buttons[0].getAttribute('aria-pressed'), 'true'); assert.equal(f.view.stage.inert, false);
  reads[0].resolve({ ...state, preferences: { mode: 'photo' } }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.view.mode, '3d'); assert.ok(buttons.every(button => !button.disabled));
  f.view.setMode('photo', { persist: false }); assert.equal(f.view.mode, 'photo'); assert.equal(f.view.panel.hidden, false); assert.equal(f.view.stage.hidden, true);
  assert.deepEqual(buttons.map(button => button.getAttribute('aria-pressed')), ['false', 'true', 'false']); assert.equal(reads.length, 2);
});

test('mode rendering never enables real-view buttons for a deleted room or during a new edit handoff', async t => {
  const f = await fixture(t), buttons = rendering(f); f.view.state = null; f.view.mode = 'photo';
  f.view.render(); assert.ok(buttons.every(button => !button.disabled)); assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
  f.app.layout.rooms = []; f.view.render(); assert.ok(buttons.every(button => button.disabled && button.getAttribute('aria-pressed') === 'false')); assert.equal(f.view.header.hidden, true);
  f.app.layout.rooms = [f.room]; f.app.edit = true; f.view.render(); editable(f);
  assert.equal(buttons[0].disabled, false); assert.equal(buttons[0].getAttribute('aria-pressed'), 'true'); assert.ok(buttons.slice(1).every(button => button.disabled && button.getAttribute('aria-pressed') === 'false'));
  assert.equal(f.requests.length, 0);
});
