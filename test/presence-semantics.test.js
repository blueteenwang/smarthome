const test = require('node:test');
const assert = require('node:assert/strict');
const { HomeStateEngine } = require('../lib/home-state');
const { IdentityContext } = require('../lib/identity-context');
const { PRESENCE_POLICY } = require('../lib/space-occupancy');

function fixture(t, deviceClass = 'motion') {
  let clock = 1800000000000;
  t.mock.method(Date, 'now', () => clock);
  const engine = new HomeStateEngine({ persist: false });
  let entity = { entity_id: 'binary_sensor.synthetic_presence', state: 'on',
    last_changed: new Date(clock).toISOString(), last_updated: new Date(clock).toISOString(),
    attributes: { device_class: deviceClass, area_id: 'synthetic-room' } };
  return { engine, now: () => clock,
    advance(ms) { clock += ms; },
    poll() { engine.ingestHaStates([structuredClone(entity)], clock); },
    change(state, extra = {}) {
      entity = { ...entity, state, last_changed: new Date(clock).toISOString(),
        last_updated: new Date(clock).toISOString(), ...extra };
      engine.ingestHaStates([structuredClone(entity)], clock, { kind: 'event', receivedAt: clock });
    },
    occupancy() { return engine.snapshot().spaces['synthetic-room']?.occupancy; },
    entity: () => entity,
  };
}

test('motion OFF retains only a weak bounded hold and never establishes vacancy', t => {
  const f = fixture(t);
  f.poll();
  assert.equal(f.occupancy().phase, 'motion-active');
  assert.equal(f.occupancy().confidence, 0.8);
  f.advance(1000); f.change('off');
  assert.equal(f.occupancy().value, 'occupied');
  assert.equal(f.occupancy().phase, 'motion-held');
  assert.equal(f.occupancy().confidence, 0.65);
  f.advance(PRESENCE_POLICY.motionHoldMs);
  assert.equal(f.occupancy().value, 'unknown');
});

test('unchanged ON snapshots and unrelated attribute updates cannot renew the motion impulse', t => {
  const f = fixture(t); f.poll();
  const first = f.occupancy();
  f.advance(PRESENCE_POLICY.motionFreshMs + 1); f.poll();
  assert.equal(f.occupancy().phase, 'motion-held');
  assert.equal(f.occupancy().updatedAt, first.updatedAt);
  const entity = f.entity();
  f.engine.ingestHaStates([{ ...entity, last_updated: new Date(f.now()).toISOString(),
    attributes: { ...entity.attributes, battery_level: 91 } }], f.now());
  assert.equal(f.occupancy().updatedAt, first.updatedAt);
  f.advance(90000); f.poll();
  assert.equal(f.occupancy().value, 'unknown');
  f.advance(1000); f.poll();
  assert.equal(f.occupancy().value, 'unknown');
});

test('a genuine new motion pulse can reestablish fresh evidence after an expired hold', t => {
  const f = fixture(t); f.poll(); f.advance(91000); f.change('off');
  assert.equal(f.occupancy().value, 'unknown');
  f.advance(1000); f.change('on');
  assert.equal(f.occupancy().phase, 'motion-active');
  assert.equal(f.occupancy().updatedAt, f.now());
});

test('continuous presence receipts renew but stable absence delay is never reset by polls', t => {
  const f = fixture(t, 'occupancy'); f.poll();
  f.advance(60000); f.poll();
  assert.equal(f.occupancy().updatedAt, f.now());
  f.advance(1000); f.change('off');
  assert.equal(f.occupancy().phase, 'absence-pending');
  assert.equal(f.occupancy().value, 'unknown');
  f.advance(20000); f.poll();
  assert.equal(f.occupancy().phase, 'absence-pending');
  f.advance(10000); f.poll();
  assert.equal(f.occupancy().value, 'vacant');
});

