const test = require("node:test"),
  assert = require("node:assert/strict");
const { createPeriodicTasks } = require("../lib/lifecycle/periodic-tasks");
test("background loops start once and cannot rearm after stop during an in-flight snapshot", async () => {
  let id = 0,
    samples = 0,
    resolveSnapshot;
  const intervals = new Map(),
    timeouts = new Map();
  const timers = {
    setInterval: (fn) => {
      intervals.set(++id, fn);
      return id;
    },
    clearInterval: (id) => intervals.delete(id),
    setTimeout: (fn) => {
      timeouts.set(++id, fn);
      return id;
    },
    clearTimeout: (id) => timeouts.delete(id),
  };
  const tasks = createPeriodicTasks({
    timers,
    config: { camera: {} },
    MediaHub: { status: () => ({ running: true }) },
    sampleEnvHistory: async () => {
      samples++;
    },
    refreshSnapshot: () =>
      new Promise((resolve) => {
        resolveSnapshot = resolve;
      }),
  });
  tasks.start();
  tasks.start();
  assert.equal(samples, 1);
  assert.equal(intervals.size, 3);
  tasks.stop();
  resolveSnapshot(false);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(intervals.size, 0);
  assert.equal(timeouts.size, 0);
});

test("camera audio startup does not open a competing RTSP profile probe", async () => {
  let probes = 0;
  const tasks = createPeriodicTasks({
    timers: { setInterval: () => 1, clearInterval() {}, setTimeout: () => 2, clearTimeout() {} },
    config: { camera: {}, voiceControl: { enabled: true, audioSource: "rtsp" } },
    MediaHub: { status: () => ({ running: false }) },
    detectStreamProfile: async () => { probes++; return {}; },
    sampleEnvHistory: async () => {},
    refreshSnapshot: async () => false,
  });
  tasks.start();
  await Promise.resolve();
  assert.equal(probes, 0);
  tasks.stop();
});

test('freshness refresh accounts for provider latency without reusing stale frames or overlapping work',()=>{
  const {freshnessRefreshDue}=require('../lib/lifecycle/periodic-tasks');
  const input={analysis:{timestamp:109000,frameTimestamp:100000,performance:{last:{totalMs:9000}}},frameAt:110000,now:110100};
  assert.equal(freshnessRefreshDue(input),true);
  assert.equal(freshnessRefreshDue({...input,busy:true}),false);
  assert.equal(freshnessRefreshDue({...input,frameAt:100000}),false);
  assert.equal(freshnessRefreshDue({...input,frameAt:110000,now:126000}),false);
  assert.equal(freshnessRefreshDue({...input,frameAt:200000}),false);
  assert.equal(freshnessRefreshDue({...input,now:103000,frameAt:102000}),false);
  assert.equal(freshnessRefreshDue({...input,analysis:{timestamp:0}}),false);
  assert.equal(freshnessRefreshDue({...input,maxAgeMs:60000}),false);
});


test('restart cannot let a snapshot from the previous run create another sampling loop',async()=>{
 let id=0;const waits=[],pending=new Map();const hub={backgroundVideo:false,status:()=>({running:true,configured:true}),removeVideoClient(){this.released=(this.released||0)+1;}};
 const tasks=createPeriodicTasks({timers:{setInterval:()=>++id,clearInterval(){},setTimeout:fn=>{pending.set(++id,fn);return id;},clearTimeout:id=>pending.delete(id)},config:{camera:{}},MediaHub:hub,sampleEnvHistory:async()=>{},refreshSnapshot:()=>new Promise(r=>waits.push(r))});
 tasks.start();tasks.stop();tasks.start();assert.equal(waits.length,2);waits[0](true);await new Promise(r=>setImmediate(r));assert.equal(pending.size,0);
 waits[1](true);await new Promise(r=>setImmediate(r));assert.equal(pending.size,1);tasks.stop();assert.equal(pending.size,0);assert.equal(hub.released,2);
});

test('background audio capture and transcription require an explicit opt-in', async () => {
  for (const enabled of [undefined, false, true]) {
    const intervals = [], pending = []; let captures = 0, transcriptions = 0;
    const tasks = createPeriodicTasks({
      timers: { setInterval: (fn, delay) => { intervals.push({ fn, delay }); return intervals.length; }, clearInterval() {},
        setTimeout: (fn, delay) => { pending.push({ fn, delay }); return pending.length; }, clearTimeout() {} },
      config: { camera: { captureIntervalSec: 13 }, ...(enabled === undefined ? {} : { audio: { enabled } }) },
      MediaHub: { status: () => ({ running: true }) }, sampleEnvHistory: async () => {}, refreshSnapshot: async () => false,
      captureAll: async () => { captures++; return { audio: true }; }, transcribeAudio: async () => { transcriptions++; },
    });
    tasks.start(); const capture = intervals.find(i => i.delay === 13000);
    assert.equal(Boolean(capture), enabled === true);
    if (capture) await capture.fn();
    for (const callback of pending.filter(i => i.delay === 2000)) await callback.fn();
    assert.equal(captures, enabled === true ? 1 : 0); assert.equal(transcriptions, enabled === true ? 1 : 0); tasks.stop();
  }
});
