const test = require("node:test"),
  assert = require("node:assert/strict"),
  { EventEmitter } = require("node:events"),
  { PassThrough } = require("node:stream");
const { createCameraRuntime } = require("../lib/services/camera-runtime");
const { createMediaRoutes } = require("../lib/routes/media");
function processFixture(t) {
  let clock = 1000,
    watchdog;
  const timers = [],
    processes = [];
  t.mock.method(Date, "now", () => clock);
  t.mock.method(global, "setTimeout", (fn, ms) => {
    const timer = { fn, ms, unref() {} };
    timers.push(timer);
    return timer;
  });
  t.mock.method(global, "clearTimeout", (timer) => {
    const i = timers.indexOf(timer);
    if (i >= 0) timers.splice(i, 1);
  });
  t.mock.method(global, "setInterval", (fn) => {
    watchdog = fn;
    return { unref() {} };
  });
  const notices = [];
  const runtime = createCameraRuntime({
    config: { camera: {} },
    primaryCameraUrl: () => "rtsp://camera.example.invalid/stream",
    getVoicePipeline: () => ({
      onSharedAudioUnavailable: (message) => notices.push(message),
    }),
    spawn: (command, args) => {
      const ff = Object.assign(new EventEmitter(), {
        pid: 100 + processes.length,
        exitCode: null,
        killed: false,
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        stdio: [null, null, null, new PassThrough()],
        kill() {
          this.killed = true;
        },
      });
      processes.push({ ff, args });
      return ff;
    },
  });
  return {
    hub: runtime.MediaHub,
    processes,
    notices,
    timers,
    advance: (value) => {
      clock += value;
      watchdog();
    },
  };
}
const viewer = () =>
  Object.assign(new EventEmitter(), {
    write() {
      return true;
    },
  });
