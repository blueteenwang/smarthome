const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {RuntimeLedger} = require('../lib/runtime-ledger');
const {HomeStateEngine} = require('../lib/home-state');

test('authoritative source scope persists with observations and isolates old/unscoped events after restart', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-household-knowledge-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'runtime.sqlite'), statePath = path.join(dir, 'state.json');
  let ledger = new RuntimeLedger(file);
  const state = new HomeStateEngine({ledger, statePath, homeId: 'synthetic-home'});
  const at = Date.now();
  state.emit({id: 'synthetic-legacy', type: 'camera.targets.observed', spaceId: 'synthetic-room', occurredAt: at});
  state.setHaSource('synthetic-source-a');
  state.emit({id: 'synthetic-a', sourceScope: 'forged-source', type: 'camera.targets.observed',
    spaceId: 'synthetic-room', occurredAt: at + 1, payload: {personCount: 1}});
  state.setHaSource('synthetic-source-b');
  state.emit({id: 'synthetic-b', type: 'camera.targets.observed', spaceId: 'synthetic-room', occurredAt: at + 2,
    payload: {personCount: 0}});
  const query = sourceKey => ledger.knowledge.queryEvents({sourceKey, spaceIds: ['synthetic-room'], since: at - 1, until: at + 10, limit: 10});
  assert.deepEqual(query('synthetic-source-a').map(e => e.id), ['synthetic-a']);
  assert.deepEqual(query('synthetic-source-b').map(e => e.id), ['synthetic-b']);
  assert.equal(state.snapshot().spaces['synthetic-room'], undefined);
  ledger.close(); ledger = new RuntimeLedger(file);
  try {
    assert.deepEqual(query('synthetic-source-b').map(e => e.id), ['synthetic-b']);
    const restored = new HomeStateEngine({ledger, statePath, homeId: 'synthetic-home'});
    assert.equal(restored.snapshot().haSourceScope, 'synthetic-source-b');
  } finally {ledger.close();}
});
