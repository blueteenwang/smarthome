const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { authorization, parseSdp, createRtspSession } = require('../lib/adapters/rtsp-control');

test('RTSP Digest qop authentication matches the standard MD5 example', () => {
  const result = authorization('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"',
    'GET', '/dir/index.html', 'Mufasa', 'Circle Of Life', 1, '0a4f113b');
  assert.match(result, /response="6629fae49393a05397450978507c4ef1"/);
  assert.match(result, /nc=00000001/);
  assert.throws(() => authorization('Digest realm="x", nonce="n", qop="auth-int"', 'GET', '/', 'u', 'p'), /unsupported/);
});
test('SDP keeps codec and track parameters together and resolves a base without trailing slash', () => {
  const tracks = parseSdp('v=0\r\na=control:*\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1;sprop-parameter-sets=Z2Q=,aA==\r\na=control:track1\r\nm=audio 0 RTP/AVP 97\r\na=rtpmap:97 MPEG4-GENERIC/16000/1\r\na=fmtp:97 config=1408;sizeLength=13;indexLength=3\r\na=control:track2', 'rtsp://127.0.0.1/session');
  assert.equal(tracks[0].control, 'rtsp://127.0.0.1/session/track1');
  assert.equal(tracks[1].fmtp.config, '1408');
  assert.equal(tracks[1].rate, 16000);
});
test('one control connection handles challenged auth, aggregate PLAY and awaited TEARDOWN', async () => {
  const requests = []; let connections = 0;
  const server = net.createServer(socket => {
    connections++; let buffer = '';
    socket.on('data', chunk => {
      buffer += chunk;
      while (buffer.includes('\r\n\r\n')) {
        const end = buffer.indexOf('\r\n\r\n'), text = buffer.slice(0, end); buffer = buffer.slice(end + 4);
        const [method, uri] = text.split(' '), cseq = text.match(/CSeq: (\d+)/i)[1];
        requests.push({ method, uri, text });
        let code = 200, headers = '', body = '';
        if (!text.includes('Authorization:')) { code = 401; headers = 'WWW-Authenticate: Digest realm="fixture", nonce="fixture-nonce"\r\n'; }
        else if (method === 'DESCRIBE') {
          headers = 'Content-Base: rtsp://relay.invalid/aggregate/\r\n';
          body = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=control:track1\r\n';
        } else if (method === 'SETUP') headers = 'Session: fixture-session;timeout=60\r\n';
        const response = `RTSP/1.0 ${code} Fixture\r\nCSeq: ${cseq}\r\n${headers}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
        // Split response arbitrarily to exercise framing independently of TCP boundaries.
        socket.write(response.slice(0, 19)); socket.write(response.slice(19));
      }
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const errors = []; let resolveTracks; const ready = new Promise(r => { resolveTracks = r; });
  const session = createRtspSession({ url: `rtsp://USER:PASSWORD@127.0.0.1:${server.address().port}/live`,
    onTracks: tracks => { resolveTracks(tracks); }, onPacket: () => {}, onError: e => errors.push(e.message) });
  await session.start(); await ready; await session.close(); await session.close();
  await new Promise(resolve => server.close(resolve));
  assert.equal(connections, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests.map(r => r.method), ['DESCRIBE', 'DESCRIBE', 'SETUP', 'PLAY', 'TEARDOWN']);
  assert.equal(requests.find(r => r.method === 'PLAY').uri, 'rtsp://relay.invalid/aggregate/');
  assert.equal(requests.find(r => r.method === 'SETUP').uri, 'rtsp://relay.invalid/aggregate/track1');
  assert.ok(requests.every(r => !r.uri.includes('USER:PASSWORD')));
  assert.match(requests.find(r => r.method === 'PLAY').text, /Range: npt=0.000-/);
});
