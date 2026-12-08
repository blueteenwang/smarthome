const test = require('node:test');
const assert = require('node:assert/strict');
const { IdentityContext } = require('../lib/identity-context');
const { createMemberIdentity } = require('../lib/services/member-identity');
const { createHouseholdAgentContext } = require('../lib/services/household-agent-context');
const { createLocalBiometrics } = require('../lib/services/local-biometrics');
const { semanticEvidenceId } = require('../lib/household-observation-plan');
const { createCareRoutes } = require('../lib/routes/care');
const { Readable } = require('node:stream');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

function identityFixture() {
  let clock = 100000;
  const occupancy = { value: 'occupied', since: 90000, updatedAt: clock };
  const core = new IdentityContext({ now: () => clock });
  const observe = (changes = {}) => core.observe({ spaceId: 'synthetic-room', source: 'face',
    memberIds: ['synthetic-member'], verified: true, at: clock, occupancySince: occupancy.since, ...changes });
  return { core, occupancy, observe, advance(ms) { clock += ms; occupancy.updatedAt = clock; }, now: () => clock };
}

test('a newer unknown face cannot leave an older manual identity eligible for personal preferences', () => {
  const f = identityFixture();
  f.observe({ source: 'manual', ttlMs: 600000 });
  f.advance(100);
  f.observe({ memberIds: [], verified: false });
  const result = f.core.resolve('synthetic-room', f.occupancy);
  assert.equal(result.memberId, null);
  assert.notEqual(result.status, 'confirmed');
});

test('an older single-person match cannot replace a newer multi-person conflict', () => {
  const f = identityFixture();
  f.observe({ memberIds: [], verified: false, ambiguous: true });
  f.observe({ at: f.now() - 1 });
  const result = f.core.resolve('synthetic-room', f.occupancy);
  assert.equal(result.memberId, null);
  assert.equal(result.status, 'ambiguous');
});

test('voice evidence cannot become confirmed identity by setting the verified flag', () => {
  const f = identityFixture();
  f.observe({ source: 'voice', verified: true });
  const result = f.core.resolve('synthetic-room', f.occupancy);
  assert.equal(result.memberId, null);
  assert.notEqual(result.status, 'confirmed');
});

test('expiry and a new occupancy episode never inherit a previously confirmed member', () => {
  const f = identityFixture();
  f.observe({ ttlMs: 1000 });
  f.advance(1001);
  assert.equal(f.core.resolve('synthetic-room', f.occupancy).memberId, null);
  f.observe();
  f.occupancy.since = f.now();
  assert.equal(f.core.resolve('synthetic-room', f.occupancy).memberId, null);
});

