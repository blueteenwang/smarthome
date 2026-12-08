const test = require('node:test'), assert = require('node:assert/strict');
const { decodeHexDump, createPacketReader, createAccessUnitAssembler, annexBExtra, adtsFrame } = require('../lib/rtsp-packet-stream');
const dump = data => Array.from({length: Math.ceil(data.length / 16)}, (_, i) =>
  (i * 16).toString(16).padStart(8, '0') + ': ' + data.subarray(i * 16, i * 16 + 16).toString('hex').match(/.{1,4}/g).join(' ').padEnd(39) + '  ignored ASCII').join('\n');
test('packet hex preserves all fragment bytes and never consumes the ASCII preview', () => {
  const data = Buffer.from(Array.from({length: 39}, (_, i) => i));
  assert.deepEqual(decodeHexDump(dump(data)), data);
  assert.throws(() => decodeHexDump('00000010: abcd'), /offset/);
});
test('packet JSON survives arbitrary chunk boundaries, nested side data and escaped braces', () => {
  const packets = [{codec_type:'video', stream_index:0, side_data_list:[{value:'a " } \\ {'}], data:dump(Buffer.from([0,0,0,1,101]))}, {codec_type:'audio', stream_index:1, data:dump(Buffer.from([1,2,3]))}];
  const input = JSON.stringify({packets}, null, 2), received = [];
  const reader = createPacketReader({onPacket: p => received.push(p)});
  for (let i = 0; i < input.length; i += 3) reader.push(Buffer.from(input.slice(i, i + 3)));
  assert.deepEqual(received, packets);
  assert.ok(reader.bufferedChars() <= 64);
});
test('incomplete oversized JSON cannot grow without a bound', () => {
  const reader = createPacketReader({onPacket(){}, maxChars:80});
  assert.throws(() => reader.push(Buffer.from('{"codec_type":"video","data":"' + 'a'.repeat(100))), /limit/);
});
test('fragments with one RTP timestamp form one frame; a new timestamp adds an access-unit delimiter', () => {
  const frames = [], assembler = createAccessUnitAssembler({onFrame: f => frames.push(f)});
  assembler.push({pts_time:'0'}, Buffer.from([0,0,0,1,101,11]));
  assembler.push({pts_time:'0'}, Buffer.from([22,33]));
  assert.equal(frames.length, 0);
  assembler.push({pts_time:'0.066667'}, Buffer.from([0,0,0,1,65,44]));
  assert.deepEqual(frames[0], Buffer.from([0,0,0,1,9,240,0,0,0,1,101,11,22,33]));
});
test('a corrupt or oversized access unit is discarded whole and does not contaminate the next frame', () => {
  const frames = [], a = createAccessUnitAssembler({onFrame: f => frames.push(f), maxBytes:8});
  a.push({pts_time:'0'}, Buffer.from([1,2,3]));
  a.push({pts_time:'0',flags:'C'}, Buffer.from([4]));
  a.push({pts_time:'1'}, Buffer.alloc(9));
  a.push({pts_time:'2'}, Buffer.from([5]));
  a.push({pts_time:'3'}, Buffer.from([6]));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].at(-1), 5);
  assert.equal(a.stats().rejectedAccessUnits, 2);
});
test('AVCC parameter sets become complete Annex B NAL units and truncated headers are rejected', () => {
  assert.deepEqual(annexBExtra(Buffer.from([1,66,0,31,255,225,0,2,103,1,1,0,2,104,2])), Buffer.from([0,0,0,1,103,1,0,0,0,1,104,2]));
  assert.throws(() => annexBExtra(Buffer.from([1,66,0,31,255,225,0,8,103])), /avcc/);
});
test('AAC access units receive an ADTS header with the real sample rate, channels and complete frame length', () => {
  const data = Buffer.alloc(300, 5), framed = adtsFrame(data, {sample_rate:'16000', channels:1, profile:'LC'});
  assert.equal((framed[2] >> 2) & 15, 8);
  assert.equal(((framed[3] & 3) << 11) | (framed[4] << 3) | (framed[5] >> 5), 307);
  assert.deepEqual(framed.subarray(7), data);
  assert.throws(() => adtsFrame(data, {sample_rate:12345, channels:1, profile:'LC'}), /unsupported/);
});
