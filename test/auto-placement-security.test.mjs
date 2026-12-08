import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import Layout from '../home-layout-model.js';
import storeModule from '../lib/services/home-layout-store.js';
import photoModule from '../lib/services/room-photos.js';
import generationModule from '../lib/services/room-generation.js';

const entities = ['automatic', 'legacy', 'manual', 'hidden', 'pinned'].map(name => 'light.synthetic_' + name);
async function until(read) { for (let i = 0; i < 150; i++) { const value = read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 2)); } throw Error('Synthetic placement deadline'); }
async function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-auto-placement-')), services = [];
  t.after(() => { services.forEach(service => service.stop()); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const store = storeModule.createHomeLayoutStore({ dataDir }); store.load();
  const layout = Layout.schematic([{ id: 'synthetic-space', name: 'Synthetic room' }]), roomId = layout.rooms[0].id;
  layout.rooms[0].points = [{ x: -3, z: -3 }, { x: 3, z: -3 }, { x: 3, z: 3 }, { x: -3, z: 3 }];
  layout.devices = [
    { entityId: entities[1], roomId, x: -.6, z: .8, y: 1, rotation: 7 },
    { entityId: entities[2], roomId, x: .4, z: -.8, y: 1.3, rotation: 35, name: 'Synthetic manual label', appearance: { model: 'light', color: '#abcdef' } },
    { entityId: entities[4], roomId, x: -.8, z: -.6, y: 1.2, rotation: 15, inferredPosition: true, featured: false, appearance: { model: 'light', color: '#123456' } },
  ]; layout.hiddenDevices = [entities[3]];
  const catalog = { devices: entities.map(entity_id => ({ entity_id, state: 'off', attributes: { friendly_name: 'Synthetic fixture light' }, space: { registryId: 'synthetic-space', provenance: 'user-binding' } })) };
  const before = Layout.validate(layout), result = Layout.autoPlace(before, catalog); assert.equal(result.added, 1); result.layout.devices.find(device => device.entityId === entities[0]).appearance = { model: 'light', color: '#334455' };
  store.save(result.layout, 0);
  const photos = photoModule.createRoomPhotos({ dataDir, store, normalize: async bytes => bytes }); await photos.upload(roomId, Buffer.from('synthetic-only-photo'));
  const config = { ai: { model: 'synthetic-model', baseUrl: 'https://model.example.invalid/chat' } }, requests = [];
  function open(nextStore = store, invalid = false) {
    const service = generationModule.createRoomGeneration({ dataDir, store: nextStore, photos: photoModule.createRoomPhotos({ dataDir, store: nextStore }), config, TokenUsage: { recordFromResponse() {} }, request: async (endpoint, options) => {
      assert.equal(endpoint, 'https://model.example.invalid/chat'); requests.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items: [], devices: entities.map((entityId, i) => ({ entityId: 'device-' + (i + 1), ...(invalid ? { x: .4, y: .6 } : { u: .8, v: .7, y: 1.5 }) })) }) } }] }));
    } }); services.push(service); return service;
  }
  async function ready(service) { const job = service.start(roomId, { revision: store.get().revision, requestId: randomUUID(), consent: true, contextToken: service.get(roomId, catalog).contextToken, catalog }); const view = await until(() => { const view = service.get(roomId, catalog).job; return ['ready', 'failed'].includes(view.status) && view; }); assert.equal(view.status, 'ready'); return { job, view }; }
  return { dataDir, store, catalog, roomId, before, open, ready, requests };
}

test('new schematic placement survives real JSON storage and restart as inferred, then selected photo refinement preserves provenance and style', async t => {
  const f = await fixture(t), diskBefore = fs.readFileSync(path.join(f.dataDir, 'home3d-data/layout.json'), 'utf8');
  const restarted = storeModule.createHomeLayoutStore({ dataDir: f.dataDir }); restarted.load(); const saved = restarted.get(), point = saved.devices.find(device => device.entityId === entities[0]); assert.equal(point.inferredPosition, true); assert.equal(fs.readFileSync(path.join(f.dataDir, 'home3d-data/layout.json'), 'utf8'), diskBefore);
  const service = f.open(restarted), { job, view } = await f.ready(service); assert.equal(view.preview.deviceReview.find(row => row.entityId === entities[0]).status, 'updated');
  const applied = service.apply(f.roomId, job.id, f.catalog, { deviceIds: [entities[0]], furnitureIds: [] }), refined = applied.layout.devices.find(device => device.entityId === entities[0]);
  assert.notDeepEqual([refined.x, refined.z], [point.x, point.z]); assert.equal(refined.inferredPosition, true); assert.deepEqual(refined.appearance, point.appearance);
  const finalStore = storeModule.createHomeLayoutStore({ dataDir: f.dataDir }); finalStore.load(); assert.deepEqual(finalStore.get(), applied.layout);
  for (const request of f.requests) assert.ok(entities.every(entityId => !JSON.stringify(request).includes(entityId)), 'model payload uses temporary IDs');
  assert.equal(fs.existsSync(path.join(f.dataDir, 'automation-store.sqlite')), false); assert.equal(fs.existsSync(path.join(f.dataDir, 'config.json')), false);
});