function agentFixture(status = 'confirmed') {
  let clock = 100000, reads = 0, resolveMemory;
  const user = { id: 'synthetic-admin', memberId: 'synthetic-member', role: 'admin' };
  const row = { spaceId: 'synthetic-space', status, memberId: user.memberId,
    sources: ['manual'], expiresAt: clock + 15000 };
  const context = { generatedAt: clock, connection: { state: 'online' }, rooms: [{
    id: 'synthetic-room', spaceId: 'synthetic-space', devices: [], recentChanges: [],
    occupancy: { value: 'occupied', freshness: 'fresh', observedAt: clock, kind: 'fact', confidence: 1 },
  }] };
  const layout = { rooms: [{ id: 'synthetic-room', spaceId: 'synthetic-space', points: [
    {x: 0, z: 0}, {x: 4, z: 0}, {x: 4, z: 3}, {x: 0, z: 3},
  ] }] };
  const memory = { kind: 'preference', status: 'active', predicate: 'preference.approved', scopeId: user.memberId,
    value: 42, updatedAt: clock - 1, metadata: { context: { spaceId: row.spaceId,
      scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' } } };
  const service = createHouseholdAgentContext({ now: () => clock, timeoutMs: 100,
    readIdentity: () => ({ spaces: [structuredClone(row)] }),
    readPreferences: () => { reads++; return new Promise(r => { resolveMemory = r; }); },
    readSystem: () => ({ perceptionEnabled: false }),
  });
  return { row, user, memory, read: () => service.inspect({context, layout, roomId: 'synthetic-room', user}),
    reads: () => reads, finish: () => resolveMemory([memory]), advance: ms => { clock += ms; } };
}

test('unknown, anonymous, ambiguous, tentative and expired identities do not read private preferences', async () => {
  for (const status of ['unknown', 'anonymous', 'ambiguous', 'tentative', 'expired']) {
    const f = agentFixture(status);
    const packet = await f.read();
    assert.equal(f.reads(), 0, status);
    assert.equal(packet.memory.items.length, 0, status);
    assert.equal(packet.identity.isCurrentUser, false, status);
  }
});

test('identity correction during preference read discards the already-read private preference', async () => {
  const f = agentFixture();
  const pending = f.read();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.reads(), 1);
  f.row.status = 'ambiguous'; f.row.memberId = null;
  f.finish();
  const packet = await pending;
  assert.equal(packet.memory.items.length, 0);
  assert.equal(packet.identity.isCurrentUser, false);
  assert.ok(packet.readiness.gaps.some(g => g.code === 'identity_changed'));
});

test('identity expiry during preference read discards personal preference instead of extending its lifetime', async () => {
  const f = agentFixture();
  const pending = f.read();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.reads(), 1);
  f.advance(15001); f.finish();
  const packet = await pending;
  assert.equal(packet.memory.items.length, 0);
  assert.equal(packet.identity.isCurrentUser, false);
});

test('clear then reconfirm of the same member during a read invalidates the original personal context', async () => {
  const f = agentFixture(); f.row.revision = 1;
  const pending = f.read();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.reads(), 1);
  f.row.revision = 3; f.finish();
  const packet = await pending;
  assert.equal(packet.memory.items.length, 0);
  assert.ok(packet.readiness.gaps.some(g => g.code === 'identity_changed'));
});

test('a confirmed different member cannot read the requesting administrators preference', async () => {
  const f = agentFixture(); f.row.memberId = 'synthetic-other-member';
  const packet = await f.read();
  assert.equal(f.reads(), 0);
  assert.equal(packet.identity.status, 'confirmed-other');
  assert.equal(packet.memory.items.length, 0);
});

test('identity correction during the final system read cannot return the previous personal preference', async () => {
  let finishSystem;
  const f = agentFixture();
  const context = { generatedAt: 100000, connection: { state: 'online' }, rooms: [{
    id: 'synthetic-room', spaceId: 'synthetic-space', devices: [], recentChanges: [],
    occupancy: { value: 'occupied', freshness: 'fresh', observedAt: 100000, confidence: 1 },
  }] };
  const layout = { rooms: [{ id: 'synthetic-room', spaceId: 'synthetic-space', points: [
    {x: 0, z: 0}, {x: 4, z: 0}, {x: 4, z: 3}, {x: 0, z: 3},
  ] }] };
  const service = createHouseholdAgentContext({ now: () => 100000,
    readIdentity: () => ({ spaces: [structuredClone(f.row)] }), readPreferences: () => [f.memory],
    readSystem: () => new Promise(resolve => { finishSystem = resolve; }), timeoutMs: 100 });
  const pending = service.inspect({ context, layout, roomId: 'synthetic-room', user: f.user });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof finishSystem, 'function');
  f.row.status = 'unknown'; f.row.memberId = null;
  finishSystem({ perceptionEnabled: false });
  const packet = await pending;
  assert.equal(packet.identity.isCurrentUser, false);
  assert.equal(packet.memory.items.length, 0);
});

test('manual confirmation rejects occupancy whose explicit expiry has elapsed', () => {
  const f = identityFixture();
  f.occupancy.expiresAt = f.now() - 1;
  const user = { id: 'synthetic-member', memberId: 'synthetic-member', role: 'admin' };
  const service = createMemberIdentity({ dataDir: '/synthetic-unread-directory', getUsers: () => [user],
    snapshot: () => ({ spaces: { 'synthetic-room': { id: 'synthetic-room', occupancy: f.occupancy } } }),
    getFrame: () => null, profiles: () => ({}), saveProfiles() { throw Error('unexpected write'); },
    storageHealthy: () => true, now: f.now, biometrics: { count: () => 0, status: () => ({}) } });
  assert.throws(() => service.confirm(user, 'synthetic-room'));
});

