/** Bounded FFprobe packet decoding and RTP-timestamp H.264 assembly. No IO. */
const START = Buffer.from([0, 0, 0, 1]);
const AUD = Buffer.from([0, 0, 0, 1, 9, 0xf0]);
function decodeHexDump(value = '') {
  const chunks = [];
  let size = 0;
  for (const line of value.split('\n')) {
    if (!/^[0-9a-f]{8}:/i.test(line)) continue;
    if (parseInt(line.slice(0, 8), 16) !== size) throw Error('invalid_packet_hex_offset');
    const hex = line.slice(10, 49).replace(/\s/g, '');
    if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw Error('invalid_packet_hex');
    const chunk = Buffer.from(hex, 'hex');
    size += chunk.length;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
function createPacketReader({ onPacket, maxChars = 1024 * 1024 }) {
  let pending = '';
  return {
    push(chunk) {
      pending += chunk.toString();
      while (true) {
        const start = pending.search(/\{\s*"codec_type"/);
        if (start < 0) { pending = pending.slice(-64); return; }
        if (start) pending = pending.slice(start);
        let depth = 0, quoted = false, escape = false, end = -1;
        for (let i = 0; i < pending.length; i++) {
          const ch = pending[i];
          if (quoted) {
            if (escape) escape = false;
            else if (ch === '\\') escape = true;
            else if (ch === '"') quoted = false;
          } else if (ch === '"') quoted = true;
          else if (ch === '{') depth++;
          else if (ch === '}' && --depth === 0) { end = i + 1; break; }
        }
        if (end < 0) {
          if (pending.length > maxChars) throw Error('packet_json_limit');
          return;
        }
        if (end > maxChars) throw Error('packet_json_limit');
        const packet = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end);
        onPacket(packet);
      }
    },
    bufferedChars: () => pending.length,
  };
}
function annexBExtra(data) {
  if (data[0] !== 1) return data;
  const parts = [];
  let offset = 6;
  function units(count) {
    for (let i = 0; i < count; i++) {
      if (offset + 2 > data.length) throw Error('invalid_avcc');
      const size = data.readUInt16BE(offset); offset += 2;
      if (!size || offset + size > data.length) throw Error('invalid_avcc');
      parts.push(START, data.subarray(offset, offset + size)); offset += size;
    }
  }
  if (data.length < 7) throw Error('invalid_avcc');
  units(data[5] & 31);
  if (offset >= data.length) throw Error('invalid_avcc');
  units(data[offset++]);
  return Buffer.concat(parts);
}
function createAccessUnitAssembler({ onFrame, maxBytes = 4 * 1024 * 1024 }) {
  let timestamp = null, parts = [], bytes = 0, corrupt = false, rejected = 0, delivered = 0;
  function flush() {
    if (bytes && !corrupt) { onFrame(Buffer.concat([AUD, ...parts], bytes + AUD.length)); delivered++; }
    else if (corrupt) rejected++;
    parts = []; bytes = 0; corrupt = false;
  }
  return {
    push(packet, data) {
      const next = packet.pts_time;
      // Continuation fragments can lack PTS; retain their current access unit.
      if (next !== undefined && timestamp !== null && next !== timestamp) flush();
      if (next !== undefined) timestamp = next;
      if ((packet.flags || '').includes('C')) corrupt = true;
      if (corrupt) return;
      if (bytes + data.length > maxBytes) { corrupt = true; parts = []; bytes = 0; return; }
      parts.push(data); bytes += data.length;
    },
    stats: () => ({ bufferedBytes: bytes, rejectedAccessUnits: rejected, completeAccessUnits: delivered }),
  };
}
function adtsFrame(data, { sample_rate, channels, profile }) {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const frequency = rates.indexOf(Number(sample_rate));
  const profiles = { Main: 0, LC: 1, SSR: 2, LTP: 3 };
  const object = profiles[profile];
  const length = data.length + 7;
  if (frequency < 0 || !channels || channels > 7 || object === undefined || length > 8191)
    throw Error('unsupported_packet_audio');
  const header = Buffer.from([255, 241, (object << 6) | (frequency << 2) | (channels >> 2),
    ((channels & 3) << 6) | (length >> 11), (length >> 3) & 255, ((length & 7) << 5) | 31, 252]);
  return Buffer.concat([header, data]);
}
module.exports = { decodeHexDump, createPacketReader, annexBExtra, createAccessUnitAssembler, adtsFrame };
