const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { createHouseholdCare } = require("../lib/services/household-care");
function fixture(t, shared = false, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "care-test-"));
  let at = new Date(2026, 0, 1, 20).getTime(),
    calls = 0;
  const user = { id: "fixture-a", memberId: "fixture-a", role: "admin" },
    userB = { id: "fixture-b", memberId: "fixture-b", role: "member" };
  const users = [user, userB];
  const value = (v) => ({ value: v, updatedAt: at, since: at - 20000 });
  const state = {
    revision: 1,
    spaces: {
      room: {
        id: "room",
        occupancy: value("occupied"),
        environment: { illuminance: value(20) },
      },
    },
    devices: {
      "light.fixture": {
        entityId: "light.fixture",
        domain: "light",
        spaceId: "room",
        name: "演示灯",
        available: true,
        state: value("off"),
        attributes: { supported_color_modes: ["brightness"] },
      },
    },
  };
  const memory = {
    id: "fixture-preference",
    kind: "preference",
    status: "active",
    predicate: "preference.approved",
    scopeId: user.memberId,
    value: 40,
    metadata: {
      context: {
        spaceId: "room",
        scene: "evening-lighting",
        attribute: "brightness",
        timeWindow: "evening",
      },
    },
  };
  const proposals = [];
  let runDb;
  const journal = shared === 'durable' ? require('../lib/automation-run-store').createAutomationRunStore({
    db: runDb = new (require('node:sqlite').DatabaseSync)(path.join(dir, 'synthetic-runs.sqlite')),
    now: () => at,
  }) : undefined;
  const runtime = shared ? require("../lib/lifecycle/automation-runtime").createAutomationRuntime({ now: () => at, journal }) : undefined;
  const args = {
    runtime,
    dataDir: dir,
    now: () => at,
    getUsers: () => users,
    snapshot: () => structuredClone(state),
    resolveSpace: (d) => d.spaceId,
    readMemories: async () => [memory],
    proposePreference: async (u, input) => {
      proposals.push(input);
      return { result: { id: "fixture-candidate" } };
    },
    getEntity: async (id) => ({
      entity_id: id,
      state: state.devices[id].state.value,
      attributes: state.devices[id].attributes,
    }),
    executeServiceSafe: async (action, entity) => {
      calls++;
      state.devices[entity.entity_id].state.value = "on";
      state.devices[entity.entity_id].attributes.brightness = 102;
      return [{ ok: true, verified: true }];
    },
    biometrics: {
      status: () => ({ face: false, voice: false }),
      count: () => 0,
      recognize: async () => null,
    },
  };
  Object.assign(args, overrides);
  let care = createHouseholdCare(args);
  t.after(() => {
    care.stop();
    runtime?.stop();
    runDb?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    runtime,
    dir,
    user,
    userB,
    state,
    memory,
    proposals,
    args,
    get care() {
      return care;
    },
    reopen() {
      care.stop();
      care = createHouseholdCare(args);
    },
    calls: () => calls,
    advance(ms) {
      at += ms;
      for (const s of Object.values(state.spaces)) {
        s.occupancy.updatedAt = at;
        s.environment.illuminance.updatedAt = at;
      }
      state.devices["light.fixture"].state.updatedAt = at;
      state.revision++;
    },
    now: () => at,
  };
}
const plan = {
  spaceId: "room",
  entityId: "light.fixture",
  mode: "execute",
  minBrightness: 20,
  maxBrightness: 80,
  authorize: true,
};
test("care defaults to no action, applies explicit identity and grant, verifies once, pauses durably", async (t) => {
  const f = fixture(t),
    p = f.care.configure(f.user, plan);
  f.care.start();
  await f.care.tick();
  assert.equal(f.calls(), 0);
  f.care.confirm(f.user, "room");
  await f.care.tick();
  assert.equal(f.calls(), 1);
  await f.care.tick();
  assert.equal(f.calls(), 1);
  assert.equal(f.care.list(f.user).sessions[0].verified, true);
  assert.equal(f.care.reserved("light.fixture"), true);
  f.care.pause(f.user, p.id);
  f.reopen();
  f.care.start();
  f.care.confirm(f.user, "room");
  await f.care.tick();
  assert.equal(f.calls(), 1);
  assert.equal(f.care.list(f.user).plans[0].mode, "observe");
});
test("restart, member revocation, multiple people, stale data and brightness bounds cannot execute", async (t) => {
  const f = fixture(t);
  f.care.configure(f.user, plan);
  f.reopen();
  f.care.start();
  f.care.confirm(f.user, "room");
  await f.care.tick();
  assert.equal(f.calls(), 0);
  const p = f.care.list(f.user).plans[0];
  f.care.configure(f.user, { ...p, ...plan });
  f.care.identity.observe({
    spaceId: "room",
    source: "face",
    memberIds: [],
    ambiguous: true,
    at: f.now(),
    occupancySince: f.state.spaces.room.occupancy.since,
  });
  await f.care.tick();
  assert.equal(f.calls(), 0);
  f.care.identity.clear();
  f.care.confirm(f.user, "room");
  f.memory.value = 90;
  await f.care.tick();
  assert.equal(f.calls(), 0);
  f.memory.value = 40;
  f.state.spaces.room.occupancy.updatedAt = f.now() - 60001;
  await f.care.tick();
  assert.equal(f.calls(), 0);
  f.state.spaces.room.occupancy.updatedAt = f.now();
  f.user.disabled = true;
  await f.care.tick();
  assert.equal(f.calls(), 0);
  assert.throws(() => f.care.configure(f.userB, plan));
});
test("three independent ended verified sessions can propose, temporary feedback never trains", async (t) => {
  const f = fixture(t);
  f.care.configure(f.user, plan);
  f.care.start();
  for (let i = 0; i < 3; i++) {
    f.state.spaces.room.occupancy.value = "occupied";
    f.state.spaces.room.occupancy.since = f.now() - 20000;
    f.state.devices["light.fixture"].state.value = "off";
    f.care.confirm(f.user, "room");
    await f.care.tick();
    assert.equal(f.calls(), i + 1);
    f.advance(80000);
    f.state.spaces.room.occupancy.value = "vacant";
    f.state.spaces.room.occupancy.since = f.now() - 70000;
    await f.care.tick();
    const s = f.care.list(f.user).sessions[0];
    assert.ok(s.endedAt);
    await f.care.feedback(f.user, {
      sessionId: s.id,
      verdict: i === 2 ? "temporary" : "adjust",
      value: 55,
    });
    f.advance(1000);
  }
  await assert.rejects(f.care.candidate(f.user, { spaceId: "room" }));
  const s = f.care.list(f.user).sessions[0];
  await f.care.feedback(f.user, {
    sessionId: s.id,
    verdict: "adjust",
    value: 55,
  });
  await f.care.candidate(f.user, { spaceId: "room" });
  assert.equal(f.proposals.length, 1);
  assert.equal(f.proposals[0].value, 55);
  assert.equal(new Set(f.proposals[0].evidence).size, 3);
  await assert.rejects(
    f.care.feedback(f.userB, { sessionId: s.id, verdict: "adjust", value: 55 }),
  );
});

