const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { createHouseholdCare } = require("../lib/services/household-care");
const { MemoryStore } = require("../vendor/memory-core/lib/memory-store");
const { Preferences } = require("../vendor/memory-core/lib/preferences");
function fixture(t, canonical = false) {
  const options = typeof canonical === 'object' ? canonical : { canonical };
  const aggregate = options.aggregate === true;
  canonical = aggregate || options.canonical;
  const executable = options.executable === true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "observe-chain-"));
  let at = new Date(2026, 0, 1, 20).getTime(),
    calls = 0,
    dispatches = 0,
    memoryReads = 0,
    identified = "a",
    ambiguous = false,
    delay = null;
  const users = [
    { id: "a", memberId: "a", role: "admin", username: "demo_a" },
    { id: "b", memberId: "b", role: "member", username: "demo_b" },
  ];
  const store = new MemoryStore(path.join(dir, "memory.sqlite")),
    prefs = new Preferences(store);
  for (const [memberId, value] of [
    ["a", 40],
    ["b", 65],
  ]) {
    const c = prefs.propose({
      homeId: "home",
      memberId,
      spaceId: "room",
      scene: "evening-lighting",
      attribute: "brightness",
      timeWindow: "evening",
      value,
    });
    prefs.approve(c.id, memberId, "home");
  }
  const v = (value) => ({
    value,
    updatedAt: at,
    since: at - 20000,
    confidence: 1,
  });
  const state = {
    revision: 1,
    spaces: {
      room: {
        id: "room",
        name: "演示书房",
        occupancy: v("occupied"),
        environment: { illuminance: v(20) },
      },
    },
    devices: {
      "light.fixture": {
        entityId: "light.fixture",
        name: "演示灯",
        domain: "light",
        spaceId: "room",
        available: true,
        state: v("off"),
        attributes: { supported_color_modes: ["brightness"] },
      },
    },
  };
  let definitions, definitionService, runtime, canonicalDefinition;
  if(canonical){
    const configPath=path.join(dir,'config.json');fs.writeFileSync(configPath,JSON.stringify({automation:{rules:[],enabled:false}}));
    definitions=require('../lib/automation-definition-store').createAutomationDefinitionStore({dataDir:dir,configPath,now:()=>at});definitions.open();
  }
  if (aggregate) {
    definitionService = require('../lib/automation-definition-service').createAutomationDefinitionService({ store: definitions.aggregateStore(), now: () => at, validateScope() {}, validateAuthority(memberId) { return users.some(user => user.memberId === memberId && user.role === 'admin' && !user.disabled); } });
    runtime = require('../lib/lifecycle/automation-runtime').createAutomationRuntime({ now: () => at, journal: definitions.executionStore() });
    runtime.start();
    runtime.onPause(() => definitionService.invalidateLightingGrants('common-pause'));
  }
  const args = {
    definitionService, runtime,
    definitionStore: definitions,
    dataDir: dir,
    now: () => at,
    getUsers: () => users,
    snapshot: () => structuredClone(state),
    resolveSpace: (d) => d.spaceId,
    getEntity: async (id) => {
      calls++;
      if (!executable) throw Error("observation must not query executor");
      return { entity_id: id, state: state.devices[id].state.value, attributes: structuredClone(state.devices[id].attributes) };
    },
    executeServiceSafe: async (action, entity) => {
      calls++;
      if (!executable) throw Error("observation must never dispatch");
      assert.equal(action.domain, 'light'); assert.equal(action.service, 'turn_on');
      assert.ok(action.params.brightness_pct >= 1 && action.params.brightness_pct <= 100);
      dispatches++;
      const device = state.devices[entity.entity_id]; device.state.value = 'on';
      device.attributes.brightness = Math.round(action.params.brightness_pct * 255 / 100);
      return [{ ok: true, verified: true }];
    },
    readMemories: async (user) => {
      memoryReads++;
      if (delay) await delay;
      return store.recall({
        homeId: "home",
        namespace: "preferences",
        scopeId: user.memberId,
        limit: 200,
      });
    },
    proposePreference: async (user, input) => ({
      result: prefs[aggregate ? 'proposeOnce' : 'propose']({
        ...input,
        homeId: "home",
        memberId: user.memberId,
        timeWindow: "evening",
      }),
    }),
    biometrics: {
      status: () => ({ face: true, voice: true }),
      count: () => 1,
      enroll: async () => ({ sampleCount: 1 }),
      recognize: async (kind) => ({
        memberIds: ambiguous ? [] : [identified],
        ambiguous,
        verified: kind === "face",
      }),
    },
  };
  let care = createHouseholdCare(args);
  const unsubscribe = definitionService?.subscribe(() => care.refreshDefinitions());
  if (aggregate) canonicalDefinition = definitionService.create(users[0], { requestId: 'synthetic-care-create', draft: { name: 'Synthetic aggregate care', scope: { spaceIds: ['room'], memberIds: users.map(user => user.memberId) }, policy: { type: 'lighting', config: {} }, actions: [{ entityId: 'light.fixture', domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 1, max: 100 } } }], preferenceUse: { scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' }, constraints: { cooldownSec: 300, reserved: false } } });
  const plan = aggregate ? definitionService.project('lighting').items[0] : care.configure(users[0], {
    spaceId: "room",
    entityId: "light.fixture",
    mode: "observe",
    minBrightness: 1,
    maxBrightness: 100,
  });
  care.start();
  t.after(() => {
    care.stop();
    unsubscribe?.();
    runtime?.stop();
    definitions?.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    users,
    store,
    prefs,
    state,
    plan, definitionService, runtime,
    get definition() { return canonicalDefinition && definitionService.get(canonicalDefinition.id); },
    memoryReads: () => memoryReads,
    dispatches: () => dispatches,
    get care() {
      return care;
    },
    calls: () => calls,
    async enroll() {
      for (const user of users)
        await care.enroll(user, {
          kind: "face",
          consent: true,
          bytes: Buffer.alloc(1000),
        });
    },
    async face(id = "a", multi = false) {
      identified = id;
      ambiguous = multi;
      await care.recognize("face", Buffer.alloc(1000), "room", at);
    },
    advance(ms) {
      at += ms;
      state.revision++;
      state.spaces.room.occupancy.updatedAt = at;
      state.spaces.room.environment.illuminance.updatedAt = at;
      state.devices["light.fixture"].state.updatedAt = at;
    },
    enter() {
      state.spaces.room.occupancy.value = "occupied";
      state.spaces.room.occupancy.since = at - 20000;
    },
    async leave() {
      this.advance(80000);
      state.spaces.room.occupancy.value = "vacant";
      state.spaces.room.occupancy.since = at - 70000;
      await care.tick();
    },
    reopen() {
      care.stop();
      care = createHouseholdCare(args);
      care.start();
    },
    delay(p) {
      delay = p;
    },
  };
}

test("recognized member -> approved preference -> observed proposal -> feedback -> independent memory candidate -> approved next-session preference, with zero device calls", async (t) => {
  const f = fixture(t);
  await f.enroll();
  for (let i = 0; i < 3; i++) {
    f.enter();
    await f.face();
    await f.care.tick();
    let s = f.care.list(f.users[0]).sessions[0];
    assert.equal(s.observedProposal, true);
    assert.equal(s.brightness, 40);
    assert.equal(s.verified, false);
    assert.equal(s.claimedAt, undefined);
    for (let j = 0; j < 5; j++) {
      f.advance(1000);
      await f.care.tick();
    }
    assert.equal(f.care.list(f.users[0]).sessions.length, i + 1);
    await f.leave();
    s = f.care.list(f.users[0]).sessions[0];
    await f.care.feedback(f.users[0], {
      sessionId: s.id,
      verdict: "adjust",
      value: 55,
    });
    assert.equal(
      f.care.list(f.users[0]).sessions[0].feedback.basis,
      "observation",
    );
    if (i < 2)
      await assert.rejects(f.care.candidate(f.users[0], { spaceId: "room" }));
    f.advance(1000);
  }
  const proposal = await f.care.candidate(f.users[0], { spaceId: "room" });
  assert.equal(proposal.result.value, 55);
  assert.match(proposal.result.metadata.reason, /观察/);
  assert.equal(proposal.result.metadata.evidence.length, 3);
  const same = await f.care.candidate(f.users[0], { spaceId: "room" });
  assert.equal(same.result.id, proposal.result.id);
  const current = () =>
    f.prefs.resolve({
      homeId: "home",
      memberId: "a",
      spaceId: "room",
      scene: "evening-lighting",
      attribute: "brightness",
      timeWindow: "evening",
    }).memory;
  assert.equal(current().value, 40);
  f.prefs.approve(proposal.result.id, "a", "home");
  assert.equal(current().value, 55);
  f.advance(1000);
  f.enter();
  await f.face();
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions[0].brightness, 55);
  assert.equal(f.calls(), 0);
  f.reopen();
  await f.care.tick();
  assert.equal(f.care.context(f.users[0]).spaces[0].status, "unknown");
  await f.face();
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions.length, 4);
  assert.equal(f.calls(), 0);
});

