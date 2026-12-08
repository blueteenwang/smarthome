const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createRtspSession } = require('./rtsp-control');
const { createH264Depacketizer, parseRtp, aacAccessUnits } = require('../rtp-payload');
const { adtsFrame } = require('../rtsp-packet-stream');

/** Native RTSP owns depacketization and teardown; FFmpeg only decodes local elementary streams. */
function spawnNativePreview({ spawn, url, width, includeAudio, rtspTransport = 'tcp', onAudioUnavailable = () => {}, createSession = createRtspSession }) {
  const handle = Object.assign(new EventEmitter(), { pid: null, exitCode: null, killed: false,
    stdout: new PassThrough(), stderr: new PassThrough() });
  const audioOutput = new PassThrough(); handle.stdio = [null, handle.stdout, handle.stderr, audioOutput];
  const children = new Set();
  let decoder, audioDecoder, session, stopping = false, started = false, networkClosed = false, code = 0, signal = null;
  let keyframeTimer, lastCompleteAt = Date.now();
  let video, audio, depacketizer, lastVideoAt = 0, lastAudioAt = 0, audioPackets = 0;
  function finish() {
    if (!stopping || !networkClosed || children.size || handle.exitCode !== null) return;
    handle.exitCode = code; handle.stdout.end(); handle.stderr.end(); audioOutput.end(); handle.emit('exit', code, signal);
  }
  handle.enableAudio = () => { if (started || stopping) return false; includeAudio = true; return true; };
  handle.kill = (nextSignal = 'SIGTERM') => {
    signal = nextSignal; stopping = true; clearInterval(keyframeTimer); handle.killed = true;
    Promise.resolve(session?.close()).catch(() => {}).finally(() => { networkClosed = true; finish(); });
    for (const child of children) {
      child.stdin.end();
      try { child.kill(nextSignal); } catch {}
    }
    finish(); return true;
  };
  function fail(message) {
    if (stopping) return;
    handle.stderr.write(message + '\n'); code = 1; handle.kill();
  }
  function trackChild(child, kind) {
    children.add(child);
    child.on('error', () => fail('packet_preview_decoder_error'));
    child.on('close', () => { children.delete(child); if (!stopping) fail('packet_preview_' + kind + '_closed'); finish(); });
    child.stderr.on('data', data => { if (!stopping) handle.stderr.write(data); });
    child.stdin.on('error', () => fail('packet_preview_' + kind + '_pipe_closed'));
  }
  function audioTrack(track) {
    if (!includeAudio) return null;
    if (!track) { onAudioUnavailable('摄像头没有可用音轨，视频继续播放'); return null; }
    if (track.encoding === 'MPEG4-GENERIC') {
      const extra = Buffer.from(track.fmtp.config || '', 'hex');
      const profiles = { 1: 'Main', 2: 'LC', 3: 'SSR', 4: 'LTP' };
      const stream = { profile: profiles[extra[0] >> 3], sample_rate: track.rate, channels: track.channels };
      adtsFrame(Buffer.alloc(1), stream);
      return { ...track, format: 'aac', stream };
    }
    const format = { PCMA: 'alaw', PCMU: 'mulaw' }[track.encoding];
    if (format) return { ...track, format };
    onAudioUnavailable('摄像头音轨格式暂不支持，视频继续播放'); return null;
  }
  function tracksReady(tracks) {
    if (stopping) return;
    started = true; video = tracks.find(t => t.kind === 'video');
    if (video?.encoding !== 'H264') throw new Error('packet_assembly_unsupported_codec');
    try { audio = audioTrack(tracks.find(t => t.kind === 'audio')); }
    catch { onAudioUnavailable('摄像头音轨参数不可用，视频继续播放'); audio = null; }
    const extra = Buffer.concat((video.fmtp['sprop-parameter-sets'] || '').split(',').filter(Boolean).map(s => Buffer.concat([Buffer.from([0,0,0,1]), Buffer.from(s, 'base64')])));
    decoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'warning',
      '-f', 'h264', '-framerate', '15', '-fpsprobesize', '0', '-probesize', '32', '-analyzeduration', '1',
      '-err_detect', 'explode', '-flags', 'low_delay', '-threads', '1', '-thread_queue_size', '512', '-i', 'pipe:0',
      '-map', '0:v:0', '-an', '-vf', `setpts=N/(15*TB),scale=${width}:-2:in_range=tv:out_range=pc,format=yuvj420p`,
      '-enc_time_base', '1:1000', '-fps_mode', 'passthrough', '-threads', '1', '-q:v', '7', '-flush_packets', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    handle.pid = decoder.pid;
    trackChild(decoder, 'video');
    decoder.stdout.pipe(handle.stdout);
    if (audio) {
      audioDecoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'warning', '-f', audio.format,
        ...(audio.format === 'aac' ? [] : ['-ar', String(audio.rate), '-ac', String(audio.channels)]),
        '-probesize', '32', '-analyzeduration', '1', '-i', 'pipe:0', '-vn', '-acodec', 'pcm_s16le',
        '-ar', '16000', '-ac', '1', '-flush_packets', '1', '-f', 's16le', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
      trackChild(audioDecoder, 'audio'); audioDecoder.stdout.pipe(audioOutput);
    }
    depacketizer = createH264Depacketizer({ extra, onFrame(frame) {
      lastCompleteAt = Date.now();
      if (decoder.stdin.writableLength > 16 * 1024 * 1024) return fail('packet_preview_video_queue_limit');
      decoder.stdin.write(frame);
      decoder.stdin.write(Buffer.from([0, 0, 0, 1, 9, 0xf0])); // close parser access unit even when the next picture is delayed
    } });
  }
  function packet(track, data) {
    if (stopping || !decoder) return;
    if (track === video) { lastVideoAt = Date.now(); depacketizer.push(data); }
    else if (audio && track.control === audio.control) {
      lastAudioAt = Date.now(); audioPackets++;
      if (audioDecoder.stdin.writableLength > 2 * 1024 * 1024) return fail('packet_preview_audio_queue_limit');
      const units = audio.format === 'aac' ? aacAccessUnits(data, {
        sizeLength: Number(audio.fmtp.sizelength || 13), indexLength: Number(audio.fmtp.indexlength || 3), indexDeltaLength: Number(audio.fmtp.indexdeltalength || 3),
      }) : [parseRtp(data)?.payload].filter(Boolean);
      for (const unit of units) audioDecoder.stdin.write(audio.format === 'aac' ? adtsFrame(unit, audio.stream) : unit);
    }
  }
  handle.packetStatus = () => ({ ...depacketizer?.stats(), audioPackets, nativeRtp: true, audioFormat: audio?.format || null,
    videoPacketAgeMs: lastVideoAt ? Date.now() - lastVideoAt : null, audioPacketAgeMs: lastAudioAt ? Date.now() - lastAudioAt : null,
    videoQueueBytes: decoder?.stdin.writableLength || 0, audioQueueBytes: audioDecoder?.stdin.writableLength || 0 });
  queueMicrotask(() => {
    if (stopping) { networkClosed = true; finish(); return; }
    session = createSession({ url, rtspTransport, getIncludeAudio: () => includeAudio, onTracks: tracksReady, onPacket: packet,
      onError: error => fail(error.message === 'packet_assembly_unsupported_codec' ? error.message : 'packet_preview_source_connection_error') });
    void session.start();
    keyframeTimer = setInterval(() => { if (!stopping && Date.now() - lastCompleteAt > 3000) session.requestKeyframe?.(); }, 4000);
    keyframeTimer.unref();
  });
  return handle;
}
module.exports = { spawnNativePreview };