test('revoking a grant during entity lookup aborts dispatch and failed storage cannot act',async t=>{
 const f=fixture(t);let release,entered;const inside=new Promise(r=>entered=r);
 f.args.getEntity=async id=>{entered();await new Promise(r=>release=r);return {entity_id:id,state:'off'}};
 f.reopen();const p=f.care.configure(f.user,plan);f.care.start();f.care.confirm(f.user,'room');const task=f.care.tick();await inside;f.care.pause(f.user,p.id);release();await task;assert.equal(f.calls(),0);
 const next=f.care.configure(f.user,{...plan,id:p.id});f.state.spaces.room.occupancy.since=f.now()-5000;f.advance(20000);f.care.confirm(f.user,'room');fs.mkdirSync(path.join(f.dir,'household-care.json.next'));await f.care.tick();assert.equal(f.calls(),0);assert.equal(f.care.list(f.user).plans[0].id,next.id);
});

test('storage write failure blocks the first action, and archive releases the device without erasing history',async t=>{
 const f=fixture(t);const p=f.care.configure(f.user,plan);f.care.start();f.care.confirm(f.user,'room');
 fs.mkdirSync(path.join(f.dir,'household-care.json.next'));await f.care.tick();assert.equal(f.calls(),0);fs.rmdirSync(path.join(f.dir,'household-care.json.next'));
 f.care.archive(f.user,p.id);assert.equal(f.care.reserved('light.fixture'),false);assert.equal(f.care.list(f.user).plans[0].archived,true);
});


