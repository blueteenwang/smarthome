const test = require('node:test');
const assert = require('node:assert/strict');
const { IdentityContext, reliableIdentityOccupancy } = require('../lib/identity-context');
const { createMemberIdentity } = require('../lib/services/member-identity');

function fixture() {
  let clock = 100000;
  const occupancy = { value: 'occupied', since: 90000, updatedAt: clock, confidence: 0.95 };
  const identity = new IdentityContext({ now: () => clock });
  const observe = (patch = {}) => identity.observe({ spaceId: 'synthetic-room', source: 'face',
    memberIds: ['synthetic-member'], at: clock, verified: true,
    occupancySince: occupancy.since, ...patch });
  return { identity, occupancy, observe, now: () => clock,
    advance(ms) { clock += ms; occupancy.updatedAt = clock; } };
}

test('identity revision reflects semantics and correction, not polling or same-person freshness', () => {
  const f = fixture();
  f.observe();
  const first = f.identity.resolve('synthetic-room', f.occupancy);
  assert.equal(first.identityKind, 'member');
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).revision, first.revision);
  f.advance(100);
  f.observe();
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).revision, first.revision);
  f.identity.clearSpatialIdentity('synthetic-room', 'synthetic-member', f.occupancy.since);
  const withdrawn = f.identity.resolve('synthetic-room', f.occupancy);
  assert.notEqual(withdrawn.revision, first.revision);
  f.observe();
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).memberId, null);
  f.identity.confirmMember('synthetic-room', 'synthetic-member', f.occupancy.since);
  f.observe({ source: 'manual' });
  const confirmed = f.identity.resolve('synthetic-room', f.occupancy);
  assert.equal(confirmed.memberId, 'synthetic-member');
  assert.notEqual(confirmed.revision, withdrawn.revision);
});

test('self withdrawal preserves other people, genuine unknown companions and other rooms', () => {
  const f = fixture();
  f.observe({ source: 'manual' });
  f.observe({ memberIds: ['synthetic-member', 'synthetic-other'], ambiguous: true });
  f.observe({ spaceId: 'synthetic-other-room', source: 'manual' });
  f.identity.clearSpatialIdentity('synthetic-room', 'synthetic-member', f.occupancy.since);
  const remaining = f.identity.spaces.get('synthetic-room');
  assert.ok(remaining.some(e => e.memberIds.includes('synthetic-other')));
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).status, 'ambiguous');
  f.identity.confirmMember('synthetic-room', 'synthetic-member', f.occupancy.since);
  f.observe({ source: 'manual' });
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).status, 'ambiguous');
  assert.equal(f.identity.resolve('synthetic-other-room', f.occupancy).memberId, 'synthetic-member');
});

test('new occupancy resets correction while older episode observations cannot replace it', () => {
  const f = fixture();
  f.observe();
  f.identity.clearSpatialIdentity('synthetic-room', 'synthetic-member', f.occupancy.since);
  f.advance(1000);
  f.occupancy.since = f.now();
  f.observe();
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).memberId, 'synthetic-member');
  assert.equal(f.observe({ occupancySince: 90000, at: f.now() - 500 }), false);
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).memberId, 'synthetic-member');
});

test('invalid TTL and weak or nonfinite occupancy cannot establish usable identity', () => {
  const f = fixture();
  for (const ttlMs of [NaN, Infinity, -1, 0]) assert.equal(f.observe({ ttlMs }), false);
  f.observe();
  for (const patch of [{ confidence: 0.2 }, { confidence: NaN }, { expiresAt: NaN },
    { expiresAt: f.now() }, { since: f.now() + 1 }, { updatedAt: f.now() + 1 }]) {
    assert.equal(reliableIdentityOccupancy({ ...f.occupancy, ...patch }, f.now()), false);
  }
});

