const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {createMemberIdentity} = require('../lib/services/member-identity');
const {createHouseholdCare} = require('../lib/services/household-care');
const {createVision} = require('../lib/services/vision');
const deferred = () => {let resolve; const promise = new Promise(r => resolve = r); return {promise, resolve};};
const user = {id: 'synthetic-member', memberId: 'synthetic-member', role: 'admin'};
const at = new Date(2026, 0, 1, 20).getTime();
const occupancy = {value: 'occupied', since: at - 20000, updatedAt: at};

test('spatial invalidation clears temporary identity and fences pending face/voice without touching registration', async t => {
  for (const kind of ['face', 'voice']) await t.test(kind, async () => {
    const gate = deferred(), entered = deferred(), scopes = [];
    let delayed = true, writes = 0, clears = 0;
    const profiles = {[user.memberId]: {face: {enabled: true}, voice: {enabled: true}}};
    const before = structuredClone(profiles);
    const service = createMemberIdentity({dataDir: '/unused-synthetic-directory', now: () => at,
      getUsers: () => [user], snapshot: () => ({spaces: {room: {id: 'room', occupancy}}}), getFrame: () => null,
      profiles: () => profiles, saveProfiles: () => writes++, storageHealthy: () => true,
      biometrics: {status: () => ({face: true, voice: true}), count: () => 1, clear: () => clears++,
        recognize: async (...args) => {scopes.push(args[3]); entered.resolve(); if (delayed) await gate.promise; return {memberIds: [user.memberId], verified: true};}},
    });
    service.start(); service.confirm(user, 'room');
    assert.equal(service.identity.resolve('room', occupancy).status, 'confirmed');
    const pending = service.recognize(kind, Buffer.from('synthetic'), 'room', at); await entered.promise;
    service.invalidateSpatialContext();
    assert.equal(service.identity.resolve('room', occupancy).status, 'unknown');
    gate.resolve(); await pending;
    assert.equal(service.identity.resolve('room', occupancy).status, 'unknown');
    delayed = false; await service.recognize(kind, Buffer.from('new-synthetic'), 'room', at);
    assert.equal(service.identity.resolve('room', occupancy).status, kind === 'face' ? 'confirmed' : 'tentative');
    assert.notEqual(scopes[0], scopes[1], 'old biometric consecutive-match cache must not be reused');
    assert.deepEqual(profiles, before); assert.equal(writes, 0); assert.equal(clears, 0); service.stop();
  });
});