test('one administrator grant applies each confirmed member own preference without sharing memories',async t=>{
 const f=fixture(t),second={...structuredClone(f.memory),id:'fixture-other-preference',scopeId:f.userB.memberId,value:65};
 f.args.readMemories=async user=>user.memberId===f.userB.memberId?[second]:[f.memory];f.reopen();f.care.configure(f.user,plan);f.care.start();f.care.confirm(f.userB,'room');await f.care.tick();
 assert.equal(f.calls(),1);const session=f.care.list(f.userB).sessions[0];assert.equal(session.memberId,f.userB.memberId);assert.equal(session.memoryId,second.id);assert.equal(session.brightness,65);assert.equal(f.care.list(f.user).sessions.length,0);
});


test("shared runtime preserves explicit lighting grants and restart pause", async t => {
  const f = fixture(t, true);
  f.runtime.start(); f.care.start();
  f.care.configure(f.user, { ...plan, mode: "observe", authorize: false });
  f.care.confirm(f.user, "room"); await f.care.tick();
  assert.equal(f.calls(), 0);
  assert.equal(f.care.list(f.user).plans[0].runtimeMode.mode, "suggest");
  f.reopen(); f.care.start();
  const existing = f.care.list(f.user).plans[0];
  f.care.configure(f.user, { ...existing, ...plan });
  f.reopen(); f.care.start(); f.care.confirm(f.user, "room");
  await f.care.tick();
  assert.equal(f.calls(), 0);
  assert.deepEqual(f.care.list(f.user).plans[0].runtimeMode,
    { mode: "auto", canEvaluate: false, canExecute: false });
});

test("shared runtime stop/restart fences lighting already awaiting a device read", async t => {
  let release;
  const f = fixture(t, true, { getEntity: () => new Promise(resolve => { release = resolve; }) });
  f.runtime.start(); f.care.start(); f.care.configure(f.user, plan);
  f.care.confirm(f.user, "room");
  const pending = f.care.tick();
  for (let i = 0; i < 30 && !release; i++) await Promise.resolve();
  assert.equal(typeof release, "function");
  f.runtime.stop(); f.runtime.start();
  release({ entity_id: "light.fixture", state: "off",
    attributes: { supported_color_modes: ["brightness"] } });
  await pending; assert.equal(f.calls(), 0);
});


test("unified lighting records hold the result once; session JSON stores a reference", async t => {
  const f = fixture(t, 'durable'); f.runtime.start(); f.care.start();
  f.care.configure(f.user, plan); f.care.confirm(f.user, 'room'); await f.care.tick();
  assert.equal(f.calls(), 1);
  const session = f.care.list(f.user).sessions[0];
  assert.ok(session.runId); assert.equal(session.verified, true);
  const run = f.runtime.records().get(session.runId);
  assert.equal(run.status, 'succeeded'); assert.equal(run.result.verified, true);
  const persisted = JSON.parse(fs.readFileSync(path.join(f.dir, 'household-care.json'))).sessions[0];
  assert.equal(persisted.runId, run.id); assert.equal(persisted.verified, undefined);
  assert.equal(persisted.outcome, undefined); assert.equal(persisted.brightness, undefined);
  f.reopen(); f.care.start();
  assert.equal(f.care.list(f.user).sessions[0].verified, true);
  await f.care.tick(); assert.equal(f.calls(), 1);
});

