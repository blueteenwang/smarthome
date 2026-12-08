const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const M = require("../home-layout-model"),
  { normalizeSemanticPlan } = require("../lib/home-plan-semantic"),
  {
    createHomePlanUnderstanding,
  } = require("../lib/services/home-plan-understanding");
const plan = {
  imageId: "00000000-0000-0000-0000-000000000000",
  x: 2,
  z: 3,
  width: 10,
  depth: 8,
  rotation: 30,
  opacity: 0.7,
};
const candidate = (
  name = "虚构房间",
  polygon = [
    [100, 100],
    [450, 100],
    [450, 900],
    [100, 900],
  ],
) => ({ name, polygon, kind: "living", confidence: 0.8, note: "虚构空间说明" });
const {encodeReviewPng}=require('../lib/adapters/plan-review-png');
const image = () => encodeReviewPng({width:1,height:1,rgba:Buffer.alloc(4,255)});
function fixture(t, response, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "semantic-plan-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let calls = 0,
    requestBody;
  const records = [];
  const layout = { ...M.empty(), revision: 2, plan };
  const store = {
    get: () => structuredClone(layout),
    image: (id) => {
      assert.equal(id, plan.imageId);
      return image();
    },
  };
  const config = {
    ai: {
      baseUrl: "https://model.example.invalid/v1/chat/completions",
      apiKey: "synthetic-secret-only",
      model: "fixture-vision",
      deployment: "remote",
    },
    homeAssistant: { token: "must-never-send", url: "private-fixture" },
  };
  const service = createHomePlanUnderstanding({
    ...options,
    config,
    store,
    dataDir,
    TokenUsage: { recordFromResponse: (...args) => records.push(args) },
    request: async (url, options) => {
      calls++;
      requestBody = options;
      assert.equal(
        options.headers.Authorization,
        "Bearer synthetic-secret-only",
      );
      return response
        ? response(options)
        : new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      rooms: [candidate()],
                      uncertainties: [],
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 20, completion_tokens: 30 },
            }),
            { status: 200 },
          );
    },
  });
  return {
    service,
    records,
    dataDir,
    layout,
    get calls() {
      return calls;
    },
    get body() {
      return requestBody;
    },
  };
}
test("semantic normalization validates individual polygons and rejects overlapping or invalid candidates", () => {
  const result = normalizeSemanticPlan(
    {
      rooms: [
        candidate(),
        candidate("虚构重叠"),
        candidate("虚构越界", [
          [0, 0],
          [1100, 0],
          [1100, 100],
        ]),
      ],
      uncertainties: ["虚构区域需核对"],
    },
    plan,
  );
  assert.equal(result.rooms.length, 1);
  assert.equal(result.rejected, 2);
  assert.equal(result.rooms[0].spaceId, null);
  assert.equal(result.rooms[0].rotation, 30);
  assert.ok(result.warnings.length);
  assert.throws(
    () =>
      normalizeSemanticPlan(
        {
          rooms: [
            candidate("毫米坐标", [
              [1000, 2000],
              [3000, 2000],
              [3000, 5000],
            ]),
          ],
        },
        plan,
      ),
    /校验/,
  );
  assert.throws(() => normalizeSemanticPlan({ rooms: [] }, plan), /清单/);
});
test("semantic analysis requires explicit consent and a current revision before any model request", async (t) => {
  const f = fixture(t);
  await assert.rejects(f.service.analyze({ plan, revision: 2 }), /同意/);
  await assert.rejects(
    f.service.analyze({ plan, revision: 1, consent: true }),
    (e) => e.status === 409,
  );
  assert.equal(f.calls, 0);
  assert.equal(f.service.get().proposal, null);
});
test("semantic analysis sends only the chosen image and prompt, records usage and saves a private proposal without changing layout", async (t) => {
  const f = fixture(t);
  const before = JSON.stringify(f.layout),
    p = await f.service.analyze({ plan, revision: 2, consent: true });
  assert.equal(p.rooms.length, 1);
  assert.equal(f.calls, 2);
  assert.equal(p.verification.status, "completed");
  const body = JSON.parse(f.body.body);
  assert.equal(body.model, "fixture-vision");
  assert.ok(
    body.messages[0].content[1].image_url.url.startsWith(
      "data:image/png;base64,",
    ),
  );
  assert.equal(f.body.body.includes("must-never-send"), false);
  assert.equal(f.body.body.includes("synthetic-secret-only"), false);
  assert.equal(f.records[0][1], "floorplan_understanding");
  assert.equal(JSON.stringify(f.layout), before);
  assert.equal(f.service.get().proposal.rooms.length, 1);
  const file = path.join(f.dataDir, "home3d-data/semantic-proposal.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(
    fs.readFileSync(file, "utf8").includes("synthetic-secret-only"),
    false,
  );
  assert.equal(
    fs.existsSync(path.join(f.dataDir, "home3d-data/layout.json")),
    false,
  );
});
test("malformed model geometry and provider failures cannot replace a layout or expose provider secrets", async (t) => {
  const f = fixture(
    t,
    () =>
      new Response(
        JSON.stringify({
          error: { message: "private-fixture-provider-secret" },
        }),
        { status: 403 },
      ),
  );
  await assert.rejects(
    f.service.analyze({ plan, revision: 2, consent: true }),
    (e) =>
      !e.message.includes("private-fixture-provider-secret") &&
      e.status === 502,
  );
  assert.equal(f.service.get().proposal, null);
  assert.equal(f.records.length, 1);
  assert.equal(f.service.get().running, false);
});
test("semantic requests reject concurrency and abort without saving a proposal", async (t) => {
  let finish;
  const f = fixture(
    t,
    (options) =>
      new Promise((resolve, reject) => {
        finish = () => resolve(new Response("{}"));
        options.signal.addEventListener(
          "abort",
          () => reject(Error("provider abort")),
          { once: true },
        );
      }),
  );
  const controller = new AbortController(),
    pending = f.service.analyze({
      plan,
      revision: 2,
      consent: true,
      signal: controller.signal,
    });
  await assert.rejects(
    f.service.analyze({ plan, revision: 2, consent: true }),
    (e) => e.status === 409,
  );
  controller.abort();
  await assert.rejects(pending, (e) => e.status === 408);
  assert.equal(f.service.get().running, false);
  assert.equal(f.service.get().proposal, null);
  assert.equal(f.calls, 1);
  assert.equal(typeof finish, "function");
});
test("semantic rebuilding merges fragments and preserves world device coordinates while parking uncovered placements", () => {
  const room = (id, name, x) => ({
    id,
    name,
    spaceId: null,
    x,
    z: 0,
    rotation: 0,
    height: 2.7,
    color: "#40586b",
    points: [
      { x: -1, z: -1 },
      { x: 1, z: -1 },
      { x: 1, z: 1 },
      { x: -1, z: 1 },
    ],
    openings: [],
  });
  const old = {
    ...M.empty(),
    rooms: [
      room("fragment-a", "虚构碎片一", -1),
      room("fragment-b", "虚构碎片二", 1),
      room("outside", "虚构其他", 8),
    ],
    devices: [
      {
        entityId: "light.fixture",
        roomId: "fragment-a",
        x: 0,
        z: 0,
        y: 2,
        rotation: 20,
      },
      {
        entityId: "switch.fixture",
        roomId: "outside",
        x: 0,
        z: 0,
        y: 0,
        rotation: 0,
      },
    ],
  };
  const full = {
    ...room("full", "虚构客厅", 0),
    points: [
      { x: -2, z: -1 },
      { x: 2, z: -1 },
      { x: 2, z: 1 },
      { x: -2, z: 1 },
    ],
  };
  const result = M.rebuildRoomLayout(
    old,
    [full],
    [{ id: "synthetic-area", name: "虚构客厅" }],
  );
  assert.equal(result.layout.rooms.length, 1);
  assert.equal(result.layout.rooms[0].spaceId, "synthetic-area");
  assert.equal(result.unplaced, 1);
  assert.equal(result.layout.devices[0].roomId, "full");
  assert.equal(result.layout.devices[0].x, -1);
  assert.equal(result.layout.devices[0].rotation, 20);
  assert.equal(old.rooms.length, 3);
  assert.equal(old.devices.length, 2);
});

