const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRtp, createH264Depacketizer, aacAccessUnits } = require('../lib/rtp-payload');
function packet(seq, payload, marker = true, timestamp = 100) {
  const header = Buffer.alloc(12); header[0] = 0x80; header[1] = 96 | (marker ? 128 : 0);
  header.writeUInt16BE(seq, 2); header.writeUInt32BE(timestamp, 4); header.writeUInt32BE(1, 8);
  return Buffer.concat([header, Buffer.from(payload)]);
}
test('RTP validates extensions and padding instead of passing headers to codecs', () => {
  assert.equal(parseRtp(Buffer.alloc(3)), null);
  const p = packet(4, [1, 2, 3]); p[0] |= 32;
  assert.equal(parseRtp(p), null); // padding length would consume all payload
  const valid = Buffer.concat([packet(5, [1, 2]), Buffer.from([0, 2])]); valid[0] |= 32;
  assert.deepEqual([...parseRtp(valid).payload], [1, 2]);
  assert.equal(parseRtp(Buffer.from([0x90, ...Buffer.alloc(11)])), null);
});
test('H264 uses complete FU-A units and marker boundaries even with repeated timestamps', () => {
  const frames = []; const d = createH264Depacketizer({ onFrame: b => frames.push(b) });
  d.push(packet(65534, [0x7c, 0x85, 1, 2], false));
  d.push(packet(65535, [0x7c, 0x45, 3, 4], true));
  d.push(packet(0, [0x61, 5], true)); // same timestamp, distinct access unit
  assert.equal(frames.length, 2);
  assert.deepEqual([...frames[0].subarray(-5)], [0x65, 1, 2, 3, 4]);
  assert.equal(d.stats().sequenceGaps, 0);
});
test('loss and partial NALs suppress corrupt frames until a complete IDR', () => {
  const frames = []; const d = createH264Depacketizer({ onFrame: b => frames.push(b) });
  d.push(packet(1, [0x65, 1]));
  d.push(packet(2, [0x7c, 0x81, 2], false));
  d.push(packet(4, [0x7c, 0x41, 4]));
  d.push(packet(5, [0x61, 5]));
  d.push(packet(6, [0x65, 6]));
  d.push(packet(6, [0x65, 6])); // duplicate must not render again
  assert.equal(frames.length, 2);
  assert.equal(d.stats().sequenceGaps, 1);
  assert.equal(d.stats().droppedFrames, 2);
});
test('H264 rejects malformed aggregation and bounds unfinished fragmented NALs', () => {
  const d = createH264Depacketizer({ onFrame: () => assert.fail('invalid frame'), maxBytes: 8 });
  d.push(packet(1, [24, 0, 8, 0x65, 1]));
  d.push(packet(2, [0x7c, 0x85, 1, 2, 3, 4, 5], false));
  d.push(packet(3, [0x7c, 0x45, 6, 7, 8, 9]));
  assert.equal(d.stats().bufferedBytes, 0);
  assert.equal(d.stats().frames, 0);
});
test('AAC strips AU headers and supports multiple complete access units', () => {
  const units = aacAccessUnits(packet(1, [0, 32, 0, 16, 0, 24, 10, 11, 20, 21, 22]));
  assert.deepEqual(units.map(b => [...b]), [[10, 11], [20, 21, 22]]);
  assert.deepEqual(aacAccessUnits(packet(1, [0, 16, 0, 32, 10])), []);
});


test('H264 flushes complete pictures on timestamp changes when a relay omits marker bits',()=>{
 const frames=[];const d=createH264Depacketizer({onFrame:f=>frames.push(f)});
 d.push(packet(1,[0x65,1],false,100));d.push(packet(2,[0x61,2],false,200));d.push(packet(3,[0x61,3],false,300));
 assert.equal(frames.length,2);assert.equal(d.stats().waitingIdr,false);
});

test('parameter sets alone are not counted as pictures at timestamp boundaries',()=>{
 const frames=[];const d=createH264Depacketizer({onFrame:f=>frames.push(f)});d.push(packet(1,[0x67,1],false,100));d.push(packet(2,[0x68,1],false,200));d.push(packet(3,[0x65,1],false,300));assert.equal(frames.length,0);d.push(packet(4,[0x61,1],true,400));assert.equal(frames.length,2);
});
