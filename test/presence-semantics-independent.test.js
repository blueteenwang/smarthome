const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { HomeStateEngine } = require('../lib/home-state');
const { IdentityContext } = require('../lib/identity-context');
const { createHouseholdAgentContext } = require('../lib/services/household-agent-context');
const { authorizedRecheckFixture } = require('./helpers/authorized-recheck-fixture');

const iso = at => new Date(at).toISOString();
function fixture(options = {}) {
  const at = Date.now();
  const engine = new HomeStateEngine({persist: false,
    spaceResolver: () => ({id: 'synthetic-room', name: 'Synthetic room', provenance: 'user-binding'}), ...options});
  function sensor(kind, value, changed = at, updated = changed, suffix = kind) {
    return {entity_id: 'binary_sensor.synthetic_' + suffix, state: value,
      last_changed: iso(changed), last_updated: iso(updated), attributes: {device_class: kind}};
  }
  const snapshot = when => {engine.expire(when); return structuredClone(engine.state);};
  const occupancy = when => snapshot(when).spaces['synthetic-room']?.occupancy;
  const edge = (next, previous, when) => engine.ingestHaStates([next], when,
    {kind: 'event', receivedAt: when, oldState: previous, context: {id: 'synthetic-edge-' + when}});
  return {at, engine, sensor, snapshot, occupancy, edge};
}

test('motion OFF is no movement, and cannot establish a vacant room', () => {
  const f = fixture(); f.engine.ingestHaStates([f.sensor('motion', 'off')], f.at);
  assert.notEqual(f.occupancy(f.at).value, 'vacant');
});

test('motion clearing preserves a bounded, low-confidence occupied hold instead of claiming departure', () => {
  const f = fixture(), on = f.sensor('motion', 'on'), off = f.sensor('motion', 'off', f.at + 1000);
  f.edge(on, f.sensor('motion', 'off', f.at - 1), f.at);
  assert.equal(f.occupancy(f.at).value, 'occupied');
  f.edge(off, on, f.at + 1000);
  const held = f.occupancy(f.at + 1000);
  assert.equal(held.value, 'occupied');
  assert.ok(held.confidence < 0.7);
  assert.notEqual(f.occupancy(f.at + 91000).value, 'occupied');
});

test('motion hold cannot carry a confirmed personal identity', () => {
  const f = fixture(), on = f.sensor('motion', 'on');
  f.edge(on, f.sensor('motion', 'off', f.at - 1), f.at);
  const first = f.occupancy(f.at), identity = new IdentityContext({now: () => f.at + 40000});
  identity.observe({spaceId: 'synthetic-room', source: 'manual', memberIds: ['synthetic-member'],
    verified: true, at: f.at + 40000, occupancySince: first.since});
  const held = f.occupancy(f.at + 40000);
  assert.equal(held.value, 'occupied');
  assert.ok(held.confidence < 0.7);
  assert.equal(identity.resolve('synthetic-room', held).memberId, null);
});

test('identical motion ON snapshots cannot renew an expired real movement', () => {
  const f = fixture(), on = f.sensor('motion', 'on');
  f.edge(on, f.sensor('motion', 'off', f.at - 1), f.at);
  f.occupancy(f.at + 91000);
  f.engine.ingestHaStates([on], f.at + 100000);
  assert.notEqual(f.occupancy(f.at + 100000).value, 'occupied');
});

test('last_updated heartbeat cannot masquerade as a new motion edge', () => {
  const f = fixture(), on = f.sensor('motion', 'on');
  f.edge(on, f.sensor('motion', 'off', f.at - 1), f.at);
  const heartbeat = f.sensor('motion', 'on', f.at, f.at + 100000);
  f.engine.ingestHaStates([heartbeat], f.at + 100000);
  assert.notEqual(f.occupancy(f.at + 100000).value, 'occupied');
});

test('a future motion timestamp cannot schedule a later occupant without a new observation', () => {
  const f = fixture(), future = f.sensor('motion', 'on', f.at + 10000);
  f.engine.ingestHaStates([future], f.at);
  assert.notEqual(f.occupancy(f.at).value, 'occupied');
  assert.notEqual(f.occupancy(f.at + 20000).value, 'occupied');
});

