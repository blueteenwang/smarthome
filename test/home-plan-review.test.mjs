import test from "node:test";
import assert from "node:assert/strict";
import { SemanticPlanReview } from "../home3d/semantic-review.mjs";
function fixture() {
  const cancel = {};
  const dialog = {
    querySelector: () => cancel,
    classList: { add() {}, remove() {} },
  };
  const layout = { revision: 1, plan: { imageId: "synthetic-image" } };
  const view = Object.assign(Object.create(SemanticPlanReview.prototype), {
    running: false,
    form: { elements: { consent: { checked: true } } },
    consentDialog: dialog,
    getLayout: () => layout,
    progress: {},
    button: {},
    openReview() {
      this.opened = true;
    },
    paintProgress(job) {
      this.lastProgress = job;
    },
  });
  const errors = [],
    busy = [];
  globalThis.HomeUI = {
    busy: (_, value) => busy.push(value),
    close() {},
    error: (_, text) => errors.push(text),
  };
  return { view, errors, busy, cancel, proposal: { plan: layout.plan } };
}
test("recognition recovers a lost submission response using the same job without a second model submission", async () => {
  const { view, proposal, errors, busy } = fixture();
  let posts = 0,
    jobId;
  view.api = async (method = "GET", body, route = "") => {
    if (method === "POST") {
      posts++;
      jobId = body.requestId;
      throw Error("connection interrupted");
    }
    if (route) {
      assert.equal(route, "/jobs/" + jobId);
      return { job: { status: "completed" } };
    }
    return { proposal };
  };
  await view.run();
  assert.equal(posts, 1);
  assert.equal(view.opened, true);
  assert.equal(view.running, false);
  assert.equal(view.pendingId, null);
  assert.deepEqual(errors, []);
  assert.deepEqual(busy, [true, false]);
});
test("failed background job restores controls and leaves the current layout untouched", async () => {
  const { view, errors, cancel } = fixture();
  view.api = async () => ({
    job: { status: "failed", error: "识别已超时，未修改布局" },
  });
  await view.run();
  assert.equal(view.running, false);
  assert.equal(view.pendingId, null);
  assert.equal(cancel.textContent, "取消");
  assert.match(errors[0], /超时/);
  assert.equal(view.opened, undefined);
});
test("reopening an existing job only queries its state", async () => {
  const { view, proposal } = fixture();
  view.pendingId = "existing-job";
  view.api = async (method = "GET", body, route) => {
    assert.equal(method, "GET");
    return route ? { job: { status: "completed" } } : { proposal };
  };
  await view.run();
  assert.equal(view.opened, true);
});

test("uncertain semantic candidates are opt-in rather than selected by default", async () => {
  const { initiallySelected } = await import("../home3d/semantic-review.mjs");
  assert.equal(
    initiallySelected({ name: "虚构空间" }, { confidence: 0.95 }),
    true,
  );
  assert.equal(
    initiallySelected({ name: "待确认空间 1" }, { confidence: 0.95 }),
    false,
  );
  assert.equal(
    initiallySelected({ name: "虚构空间" }, { confidence: 0.55 }),
    false,
  );
  assert.equal(
    initiallySelected({ name: "虚构空间" }, { confidence: null }),
    false,
  );
});

test("recognition progress reports actual stages and elapsed time without fabricated percentages", async () => {
  const { progressView } = await import("../home3d/semantic-review.mjs");
  const active = progressView({ phase: "waiting_model", elapsedMs: 13000 });
  assert.equal(active.seconds, 13);
  assert.equal(active.index, 1);
  assert.match(active.title, /理解户型/);
  assert.equal(
    progressView({ phase: "validating", elapsedMs: 45000 }).index,
    4,
  );
  assert.match(
    progressView({ phase: "waiting_model", elapsedMs: 95000 }).hint,
    /接近/,
  );
  assert.match(progressView({ status: "cancelling" }).title, /取消/);
  assert.doesNotMatch(JSON.stringify(active), /%/);
});

test('review phase has its own truthful progress stage',async()=>{const {progressView}=await import('../home3d/semantic-review.mjs');const view=progressView({phase:'reviewing_model',elapsedMs:42000});assert.equal(view.index,3);assert.match(view.title,/复核/);assert.doesNotMatch(JSON.stringify(view),/%/);});