test('care invalidation fences an already waiting preference read even if identity is reconfirmed', async t => {
  for (const {mode, prepaused} of [{mode: 'observe', prepaused: false}, {mode: 'execute', prepaused: false}, {mode: 'execute', prepaused: true}]) await t.test(mode + (prepaused ? ' previously paused' : ''), async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-care-'));
    const gate = deferred(), entered = deferred(); let delayed = true, commands = 0;
    const memory = {id: 'synthetic-memory', kind: 'preference', status: 'active', predicate: 'preference.approved', scopeId: user.memberId, value: 40, metadata: {context: {spaceId: 'room', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening'}}};
    const before = structuredClone(memory);
    const value = value => ({value, updatedAt: at, since: at - 20000});
    const snapshot = () => ({revision: 1, spaces: {room: {id: 'room', occupancy, environment: {illuminance: value(20)}}}, devices: {'light.synthetic': {entityId: 'light.synthetic', domain: 'light', spaceId: 'room', name: '示例灯', available: true, state: value('off'), attributes: {supported_color_modes: ['brightness']}}}});
    const care = createHouseholdCare({dataDir: dir, now: () => at, getUsers: () => [user], snapshot,
      runtime: {active: true, durable: false, fence: () => () => true, every() {}, cancel() {}, onPause: () => () => {}},
      resolveSpace: d => d.spaceId, readMemories: async () => {entered.resolve(); if (delayed) await gate.promise; return [memory];},
      executeServiceSafe: async () => {commands++; return [{ok: true, verified: true}];}, getEntity: async id => ({entity_id: id, state: commands ? 'on' : 'off', attributes: {supported_color_modes: ['brightness'], brightness: 102}}),
      biometrics: {status: () => ({face: false, voice: false}), count: () => 0, recognize: async () => null},
    });
    t.after(() => {care.stop(); fs.rmSync(dir, {recursive: true, force: true});});
    care.start(); care.configure(user, {spaceId: 'room', entityId: 'light.synthetic', mode, minBrightness: 1, maxBrightness: 100, authorize: mode === 'execute'});
    if (prepaused) {care.stop(); care.start();}
    care.confirm(user, 'room');
    assert.equal(care.list(user).plans[0].paused, prepaused);
    const pending = care.tick(); await entered.promise;
    care.invalidateSpatialContext(); care.confirm(user, 'room'); gate.resolve(); await pending;
    assert.equal(care.list(user).sessions.length, 0, 'no session may be created using an old preference read');
    assert.match(care.list(user).plans[0].state.reason, /空间归属已变化/);
    assert.equal(commands, 0); assert.deepEqual(memory, before);
    delayed = false; await care.tick();
    assert.equal(care.list(user).plans[0].mode, mode, 'invalidation must not rewrite authorization into auto');
    if (mode === 'observe') assert.equal(care.list(user).sessions.length, 1, 'fresh evaluation must remain available');
    else {
      const plan = care.list(user).plans[0];
      assert.equal(plan.paused, prepaused, 'invalidation must preserve existing pause without adding one to an unaffected grant');
      assert.equal(plan.runtimeMode.canExecute, !prepaused);
      if (!prepaused) assert.equal(care.list(user).sessions.length, 1, 'an unaffected grant can evaluate fresh evidence without another authorization');
    }
  });
});

async function visionFixture(t, {quality = async () => ({usable: true}), respond} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-vision-')), file = path.join(dir, 'synthetic.jpg');
  fs.writeFileSync(file, Buffer.from([255, 216, 255, 217])); fs.utimesSync(file, at / 1000, at / 1000);
  let ingested = 0, matched = 0, requests = 0; const events = [];
  const send = res => {res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify({choices: [{message: {content: JSON.stringify({scene: 'synthetic scene', occupied: true, status: [], suggestions: [], image_quality: {usable: true}})}}]}));};
  const server = http.createServer((req, res) => {req.resume(); req.on('end', () => {requests++; respond ? respond(res, requests, send) : send(res);});});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const vision = createVision({SNAPSHOT_PATH: file, now: () => at, checkFrameQuality: quality,
    config: {ai: {baseUrl: `http://127.0.0.1:${server.address().port}/synthetic`, model: 'synthetic-model', apiKey: 'synthetic-only'}},
    HomeState: {ingestVision() {ingested++;}}, AutomationEngine: {promptFragment: () => '', updateMatches() {matched++;}}, TokenUsage: {recordFromResponse() {}}, spawn() {throw Error('unused');}});
  vision.visionSseClients.add({write: event => events.push(event)});
  t.after(async () => {vision.stop(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, {recursive: true, force: true});});
  return {vision, events, requests: () => requests, ingested: () => ingested, matched: () => matched};
}

test('vision quality work started before invalidation cannot send or publish after stop/start', async t => {
  const gate = deferred(), entered = deferred(); let delayed = true;
  const f = await visionFixture(t, {quality: async () => {entered.resolve(); if (delayed) await gate.promise; return {usable: true};}});
  const old = f.vision.analyzeSnapshot(); await entered.promise;
  f.vision.invalidateSpatialContext(); f.vision.stop(); f.vision.start(); gate.resolve();
  assert.equal((await old).discarded, true); assert.equal(f.requests(), 0); assert.equal(f.ingested(), 0);
  delayed = false; await f.vision.analyzeSnapshot(); assert.equal(f.ingested(), 1); assert.equal(f.matched(), 1);
});

test('vision already sent model analysis is invalidated without stopping future analysis', async t => {
  const entered = deferred(); let oldResponse, sendResult;
  const f = await visionFixture(t, {respond: (res, count, send) => {if (count === 1) {oldResponse = res; sendResult = send; entered.resolve();} else send(res);}});
  const old = f.vision.analyzeSnapshot(); await entered.promise;
  f.vision.invalidateSpatialContext(); const result = await old;
  sendResult(oldResponse);
  assert.equal(result.discarded, true); assert.equal(f.ingested(), 0); assert.equal(f.matched(), 0);
  assert.equal(f.events.some(event => event.includes('"type":"complete"')), false);
  assert.equal(f.vision.lastAnalysis.suggestions.length, 0);
  await f.vision.analyzeSnapshot(); assert.equal(f.ingested(), 1); assert.equal(f.matched(), 1);
  assert.equal(f.vision.lastAnalysis.status.state, 'ready');
});