test('legacy, manual and explicitly unfeatured points remain unchanged through auto-fill, model review, apply and restart; hidden points stay absent', async t => {
  const f = await fixture(t), stored = f.store.get(), service = f.open(), { job, view } = await f.ready(service);
  for (const entityId of entities.slice(1)) assert.equal(view.preview.deviceReview.find(row => row.entityId === entityId).status, entityId === entities[3] ? 'hidden' : 'manual');
  const result = service.apply(f.roomId, job.id, f.catalog);
  for (const entityId of [entities[1], entities[2], entities[4]]) assert.deepEqual(result.layout.devices.find(device => device.entityId === entityId), stored.devices.find(device => device.entityId === entityId));
  assert.equal(result.layout.devices.some(device => device.entityId === entities[3]), false); assert.deepEqual(result.layout.hiddenDevices, stored.hiddenDevices);
  assert.equal(result.layout.devices.find(device => device.entityId === entities[1]).inferredPosition, undefined);
  const reloaded = storeModule.createHomeLayoutStore({ dataDir: f.dataDir }); reloaded.load(); assert.deepEqual(reloaded.get(), result.layout); assert.equal(Layout.autoPlace(reloaded.get(), f.catalog).added, 0);
});

test('an explicit coordinate correction promotes only that inferred point to manual and the next actual generation cannot overwrite it', async t => {
  const f = await fixture(t), initial = f.store.get(), changed = Layout.updateProperty(initial, { type: 'device', id: entities[0] }, 'x', 1.25);
  assert.equal(changed.devices.find(device => device.entityId === entities[0]).inferredPosition, undefined); f.store.save(changed, initial.revision);
  const expected = f.store.get().devices.find(device => device.entityId === entities[0]), service = f.open(), { job, view } = await f.ready(service);
  assert.equal(view.preview.deviceReview.find(row => row.entityId === entities[0]).status, 'manual');
  assert.throws(() => service.apply(f.roomId, job.id, f.catalog, { deviceIds: [entities[0]] }), error => error.status === 400);
  const applied = service.apply(f.roomId, job.id, f.catalog, { deviceIds: [], furnitureIds: [] }); assert.deepEqual(applied.layout.devices.find(device => device.entityId === entities[0]), expected);
});

test('a screen-only photo coordinate cannot replace a persisted schematic point or convert its uncertainty into manual fact', async t => {
  const f = await fixture(t), before = f.store.get(), service = f.open(f.store, true), { job, view } = await f.ready(service);
  assert.equal(view.preview.deviceReview.find(row => row.entityId === entities[0]).status, 'unresolved');
  const applied = service.apply(f.roomId, job.id, f.catalog); assert.deepEqual(applied.layout.devices, before.devices); assert.deepEqual(applied.layout.hiddenDevices, before.hiddenDevices); assert.equal(applied.layout.devices.find(device => device.entityId === entities[0]).inferredPosition, true);
});

test('actual syncDevices is edit-only and changes only the local draft; generated points carry uncertainty without automatic API calls', () => {
  const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp'), context = vm.createContext({ HomeLayout: Layout, structuredClone }); vm.runInContext(source + '\nglobalThis.App=Home3DApp;', context);
  const layout = Layout.schematic([{ id: 'synthetic-space', name: 'Synthetic room' }]); let commits = 0, calls = 0;
  const app = { edit: false, layout, catalog: { devices: [{ entity_id: entities[0], space: { registryId: 'synthetic-space', provenance: 'user-binding' } }] }, status() {}, commit(next) { commits++; this.layout = Layout.validate(next); }, api() { calls++; throw Error('Display positioning cannot send commands'); } };
  context.App.prototype.syncDevices.call(app); assert.equal(commits, 0); app.edit = true; context.App.prototype.syncDevices.call(app); assert.equal(commits, 1); assert.equal(app.layout.devices[0].inferredPosition, true); assert.equal(calls, 0); assert.deepEqual(app.catalog.devices[0].space, { registryId: 'synthetic-space', provenance: 'user-binding' });
});
