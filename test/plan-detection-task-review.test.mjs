import test from 'node:test';import assert from 'node:assert/strict';
import{createPlanDetectionTask}from'../home3d/plan-detection-task.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve()};
const plan={imageId:'11111111-1111-4111-8111-111111111111',width:20,depth:12,x:0,z:0,rotation:0,opacity:.4};
function harness(overrides = {}) {
  const workers = [], timers = new Map(), fetches = [], bitmaps = [], rasters = [];
  let nextTimer = 0;
  const deps = {
    fetch: async (url, options) => {
      fetches.push({url, options});
      return {ok: true, blob: async () => ({synthetic: true})};
    },
    createImageBitmap: async () => {
      const bitmap = {width: 2560, height: 1280, closed: 0, close() { this.closed++; }};
      bitmaps.push(bitmap);
      return bitmap;
    },
    createCanvas: () => ({
      width: 0, height: 0,
      getContext() {
        return {
          fillRect() {}, drawImage() {}, set fillStyle(value) {},
          getImageData(x, y, width, height) {
            rasters.push({w: width, h: height});
            return {width, height, data: new Uint8ClampedArray(width * height * 4)};
          }
        };
      }
    }),
    createWorker: (...args) => {
      const worker = {args, terminated: 0, messages: [],
        terminate() { this.terminated++; }, postMessage(...message) { this.messages.push(message); }};
      workers.push(worker);
      return worker;
    },
    setTimeout: (callback, ms) => { const id = ++nextTimer; timers.set(id, {callback, ms}); return id; },
    clearTimeout: id => timers.delete(id),
    ...overrides
  };
  return {deps, task: createPlanDetectionTask(deps), workers, timers, fetches, bitmaps, rasters};
}
function observe(p){const state={settled:false};state.done=p.then(v=>{state.settled=true;state.value=v;return state},e=>{state.settled=true;state.error=e;return state});return state}

test('cancel aborts an unresolved image request and late transport resolution cannot decode or spawn a worker',async()=>{const pending=deferred(),h=harness({fetch:(url,options)=>{h.fetches.push({url,options});return pending.promise}}),r=observe(h.task.run({plan,profile:'structural'}));await flush();assert.equal(h.fetches.length,1);h.task.cancel();await flush();assert.equal(h.fetches[0].options.signal.aborted,true);assert.equal(r.settled,true);assert.equal(r.error?.name,'AbortError');pending.resolve({ok:true,blob:async()=>({})});await flush();assert.equal(h.bitmaps.length,0);assert.equal(h.workers.length,0);assert.equal(h.task.active,false);await r.done});
test('cancel settles immediately during unabortable bitmap decode and closes the late bitmap exactly once',async()=>{const pending=deferred(),h=harness({createImageBitmap:()=>pending.promise}),r=observe(h.task.run({plan,profile:'structural'}));await flush();h.task.cancel();await flush();assert.equal(r.settled,true);assert.equal(r.error?.name,'AbortError');const bitmap={width:600,height:300,closed:0,close(){this.closed++}};pending.resolve(bitmap);await flush();assert.equal(bitmap.closed,1);assert.equal(h.workers.length,0);assert.equal(h.task.active,false);await r.done});
test('superseding a worker terminates it and stale result/error/timeout cannot settle or clean the new run',async()=>{const h=harness(),a=observe(h.task.run({plan,profile:'structural'}));await flush();assert.equal(h.workers.length,1);const old=h.workers[0],message=old.onmessage,error=old.onerror,timeout=[...h.timers.values()][0].callback;const b=observe(h.task.run({plan:{...plan,width:24},profile:'light'}));await flush();assert.equal(a.error?.name,'AbortError');assert.equal(old.terminated,1);assert.equal(h.workers.length,2);message({data:{result:{stale:true}}});error({});timeout();await flush();assert.equal(b.settled,false);assert.equal(h.task.active,true);assert.equal(h.workers[1].terminated,0);h.workers[1].onmessage({data:{result:{regions:[],current:true}}});await b.done;assert.equal(b.value.current,true);assert.equal(h.task.active,false);assert.equal(h.workers[1].terminated,1);assert.equal(h.timers.size,0);assert.ok(h.bitmaps.every(b=>b.closed===1));assert.deepEqual(h.rasters,[{w:1280,h:640},{w:1280,h:640}]);await a.done});
test('postMessage throwing still releases bitmap, worker and timeout without an active leftover',async()=>{let worker;const h=harness({createWorker:()=>worker={terminated:0,terminate(){this.terminated++},postMessage(){throw Error('synthetic transfer failure')}}});const r=observe(h.task.run({plan,profile:'structural'}));await r.done;assert.ok(r.error);assert.equal(worker.terminated,1);assert.equal(h.timers.size,0);assert.ok(h.bitmaps.every(b=>b.closed===1));assert.equal(h.task.active,false);h.task.cancel();assert.equal(worker.terminated,1)});
test('timeout and worker error each settle once, terminate once and never transform into a success',async()=>{for(const mode of ['timeout','error']){const h=harness(),r=observe(h.task.run({plan,profile:'structural'}));await flush();const w=h.workers[0],late=w.onmessage;assert.equal([...h.timers.values()][0].ms,30000);mode==='timeout'?[...h.timers.values()][0].callback():w.onerror({});await r.done;assert.ok(r.error);assert.notEqual(r.error.name,'AbortError');late({data:{result:{invalid:true}}});assert.equal(r.value,undefined);assert.equal(w.terminated,1);assert.equal(h.timers.size,0);assert.equal(h.task.active,false)}});
test('an identifier cannot change the authenticated image request into another path, query, or external origin',async()=>{for(const imageId of ['https://invalid.example/a','../layout','x?token=synthetic','x#secret']){const h=harness(),r=observe(h.task.run({plan:{...plan,imageId},profile:'structural'}));await flush();for(const {url}of h.fetches){assert.ok(url.startsWith('/api/home3d/image/'));const u=new URL(url,'http://synthetic.invalid');assert.equal(u.origin,'http://synthetic.invalid');assert.ok(u.pathname.startsWith('/api/home3d/image/'));assert.equal(u.search,'');assert.equal(u.hash,'')}h.task.cancel();await r.done;assert.equal(h.task.active,false)}});