test("common resume never restores lighting execution without a fresh explicit grant", async t => {
  const f = fixture(t, 'durable'); f.runtime.start(); f.care.start();
  const p = f.care.configure(f.user, plan);
  f.runtime.setPaused(true, f.runtime.records().control().revision);
  f.runtime.setPaused(false, f.runtime.records().control().revision);
  f.care.confirm(f.user, 'room'); await f.care.tick();
  assert.equal(f.calls(), 0); assert.equal(f.care.list(f.user).plans[0].runtimeMode.canExecute, false);
  f.care.configure(f.user, { ...p, ...plan }); await f.care.tick(); assert.equal(f.calls(), 0);
  f.advance(80000); f.state.spaces.room.occupancy.value = 'vacant';
  await f.care.tick(); f.advance(1000);
  f.state.spaces.room.occupancy.value = 'occupied'; f.state.spaces.room.occupancy.since = f.now() - 20000;
  f.care.confirm(f.user, 'room'); await f.care.tick(); assert.equal(f.calls(), 1);
});


test('event care coalesces a burst into affected plans and snapshots cannot activate timed reconciliation', async t => {
  const {createAutomationRuntime}=require('../lib/lifecycle/automation-runtime');
  let at=new Date(2026,0,1,20).getTime(),sequence=0;const timers=new Map();
  const runtime=createAutomationRuntime({now:()=>at,setTimer:(fn,delay)=>{const id=++sequence;timers.set(id,{fn,at:at+delay});return id;},clearTimer:id=>timers.delete(id)});
  const advance=async ms=>{at+=ms;for(const [id,timer] of [...timers])if(timer.at<=at&&timers.delete(id))timer.fn();for(let i=0;i<100;i++)await Promise.resolve();};
  const reads=[];const f=fixture(t,false,{runtime,now:()=>at,readMemories:async user=>{reads.push(user.memberId);return [f.memory];},isPerceptionEnabled:()=>false,getFrame:()=>{throw Error('paused camera must not be read');}});
  f.care.configure(f.user,{...plan,mode:'observe',authorize:false});
  f.state.spaces.other={...structuredClone(f.state.spaces.room),id:'other'};f.state.devices['light.other']={...structuredClone(f.state.devices['light.fixture']),entityId:'light.other',spaceId:'other'};
  f.userB.role='admin';f.care.configure(f.userB,{...plan,spaceId:'other',entityId:'light.other',mode:'observe',authorize:false});
  f.care.start();runtime.start();f.care.confirm(f.user,'room');f.care.confirm(f.userB,'other');
  const event=(id,kind='change')=>({id,type:'space.occupancy.observed',spaceId:'room',occurredAt:at,observationKind:kind,payload:{value:'occupied'}});
  f.care.onEvent(event('snapshot','snapshot'));await advance(5000);assert.deepEqual(reads,[]);assert.equal(f.calls(),0);
  f.care.onEvent(event('first'));f.care.onEvent(event('first'));f.care.onEvent(event('second'));await advance(100);
  assert.ok(reads.length>0);assert.ok(reads.every(id=>id===f.user.memberId));const readCount=reads.length;assert.equal(f.calls(),0);
  f.state.spaces.room.occupancy={value:'vacant',confidence:1,updatedAt:at,since:at-61000};
  f.care.onEvent(event('snapshot-vacant','snapshot'));await advance(5000);
  f.state.spaces.room.occupancy={value:'occupied',confidence:1,updatedAt:at,since:at};
  f.care.onEvent(event('snapshot-reenter','snapshot'));await advance(5000);
  assert.equal(reads.length,readCount,'snapshot reentry cannot revive a previous event activation');
  f.care.onEvent(event('third'));runtime.setPaused(true,runtime.records().control().revision);await advance(5000);assert.equal(reads.length,readCount);
  runtime.setPaused(false,runtime.records().control().revision);await advance(5000);assert.equal(reads.length,readCount,'resume must not replay the queued event or re-activate plans');runtime.stop();
});

test('snapshot refresh never starts care but a target deviation still interrupts already verified care',async t=>{
  const f=fixture(t);f.care.configure(f.user,plan);f.care.start();f.care.confirm(f.user,'room');await f.care.tick();assert.equal(f.calls(),1);
  f.care.onEvent({id:'snapshot-target-change',type:'device.state.observed',observationKind:'snapshot',payload:{entity_id:'light.fixture',state:'off',attributes:{}}});
  await Promise.resolve();const session=f.care.list(f.user).sessions[0];assert.equal(session.manual,true);assert.equal(session.outcome,'unattributed-takeover');
  await f.care.tick();assert.equal(f.calls(),1,'a later reconciliation cannot reclaim a manually changed device');
});