test("audio joining a video-only preview upgrades one shared ingest and preserves viewers", (t) => {
  const f = processFixture(t), client = viewer();
  f.hub.addVideoClient(client);
  const first = f.processes[0].ff;
  assert.equal(f.processes[0].args.includes("0:a:0?"), false);
  let received = 0;
  f.hub.subscribeAudio((chunk) => { received += chunk.length; });
  assert.equal(first.killed, true);
  assert.equal(f.processes.length, 1, "wait for the old RTSP session to exit");
  first.exitCode = 0;
  first.emit("exit", 0, "SIGTERM");
  f.timers.filter((timer) => timer.ms === 1500).at(-1).fn();
  assert.equal(f.processes.length, 2);
  assert.ok(f.processes[1].args.includes("0:a:0?"));
  assert.equal(f.hub.videoClients.has(client), true);
  f.processes[1].ff.stdio[3].emit("data", Buffer.alloc(320));
  assert.equal(received, 320);
  f.hub.subscribeAudio(() => {});
  assert.equal(f.processes.length, 2);
  assert.equal(f.processes[1].ff.killed, false);
});
test("switching away and returning within the lease keeps the same RTSP decoder", (t) => {
  const f = processFixture(t),
    client = viewer();
  f.hub.addVideoClient(client);
  assert.equal(f.processes.length, 1);
  f.hub.removeVideoClient(client);
  assert.ok(f.hub.idleTimer);
  assert.equal(f.processes[0].ff.killed, false);
  f.hub.addVideoClient(client);
  assert.equal(f.hub.idleTimer, null);
  assert.equal(f.processes.length, 1);
  const args = f.processes[0].args;
  assert.ok(Number(args[args.indexOf("-analyzeduration") + 1]) <= 500000);
});
test("preview timing counts complete images rather than partial bytes and clears on source reset", (t) => {
  const f = processFixture(t);
  f.hub.addVideoClient(viewer());
  const output = f.processes[0].ff.stdout;
  output.emit("data", Buffer.from([255, 216, 1]));
  assert.equal(f.hub.status().firstFrameMs, null);
  f.advance(250);
  output.emit("data", Buffer.from([2, 255, 217]));
  assert.equal(f.hub.status().firstFrameMs, 250);
  f.advance(400);
  output.emit("data", Buffer.from([255, 216, 1, 255, 217]));
  assert.equal(f.hub.status().maxFrameGapMs, 400);
  f.hub.resetPreviewCache();
  assert.equal(f.hub.status().firstFrameMs, null);
  assert.equal(f.hub.status().maxFrameGapMs, 0);
});
test("a stalled shared audio/video handshake retries as video-only and can publish healthy frames", (t) => {
  const f = processFixture(t);
  f.hub.subscribeAudio(() => {});
  f.hub.addVideoClient(viewer());
  assert.ok(f.processes[0].args.includes("0:a:0?"));
  f.advance(46000);
  assert.equal(f.hub.audioUnavailable, true);
  assert.equal(f.notices.length, 1);
  const first = f.processes[0].ff;
  first.exitCode = 1;
  first.emit("exit", 1, "SIGTERM");
  for (const timer of f.timers.splice(0)) timer.fn();
  assert.equal(f.processes.length, 2);
  assert.equal(f.processes[1].args.includes("0:a:0?"), false);
  f.processes[1].ff.stdout.emit(
    "data",
    Buffer.from([255, 216, 1, 2, 255, 217]),
  );
  assert.equal(f.hub.status().completeFrames, 1);
  assert.equal(f.hub.status().healthy, true);
  f.hub.resetPreviewCache();
  assert.equal(f.hub.snapshot(), null);
});
test("HTTP request completion does not detach a live viewer before its response closes", async () => {
  const clients = new Set();
  const route = createMediaRoutes({
    MediaHub: {
      boundary: "synthetic",
      addVideoClient: (res) => clients.add(res),
      removeVideoClient: (res) => clients.delete(res),
    },
    stopSnapshotDaemon() {},
  }).find((r) => r.name === "ANY /api/media/live");
  const req = Object.assign(new EventEmitter(), {
    method: "GET",
    socket: { setNoDelay() {} },
  });
  const res = Object.assign(new EventEmitter(), {
    writeHead() {},
    flushHeaders() {},
  });
  await route.handle(req, res, { pathname: "/api/media/live" });
  req.emit("end");
  req.emit("close");
  assert.equal(clients.size, 1);
  res.emit("close");
  assert.equal(clients.size, 0);
});
test("snapshot fallback uses the newest in-memory frame and permits an unchanged-frame 304", async () => {
  const bytes = Buffer.from([255, 216, 1, 2, 255, 217]),
    frame = { jpeg: bytes, at: Date.now() };
  const route = createMediaRoutes({
    MediaHub: { snapshot: () => frame },
    SNAPSHOT_PATH: "/nonexistent/synthetic-frame.jpg",
  }).find((r) => r.name === "ANY /api/snapshot");
  const makeRes = () => ({
    writeHead(code, headers) {
      this.code = code;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  });
  const first = makeRes();
  await route.handle({ headers: {} }, first, { pathname: "/api/snapshot" });
  assert.equal(first.code, 200);
  assert.deepEqual(first.body, bytes);
  assert.ok(first.headers["X-Frame-Age-Ms"]);
  const second = makeRes();
  await route.handle(
    { headers: { "if-none-match": first.headers.ETag } },
    second,
    { pathname: "/api/snapshot" },
  );
  assert.equal(second.code, 304);
  assert.equal(second.body, undefined);
});

test("preview decimates frames and survives repeated source timestamps", (t) => {
  const cp = require("node:child_process");
  if (cp.spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).error) {
    t.skip("FFmpeg not installed");
    return;
  }
  const { buildPreviewArgs } = require("../lib/rtsp-preview-profile");
  const { createMediaPreview } = require("../lib/media-preview");
  const args = buildPreviewArgs({
    url: "rtsp://camera.example.invalid/stream",
    width: 128,
    fps: 10,
    sourceFps: 30,
  });
  const vf = args[args.indexOf("-vf") + 1];
  const run = cp.spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=128x72:rate=30:duration=1",
      "-vf",
      `setpts=floor(N/6)/(30*TB),${vf}`,
      "-enc_time_base",
      "1:1000",
      "-fps_mode",
      "passthrough",
      "-vcodec",
      "mjpeg",
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    { timeout: 10000, maxBuffer: 4000000 },
  );
  assert.equal(run.status, 0, String(run.stderr));
  const preview = createMediaPreview();
  preview.push(run.stdout);
  assert.equal(preview.stats().completeFrames, 10);
});

