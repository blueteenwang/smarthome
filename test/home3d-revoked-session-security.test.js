const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const { randomUUID, createHash } = require('node:crypto');
const { Accounts } = require('../lib/accounts');
const { createAdminRecheck } = require('../lib/admin-recheck');
const { createHome3dRoutes } = require('../lib/routes/home3d');
const { SpaceRegistry } = require('../lib/spatial-intelligence');
const Layout = require('../home-layout-model');
const { createHomeLayoutStore } = require('../lib/services/home-layout-store');
const { createRoomPhotos } = require('../lib/services/room-photos');
const { createRoomExperience } = require('../lib/services/room-experience');
const { createRoomGeneration } = require('../lib/services/room-generation');
const { createRoomVideo } = require('../lib/services/room-video');
const { createHomePlanUnderstanding } = require('../lib/services/home-plan-understanding');
const { createTokenUsage } = require('../lib/services/token-usage');
const vm = require('node:vm');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
async function until(read) { for (let i = 0; i < 300; i++) { const result = read(); if (result) return result; await new Promise(done => setTimeout(done, 2)); } throw Error('Synthetic revoked-session deadline'); }
const {encodeReviewPng}=require('../lib/adapters/plan-review-png');
const png = () => encodeReviewPng({width:1,height:3,rgba:Buffer.alloc(12,255)});
function responseBody(kind) {
  const content = kind === 'generation' ? { items: [{ kind: 'chair', name: 'Synthetic chair', u: 0.3, v: 0.4 }], devices: [{ entityId: 'device-1', u: 0.4, v: 0.5 }] }
    : kind === 'plan' ? { rooms: [{ name: 'Synthetic room', polygon: [[100, 100], [900, 100], [900, 900], [100, 900]], kind: 'living', confidence: 0.8 }], notes: [] }
      : { views: [{ photoId: kind === 'video' ? 'live' : 'photo-1', quality: { usable: true }, anchors: [{ entityId: 'device-1', x: 0.4, y: 0.5, visible: true, confidence: 0.9 }] }] };
  return JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 5 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] });
}
async function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-home3d-revocation-')), services = []; let ledger;
  t.after(() => { services.forEach(service => service.stop()); ledger?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const accountFile = path.join(dir, 'accounts.json'), users = ['a', 'b'].map(id => ({ id: 'synthetic-admin-' + id, username: 'synthetic_' + id, role: 'admin', salt: 'synthetic-unused', hash: '0'.repeat(128) }));
  fs.writeFileSync(accountFile, JSON.stringify({ users })); const accounts = new Accounts(accountFile), token = 'a'.repeat(64), otherToken = 'b'.repeat(64);
  accounts.sessions.set(token, { userId: users[0].id, expires: Date.now() + 60000 }); accounts.sessions.set(otherToken, { userId: users[1].id, expires: Date.now() + 60000 });
  const headers = { cookie: 'homesense_session=' + token }, security = { localOnly: true, accessToken: '' }, authorizeAdmin = createAdminRecheck({ accounts, security });
  const store = createHomeLayoutStore({ dataDir: dir }); store.load(); store.save(Layout.schematic([{ id: 'synthetic-space', name: 'Synthetic room' }]), 0); const roomId = store.get().rooms[0].id;
  const registry = new SpaceRegistry({ rooms: [{ id: 'synthetic-space', name: 'Synthetic room' }], managedAreas: true, bindings: { 'light.synthetic': 'synthetic-space' } });
  const photos = createRoomPhotos({ dataDir: dir, store, normalize: options.normalize || (async bytes => bytes) }); if (options.seedPhoto !== false) await photos.upload(roomId, Buffer.from('synthetic-photo'));
  const config = { ai: { model: 'synthetic-model', baseUrl: 'https://model.example.invalid/chat', apiKey: 'synthetic-provider-key' }, llmPricing: { 'synthetic-model': { in: 0.01, out: 0.02 } } }, billing = [], requests = [];
  ledger = createTokenUsage({ config, filePath: path.join(dir, 'model-usage.sqlite') }); ledger.load();
  let clock = 10000, frame = { jpeg: Buffer.from('synthetic-frame'), at: clock, healthy: true }, pixels = Array.from({ length: 768 }, (_, i) => 30 + (i * 17) % 180);
  const cameras = () => [{ id: 'synthetic-camera', primary: true, enabled: true, source: 'rtsp', url: 'rtsp://synthetic.invalid/camera', spaceId: 'synthetic-space' }];
  const request = async (url, input) => { requests.push(input); return options.provider ? options.provider(input) : new Response(responseBody(options.kind || 'generation'), { status: 200 }); };
  const usage = { recordFromResponse(...args) { billing.push(args); ledger.recordFromResponse(...args); }, record(...args) { billing.push(args); ledger.record(...args); } };
  const experience = createRoomExperience({ dataDir: dir, store, photos, config, getCameras: cameras, request, TokenUsage: usage });
  const generation = createRoomGeneration({ dataDir: dir, store, photos, config, request, TokenUsage: usage });
  const video = createRoomVideo({ dataDir: dir, store, photos, config, getCameras: cameras, readFrame: () => frame, checkQuality: options.checkQuality || (async () => ({ usable: true })), signature: async () => pixels, request, TokenUsage: usage, now: () => clock });
  const plan = createHomePlanUnderstanding({ dataDir: dir, store, config, request, TokenUsage: usage }); services.push(experience, generation, video);
  let haReads = 0;
  const [route] = createHome3dRoutes({ store, SpatialRegistry: registry, HomeState: { snapshot: () => ({ spaces: {} }) }, RoomPhotos: photos, RoomExperience: experience, RoomGeneration: generation, RoomVideo: video, HomePlanUnderstanding: plan, authorizeAdmin,
    getHaRealtime: () => null, haRequest: async method => { assert.equal(method, 'GET'); haReads++; await options.haRead?.(haReads); return [{ entity_id: 'light.synthetic', state: 'off', attributes: { friendly_name: 'Synthetic light' } }]; } });
  let lastRequest;
  async function http(endpoint, input) {
    const req = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))]); req.method = input === undefined ? 'GET' : 'POST'; req.headers = headers; req.account = accounts.session(req); lastRequest = req;
    const res = new EventEmitter(); let status, body; res.writeHead = code => { status = code; }; res.end = bytes => { res.writableEnded = true; body = JSON.parse(bytes); };
    await route.handle(req, res, new URL(endpoint, 'http://synthetic.invalid')); return { status, body };
  }
  function revoke(mode) {
    if (mode === 'logout') accounts.sessions.delete(token);
    if (mode === 'disable') accounts.disable(users[0].id, true, users[1].id);
    if (mode === 'demote') accounts.users.find(user => user.id === users[0].id).role = 'member';
    if (mode === 'other-admin') { headers.cookie = 'homesense_session=' + otherToken; if (lastRequest) lastRequest.account = accounts.session(lastRequest); }
  }
  function record(kind) { const prefix = { generation: 'room-generation-', experience: 'room-view-', video: 'room-video-' }[kind]; const name = fs.readdirSync(path.join(dir, 'home3d-data')).find(file => file.startsWith(prefix)); return name && JSON.parse(fs.readFileSync(path.join(dir, 'home3d-data', name), 'utf8')); }
  async function begin(kind) {
    const suffix = kind === 'generation' ? '/generation' : kind === 'experience' ? '/experience' : '/experience/video';
    const prepared = await http('/api/home3d/rooms/' + roomId + suffix + (kind === 'video' ? '?prepare=1' : '')); assert.equal(prepared.status, 200);
    const input = { requestId: randomUUID(), revision: store.get().revision, consent: true, contextToken: prepared.body.contextToken };
    const started = await http('/api/home3d/rooms/' + roomId + suffix + (kind === 'experience' ? '/analyze' : kind === 'video' ? '/calibrate' : ''), input); assert.equal(started.status, 202); return started;
  }
  return { dir, accounts, security, headers, authorizeAdmin, store, photos, video, roomId, billing, requests, http, revoke, record, begin, usageSummary: () => ledger.summary(),
    nextFrame() { clock += 100; frame = { jpeg: Buffer.from('synthetic-new-frame'), at: clock, healthy: true }; pixels = pixels.map(value => 255 - value); } };
}