test("unknown, voice-only, multiple people and stale identities produce no observed proposal, other member selects own memory", async (t) => {
  const f = fixture(t);
  await f.enroll();
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions.length, 0);
  await f.care.enroll(f.users[0], {
    kind: "voice",
    consent: true,
    bytes: Buffer.alloc(1000),
  });
  await f.care.recognize("voice", Buffer.alloc(1000), "room");
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions.length, 0);
  await f.face("a", true);
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions.length, 0);
  await f.face("b");
  await f.care.tick();
  assert.equal(f.care.context(f.users[0]).spaces[0].status, "ambiguous");
  await f.leave();
  f.advance(1000);
  f.enter();
  await f.face("b");
  await f.care.tick();
  assert.equal(f.care.list(f.users[1]).sessions[0].brightness, 65);
  assert.equal(f.care.list(f.users[0]).sessions.length, 0);
  f.advance(21000);
  await f.care.tick();
  assert.equal(f.care.context(f.users[0]).spaces[0].status, "unknown");
  assert.equal(f.calls(), 0);
});

test("identity changed during memory lookup cannot attach old member preference to new context", async (t) => {
  const f = fixture(t);
  await f.enroll();
  await f.face("a");
  let release;
  f.delay(new Promise((r) => (release = r)));
  const task = f.care.tick();
  await Promise.resolve();
  await f.face("b");
  release();
  await task;
  f.delay(null);
  assert.equal(f.care.list(f.users[0]).sessions.length, 0);
  assert.equal(f.calls(), 0);
});