test('multi-person or no-face observations break the continuous single-face confirmation sequence', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-h3-biometrics-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  let clock = 100000, count = 1;
  const vector = Array.from({length: 128}, (_, i) => i === 0 ? 1 : 0);
  const bio = createLocalBiometrics({ dataDir: dir, now: () => clock,
    extract: async kind => ({kind, count, vector, engine: 'synthetic', duration: 5}) });
  const bytes = Buffer.alloc(2000);
  await bio.enroll('synthetic-member', 'face', bytes);
  for (const interruptedCount of [2, 0]) {
    const scope = 'synthetic-room-' + interruptedCount;
    count = 1;
    assert.equal((await bio.recognize('face', bytes, ['synthetic-member'], scope)).verified, false);
    clock += 2000;
    count = interruptedCount;
    await bio.recognize('face', bytes, ['synthetic-member'], scope);
    clock += 2000;
    count = 1;
    const resumed = await bio.recognize('face', bytes, ['synthetic-member'], scope);
    assert.equal(resumed.verified, false, 'must require a new continuous match after count=' + interruptedCount);
  }
});

test('withdrawing own room identity fences late matching and prevents same-episode automatic rebinding', async () => {
  const user = { id: 'synthetic-admin', memberId: 'synthetic-member', role: 'admin' };
  let clock = 100000, finish;
  const occupancy = {value: 'occupied', since: 90000, updatedAt: clock};
  const service = createMemberIdentity({ dataDir: '/synthetic-unread-directory', getUsers: () => [user],
    snapshot: () => ({spaces: {'synthetic-room': {id: 'synthetic-room', occupancy: {...occupancy}}}}),
    getFrame: () => null, profiles: () => ({[user.memberId]: {face: {enabled: true}}}),
    saveProfiles() { throw Error('withdrawal must not alter consent or memory'); }, storageHealthy: () => true,
    now: () => clock, biometrics: { count: () => 1, status: () => ({}),
      recognize: () => new Promise(resolve => { finish = resolve; }) } });
  service.start();
  const confirmed = service.confirm(user, 'synthetic-room');
  assert.equal(confirmed.memberId, user.memberId);
  const pending = service.recognize('face', Buffer.from('synthetic'), 'synthetic-room', clock);
  assert.equal(typeof finish, 'function');
  service.clearSpatialIdentity(user, 'synthetic-room');
  finish({memberIds: [user.memberId], verified: true}); await pending;
  const cleared = service.identity.resolve('synthetic-room', occupancy);
  assert.equal(cleared.memberId, null);
  assert.notEqual(cleared.revision, confirmed.revision);
  clock += 100; occupancy.updatedAt = clock;
  const next = service.recognize('face', Buffer.from('synthetic next'), 'synthetic-room', clock);
  finish({memberIds: [user.memberId], verified: true}); await next;
  assert.equal(service.identity.resolve('synthetic-room', occupancy).memberId, null);
  const reconfirmed = service.confirm(user, 'synthetic-room');
  assert.equal(reconfirmed.memberId, user.memberId);
  assert.notEqual(reconfirmed.revision, confirmed.revision);
  service.stop();
});

test('withdrawing one member preserves a different persons evidence and ordinary reads keep its revision', () => {
  const f = identityFixture();
  f.observe({memberIds: ['synthetic-other-member']});
  f.observe({source: 'manual', memberIds: ['synthetic-member']});
  assert.equal(f.core.resolve('synthetic-room', f.occupancy).status, 'ambiguous');
  f.core.clearSpatialIdentity('synthetic-room', 'synthetic-member', f.occupancy.since);
  const other = f.core.resolve('synthetic-room', f.occupancy);
  assert.equal(other.memberId, 'synthetic-other-member');
  assert.equal(other.revision, f.core.resolve('synthetic-room', f.occupancy).revision);
});

test('a second members manual confirmation cannot silently replace a still-valid confirmed occupant', () => {
  const f = identityFixture();
  f.observe({source: 'manual', ttlMs: 600000});
  f.advance(1000);
  f.observe({source: 'manual', memberIds: ['synthetic-other-member'], ttlMs: 600000});
  const result = f.core.resolve('synthetic-room', f.occupancy);
  assert.equal(result.memberId, null);
  assert.equal(result.status, 'ambiguous');
});