test('the production helper is inert until called and legacy loopback access still requires a real credential', async t => {
  const f = await fixture(t), principal = Object.freeze({ id: 'legacy-admin', role: 'admin' }), req = { headers: {} };
  assert.equal(f.authorizeAdmin(req, principal), false);
  f.security.accessToken = 'synthetic-legacy-token'; assert.equal(f.authorizeAdmin(req, principal), false);
  req.headers.authorization = 'Bearer synthetic-legacy-token'; assert.equal(f.authorizeAdmin(req, principal), true);
  f.security.accessToken = 'synthetic-rotated-token'; assert.equal(f.authorizeAdmin(req, principal), false);
  let calls = 0; createAdminRecheck({ accounts: { session() { calls++; throw Error('must not run during construction'); } }, security: f.security }); assert.equal(calls, 0);
});

test('importing the production recheck helper does not read storage or authenticate a request', () => {
  let io = 0, auth = 0;
  const fakeFs = new Proxy(fs, { get(object, key) { return typeof object[key] === 'function' ? () => { io++; throw Error('Unexpected import IO'); } : object[key]; } });
  const source = fs.readFileSync(path.resolve(__dirname, '../lib/admin-recheck.js'), 'utf8'), wrapped = vm.runInNewContext('(function(require,module,exports){' + source + '\n})');
  const module = { exports: {} };
  wrapped(name => name === './security-boundary' ? { authenticateRequest() { auth++; return true; } } : ['node:fs', 'fs'].includes(name) ? fakeFs : require(name), module, module.exports);
  assert.equal(typeof module.exports.createAdminRecheck, 'function'); assert.equal(io, 0); assert.equal(auth, 0);
});