test('observation feedback is not pooled with executed or future-dated sessions',async t=>{
 const f=fixture(t);await f.enroll();f.enter();await f.face();await f.care.tick();await f.leave();
 const first=f.care.list(f.users[0]).sessions[0];await f.care.feedback(f.users[0],{sessionId:first.id,verdict:'adjust',value:55});
 const file=path.join(f.dir,'household-care.json'),data=JSON.parse(fs.readFileSync(file));
 data.sessions.push({...data.sessions[0],id:'fixture-executed-1',occupancySince:first.occupancySince+1,mode:'execute',observedProposal:false,verified:true,claimedAt:first.startedAt},{...data.sessions[0],id:'fixture-executed-2',occupancySince:first.occupancySince+2,mode:'execute',observedProposal:false,verified:true,claimedAt:first.startedAt});
 fs.writeFileSync(file,JSON.stringify(data));f.reopen();await assert.rejects(f.care.candidate(f.users[0],{spaceId:'room'}));
 data.sessions=data.sessions.filter(s=>s.mode==='observe');for(let i=0;i<2;i++)data.sessions.push({...data.sessions[0],id:'fixture-future-'+i,occupancySince:first.occupancySince+10+i,endedAt:first.endedAt+99999999});
 fs.writeFileSync(file,JSON.stringify(data));f.reopen();await assert.rejects(f.care.candidate(f.users[0],{spaceId:'room'}));assert.equal(f.calls(),0);
});

test("canonical definitions: recognized member -> approved preference -> observed proposal -> feedback -> independent memory candidate -> approved next-session preference, with zero device calls", async (t) => {
  const f = fixture(t, true);
  await f.enroll();
  for (let i = 0; i < 3; i++) {
    f.enter();
    await f.face();
    await f.care.tick();
    let s = f.care.list(f.users[0]).sessions[0];
    assert.equal(s.observedProposal, true);
    assert.equal(s.brightness, 40);
    assert.equal(s.verified, false);
    assert.equal(s.claimedAt, undefined);
    for (let j = 0; j < 5; j++) {
      f.advance(1000);
      await f.care.tick();
    }
    assert.equal(f.care.list(f.users[0]).sessions.length, i + 1);
    await f.leave();
    s = f.care.list(f.users[0]).sessions[0];
    await f.care.feedback(f.users[0], {
      sessionId: s.id,
      verdict: "adjust",
      value: 55,
    });
    assert.equal(
      f.care.list(f.users[0]).sessions[0].feedback.basis,
      "observation",
    );
    if (i < 2)
      await assert.rejects(f.care.candidate(f.users[0], { spaceId: "room" }));
    f.advance(1000);
  }
  const proposal = await f.care.candidate(f.users[0], { spaceId: "room" });
  assert.equal(proposal.result.value, 55);
  assert.match(proposal.result.metadata.reason, /观察/);
  assert.equal(proposal.result.metadata.evidence.length, 3);
  const same = await f.care.candidate(f.users[0], { spaceId: "room" });
  assert.equal(same.result.id, proposal.result.id);
  const current = () =>
    f.prefs.resolve({
      homeId: "home",
      memberId: "a",
      spaceId: "room",
      scene: "evening-lighting",
      attribute: "brightness",
      timeWindow: "evening",
    }).memory;
  assert.equal(current().value, 40);
  f.prefs.approve(proposal.result.id, "a", "home");
  assert.equal(current().value, 55);
  f.advance(1000);
  f.enter();
  await f.face();
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions[0].brightness, 55);
  assert.equal(f.calls(), 0);
  f.reopen();
  await f.care.tick();
  assert.equal(f.care.context(f.users[0]).spaces[0].status, "unknown");
  await f.face();
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions.length, 4);
  assert.equal(f.calls(), 0);
});