import fs from 'node:fs';
import vm from 'node:vm';
import {SemanticPlanReview} from '../home3d/semantic-review.mjs';
function actualApp(task) {
  const source = fs.readFileSync(new URL('../home3d/app.mjs', import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp');
  const scope = vm.createContext({HomeLayout: {}, DOMException});
  vm.runInContext(source + '\nglobalThis.App=Home3DApp;', scope);
  const app = Object.create(scope.App.prototype);
  Object.assign(app, {active: true, layout: {plan: structuredClone(plan)},
    planDetectionTask: task, status() {}, renderButtons() {}});
  return app;
}
test('a cancellation microtask between inner detection and outer hybrid continuation cannot return a stale refinement', async () => {
  const h = harness(), app = actualApp(h.task);
  const result = observe(app.prepareHybridPlan({plan: structuredClone(plan)}));
  await flush();
  h.workers[0].onmessage({data: {result: {hybrid: true, synthetic: true}}});
  queueMicrotask(() => app.cancelPlanDetection());
  await result.done;
  assert.equal(result.error?.name, 'AbortError');
  assert.equal(result.value, undefined);
  assert.equal(h.task.active, false);
});
test('semantic local refinement cancellation is silent and retains its proposal, while ordinary errors remain visible', async () => {
  for (const cancelled of [true, false]) {
    const messages = [], proposal = {plan: structuredClone(plan)};
    const review = Object.create(SemanticPlanReview.prototype);
    Object.assign(review, {proposal, refine: async () => { throw cancelled
      ? new DOMException('synthetic cancelled', 'AbortError') : Error('synthetic local failure'); },
      getLayout: () => ({plan}), status: (...args) => messages.push(args)});
    await review.openReview();
    assert.equal(review.proposal, proposal);
    assert.equal(review.refining, false);
    assert.equal(messages.length, cancelled ? 0 : 1);
    if (!cancelled) assert.equal(messages[0][1], true);
  }
});
