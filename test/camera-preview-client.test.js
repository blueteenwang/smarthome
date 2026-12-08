const test = require("node:test"),
  assert = require("node:assert/strict");
const CameraPreview = require("../camera-preview");
const {cameraImage} = require('./helpers/camera-image');
function fixture(request) {
  let clock = 0;
  const image = cameraImage({ src: "", onload: null, onerror: null }),
    label = {},
    timers = new Map();
  let count = 0;
  const preview = new CameraPreview({
    image: () => image,
    label: () => label,
    isVisible: () => true,
    request,
    now: () => clock,
    schedule: (fn, ms) => {
      const id = ++count;
      timers.set(id, { fn: () => { timers.delete(id); fn(); }, ms });
      return id;
    },
    cancel: (id) => timers.delete(id),
    objectUrl: () => "blob:synthetic",
    revoke: () => {},
  });
  return { preview, image, label, timers, setTime: (value) => (clock = value) };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
test("a delayed 401 from an old preview cannot expire a newly authenticated preview", async () => {
  const pending = [];
  const f = fixture(() => new Promise((resolve) => pending.push(resolve)));
  f.preview.start();
  f.preview.start({ force: true });
  pending[1](new Response(JSON.stringify({ completeFrames: 2, frameAgeMs: 10, observedFps: 10 })));
  await flush();
  pending[0](new Response("", { status: 401 }));
  await flush();
  assert.equal(f.preview.active, true);
  assert.match(f.label.textContent, /实时画面/);
  assert.match(f.image.src, /^\/api\/media\/live/);
  f.preview.stop();
});
test("a current authentication failure still stops preview and polling", async () => {
  const f = fixture(async () => new Response("", { status: 401 }));
  f.preview.start();
  await flush();
  assert.equal(f.preview.active, false);
  assert.equal(f.timers.size, 0);
  assert.match(f.label.textContent, /登录已失效/);
});
test("repeated starts reuse one preview and image load events never trigger status request storms", async () => {
  let calls = 0;
  const f = fixture(async () => {
    calls++;
    return new Response(
      JSON.stringify({
        completeFrames: 10,
        frameAgeMs: 50,
        observedFps: 9.5,
        previewFps: 22,
      }),
    );
  });
  f.preview.start();
  f.preview.start();
  await flush();
  for (let i = 0; i < 20; i++) f.image.onload?.();
  assert.equal(calls, 1);
  assert.match(f.label.textContent, /9.5 FPS/);
  assert.doesNotMatch(f.label.textContent, /22/);
  assert.match(f.image.src, /^\/api\/media\/live/);
  f.preview.stop();
  assert.equal(f.timers.size, 0);
});
test("no image onload event is required to keep a healthy MJPEG connection alive", async () => {
  const f = fixture(
    async () =>
      new Response(
        JSON.stringify({ completeFrames: 30, frameAgeMs: 20, observedFps: 10 }),
      ),
  );
  f.preview.start();
  await flush();
  f.setTime(40000);
  await f.preview.pollStatus();
  assert.equal(f.preview.mode, "live");
  assert.match(f.label.textContent, /实时画面/);
  f.preview.stop();
});
test("stopped preview cannot restart polling after an in-flight status response", async () => {
  let complete;
  const f = fixture(() => new Promise((resolve) => (complete = resolve)));
  f.preview.start();
  f.preview.stop();
  complete(new Response(JSON.stringify({ completeFrames: 1, frameAgeMs: 0 })));
  await flush();
  assert.equal(f.timers.size, 0);
  assert.equal(f.preview.active, false);
  assert.equal(f.image.onload, null);
});

test("missing primary camera is actionable and stops repeated stream attempts", async () => {
  const f = fixture(
    async () => new Response(JSON.stringify({ configured: false })),
  );
  f.preview.start();
  await flush();
  assert.equal(f.preview.active, false);
  assert.match(f.label.textContent, /主摄像头/);
  assert.equal(f.timers.size, 0);
});
test("connection and snapshot failures cannot remain labelled as online or as a recent frame", async () => {
  const f = fixture(async (url) =>
    url.includes("/status")
      ? new Response(JSON.stringify({ configured: true, completeFrames: 0 }))
      : new Response("", { status: 404 }),
  );
  f.preview.start();
  await flush();
  f.setTime(46000);
  await f.preview.pollStatus();
  await flush();
  assert.equal(f.preview.mode, "snapshot");
  assert.match(f.label.textContent, /未返回画面|连接超时/);
  assert.doesNotMatch(f.label.textContent, /在线|实时画面|最近画面/);
  f.preview.stop();
});

test("default browser APIs are invoked through their global receiver rather than the preview instance", async (t) => {
  let preview;
  const nativeReceiver = function () {
    assert.notEqual(this, preview);
  };
  t.mock.method(globalThis, "setTimeout", function () {
    nativeReceiver.call(this);
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", function () {
    nativeReceiver.call(this);
  });
  t.mock.method(globalThis, "fetch", async function () {
    nativeReceiver.call(this);
    return new Response(
      JSON.stringify({ completeFrames: 1, frameAgeMs: 10, observedFps: 10 }),
    );
  });
  const image = cameraImage(),
    label = {};
  preview = new CameraPreview({
    image: () => image,
    label: () => label,
    isVisible: () => true,
  });
  preview.start();
  await flush();
  assert.match(label.textContent, /实时画面/);
  preview.stop();
});

test("a short stall recovers automatically without asking the viewer to reconnect", async () => {
  const f = fixture(async (url) => url.includes('/status')
    ? new Response(JSON.stringify({ completeFrames: 10, frameAgeMs: 5000 }))
    : new Response('', { status: 503 }));
  const events = [];
  f.preview.onStatus = (status) => events.push(status.kind);
  f.preview.start();
  await flush();
  assert.equal(f.preview.mode, 'snapshot');
  assert.ok(events.includes('recovering'));
  assert.equal(events.includes('failed'), false);
  const retry = [...f.timers.values()].find((timer) => timer.ms === 4000);
  assert.ok(retry);
  f.setTime(4000);
  retry.fn();
  await flush();
  assert.equal(f.preview.mode, 'live');
  assert.match(f.image.src, /\/api\/media\/live\?t=4000/);
  f.preview.stop();
});
test("automatic live reconnect survives status and snapshot endpoint failures", async () => {
  const f = fixture(async () => { throw Error('network offline'); });
  f.preview.start();
  await flush();
  f.setTime(7000);
  await f.preview.pollStatus();
  await flush();
  assert.equal(f.preview.mode, 'snapshot');
  const retry = [...f.timers.values()].find((timer) => timer.ms === 4000);
  f.setTime(11000);
  retry.fn();
  assert.equal(f.preview.mode, 'live');
  assert.equal(f.preview.active, true);
  f.preview.stop();
  assert.equal(f.timers.size, 0);
});
test('a connected sparse source keeps its stream and labels the actual age without pretending to be live', async () => {
  const f = fixture(async () => new Response(JSON.stringify({ completeFrames: 3, frameAgeMs: 12000, awaitingSourceFrame: true, observedFps: 0 })));
  f.preview.start(); await flush();
  assert.equal(f.preview.mode, 'live');
  assert.match(f.label.textContent, /来源画面更新较慢.*12 秒/);
  assert.doesNotMatch(f.label.textContent, /实时画面|手动|暂停/);
  f.preview.stop();
});
test('recent corrupt frames cannot be labelled healthy even when frame timestamps are fresh',async()=>{
 const f=fixture(async()=>new Response(JSON.stringify({completeFrames:8,frameAgeMs:5,observedFps:15,lastCorruptFrameAt:9900})));
 f.setTime(10000);f.preview.start();await flush();assert.match(f.label.textContent,/画面质量异常/);assert.equal(f.preview.active,true);f.preview.stop();assert.equal(f.timers.size,0);
});
test('repeated no-frame retries cannot keep showing the initial waiting message after 45 seconds',async()=>{
 const f=fixture(async()=>new Response(JSON.stringify({completeFrames:0,frameAgeMs:null})));f.preview.start();await flush();f.setTime(60000);f.preview.beginLive();await f.preview.pollStatus();assert.equal(f.preview.mode,'live','a fresh retry gets a bounded chance to receive its first frame');assert.match(f.label.textContent,/恢复|重连|重试/);f.setTime(76000);await f.preview.pollStatus();assert.equal(f.preview.mode,'snapshot','the per-attempt first-frame grace is bounded');f.preview.stop();
});


test('source identification shows the selected camera as plain text without mixing in its address',async()=>{
 const f=fixture(async()=>new Response(JSON.stringify({configured:true,cameraName:'虚构测试摄像头',completeFrames:1,frameAgeMs:10})));const source={textContent:''};f.preview.sourceLabel=()=>source;
 f.preview.start();await flush();assert.equal(source.textContent,'虚构测试摄像头');f.preview.stop();
});

test('HA playback reports local received-frame evidence instead of trusting old image dimensions',async()=>{
 const f=fixture(async()=>new Response(JSON.stringify({source:'ha',configured:true,healthy:true,running:true,completeFrames:3,frameAgeMs:50,observedFps:8})));
 f.image.naturalWidth=640;const events=[];f.preview.onStatus=s=>events.push(s);f.setTime(10000);f.preview.start();await flush();
 const ready=events.find(s=>s.kind==='ready');assert.ok(ready);assert.equal(ready.frameAt,9950);assert.equal(ready.frameAgeMs,50);assert.equal(ready.source,'ha');f.preview.stop();
});
test('closed or unobserved HA streams cannot use a retained decoded image as proof of freshness',async()=>{
 for(const status of [{source:'ha',configured:true,completeFrames:0},{source:'ha',configured:true,completeFrames:5,frameAgeMs:0,healthy:false,running:false}]){
  const f=fixture(async()=>new Response(JSON.stringify(status)));f.image.naturalWidth=640;const events=[];f.preview.onStatus=s=>events.push(s);f.setTime(10000);f.preview.start();await flush();
  assert.equal(events.some(s=>s.kind==='ready'),false);f.preview.stop();
 }
});

test('successful snapshot HTTP waits for image decode and missing age never becomes a fresh frame',async()=>{
 for(const age of ['25',null]){
  const f=fixture(async path=>path==='/api/media/status'?new Response(JSON.stringify({completeFrames:0})):new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg',...(age===null?{}:{'X-Frame-Age-Ms':age})}}));
  const events=[];f.preview.onStatus=s=>events.push(s);f.preview.start();await flush();f.preview.beginSnapshot();await flush();
  assert.equal(events.some(s=>s.kind==='ready'),false,'HTTP is not a decoded image');f.image.naturalWidth=640;f.image.onload();
  assert.equal(events.some(s=>s.kind==='ready'),age!==null);assert.match(f.label.textContent,age===null?/时间未提供/:/最近画面/);f.preview.stop();
 }
});

test('explicit camera preview scopes live, status and fallback frame requests without changing default endpoints', async()=>{
 const calls=[],f=fixture(async url=>{calls.push(url);return url.endsWith('/status')?new Response(JSON.stringify({completeFrames:2,frameAgeMs:0,observedFps:10})):new Response(Buffer.from([255,216,1,255,217]),{headers:{'Content-Type':'image/jpeg','X-Frame-Age-Ms':'0'}})});
 f.preview.cameraId='synthetic-secondary';f.preview.start();await flush();assert.match(f.image.src,/^\/api\/cameras\/synthetic-secondary\/live\?/);assert.equal(calls[0],'/api/cameras/synthetic-secondary/status');
 f.preview.beginSnapshot();await flush();assert.ok(calls.includes('/api/cameras/synthetic-secondary/frame'));assert.ok(!calls.includes('/api/snapshot'));f.preview.stop();
});
test('switching cameras invalidates the old request generation instead of applying another camera response',async()=>{
 const pending=[],f=fixture(url=>new Promise(resolve=>pending.push({url,resolve})));f.preview.cameraId='synthetic-a';f.preview.start();f.preview.stop();f.preview.cameraId='synthetic-b';f.preview.start();
 pending[1].resolve(new Response(JSON.stringify({cameraName:'示例B',completeFrames:2,frameAgeMs:1,observedFps:9})));await flush();pending[0].resolve(new Response('',{status:401}));await flush();
 assert.equal(f.preview.active,true);assert.match(f.image.src,/synthetic-b\/live/);assert.match(f.label.textContent,/实时画面/);f.preview.stop();assert.equal(f.timers.size,0);
});
test('camera identifiers cannot inject another endpoint or carry connection credentials',()=>{
 const f=fixture(async()=>new Response('{}'));
 for(const id of ['../media/live','camera?token=synthetic','rtsp://synthetic.invalid/live','a'.repeat(81)]){f.preview.cameraId=id;assert.throws(()=>f.preview.endpoint('live'),/invalid_camera_id/);}
});