test('new positive presence cancels pending absence and a later OFF begins a new delay', t => {
  const f = fixture(t, 'presence'); f.poll(); f.advance(1000); f.change('off');
  f.advance(20000); f.change('on');
  assert.equal(f.occupancy().value, 'occupied');
  f.advance(1000); f.change('off'); f.advance(10000);
  assert.equal(f.occupancy().phase, 'absence-pending');
});

test('held motion cannot establish a fresh confirmed identity', t => {
  const f = fixture(t); f.poll();
  const identity = new IdentityContext({ now: f.now });
  identity.observe({ spaceId: 'synthetic-room', source: 'manual', memberIds: ['synthetic-member'],
    at: f.now(), occupancySince: f.occupancy().since, ttlMs: 600000, verified: true });
  assert.equal(identity.resolve('synthetic-room', f.occupancy()).status, 'confirmed');
  f.advance(PRESENCE_POLICY.motionFreshMs + 1);
  assert.equal(identity.resolve('synthetic-room', f.occupancy()).status, 'unknown');
});

test('unavailable and removed presence sources cannot confirm vacancy', t => {
  const f = fixture(t, 'presence'); f.poll(); f.advance(1000); f.change('off');
  f.advance(1000); f.change('unavailable');
  f.advance(60000);
  assert.equal(f.occupancy().value, 'unknown');
  f.change('on'); f.advance(1000);
  f.engine.ingestHaStates([{ ...f.entity(), state: 'unavailable',
    last_updated: new Date(f.now()).toISOString() }], f.now(),
  { kind: 'event', receivedAt: f.now(), removed: true });
  assert.equal(f.occupancy().value, 'unknown');
});

test('explicit legacy generic occupancy events preserve immediate negative semantics', t => {
  const f = fixture(t);
  f.engine.emit({ type: 'space.occupancy.observed', spaceId: 'synthetic-room',
    occurredAt: f.now(), receivedAt: f.now(), confidence: 0.8,
    source: { adapter: 'synthetic', sourceId: 'synthetic-level' }, payload: { active: false } });
  assert.equal(f.occupancy().value, 'vacant');
});

test('a stale absence gap restarts confirmation instead of fabricating continuous absence', t => {
  const f = fixture(t, 'presence'); f.poll(); f.advance(1000); f.change('off');
  f.advance(120000); f.poll();
  assert.equal(f.occupancy().phase, 'absence-pending');
  f.advance(PRESENCE_POLICY.absenceDelayMs);
  assert.equal(f.occupancy().value, 'vacant');
});

test('future and missing motion timestamps never become scheduled fresh presence', t => {
  const f = fixture(t);
  const future = { ...f.entity(), last_changed: new Date(f.now() + 60000).toISOString(),
    last_updated: new Date(f.now() + 60000).toISOString() };
  f.engine.ingestHaStates([future], f.now());
  assert.equal(f.occupancy().value, 'unknown');
  f.advance(61000);
  assert.equal(f.occupancy().value, 'unknown');
  const other = new HomeStateEngine({ persist: false });
  const missing = { ...f.entity() }; delete missing.last_changed; delete missing.last_updated;
  other.ingestHaStates([missing], f.now());
  assert.equal(other.snapshot().spaces['synthetic-room'].occupancy.value, 'unknown');
  f.advance(1000); other.ingestHaStates([missing], f.now());
  assert.equal(other.snapshot().spaces['synthetic-room'].occupancy.value, 'unknown');
});

test('a real OFF-to-ON event can supply a motion impulse when entity timestamps are absent', t => {
  const f = fixture(t), on = { ...f.entity() };
  delete on.last_changed; delete on.last_updated;
  f.engine.ingestHaStates([on], f.now(), { kind: 'event', receivedAt: f.now(),
    oldState: { ...on, state: 'off' } });
  assert.equal(f.occupancy().phase, 'motion-active');
  const first = f.occupancy().updatedAt;
  f.advance(PRESENCE_POLICY.motionFreshMs + 1);
  f.engine.ingestHaStates([on], f.now());
  assert.equal(f.occupancy().phase, 'motion-held');
  assert.equal(f.occupancy().updatedAt, first);
});