test('another valid administrator cannot take over the original principal while photo normalization is pending', async t => {
  const gate = deferred(); let entered = false;
  const f = await fixture(t, { seedPhoto: false, normalize: async bytes => { entered = true; await gate.promise; return bytes; } });
  const saving = f.http('/api/home3d/rooms/' + f.roomId + '/photos', { synthetic: true }); await until(() => entered); f.revoke('other-admin'); gate.resolve();
  const response = await saving; assert.equal(response.status, 403); assert.deepEqual(f.photos.list(f.roomId), []);
  const photoDir = path.join(f.dir, 'home3d-data', 'room-photos'); assert.equal(fs.existsSync(photoDir) && fs.readdirSync(photoDir).some(name => name.endsWith('.jpg')), false);
});

for (const [kind, mode] of [['generation', 'logout'], ['experience', 'demote'], ['video', 'disable'], ['generation', 'other-admin']]) test(`accepted ${kind} work cannot publish new facts after ${mode} while its already sent response body is pending`, async t => {
  const gate = deferred(); let entered = false;
  const f = await fixture(t, { kind, provider: async () => ({ ok: true, status: 200, text: async () => { entered = true; return gate.promise; } }) });
  const before = f.store.get(); await f.begin(kind); await until(() => entered); f.revoke(mode); gate.resolve(responseBody(kind));
  const record = await until(() => { const current = f.record(kind), job = kind === 'generation' ? current : current?.job; return job?.status === 'failed' && current; });
  const job = kind === 'generation' ? record : record.job; assert.equal(job.errorStatus, 403); assert.deepEqual(f.store.get(), before); assert.equal(f.billing.length, 1);
  assert.equal(Object.hasOwn(record, kind === 'generation' ? 'proposal' : kind === 'experience' ? 'analysis' : 'calibration'), false);
  assert.equal(f.requests.length, 1); assert.equal((await f.http('/api/home3d/rooms/' + f.roomId + '/generation')).status, mode === 'other-admin' ? 200 : 403);
});

for (const prepare of [false, true]) test(`video GET prepare=${prepare} cannot persist viewpoint invalidation after revocation during frame quality`, async t => {
  const gate = deferred(); let delay = false, entered = false;
  const f = await fixture(t, { checkQuality: async () => { if (delay) { entered = true; await gate.promise; } return { usable: true }; } });
  const base = '/api/home3d/rooms/' + f.roomId + '/experience/video'; const initial = await f.http(base);
  assert.equal(initial.status, 200);
  const saved = await f.http(base + '/anchor', { entityId: 'light.synthetic', x: 0.3, y: 0.4, contextToken: initial.body.overlayToken, markerRevision: initial.body.markerRevision }); assert.equal(saved.status, 200);
  const recordFile = path.join(f.dir, 'home3d-data', fs.readdirSync(path.join(f.dir, 'home3d-data')).find(name => name.startsWith('room-video-'))), before = fs.readFileSync(recordFile);
  f.nextFrame(); delay = true; const reading = f.http(base + (prepare ? '?prepare=1' : '')); await until(() => entered); f.revoke('logout'); gate.resolve();
  const denied = await reading; assert.equal(denied.status, 403); assert.equal(denied.body.contextToken, undefined); assert.deepEqual(fs.readFileSync(recordFile), before); assert.equal(f.requests.length, 0);
});