function serviceFixture() {
  const f = fixture();
  const user = { id: 'synthetic-account', memberId: 'synthetic-member', role: 'admin' };
  let complete;
  const service = createMemberIdentity({ dataDir: '/synthetic-unused', getUsers: () => [user],
    snapshot: () => ({ spaces: { 'synthetic-room': { id: 'synthetic-room', occupancy: f.occupancy } } }),
    getFrame: () => null, profiles: () => ({ [user.memberId]: { face: { enabled: true } } }),
    saveProfiles() { throw Error('must not persist a spatial correction'); }, storageHealthy: () => true,
    now: f.now, biometrics: { count: () => 1, status: () => ({}),
      recognize: () => new Promise(resolve => { complete = resolve; }) } });
  service.start();
  return { ...f, service, user, finish: value => complete(value) };
}

test('manual confirmation fences pending recognition; ordinary context reads do not', async () => {
  const f = serviceFixture();
  const pending = f.service.recognize('face', Buffer.from('synthetic'), 'synthetic-room');
  f.service.confirm(f.user, 'synthetic-room');
  f.finish({ memberIds: [], verified: false });
  await pending;
  assert.equal(f.service.identity.resolve('synthetic-room', f.occupancy).memberId, f.user.memberId);
  const fresh = serviceFixture();
  const first = fresh.service.recognize('face', Buffer.from('synthetic'), 'synthetic-room');
  fresh.service.context(fresh.user);
  fresh.finish({ memberIds: [fresh.user.memberId], verified: true });
  await first;
  assert.equal(fresh.service.identity.resolve('synthetic-room', fresh.occupancy).memberId, fresh.user.memberId);
});

test('biometric result cannot change its destination or promote voice to manual evidence', async () => {
  const f = serviceFixture();
  const pending = f.service.recognize('voice', Buffer.from('synthetic'), 'synthetic-room');
  f.finish({ spaceId: 'synthetic-other-room', source: 'manual', memberIds: [f.user.memberId], verified: true });
  await pending;
  assert.equal(f.service.identity.spaces.has('synthetic-other-room'), false);
  assert.notEqual(f.service.identity.resolve('synthetic-room', f.occupancy).status, 'confirmed');
  assert.throws(() => f.service.clearSpatialIdentity({ ...f.user, role: 'guest' }, 'synthetic-room'));
  assert.throws(() => f.service.clearSpatialIdentity(f.user, 'synthetic-missing-room'));
});

test('separate manual claims remain ambiguous until each member withdraws or expires', () => {
  const f = fixture();
  f.observe({ source: 'manual', ttlMs: 600000 });
  f.advance(1000);
  f.observe({ source: 'manual', memberIds: ['synthetic-other'], ttlMs: 600000 });
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).status, 'ambiguous');
  f.identity.clearSpatialIdentity('synthetic-room', 'synthetic-member', f.occupancy.since);
  assert.equal(f.identity.resolve('synthetic-room', f.occupancy).memberId, 'synthetic-other');
});

test('self context exposes only caller confirmation, never other member identity or names', () => {
  const f = serviceFixture();
  f.service.confirm(f.user, 'synthetic-room');
  const own = f.service.selfContext(f.user, 'synthetic-room');
  assert.equal(own.isCurrentUser, true);
  assert.deepEqual(Object.keys(own).sort(),
    ['status', 'isCurrentUser', 'expiresAt', 'reason', 'identityKind', 'revision'].sort());
  f.service.clearSpatialIdentity(f.user, 'synthetic-room');
  f.service.identity.observe({ spaceId: 'synthetic-room', source: 'manual',
    memberIds: ['synthetic-member'], at: f.now(), verified: true,
    occupancySince: f.occupancy.since });
  assert.throws(() => f.service.selfContext(f.user, 'synthetic-missing-room'));
});

test('same signal after expiry receives a new revision even without an intermediate read', () => {
  const f = fixture();
  f.observe({ ttlMs: 1000 });
  const first = f.identity.resolve('synthetic-room', f.occupancy).revision;
  f.advance(1100);
  f.observe({ ttlMs: 1000 });
  assert.notEqual(f.identity.resolve('synthetic-room', f.occupancy).revision, first);
});