test('fresh continuous presence snapshot renews unchanged ON despite old last_changed', () => {
  const f = fixture(), on = f.sensor('presence', 'on', f.at - 3600000);
  f.engine.ingestHaStates([on], f.at);
  assert.equal(f.occupancy(f.at).value, 'occupied');
  f.engine.ingestHaStates([on], f.at + 120000);
  const current = f.occupancy(f.at + 120000);
  assert.equal(current.value, 'occupied');
  assert.ok(current.confidence >= 0.7);
  assert.equal(current.updatedAt, f.at + 120000);
});

test('unavailable continuous sensor removes prior positive instead of preserving a fictitious occupant', () => {
  const f = fixture(), on = f.sensor('presence', 'on'), unavailable = f.sensor('presence', 'unavailable', f.at + 1000);
  f.engine.ingestHaStates([on], f.at); f.edge(unavailable, on, f.at + 1000);
  const result = f.occupancy(f.at + 1000);
  assert.equal(result.value, 'unknown');
  assert.equal(result.confidence, 0);
});

test('new continuous ON cancels a pending absence without later delayed vacancy', () => {
  const f = fixture(), on = f.sensor('presence', 'on'), off = f.sensor('presence', 'off', f.at + 1000),
    returned = f.sensor('presence', 'on', f.at + 20000);
  f.engine.ingestHaStates([on], f.at); f.edge(off, on, f.at + 1000);
  assert.notEqual(f.occupancy(f.at + 15000).value, 'vacant');
  f.edge(returned, off, f.at + 20000);
  assert.equal(f.occupancy(f.at + 32000).value, 'occupied');
});

test('continuous presence OFF waits for absence confirmation and duplicate snapshots do not reset the wait', () => {
  const f = fixture(), on = f.sensor('presence', 'on'), off = f.sensor('presence', 'off', f.at + 1000);
  f.engine.ingestHaStates([on], f.at);
  f.edge(off, on, f.at + 1000);
  assert.notEqual(f.occupancy(f.at + 1000).value, 'vacant');
  f.engine.ingestHaStates([off], f.at + 21000);
  assert.notEqual(f.occupancy(f.at + 21000).value, 'vacant');
  assert.equal(f.occupancy(f.at + 32000).value, 'vacant');
});

test('an independent occupied source prevents a sustained OFF from becoming confirmed vacancy', () => {
  const f = fixture(), positive = f.sensor('presence', 'on', f.at, f.at, 'presence_a'),
    negative = f.sensor('presence', 'off', f.at + 1, f.at + 1, 'presence_b');
  f.engine.ingestHaStates([positive, negative], f.at + 1);
  const result = f.occupancy(f.at + 31001);
  assert.notEqual(result.value, 'vacant');
  assert.equal(result.decision.status, 'conflict');
});

test('HA source replacement cannot keep occupancy from the previous source', () => {
  const f = fixture(); f.engine.setHaSource('synthetic-source-a');
  f.engine.ingestHaStates([f.sensor('presence', 'on')], f.at);
  assert.equal(f.occupancy(f.at).value, 'occupied');
  f.engine.setHaSource('synthetic-source-b');
  assert.notEqual(f.occupancy(f.at + 1000).value, 'occupied');
});

test('restart retains expired motion watermark so an old cached ON cannot revive occupancy', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-presence-restart-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const options = {persist: true, statePath: path.join(dir, 'state.json'), eventsPath: path.join(dir, 'events.json')};
  const f = fixture(options), on = f.sensor('motion', 'on');
  f.edge(on, f.sensor('motion', 'off', f.at - 1), f.at);
  f.occupancy(f.at + 91000); f.engine.persist();
  const restored = fixture(options);
  restored.engine.ingestHaStates([on], f.at + 100000);
  assert.notEqual(restored.occupancy(f.at + 100000).value, 'occupied');
});