test("a failing source backs off reconnects and widens probing only after failure", (t) => {
  const f = processFixture(t);
  f.hub.addVideoClient(viewer());
  const first = f.processes[0];
  assert.equal(
    first.args[first.args.indexOf("-analyzeduration") + 1],
    "200000",
  );
  first.ff.exitCode = 1;
  first.ff.emit("exit", 1, null);
  let timer = f.timers.find((t) => t.ms === 1500);
  assert.ok(timer);
  timer.fn();
  const second = f.processes[1];
  assert.equal(
    second.args[second.args.indexOf("-analyzeduration") + 1],
    "5000000",
  );
  second.ff.exitCode = 1;
  second.ff.emit("exit", 1, null);
  assert.ok(f.timers.some((t) => t.ms === 3000));
});
test("repeated corrupt video reconnects TCP while retaining video and audio consumers", (t) => {
  const f = processFixture(t), client = viewer();
  f.hub.subscribeAudio(() => {});
  f.hub.addVideoClient(client);
  const first = f.processes[0];
  assert.ok(first.args.includes("+discardcorrupt"));
  assert.ok(first.args.includes("explode"));
  f.hub.ffStartedAt -= 31000;
  first.ff.stderr.emit("data", Buffer.from("corrupt\ncorrupt\ncorrupt"));
  assert.equal(first.ff.killed, true);
  first.ff.exitCode = 0;
  first.ff.emit("exit", 0, "SIGTERM");
  f.timers.filter((timer) => timer.ms === 1500).at(-1).fn();
  const next = f.processes[1];
  assert.equal(next.args[next.args.indexOf("-rtsp_transport") + 1], "tcp");
  assert.ok(next.args.includes("0:a:0?"));
  assert.equal(f.hub.videoClients.has(client), true);
  f.hub.transportFallback = "tcp";
  f.hub.currentTransport = "tcp";
  f.hub.ffStartedAt -= 31000;
  next.ff.stderr.emit("data", Buffer.from("corrupt\ncorrupt\ncorrupt"));
  assert.equal(next.ff.killed, true, "damaged streams must reconnect rather than continue publishing");
});

test("UDP freezing after its first frame falls back to TCP without losing consumers", (t) => {
  const f = processFixture(t), client = viewer();
  f.hub.transportFallback = 'udp';
  f.hub.addVideoClient(client);
  const first = f.processes[0].ff;
  first.stdout.emit('data', Buffer.from([255, 216, 1, 255, 217]));
  f.advance(7000);
  assert.equal(first.killed, true);
  assert.equal(f.hub.transportFallback, 'tcp');
  first.exitCode = 0;
  first.emit('exit', 0, 'SIGTERM');
  f.timers.filter((timer) => timer.ms === 1500).at(-1).fn();
  assert.equal(f.processes[1].args[f.processes[1].args.indexOf('-rtsp_transport') + 1], 'tcp');
  assert.equal(f.hub.videoClients.has(client), true);
  f.processes[1].ff.stdout.emit('data', Buffer.from([255, 216, 1, 255, 217]));
  assert.equal(f.hub.status().healthy, true);
});

test("TCP stall reconnects TCP without requiring a decoder error", (t) => {
  const f = processFixture(t);
  f.hub.addVideoClient(viewer());
  const first = f.processes[0].ff;
  first.stdout.emit('data', Buffer.from([255, 216, 1, 255, 217]));
  assert.equal(f.hub.corruptFrames, 0);
  f.advance(7000);
  assert.equal(f.hub.transportFallback, 'tcp');
  assert.equal(first.killed, true);
  first.exitCode = 0;
  first.emit('exit', 0, 'SIGTERM');
  f.timers.filter((timer) => timer.ms === 1500).at(-1).fn();
  assert.equal(f.processes[1].args[f.processes[1].args.indexOf('-rtsp_transport') + 1], 'tcp');
});
test('sparse complete native RTP frames retain the shared ingest, but a prolonged video stall still recovers', t => {
  const f = processFixture(t); f.hub.addVideoClient(viewer());
  const child = f.processes[0].ff; child.packetStatus = () => ({ nativeRtp: true });
  child.stdout.emit('data', Buffer.from([255, 216, 1, 2, 255, 217]));
  f.advance(14000); assert.equal(child.killed, false); assert.equal(f.hub.status().awaitingSourceFrame, true);
  child.stdout.emit('data', Buffer.from([255, 216, 3, 4, 255, 217]));
  f.advance(14000); assert.equal(child.killed, false);
  f.advance(32000); assert.equal(child.killed, true);
});