test('same-person fresh evidence preserves semantic revision while an explicit correction invalidates it', () => {
  const f = identityFixture(); f.observe();
  const first = f.core.resolve('synthetic-room', f.occupancy);
  f.advance(2000); f.observe();
  const refreshed = f.core.resolve('synthetic-room', f.occupancy);
  assert.equal(refreshed.revision, first.revision);
  assert.ok(refreshed.expiresAt > first.expiresAt);
  f.core.clearSpatialIdentity('synthetic-room', 'synthetic-member', f.occupancy.since);
  assert.notEqual(f.core.resolve('synthetic-room', f.occupancy).revision, first.revision);
});

test('H1 and H2 semantic evidence binds identity correction revision rather than member name alone', () => {
  const packet = {schemaVersion: 1, mode: 'observe', executable: false, generatedAt: 100000, expiresAt: 115000,
    scope: {roomId: 'synthetic-room', spaceId: 'synthetic-space'}, system: {}, facts: {devices: [], occupancy: {}},
    memory: {items: []}, identity: {status: 'confirmed-self', isCurrentUser: true,
      canonicalSpaceId: 'synthetic-space', revision: 1} };
  const first = semanticEvidenceId({packet, catalog: [], now: 100000});
  packet.identity.revision = 3;
  const corrected = semanticEvidenceId({packet, catalog: [], now: 100000});
  assert.notEqual(corrected, first);
});

test('identity correction HTTP accepts only a room and always uses the authenticated member', async () => {
  const calls = [], user = {id: 'synthetic-account', memberId: 'synthetic-member', role: 'member'};
  const route = createCareRoutes({Care: {selfContext: () => ({status: 'unknown', isCurrentUser: false}), clearSpatialIdentity: (actor, spaceId) => {
    calls.push({actor, spaceId}); return {status: 'unknown'};
  }}})[0];
  async function request(input, query = {}, actor = user) {
    const req = Readable.from([Buffer.from(JSON.stringify(input))]); req.account = actor; req.method = 'POST';
    let status, body;
    await route.handle(req, {writeHead(code) {status = code;}, end(value) {body = JSON.parse(value);}},
      {pathname: '/api/care/identity/clear', query});
    return {status, body};
  }
  assert.equal((await request({spaceId: 'synthetic-room'})).status, 200);
  assert.equal(calls.length, 1); assert.equal(calls[0].actor.memberId, user.memberId);
  for (const input of [null, [], {spaceId: 'synthetic-room', memberId: 'synthetic-other'},
    {spaceId: 'synthetic-room', action: 'execute'}, {spaceId: ''}])
    assert.equal((await request(input)).status, 400);
  assert.equal((await request({spaceId: 'synthetic-room'}, {memberId: 'synthetic-other'})).status, 400);
  assert.equal((await request({spaceId: 'synthetic-room'}, {}, {...user, role: 'guest'})).status, 403);
  assert.equal(calls.length, 1);
});

test('self identity view cannot reveal another members ID or display name', () => {
  const f = identityFixture();
  const user = {id: 'synthetic-account', memberId: 'synthetic-member', role: 'member'};
  const other = {id: 'synthetic-other-account', memberId: 'synthetic-other-member', role: 'member', username: 'Synthetic Other'};
  const service = createMemberIdentity({dataDir: '/synthetic-unread-directory', getUsers: () => [user, other],
    snapshot: () => ({spaces: {'synthetic-room': {id: 'synthetic-room', occupancy: f.occupancy}}}),
    getFrame: () => null, profiles: () => ({[other.memberId]: {face: {enabled: true}}}),
    saveProfiles() {throw Error('unexpected write');}, storageHealthy: () => true,
    now: f.now, biometrics: {count: () => 1, status: () => ({})}});
  service.identity.observe({spaceId: 'synthetic-room', source: 'face', at: f.now(),
    occupancySince: f.occupancy.since, memberIds: [other.memberId], verified: true});
  const result = service.selfContext(user, 'synthetic-room');
  assert.equal(result.isCurrentUser, false);
  assert.equal(Object.hasOwn(result, 'memberId'), false);
  assert.equal(Object.hasOwn(result, 'memberName'), false);
  assert.equal(JSON.stringify(result).includes(other.memberId), false);
  assert.equal(JSON.stringify(result).includes(other.username), false);
});