test('aggregate definitions: identified member, canonical run and immutable feedback produce one trusted candidate and next-session preference', async t => {
 const f = fixture(t, { aggregate: true }); await f.enroll();
 const runIds = [], feedbackIds = [];
 for (let index = 0; index < 3; index++) {
  f.enter(); await f.face(); await f.care.tick();
  let session = f.care.list(f.users[0]).sessions[0];
  assert.equal(session.automationId, f.definition.id);
  assert.equal(session.brightness, 40); assert.equal(session.observedProposal, true);
  const run = f.runtime.records().get(session.runId);
  assert.equal(run.definitionId, session.automationId);
  assert.equal(run.context.definitionRevision, f.definition.revision);
  assert.equal(run.context.generation, f.definitionService.meta().generation);
  assert.equal(run.mode, 'suggest'); assert.equal(run.status, 'suggested'); assert.deepEqual(run.actions, []);
  runIds.push(run.id);
  for (let repeat = 0; repeat < 5; repeat++) { f.advance(1000); await f.care.tick(); }
  assert.equal(f.care.list(f.users[0]).sessions.length, index + 1);
  await f.leave(); session = f.care.list(f.users[0]).sessions[0];
  const result = await f.care.feedback(f.users[0], { sessionId: session.id, runId: run.id, verdict: 'adjust', value: 55 });
  assert.equal(result.runId, run.id);
  const feedback = f.runtime.records().latestFeedback(run.id, 'a');
  assert.equal(feedback.basis, 'observation'); assert.equal(feedback.value, 55);
  feedbackIds.push(feedback.id);
  assert.equal(f.care.list(f.users[0]).sessions[0].feedback.id, feedback.id);
  assert.equal(f.runtime.records().feedbackHistory(run.id, 'a').length, 1);
  if (index < 2) await assert.rejects(f.care.candidate(f.users[0], { spaceId: 'room' }), /三个/);
  f.advance(1000);
 }
 const candidate = (await f.care.candidate(f.users[0], { spaceId: 'room' })).result;
 assert.equal(candidate.value, 55); assert.equal(candidate.metadata.versionProtected, true);
 assert.deepEqual(new Set(candidate.metadata.evidence.map(item => item.runId)), new Set(runIds));
 assert.deepEqual(new Set(candidate.metadata.evidence.map(item => item.feedbackId)), new Set(feedbackIds));
 assert.equal((await f.care.candidate(f.users[0], { spaceId: 'room' })).result.id, candidate.id);
 const current = () => f.prefs.resolve({ homeId: 'home', memberId: 'a', spaceId: 'room', scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' }).memory;
 assert.equal(current().value, 40); assert.equal(candidate.metadata.baseMemoryId, current().id);
 f.prefs.approve(candidate.id, 'a', 'home'); assert.equal(current().value, 55);
 f.advance(1000); f.enter(); await f.face(); await f.care.tick();
 const next = f.care.list(f.users[0]).sessions[0];
 assert.equal(next.brightness, 55); assert.equal(next.automationId, f.definition.id);
 assert.equal(f.runtime.records().get(next.runId).definitionId, f.definition.id);
 assert.equal(f.calls(), 0);
});

for (const change of ['definition-update', 'grant-withdrawal']) test('aggregate ' + change + ' during memory lookup fences the old care evaluation', async t => {
 const f = fixture(t, { aggregate: true }); await f.enroll(); await f.face();
 f.definitionService.update(f.users[0], f.definition.id, { requestId: 'grant-before-lookup', expectedRevision: f.definition.revision, patch: {}, mode: 'auto', authorization: { confirmed: true } });
 let release; f.delay(new Promise(resolve => { release = resolve; }));
 const reads = f.memoryReads(), pending = f.care.tick();
 await Promise.resolve(); assert.ok(f.memoryReads() > reads, 'memory lookup must actually be pending before changing the definition');
 if (change === 'definition-update') f.definitionService.update(f.users[0], f.definition.id, { requestId: 'rename-during-lookup', expectedRevision: f.definition.revision, patch: { name: 'Renamed while awaiting memory' } });
 else f.definitionService.invalidateLightingGrants('synthetic-authority-withdrawal');
 release(); await pending; f.delay(null);
 assert.equal(f.care.list(f.users[0]).sessions.length, 0);
 assert.equal(f.runtime.records().list().length, 0);
 assert.equal(f.calls(), 0);
 if (change === 'grant-withdrawal') {
  assert.equal(f.definition.mode, 'suggest');
  await f.care.tick();
  assert.equal(f.care.list(f.users[0]).sessions[0].observedProposal, true);
  assert.equal(f.calls(), 0);
 }
});

test('aggregate common pause withdraws lighting grant, resumes suggestions and permits only an explicitly renewed turn-on grant', async t => {
 const f = fixture(t, { aggregate: true, executable: true }); await f.enroll();
 const grant = requestId => f.definitionService.update(f.users[0], f.definition.id, { requestId, expectedRevision: f.definition.revision, patch: {}, mode: 'auto', authorization: { confirmed: true } });
 grant('grant-before-pause');
 f.runtime.setPaused(true, f.runtime.records().control().revision);
 assert.equal(f.definition.mode, 'suggest'); assert.equal(f.definition.authorization.status, 'revoked');
 await f.face(); await f.care.tick(); assert.equal(f.care.list(f.users[0]).sessions.length, 0);
 f.runtime.setPaused(false, f.runtime.records().control().revision);
 f.enter(); await f.face(); await f.care.tick();
 assert.equal(f.care.list(f.users[0]).sessions[0].observedProposal, true); assert.equal(f.calls(), 0);
 await f.leave(); f.advance(1000);
 grant('renewed-after-pause');
 f.enter(); await f.face(); await f.care.tick();
 const session = f.care.list(f.users[0]).sessions[0], run = f.runtime.records().get(session.runId);
 assert.equal(session.automationId, f.definition.id); assert.equal(session.verified, true);
 assert.equal(run.definitionId, f.definition.id); assert.equal(run.status, 'succeeded');
 assert.equal(run.context.authorizationRevision, f.definition.authorization.revision);
 assert.equal(f.dispatches(), 1); assert.equal(run.actions[0].service, 'turn_on');
 await f.leave();
 assert.equal(f.dispatches(), 1, 'leaving must not invent an automatic turn-off permission');
 assert.equal(f.state.devices['light.fixture'].state.value, 'on');
});

test('app review rejects a candidate after one supporting feedback is withdrawn and serializes review with feedback', async t => {
 const f=fixture(t,{aggregate:true});await f.enroll();const runs=[];
 for(let i=0;i<3;i++){
  f.enter();await f.face();await f.care.tick();const s=f.care.list(f.users[0]).sessions[0];runs.push(s.runId);
  await f.leave();await f.care.feedback(f.users[0],{runId:s.runId,verdict:'adjust',value:55});f.advance(1000);
 }
 const candidate=(await f.care.candidate(f.users[0],{spaceId:'room'})).result;
 let calls=0,release;
 const pending=f.care.reviewPreference(f.users[0],{candidateId:candidate.id},async()=>{calls++;await new Promise(r=>release=r);return {ok:true};});
 await new Promise(r=>setImmediate(r));
 await assert.rejects(f.care.feedback(f.users[0],{runId:runs[0],verdict:'temporary'}),{statusCode:409});
 release();await pending;assert.equal(calls,1);
 await f.care.feedback(f.users[0],{runId:runs[0],verdict:'temporary'});
 await assert.rejects(f.care.reviewPreference(f.users[0],{candidateId:candidate.id},()=>{calls++;}),{statusCode:409});
 assert.equal(calls,1,'stale candidate never reaches embedded or remote approval callback');
 const personal=f.prefs.propose({homeId:'home',memberId:'a',spaceId:'room',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening',value:60});
 await f.care.reviewPreference(f.users[0],{candidateId:personal.id},()=>{calls++;});assert.equal(calls,2);
});