test("evaluation reports require a matching proposal and cannot reuse stale validation", async (t) => {
  const f = fixture(t);
  const p = await f.service.analyze({ plan, revision: 2, consent: true });
  const dir = path.join(f.dataDir, "home3d-data");
  fs.writeFileSync(
    path.join(dir, "evaluation.json"),
    JSON.stringify({
      imageId: p.imageId,
      proposalGeneratedAt: p.generatedAt,
      accepted: { passed: false, meanIoU: 0.2 },
    }),
  );
  fs.writeFileSync(
    path.join(dir, "evaluation-report.html"),
    "<html>synthetic report</html>",
  );
  assert.equal(f.service.get().evaluation.accepted.passed, false);
  assert.equal(f.service.evaluationReport(), "<html>synthetic report</html>");
  fs.writeFileSync(
    path.join(dir, "evaluation.json"),
    JSON.stringify({
      imageId: p.imageId,
      proposalGeneratedAt: p.generatedAt - 1,
    }),
  );
  assert.equal(f.service.get().evaluation, null);
  assert.throws(
    () => f.service.evaluationReport(),
    (e) => e.status === 404,
  );
});


test("background recognition returns immediately, deduplicates retries and enforces a deadline even when the provider ignores abort", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const f = fixture(t, () => new Promise(() => {}), { timeoutMs: 25 });
  const requestId = "11111111-1111-4111-8111-111111111111";
  const input = { plan, revision: 2, consent: true, requestId };
  assert.equal(f.service.startJob(input).status, "running");
  assert.equal(f.service.startJob(input).id, requestId);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.calls, 1);
  assert.throws(() => f.service.startJob({ ...input, requestId: "22222222-2222-4222-8222-222222222222" }), { status: 409 });
  t.mock.timers.tick(50);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.service.get().running, false);
  assert.equal(f.service.get().job.status, "failed");
  assert.match(f.service.get().job.error, /超时/);
  assert.equal(f.service.get().proposal, null);
  assert.equal(f.records.length, 1);
  assert.equal(f.records[0][2], null);
  assert.equal(f.records[0][3].statusCode, 499);
});