test('held motion cannot reach the real existing personal lighting execution owner', async t => {
  const owner = authorizedRecheckFixture(t), f = fixture(), at = owner.now();
  const on = f.sensor('motion', 'on', at);
  f.edge(on, f.sensor('motion', 'off', at - 1), at);
  owner.state.spaces['synthetic-room'].occupancy = f.occupancy(at);
  owner.care.confirm(owner.user, 'synthetic-room');
  const held = f.occupancy(at + 40000);
  assert.ok(held.confidence < 0.7);
  owner.advance(40000); owner.state.spaces['synthetic-room'].occupancy = held;
  const result = await owner.request();
  assert.notEqual(result.status, 'verified');
  assert.equal(owner.calls(), 0);
  assert.equal(owner.frames(), 0);
  assert.equal(owner.runtime.records().list().length, 0);
});

test('fresh motion with confirmed own identity still uses the existing stable authorized lighting path', async t => {
  const owner = authorizedRecheckFixture(t), f = fixture(), at = owner.now(), on = f.sensor('motion', 'on', at);
  f.edge(on, f.sensor('motion', 'off', at - 1), at);
  owner.state.spaces['synthetic-room'].occupancy = f.occupancy(at);
  owner.care.confirm(owner.user, 'synthetic-room');
  owner.advance(15000); owner.state.spaces['synthetic-room'].occupancy = f.occupancy(at + 15000);
  const result = await owner.request();
  assert.equal(result.status, 'verified');
  assert.equal(result.verified, true);
  assert.equal(owner.calls(), 1);
  assert.equal(owner.frames(), 0);
});

test('motion clearing during target lookup blocks an already-started personal lighting handoff', async t => {
  const owner = authorizedRecheckFixture(t), f = fixture(), at = owner.now(), on = f.sensor('motion', 'on', at);
  f.edge(on, f.sensor('motion', 'off', at - 1), at);
  owner.state.spaces['synthetic-room'].occupancy = f.occupancy(at);
  owner.care.confirm(owner.user, 'synthetic-room');
  owner.advance(15000); owner.state.spaces['synthetic-room'].occupancy = f.occupancy(at + 15000);
  let lookedUp = false;
  owner.setEntityReader(id => {
    lookedUp = true;
    const off = f.sensor('motion', 'off', at + 16000);
    f.edge(off, on, at + 16000); owner.advance(1000);
    owner.state.spaces['synthetic-room'].occupancy = f.occupancy(at + 16000);
    return {entity_id: id, state: 'off', attributes: structuredClone(owner.state.devices[id].attributes)};
  });
  const result = await owner.request();
  assert.equal(lookedUp, true);
  assert.notEqual(result.status, 'verified');
  assert.equal(owner.calls(), 0);
  assert.equal(owner.frames(), 0);
});

test('H0 held motion cannot read personal preferences even if an identity provider still returns a prior confirmation', async () => {
  const f = fixture(), on = f.sensor('motion', 'on');
  f.edge(on, f.sensor('motion', 'off', f.at - 1), f.at);
  const held = f.occupancy(f.at + 40000), now = f.at + 40000;
  let memoryReads = 0;
  const user = {id: 'synthetic-admin', memberId: 'synthetic-member', role: 'admin'};
  const service = createHouseholdAgentContext({now: () => now,
    readIdentity: () => ({spaces: [{spaceId: 'synthetic-space', status: 'confirmed',
      memberId: user.memberId, sources: ['manual'], expiresAt: now + 15000, revision: 1}]}),
    readPreferences: () => {memoryReads++; return [];}, readSystem: () => ({perceptionEnabled: false})});
  const context = {generatedAt: now, connection: {state: 'online'}, rooms: [{id: 'synthetic-room',
    spaceId: 'synthetic-space', devices: [], recentChanges: [], occupancy: {value: held.value,
      phase: held.phase, confidence: held.confidence, kind: 'inference', freshness: 'fresh', observedAt: held.updatedAt}}]};
  const layout = {rooms: [{id: 'synthetic-room', spaceId: 'synthetic-space', points: [
    {x: 0, z: 0}, {x: 4, z: 0}, {x: 4, z: 3}, {x: 0, z: 3},
  ]}]};
  const packet = await service.inspect({context, layout, roomId: 'synthetic-room', user});
  assert.equal(memoryReads, 0);
  assert.equal(packet.identity.isCurrentUser, false);
  assert.equal(packet.memory.items.length, 0);
});
