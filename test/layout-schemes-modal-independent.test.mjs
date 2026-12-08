import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';

const source = fs.readFileSync(new URL('../home3d/scene.mjs', import.meta.url), 'utf8');
function fixture() {
  const host = {};
  const doc = { hidden: false, dialogs: [],
    querySelectorAll() { return this.dialogs.filter(dialog => dialog.open); },
    querySelector(selector) {
      if (selector === '#deviceBackdrop[open]') return this.dialogs.find(dialog => dialog.open && dialog.id === 'deviceBackdrop') || null;
      return this.dialogs.find(dialog => dialog.open && dialog.id !== 'deviceBackdrop') || null;
    },
  };
  host.ownerDocument = doc;
  const owner = { tagName: 'DIALOG', open: true, isConnected: true, ownerDocument: doc, contains: candidate => candidate === host };
  doc.dialogs = [owner];
  const context = vm.createContext({ HomeLayout: Model, document: doc, requestAnimationFrame: () => 1 });
  vm.runInContext(source.replace(/^import[\s\S]*?;\n/gm, '').replace('export class HomeScene', 'class HomeScene') + '\nglobalThis.TestScene=HomeScene;', context);
  const view = Object.assign(Object.create(context.TestScene.prototype), { host, cb: { previewDialog: owner }, active: true, lastRender: 0, lastTime: 0 });
  let reached = 0;
  const stopAfterGuard = Error('Synthetic reached render work');
  view.controls = { update() { reached++; throw stopAfterGuard; } };
  return { view, owner, host, doc, reached: () => reached, stopAfterGuard };
}

test('only the explicitly owned, connected open preview modal permits its render loop to advance', () => {
  const f = fixture();
  assert.equal(f.view.modalBlocksRendering(), false);
  assert.throws(() => f.view.tick(1000), error => error === f.stopAfterGuard);
  assert.equal(f.reached(), 1);
});

for (const kind of ['ordinary', 'device']) test(`another ${kind} modal suspends preview rendering even while its owner is open`, () => {
  const f = fixture();
  f.doc.dialogs.push({ tagName: 'DIALOG', open: true, id: kind === 'device' ? 'deviceBackdrop' : 'synthetic-second-dialog' });
  assert.equal(f.view.modalBlocksRendering(), true);
  assert.doesNotThrow(() => f.view.tick(1000));
  assert.equal(f.reached(), 0);
});

for (const kind of ['closed', 'disconnected', 'wrong-host', 'wrong-document', 'not-dialog']) test(`preview exemption fails closed for ${kind} ownership`, () => {
  const f = fixture();
  if (kind === 'closed') f.owner.open = false;
  if (kind === 'disconnected') f.owner.isConnected = false;
  if (kind === 'wrong-host') f.owner.contains = () => false;
  if (kind === 'wrong-document') f.owner.ownerDocument = {};
  if (kind === 'not-dialog') f.owner.tagName = 'DIV';
  assert.equal(f.view.modalBlocksRendering(), true);
  assert.doesNotThrow(() => f.view.tick(1000));
  assert.equal(f.reached(), 0);
});

test('main scenes receive no modal exemption and retain the existing device drawer behavior', () => {
  const f = fixture(); f.view.cb = {};
  assert.equal(f.view.modalBlocksRendering(), true);
  assert.doesNotThrow(() => f.view.tick(1000));
  assert.equal(f.reached(), 0);
  f.doc.dialogs = [{ tagName: 'DIALOG', id: 'deviceBackdrop', open: true }];
  assert.equal(f.view.modalBlocksRendering(), false);
  f.doc.dialogs = [];
  assert.equal(f.view.modalBlocksRendering(), false);
});
