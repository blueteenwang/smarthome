const test = require('node:test');
const assert = require('node:assert/strict');
const { createHaCameraObservation } = require('../lib/adapters/ha-camera-observation');
const jpeg = value => Buffer.from([255, 216, value, value, 255, 217]);
function fixture(options = {}) {
  let time = 10000, key = 'synthetic-source-a';
  const observer = createHaCameraObservation({ now: () => time, sourceKey: () => key, ...options });
  return { observer, open: (entity = 'camera.synthetic', type = 'multipart/x-mixed-replace; boundary=synthetic') => observer.open(entity, key, type),
    advance: ms => { time += ms; }, source: next => { key = next; } };
}
test('two browsers observing one source do not multiply its reported frame rate', () => {
  const single = fixture(), multiple = fixture(), one = single.open(), left = multiple.open(), right = multiple.open();
  for (let i = 0; i < 10; i++) {
    one.push(jpeg(i)); left.push(jpeg(i)); right.push(jpeg(i)); single.advance(100); multiple.advance(100);
  }
  const baseline = single.observer.status('camera.synthetic'), parallel = multiple.observer.status('camera.synthetic');
  assert.equal(baseline.observedFps, 10); assert.equal(parallel.activeStreams, 2);
  assert.equal(parallel.observedFps, baseline.observedFps, 'source FPS must not scale with the number of browser connections');
  one.close(); left.close(); right.close();
});
test('an unsupported survivor cannot let a reopened JPEG stream reuse the last closed JPEG frame', () => {
  const f = fixture(), unsupported = f.open('camera.synthetic', 'video/mp4'), old = f.open();
  old.push(jpeg(1)); assert.equal(f.observer.status('camera.synthetic').healthy, true);
  old.close(); assert.equal(f.observer.status('camera.synthetic').healthy, false);
  const reopened = f.open();
  assert.equal(f.observer.read('camera.synthetic'), null, 'a connection without its first frame cannot revive the prior JPEG epoch');
  assert.equal(f.observer.status('camera.synthetic').healthy, false);
  reopened.push(jpeg(2)); assert.deepEqual(f.observer.read('camera.synthetic').jpeg, jpeg(2));
  unsupported.close(); reopened.close();
});
test('partial JPEG bytes from before reset cannot complete a frame in a new generation', () => {
  const f = fixture(), stale = f.open(); stale.push(Buffer.from([255, 216, 1]));
  f.observer.reset(); const current = f.open();
  stale.push(Buffer.from([1, 255, 217])); stale.close(); current.push(Buffer.from([1, 255, 217]));
  assert.equal(f.observer.read('camera.synthetic'), null); assert.equal(f.observer.status('camera.synthetic').completeFrames, 0);
  current.push(jpeg(2)); assert.deepEqual(f.observer.read('camera.synthetic').jpeg, jpeg(2));
  f.source('synthetic-source-b'); assert.equal(f.observer.read('camera.synthetic'), null);
  current.push(jpeg(3)); const fresh = f.open(); assert.equal(f.observer.read('camera.synthetic'), null);
  fresh.push(jpeg(4)); current.close(); assert.deepEqual(f.observer.read('camera.synthetic').jpeg, jpeg(4)); fresh.close();
});
test('entity and stream caps bound pending buffers without evicting active observations', () => {
  const f = fixture({ maxEntities: 2, maxStreams: 3, maxFrameBytes: 16 });
  const a = f.open('camera.synthetic_a'), b = f.open('camera.synthetic_b'), aSecond = f.open('camera.synthetic_a');
  const excessEntity = f.open('camera.synthetic_c'), excessStream = f.open('camera.synthetic_a');
  for (const stream of [a, b, aSecond, excessEntity, excessStream]) stream.push(Buffer.concat([Buffer.from([255, 216]), Buffer.alloc(14)]));
  assert.equal(f.observer.status('camera.synthetic_a').activeStreams, 2);
  assert.equal(f.observer.status('camera.synthetic_b').activeStreams, 1);
  assert.equal(f.observer.status('camera.synthetic_c').activeStreams, 0);
  const pending = f.observer.status('camera.synthetic_a').bufferedBytes + f.observer.status('camera.synthetic_b').bufferedBytes;
  assert.ok(pending <= 3 * 16);
  a.push(Buffer.alloc(1000)); b.push(Buffer.alloc(1000)); aSecond.push(Buffer.alloc(1000));
  assert.equal(f.observer.read('camera.synthetic_a'), null); assert.equal(f.observer.read('camera.synthetic_b'), null);
  b.close(); const replacement = f.open('camera.synthetic_c'); replacement.push(jpeg(9));
  assert.deepEqual(f.observer.read('camera.synthetic_c').jpeg, jpeg(9));
  for (const stream of [a, aSecond, excessEntity, excessStream, replacement]) stream.close();
});