test("background cancellation stops a stalled response body without changing layout", async (t) => {
  const f = fixture(t, () => ({ok: true, status: 200, body: {
    async *[Symbol.asyncIterator]() { await new Promise(() => {}); }
  }}));
  const requestId = "33333333-3333-4333-8333-333333333333";
  f.service.startJob({ plan, revision: 2, consent: true, requestId });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.service.get().job.phase, "reading_response");
  f.service.cancelJob(requestId);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.service.get().job.status, "cancelled");
  assert.equal(f.service.get().running, false);
  assert.equal(f.service.get().proposal, null);
  assert.equal(f.layout.rooms.length, 0);
});

test("background completion publishes a review proposal once and never retries a billed request", async (t) => {
  const f = fixture(t);
  const input = { plan, revision: 2, consent: true, requestId: "44444444-4444-4444-8444-444444444444" };
  assert.throws(() => f.service.startJob({ ...input, consent: false }), {status: 400});
  f.service.startJob(input);
  for (let i = 0; i < 20 && f.service.get().running; i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.service.get().job.status, "completed");
  assert.ok(f.service.get().proposal);
  assert.equal(f.service.startJob(input).status, "completed");
  assert.equal(f.calls, 2);
  assert.equal(f.records.length, 2);
  assert.equal(f.records[1][1], "floorplan_verification");
});


test("legacy recognition drafts remain readable without background billing or rewriting saved evidence", (t) => {
  const f=fixture(t),folder=path.join(f.dataDir,"home3d-data"),file=path.join(folder,"semantic-proposal.json");
  fs.mkdirSync(folder,{recursive:true});
  const old=JSON.stringify({version:1,rooms:[],warnings:[],imageId:plan.imageId,generatedAt:1});
  fs.writeFileSync(file,old);const before=JSON.stringify(f.layout),state=f.service.get();
  assert.match(state.proposal.warnings.join(" "),/旧识别流程/);
  assert.equal(fs.readFileSync(file,"utf8"),old);assert.equal(f.calls,0);assert.equal(f.records.length,0);assert.equal(JSON.stringify(f.layout),before);
});
