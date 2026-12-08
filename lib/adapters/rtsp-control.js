const net = require('node:net');
const dgram = require('node:dgram');
const crypto = require('node:crypto');

function parseSdp(text, base) {
  const tracks = []; let track;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('m=')) {
      const [kind, , , ...payloads] = line.slice(2).split(' ');
      track = { kind, payloads: payloads.map(Number), fmtp: {} }; tracks.push(track);
    } else if (track && line.startsWith('a=control:')) {
      track.control = new URL(line.slice(10), base.replace(/\/?$/, '/')).href;
    } else if (track && line.startsWith('a=rtpmap:')) {
      const [, payload, encoding, rate, channels] = line.match(/^a=rtpmap:(\d+) ([^/]+)\/(\d+)(?:\/(\d+))?/) || [];
      if (payload && !track.encoding) Object.assign(track, { payload: Number(payload), encoding: encoding.toUpperCase(), rate: Number(rate), channels: Number(channels || 1) });
    } else if (track && line.startsWith('a=fmtp:')) {
      const match = line.match(/^a=fmtp:(\d+) (.*)/);
      if (match && Number(match[1]) === track.payload) for (const item of match[2].split(';')) {
        const at = item.indexOf('=');
        if (at > 0) track.fmtp[item.slice(0, at).trim().toLowerCase()] = item.slice(at + 1).trim();
      }
    }
  }
  return tracks.filter(t => t.control);
}