test('floor-plan streaming revocation remains a 403 and cannot replace a preexisting proposal or retain a new source', async t => {
  const gate = deferred(); let entered = false, read = false;
  const f = await fixture(t, { kind: 'plan', provider: async () => ({ status: 200, ok: true, body: { [Symbol.asyncIterator]() { return { next: async () => { if (read) return { done: true }; read = true; entered = true; await gate.promise; return { done: false, value: Buffer.from(responseBody('plan')) }; } }; } } }) });
  const uploaded = f.store.upload(png()), layout = f.store.get(); layout.plan = { imageId: uploaded.id, x: 0, z: 0, width: 8, depth: 6, rotation: 0, opacity: 0.5 }; f.store.save(layout, layout.revision);
  const file = path.join(f.dir, 'home3d-data', 'semantic-proposal.json'); fs.writeFileSync(file, JSON.stringify({ version: 1, rooms: [], syntheticOldProposal: true })); const before = fs.readFileSync(file), current = f.store.get();
  const recognizing = f.http('/api/home3d/recognition', { consent: true, revision: current.revision, plan: current.plan }); await until(() => entered); f.revoke('disable'); gate.resolve();
  const denied = await recognizing; assert.equal(denied.status, 403); assert.deepEqual(fs.readFileSync(file), before); assert.equal(fs.existsSync(path.join(f.dir, 'home3d-data', 'semantic-source.json')), false); assert.deepEqual(f.store.get(), current);
  const bill = f.usageSummary(); assert.equal(bill.totalCalls, 1); assert.equal(bill.unpricedCalls, 1); assert.equal(bill.missingUsageCalls, 1); assert.equal(bill.recent[0].deployment, 'remote'); assert.equal(bill.recent[0].cost, null); assert.equal(bill.recent[0].prompt, null); assert.equal(bill.recent[0].completion, null);
});

test('revocation after dispatch but before response headers records one unknown remote charge without reading the body or saving a proposal', async t => {
  const gate = deferred(); let sent = false, bodyReads = 0;
  const f = await fixture(t, { provider: async () => { sent = true; return gate.promise; } }); await f.begin('generation'); await until(() => sent); f.revoke('logout');
  gate.resolve({ status: 200, ok: true, text: async () => { bodyReads++; return responseBody('generation'); } });
  await until(() => f.record('generation')?.status === 'failed');
  const record = f.record('generation'), bill = f.usageSummary();
  assert.equal(record.errorStatus, 403); assert.equal(record.proposal, undefined); assert.equal(bodyReads, 0); assert.equal(bill.totalCalls, 1); assert.equal(bill.recent[0].deployment, 'remote'); assert.equal(bill.recent[0].status, 'error'); assert.equal(bill.recent[0].cost, null); assert.equal(bill.recent[0].prompt, null); assert.equal(bill.recent[0].completion, null);
  assert.equal(bill.unpricedCalls, 1); assert.equal(bill.missingUsageCalls, 1);
  assert.equal(f.billing[0][2], null); assert.equal(f.billing[0][3].statusCode, 499, '499 is local cancellation accounting, not the provider response status');
});

test('revocation before dispatch makes no model request and no inference accounting row', async t => {
  const f = await fixture(t), base = '/api/home3d/rooms/' + f.roomId + '/generation', state = await f.http(base); f.revoke('logout');
  const denied = await f.http(base, { requestId: randomUUID(), revision: f.store.get().revision, consent: true, contextToken: state.body.contextToken });
  assert.equal(denied.status, 403); assert.equal(f.requests.length, 0); assert.equal(f.usageSummary().totalCalls, 0);
});

test('known usage is not charged twice when fresh catalog authorization is lost after parsing the response', async t => {
  const gate = deferred(); let waiting = false;
  const f = await fixture(t, { haRead: async count => { if (count === 2) { waiting = true; await gate.promise; } } });
  await f.begin('generation'); await until(() => waiting); assert.equal(f.usageSummary().totalCalls, 1); f.revoke('demote'); gate.resolve();
  await until(() => f.record('generation')?.status === 'failed');
  const record = f.record('generation'), bill = f.usageSummary(); assert.equal(record.errorStatus, 403); assert.equal(record.proposal, undefined);
  assert.equal(bill.totalCalls, 1); assert.equal(bill.recent[0].prompt, 10); assert.equal(bill.recent[0].completion, 5); assert.ok(bill.recent[0].cost > 0); assert.equal(f.billing.length, 1); assert.equal(bill.unpricedCalls, 0); assert.equal(bill.missingUsageCalls, 0);
});

for (const kind of ['generation', 'experience', 'video']) test(`an unchanged administrator still receives the normal ${kind} result through the production helper and route`, async t => {
  const f = await fixture(t, { kind }); await f.begin(kind);
  const record = await until(() => { const current = f.record(kind); return (kind === 'generation' ? current?.status === 'ready' : current?.job?.status === 'ready') && current; });
  assert.ok(kind === 'generation' ? record.proposal : kind === 'experience' ? record.analysis : record.calibration); assert.equal(f.billing.length, 1); assert.equal(f.requests.length, 1);
});
