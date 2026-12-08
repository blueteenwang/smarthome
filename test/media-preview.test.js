const test = require("node:test"),
  assert = require("node:assert/strict"),
  { EventEmitter } = require("node:events");
const { createMediaPreview } = require("../lib/media-preview");
const jpeg = () => Buffer.from([0xff, 0xd8, 1, 2, 3, 4, 0xff, 0xd9]);
const client = () =>
  Object.assign(new EventEmitter(), {
    chunks: [],
    write(data) {
      this.chunks.push(data);
      return true;
    },
  });
test("late viewers immediately receive a cached complete frame without a second capture", () => {
  let now = 100;
  const preview = createMediaPreview({ now: () => now });
  const bytes = jpeg();
  preview.push(bytes.subarray(0, 3));
  assert.equal(preview.stats().completeFrames, 0);
  preview.push(bytes.subarray(3));
  const viewer = client();
  preview.add(viewer);
  assert.equal(viewer.chunks.length, 1);
  assert.ok(viewer.chunks[0].includes(bytes));
  now += 100;
  preview.push(bytes);
  assert.equal(preview.stats().observedFps, 10);
  now += 4000;
  assert.equal(preview.stats().observedFps, 0);
  const late = client();
  preview.add(late);
  assert.equal(late.chunks.length, 0, "stale cache is not presented as live");
});
test("slow viewers drop whole stale frames and resume with the newest frame after drain", () => {
  const preview = createMediaPreview(),
    slow = client(),
    fast = client();
  slow.write = function (data) {
    this.chunks.push(data);
    return false;
  };
  preview.add(slow);
  preview.add(fast);
  preview.push(jpeg());
  preview.push(jpeg());
  preview.push(jpeg());
  assert.equal(slow.chunks.length, 1);
  assert.equal(fast.chunks.length, 3);
  assert.equal(preview.stats().droppedPreviewFrames, 2);
  slow.emit("drain");
  preview.push(jpeg());
  assert.equal(slow.chunks.length, 2);
  assert.equal(fast.chunks.length, 4);
});
test("a malformed partial frame cannot grow the parser buffer without limit", () => {
  const preview = createMediaPreview({ maxFrameBytes: 32 });
  preview.push(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(40)]));
  assert.equal(preview.stats().bufferedBytes, 0);
  assert.equal(preview.stats().rejectedFrames, 1);
  preview.push(jpeg());
  assert.equal(preview.stats().completeFrames, 1);
  preview.reset();
  assert.equal(preview.snapshot(), null);
  assert.equal(preview.stats().completeFrames, 0);
});