function authorization(challenge, method, uri, username, password, count = 1, cnonce = crypto.randomBytes(12).toString('hex')) {
  if (/^Basic /i.test(challenge)) return 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  if (!/^Digest /i.test(challenge)) throw new Error('rtsp_auth_unsupported');
  const params = {};
  for (const match of challenge.slice(7).matchAll(/([\w-]+)=(?:"([^"]*)"|([^,\s]+))/g)) params[match[1].toLowerCase()] = match[2] ?? match[3];
  const algorithm = (params.algorithm || 'MD5').toUpperCase();
  if (!['MD5', 'MD5-SESS'].includes(algorithm)) throw new Error('rtsp_auth_unsupported');
  const hash = s => crypto.createHash('md5').update(s).digest('hex');
  const quote = s => '"' + String(s).replace(/["\\\r\n]/g, '') + '"';
  let ha1 = hash(`${username}:${params.realm}:${password}`);
  if (algorithm === 'MD5-SESS') ha1 = hash(`${ha1}:${params.nonce}:${cnonce}`);
  const qop = params.qop ? params.qop.split(',').map(x => x.trim()).find(x => x === 'auth') : null;
  if (params.qop && !qop) throw new Error('rtsp_auth_unsupported');
  const nc = count.toString(16).padStart(8, '0'), ha2 = hash(`${method}:${uri}`);
  const response = hash(qop ? `${ha1}:${params.nonce}:${nc}:${cnonce}:${qop}:${ha2}` : `${ha1}:${params.nonce}:${ha2}`);
  const values = { username, realm: params.realm, nonce: params.nonce, uri, response };
  if (params.opaque) values.opaque = params.opaque;
  let value = 'Digest ' + Object.entries(values).map(([k, v]) => `${k}=${quote(v)}`).join(', ');
  if (params.algorithm) value += ', algorithm=' + algorithm;
  if (qop) value += `, qop=auth, nc=${nc}, cnonce=${quote(cnonce)}`;
  else if (algorithm === 'MD5-SESS') value += ', cnonce=' + quote(cnonce);
  return value;
}

/** RTSP/1.0 control and one UDP RTP/RTCP pair per selected track. No work until start(). */
function createRtspSession({ url, includeAudio = true, getIncludeAudio = () => includeAudio, onTracks, onPacket, onError = () => {}, requestTimeoutMs = 5000, rtspTransport = 'udp' }) {
  const source = new URL(url), username = decodeURIComponent(source.username), password = decodeURIComponent(source.password);
  source.username = ''; source.password = '';
  if (source.protocol !== 'rtsp:') throw new Error('rtsp_protocol_unsupported');
  const uri = source.href, pending = new Map(), sockets = [], channels = new Map(), feedback = [], feedbackTimers = [];
  let socket, buffer = Buffer.alloc(0), sequence = 0, challenge, authCount = 0, session, aggregate = uri, keepalive, closed = false, stopping = false, closing;
  function fatal(code) { if (!closed && !stopping) { onError(new Error(code)); void close(); } }
  function request(method, target = uri, headers = {}, retry = true, timeout = requestTimeoutMs) {
    if (closed || !socket || socket.destroyed) return Promise.reject(new Error('rtsp_closed'));
    const cseq = ++sequence;
    const fields = { CSeq: cseq, 'User-Agent': 'HomeSense/1.0', ...headers };
    if (session) fields.Session = session;
    if (challenge) fields.Authorization = authorization(challenge, method, target, username, password, ++authCount);
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(cseq); reject(new Error('rtsp_request_timeout')); }, timeout);
      timer.unref(); pending.set(cseq, { resolve, reject, timer });
      socket.write(`${method} ${target} RTSP/1.0\r\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    });
    return result.then(response => {
      if (response.code === 401 && retry && response.headers['www-authenticate']) {
        challenge = response.headers['www-authenticate']; authCount = 0;
        return request(method, target, headers, false, timeout);
      }
      if (response.code < 200 || response.code >= 300) throw new Error(`rtsp_${method.toLowerCase()}_status_${response.code}`);
      return response;
    });
  }
  function ingest(chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > 2 * 1024 * 1024) return fatal('rtsp_response_limit');
    while (buffer.length) {
      if (buffer[0] === 36) {
        if (buffer.length < 4) return;
        const size = buffer.readUInt16BE(2); if (buffer.length < size + 4) return;
        const track = channels.get(buffer[1]);
        if (track && !stopping) onPacket(track, buffer.subarray(4, size + 4));
        buffer = buffer.subarray(size + 4); continue;
      }
      const at = buffer.indexOf('\r\n\r\n'); if (at < 0) return;
      const lines = buffer.subarray(0, at).toString().split('\r\n'), headers = {};
      for (const line of lines.slice(1)) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim(); }
      const length = Number(headers['content-length'] || 0);
      if (!Number.isInteger(length) || length < 0 || length > 1024 * 1024) return fatal('rtsp_response_invalid');
      if (buffer.length < at + 4 + length) return;
      const body = buffer.subarray(at + 4, at + 4 + length).toString();
      buffer = buffer.subarray(at + 4 + length);
      const waiter = pending.get(Number(headers.cseq));
      if (waiter) { clearTimeout(waiter.timer); pending.delete(Number(headers.cseq)); waiter.resolve({ code: Number(lines[0].split(' ')[1]), headers, body }); }
    }
  }
  async function bindPair(track) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const port = 20000 + crypto.randomInt(17000) * 2;
      const rtp = dgram.createSocket('udp4'), rtcp = dgram.createSocket('udp4');
      const bind = (s, p) => new Promise((resolve, reject) => { s.once('error', reject); s.bind(p, '0.0.0.0', () => { s.removeListener('error', reject); resolve(); }); });
      try { await bind(rtp, port); await bind(rtcp, port + 1); }
      catch { try { rtp.close(); } catch {} try { rtcp.close(); } catch {} continue; }
      if (stopping) { rtp.close(); rtcp.close(); throw new Error('rtsp_closed'); }
      sockets.push(rtp, rtcp); rtp.setRecvBufferSize(16 * 1024 * 1024);
      rtp.on('error', () => fatal('rtsp_rtp_socket_error')); rtcp.on('error', () => fatal('rtsp_rtcp_socket_error'));
      const receiverId = crypto.randomBytes(4);
      let senderId = 0, highest = 0, cycles = 0, previous, lastSr = 0, lastSrAt = 0, peer;
      const receiverReport = () => {
        if (!peer || !senderId || stopping) return;
        const report = Buffer.alloc(32); report[0] = 0x81; report[1] = 201; report.writeUInt16BE(7, 2);
        receiverId.copy(report, 4); report.writeUInt32BE(senderId, 8);
        report.writeUInt32BE((cycles + highest) >>> 0, 16); report.writeUInt32BE(lastSr, 24);
        report.writeUInt32BE(lastSrAt ? Math.min(0xffffffff, Math.floor((Date.now() - lastSrAt) * 65.536)) : 0, 28);
        const cname = Buffer.from('homesense'), sdes = Buffer.alloc(24);
        sdes[0] = 0x81; sdes[1] = 202; sdes.writeUInt16BE(5, 2); receiverId.copy(sdes, 4);
        sdes[8] = 1; sdes[9] = cname.length; cname.copy(sdes, 10);
        rtcp.send(Buffer.concat([report, sdes]), peer.port, peer.address, () => {});
      };
      track.setRtcpPeer = value => { peer = value; };
      rtp.on('message', packet => {
        if (stopping || packet.length < 12 || packet[0] >> 6 !== 2) return;
        const seq = packet.readUInt16BE(2); senderId = packet.readUInt32BE(8);
        if (previous !== undefined && previous > 65000 && seq < 1000) cycles += 65536;
        previous = seq; highest = seq; onPacket(track, packet);
      });
      rtcp.on('message', (data, remote) => {
        peer = remote;
        if (data.length >= 20 && data[1] === 200) {
          senderId = data.readUInt32BE(4); lastSr = data.readUInt32BE(10); lastSrAt = Date.now(); receiverReport();
        }
      });
      feedbackTimers.push(setInterval(receiverReport, 5000));
      feedback.push(() => {
        if (!peer || !senderId || stopping || track.kind !== 'video') return;
        const pli = Buffer.alloc(12); pli[0] = 0x81; pli[1] = 206; pli.writeUInt16BE(2, 2);
        receiverId.copy(pli, 4); pli.writeUInt32BE(senderId, 8);
        rtcp.send(pli, peer.port, peer.address, () => {});
      });
      return port;
    }
    throw new Error('rtsp_udp_bind_failed');
  }
  async function start() {
    try {
      socket = net.createConnection({ host: source.hostname, port: Number(source.port || 554) });
      socket.on('data', ingest); socket.on('error', () => fatal('rtsp_control_socket_error'));
      socket.on('close', () => fatal('rtsp_control_closed'));
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { reject(new Error('rtsp_connect_timeout')); socket.destroy(); }, requestTimeoutMs);
        socket.once('connect', () => { clearTimeout(timer); resolve(); });
        socket.once('error', () => { clearTimeout(timer); reject(new Error('rtsp_connect_error')); });
        socket.once('close', () => { clearTimeout(timer); reject(new Error('rtsp_closed')); });
      });
      const described = await request('DESCRIBE', uri, { Accept: 'application/sdp' });
      const base = described.headers['content-base'] || uri.replace(/\/?$/, '/');
      aggregate = new URL(base).href;
      const tracks = parseSdp(described.body, base).filter(t => t.kind === 'video' || (getIncludeAudio() && t.kind === 'audio'));
      // All controls use this already-authenticated TCP connection; never dial SDP hosts.
      for (const track of tracks) {
        const target = new URL(track.control); target.username = ''; target.password = '';
        track.control = target.href;
      }
      await onTracks(tracks);
      let timeoutSeconds = 60;
      for (const [index, track] of tracks.entries()) {
        const channel = index * 2;
        const port = rtspTransport === 'tcp' ? null : await bindPair(track);
        if (rtspTransport === 'tcp') channels.set(channel, track);
        const transport = rtspTransport === 'tcp' ? `RTP/AVP/TCP;unicast;interleaved=${channel}-${channel + 1}` : `RTP/AVP/UDP;unicast;client_port=${port}-${port + 1}`;
        const setup = await request('SETUP', track.control, { Transport: transport });
        const serverPort = setup.headers.transport?.match(/server_port=(\d+)-(\d+)/i);
        if (serverPort) track.setRtcpPeer?.({ address: socket.remoteAddress, port: Number(serverPort[2]) });
        const value = setup.headers.session || session || '';
        session = value.split(';')[0]; timeoutSeconds = Number(value.match(/timeout=(\d+)/i)?.[1]) || timeoutSeconds;
      }
      await request('PLAY', aggregate, { Range: 'npt=0.000-' });
      keepalive = setInterval(() => { request('GET_PARAMETER', aggregate, { 'Content-Length': 0 }).catch(error => {
        if (/status_(405|501)$/.test(error.message)) return request('OPTIONS', aggregate);
        throw error;
      }).catch(() => fatal('rtsp_keepalive_failed')); }, Math.min(20000, Math.max(1000, timeoutSeconds * 400)));
      keepalive.unref();
    } catch (error) { fatal(/^(rtsp_[a-z_0-9]+|packet_assembly_unsupported_codec)$/.test(error.message) ? error.message : 'rtsp_start_failed'); }
  }
  function close() {
    if (closing) return closing;
    stopping = true; clearInterval(keepalive);
    feedbackTimers.forEach(clearInterval);
    closing = (async () => {
      if (session && socket && !socket.destroyed) { try { await request('TEARDOWN', aggregate, {}, true, 750); } catch {} }
      closed = true;
      for (const value of pending.values()) { clearTimeout(value.timer); value.reject(new Error('rtsp_closed')); }
      pending.clear();
      for (const s of sockets) { try { s.close(); } catch {} }
      socket?.destroy(); buffer = Buffer.alloc(0);
    })();
    return closing;
  }
  return { start, close, requestKeyframe: () => feedback.forEach(send => send()) };
}
module.exports = { createRtspSession, parseSdp, authorization };
