const START = Buffer.from([0, 0, 0, 1]);
const AUD = Buffer.from([0, 0, 0, 1, 9, 0xf0]);
function parseRtp(packet) {
  if (packet.length < 12 || packet[0] >> 6 !== 2) return null;
  let at = 12 + (packet[0] & 15) * 4;
  if (packet.length < at) return null;
  if (packet[0] & 16) {
    if (packet.length < at + 4) return null;
    at += 4 + packet.readUInt16BE(at + 2) * 4;
  }
  let end = packet.length;
  if (packet[0] & 32) { const padding = packet.at(-1); if (!padding || padding > end - at) return null; end -= padding; }
  if (at >= end) return null;
  return { sequence: packet.readUInt16BE(2), timestamp: packet.readUInt32BE(4), ssrc: packet.readUInt32BE(8),
    marker: !!(packet[1] & 128), payloadType: packet[1] & 127, payload: packet.subarray(at, end) };
}

/** Complete H264 access units, bounded and sequence-checked. Never decode partial GOPs. */
function createH264Depacketizer({ onFrame, extra = Buffer.alloc(0), maxBytes = 4 * 1024 * 1024 }) {
  let timestamp, previous, ssrc, nal = [], frame = [], bytes = 0, broken = false, waitingIdr = true, idr = false, hasVcl = false, nalBytes = 0;
  const stats = { packets: 0, frames: 0, droppedFrames: 0, sequenceGaps: 0, fuStarts: 0, fuEnds: 0, markers: 0, malformed: 0, payloadTypes: {}, nalTypes: {}, gapExamples: [] };
  function reset() { nal = []; frame = []; bytes = 0; nalBytes = 0; idr = false; hasVcl = false; broken = false; }
  function drop() { broken = true; waitingIdr = true; nal = []; nalBytes = 0; }
  function add(data) { frame.push(START, data); bytes += data.length + 4; if ((data[0] & 31) >= 1 && (data[0] & 31) <= 5) hasVcl = true; if ((data[0] & 31) === 5) idr = true; }
  function finishFrame() {
    if(nal.length)drop();
    if(!broken && hasVcl && frame.length && (!waitingIdr||idr)) {onFrame(Buffer.concat([AUD,...(idr?[extra]:[]),...frame]));waitingIdr=false;stats.frames++;}
    else if(hasVcl||broken)stats.droppedFrames++;
    reset();
  }
  function push(packet) {
    const r = parseRtp(packet); if (!r) { stats.malformed++; drop(); return; }
    stats.packets++;
    if (ssrc !== undefined && ssrc !== r.ssrc) { reset(); waitingIdr = true; previous = undefined; }
    ssrc = r.ssrc;
    if (previous !== undefined) {
      const delta = (r.sequence - previous) & 65535;
      if (!delta || delta > 32768) return; // duplicate or late; never splice into current NAL
      if (delta !== 1) {
        stats.sequenceGaps++;const type=r.payload[0]&31,nalType=type===28?r.payload[1]&31:type;
        stats.gapExamples.push({delta,payloadType:r.payloadType,nalType,fuStart:type===28&&Boolean(r.payload[1]&128),fuEnd:type===28&&Boolean(r.payload[1]&64),firstSlice:Boolean(r.payload[type===28?2:1]&128),atBoundary:!nal.length&&!frame.length});
        if(stats.gapExamples.length>8)stats.gapExamples.shift();drop();
      }
    }
    previous = r.sequence;
    // Some relays omit marker bits on predicted frames. A new RTP timestamp
    // closes the preceding access unit; incomplete FU data is still rejected.
    if(timestamp!==undefined && timestamp!==r.timestamp && (frame.length||nal.length))finishFrame();
    timestamp=r.timestamp;
    const data = r.payload, type = data[0] & 31;
    stats.payloadTypes[r.payloadType]=(stats.payloadTypes[r.payloadType]||0)+1;const nalType=type===28?data[1]&31:type;stats.nalTypes[nalType]=(stats.nalTypes[nalType]||0)+1;
    if (type > 0 && type < 24) {
      if (nal.length) drop();
      if (!broken) add(data);
    } else if (type === 24) {
      let at = 1;
      while (at + 2 <= data.length) {
        const length = data.readUInt16BE(at); at += 2;
        if (!length || at + length > data.length) { drop(); break; }
        if (!broken) add(data.subarray(at, at + length)); at += length;
      }
      if (at !== data.length) drop();
    } else if (type === 28 && data.length >= 3) {
      const start = !!(data[1] & 128), end = !!(data[1] & 64), header = (data[0] & 0xe0) | (data[1] & 31);
      if (start) {
        stats.fuStarts++;
        if (nal.length) drop();
        if (!broken) { nal = [Buffer.from([header])]; nalBytes = 1; }
      }
      if (end) stats.fuEnds++;
      if (!nal.length) drop();
      else {
        nal.push(data.subarray(2)); nalBytes += data.length - 2;
        if (end) { add(Buffer.concat(nal, nalBytes)); nal = []; nalBytes = 0; }
      }
    } else drop();
    if (bytes + nalBytes > maxBytes) drop();
    if (r.marker) {
      stats.markers++;
      finishFrame();
    }
  }
  return { push, stats: () => ({ ...stats, bufferedBytes: bytes + nalBytes, waitingIdr }) };
}

function aacAccessUnits(packet, { sizeLength = 13, indexLength = 3, indexDeltaLength = 3 } = {}) {
  const r = parseRtp(packet); if (!r || r.payload.length < 2) return [];
  const data = r.payload, bits = data.readUInt16BE(0), headerBytes = Math.ceil(bits / 8);
  if (bits <= 0 || headerBytes + 2 > data.length || sizeLength < 1 || sizeLength > 24) return [];
  const bitRead = (at, length) => { let value = 0; for (let i = 0; i < length; i++) value = value * 2 + ((data[2 + ((at + i) >> 3)] >> (7 - ((at + i) & 7))) & 1); return value; };
  let at = 0, payloadAt = headerBytes + 2; const units = [];
  while (at < bits) {
    const skip = units.length ? indexDeltaLength : indexLength;
    if (at + sizeLength + skip > bits) return [];
    const length = bitRead(at, sizeLength); at += sizeLength + skip;
    if (!length || payloadAt + length > data.length) return [];
    units.push(data.subarray(payloadAt, payloadAt + length)); payloadAt += length;
  }
  return payloadAt === data.length ? units : [];
}
module.exports = { parseRtp, createH264Depacketizer, aacAccessUnits };
