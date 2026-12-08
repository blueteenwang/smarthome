const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { createMediaPreview } = require('../media-preview');

/** One TCP upstream; browser, snapshots and audio share this private relay. */
function spawnRelayPreview({ spawn, url, width, includeAudio, binary, onAudioUnavailable = () => {} }) {
  const stdout = new PassThrough(), stderr = new PassThrough(), audio = new PassThrough();
  const handle = Object.assign(new EventEmitter(), { pid: null, exitCode: null, killed: false,
    stdout, stderr, stdio: [null, stdout, stderr, audio] });
  const children = new Set(), pendingFrames = new Set();
  let lastDecodeErrorAt = 0, audioFailed = false, videoDecodeErrors = 0;
  const upstreamErrors={timeout:0,authentication:0,connection:0,other:0};
  let lastUpstreamErrorAt=0;
  function inspectRelayLog(data){
    const message=String(data).replace(/(?:rtsp|rtsps|https?):\/\/[^\s"<>]+/gi,'[source]');if(!/error|warn|WRN|ERR|timeout|refused/i.test(message))return;
    const kind=/401|403|unauthori|wrong user|password/i.test(message)?'authentication':/timeout|timed out/i.test(message)?'timeout':/refused|unreachable|reset|broken pipe|closed network/i.test(message)?'connection':'other';
    upstreamErrors[kind]++;lastUpstreamErrorAt=Date.now();
  }
  function audioUnavailable() {
    if (!stopping && !audioFailed) { audioFailed = true; onAudioUnavailable("摄像头音轨暂不可用，视频继续播放"); }
  }
  let directory, listener, stopping = false, startupTimer, killTimer, finished = false;
  function finish() {
    if (finished || !stopping || children.size || listener) return;
    finished = true; clearTimeout(killTimer);
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
    handle.exitCode = 0; stdout.end(); stderr.end(); audio.end(); handle.emit('exit', 0, 'SIGTERM');
  }
  handle.kill = (signal = 'SIGTERM') => {
    if (stopping) return true;
    stopping = true; handle.killed = true; clearTimeout(startupTimer);
    for (const timer of pendingFrames) clearTimeout(timer);
    pendingFrames.clear();
    if (listener) listener.close(() => { listener = null; finish(); });
    for (const child of children) { try { child.kill(signal); } catch {} }
    killTimer = setTimeout(() => { for (const child of children) { try { child.kill('SIGKILL'); } catch {} } }, 1500);
    killTimer.unref(); finish(); return true;
  };
  function fail() { if (!stopping) { stderr.write('relay_preview_unavailable\n'); handle.kill(); } }
  function launch(command, args, kind) {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    child.on('error', kind === 'audio' ? audioUnavailable : fail);
    child.on('close', () => { children.delete(child); if (!stopping) { if (kind === 'audio') audioUnavailable(); else fail(); } finish(); });
    // Never forward relay logs: they can contain the upstream URL/credentials.
    if (kind !== 'relay') child.stderr.on('data', data => {
      if (kind === 'video' && /corrupt|missing reference|decode_slice_header|Invalid data found|error while decoding|Decoding error|out of range|missing picture|No start code|Error splitting|Invalid NAL|non-existing PPS/i.test(String(data))) {
        videoDecodeErrors++;lastDecodeErrorAt = Date.now();
        for (const timer of pendingFrames) clearTimeout(timer);
        pendingFrames.clear();
      }
      if (kind === 'audio') {
        if (/error|invalid|corrupt|failed/i.test(String(data))) { audioUnavailable(); child.kill('SIGTERM'); }
      } else if (!stopping) stderr.write(data);
    });
    else { child.stderr.on('data',inspectRelayLog);child.stdout.on('data',inspectRelayLog); }
    return child;
  }
  // Reserve an ephemeral loopback port; no relay management API or public RTSP.
  listener = net.createServer();
  listener.once('error', fail);
  listener.listen(0, '127.0.0.1', () => {
    if (stopping) return listener.close(() => { listener = null; finish(); });
    const port = listener.address().port;
    listener.close(() => {
      listener = null;
      if (stopping) return finish();
      try {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'home-camera-relay-'));
        fs.chmodSync(directory, 0o700);
        const name = crypto.randomBytes(20).toString('hex'), file = path.join(directory, 'relay.json');
        fs.writeFileSync(file, JSON.stringify({ app: { modules: ['rtsp', 'streams'] }, api: { listen: '' },
          rtsp: { listen: '127.0.0.1:' + port }, log: { level: 'warn' },
          streams: { [name]: url + '#backchannel=0#timeout=10' }, preload: { [name]: includeAudio ? 'video&audio' : 'video' } }), { mode: 0o600 });
        const relay = launch(binary, ['-config', file], 'relay'); handle.pid = relay.pid;
        const localUrl = 'rtsp://127.0.0.1:' + port + '/' + name;
        // Start consumers only after the local RTSP socket accepts connections.
        const readyAt = Date.now();
        function ready() {
          if (stopping) return;
          const socket = net.connect({ port, host: '127.0.0.1' });
          socket.setTimeout(500);
          socket.once('connect', () => { socket.destroy(); decode(localUrl); });
          socket.once('timeout', () => socket.destroy(new Error('timeout')));
          socket.once('error', () => {
            socket.destroy();
            if (Date.now() - readyAt > 5000) fail();
            else startupTimer = setTimeout(ready, 100);
          });
        }
        ready();
      } catch { fail(); }
    });
  });
  function decode(localUrl) {
    if (stopping) return;
    const base = ['-hide_banner', '-loglevel', 'warning', '-rtsp_transport', 'tcp',
      '-timeout', '10000000', '-probesize', '2000000', '-analyzeduration', '200000',
      '-fflags', '+discardcorrupt', '-err_detect', 'explode'];
    const video = launch('ffmpeg', [...base, '-i', localUrl + '?video', '-map', '0:v:0', '-an',
      '-vf', `setpts=N/(15*TB),scale=${width}:-2:in_range=tv:out_range=pc,format=yuvj420p`,
      '-enc_time_base', '1:1000', '-fps_mode', 'passthrough', '-threads', '1', '-q:v', '7',
      '-flush_packets', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'], 'video');
    const frames = createMediaPreview();
    video.stdout.on('data', data => {
      for (const jpeg of frames.push(data)) {
        if (stopping || Date.now() - lastDecodeErrorAt <= 5000 || pendingFrames.size >= 8) continue;
        // Decoder diagnostics can arrive on stderr just after stdout. Hold a
        // bounded number of whole frames so those errors can invalidate them.
        const timer = setTimeout(() => {
          pendingFrames.delete(timer);
          if (!stopping && Date.now() - lastDecodeErrorAt > 5000) stdout.write(jpeg);
        }, 200);
        pendingFrames.add(timer);
      }
    });
    if (includeAudio) {
      const decoder = launch('ffmpeg', [...base, '-i', localUrl + '?audio', '-map', '0:a:0', '-vn',
        '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', '-flush_packets', '1', '-f', 's16le', 'pipe:1'], 'audio');
      decoder.stdout.pipe(audio);
    }
  }
  handle.packetStatus = () => ({ relay: true,processes:children.size,videoDecodeErrors,lastDecodeErrorAt:lastDecodeErrorAt||null,upstreamErrors:{...upstreamErrors},lastUpstreamErrorAt:lastUpstreamErrorAt||null });
  return handle;
}
module.exports = { spawnRelayPreview };
