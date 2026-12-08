const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process");
const { createCameraRuntime } = require("../lib/services/camera-runtime");
const { createTokenUsage } = require("../lib/services/token-usage");
const { createVoicePipeline } = require("../lib/services/voice-pipeline");
const { deriveCameraProfile } = require("../lib/services/camera-profile");
test("service instances isolate camera state, voice buffers and usage counters", (t) => {
  const noSpawn = () => {
    throw Error("must not start capture while constructing");
  };
  const options = {
    config: { camera: {} },
    primaryCameraUrl: () => "",
    spawn: noSpawn,
    execFile: noSpawn,
    getVoicePipeline: () => null,
  };
  const a = createCameraRuntime(options),
    b = createCameraRuntime(options);
  a.lastSnapshotTime = 123;
  a.streamConsumers.count = 1;
  a.MediaHub.videoClients.add({});
  assert.equal(b.lastSnapshotTime, 0);
  assert.equal(b.streamConsumers.count, 0);
  assert.equal(b.MediaHub.videoClients.size, 0);
  assert.notEqual(a.streamProfile, b.streamProfile);
  const usageDir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-isolation-"));
  const first = createTokenUsage({ config: {}, filePath: path.join(usageDir, "first.sqlite") }),
    second = createTokenUsage({ config: {}, filePath: path.join(usageDir, "second.sqlite") });
  first.load(); second.load();
  t.after(() => { first.close(); second.close(); fs.rmSync(usageDir, { recursive: true, force: true }); });
  first.record("synthetic-model", "fixture", 10, 5);
  assert.equal(first.summary().totalTokens, 15);
  assert.equal(second.summary().totalTokens, 0);
  const voiceOptions = { config: {}, commands: {}, speech: {}, spawn: noSpawn };
  const v1 = createVoicePipeline(voiceOptions),
    v2 = createVoicePipeline(voiceOptions);
  v1.buffer.push(Buffer.from("fixture"));
  assert.equal(v2.buffer.length, 0);
  assert.equal(v1.running, false);
});
test("importing backend modules starts no listener, process or persistent storage", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "homesense-import-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const modules = [
    "http",
    "routes",
    "services",
    "adapters",
    "lifecycle",
  ].flatMap((folder) =>
    fs
      .readdirSync(path.join("lib", folder))
      .filter((f) => f.endsWith(".js"))
      .map((f) => path.resolve("lib", folder, f)),
  );
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      "for(const file of JSON.parse(process.argv[1]))require(file)",
      JSON.stringify(modules),
    ],
    { cwd: dir, encoding: "utf8", timeout: 3000 },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(dir), []);
});
test("camera profile handles clock-like frame rates and conservative source overrides", () => {
  const h264 = deriveCameraProfile({
    codec_name: "h264",
    width: 1920,
    height: 1080,
    r_frame_rate: "90000/1",
  });
  assert.equal(h264.fps, 15);
  assert.equal(h264.recommendedMode, "stream");
  assert.equal(
    deriveCameraProfile(
      { codec_name: "h264", width: 1920 },
      { forceSnapshotMode: true },
    ).recommendedMode,
    "snapshot",
  );
  assert.equal(
    deriveCameraProfile({ codec_name: "hevc", width: 3840 }).recommendedMode,
    "snapshot",
  );
});
