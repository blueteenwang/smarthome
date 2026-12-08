const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { randomInt } = require('node:crypto');
const { decodeHexDump, createPacketReader, annexBExtra, createAccessUnitAssembler, adtsFrame } = require('../rtsp-packet-stream');

/** One RTSP packet session, one local decoder. Children share a single lifecycle. */
function spawnPacketPreview({ spawn, url, width, includeAudio, rtspTransport = 'udp', onAudioUnavailable = () => {}, metadataCache = new Map() }) {
  const handle = Object.assign(new EventEmitter(), {
    pid: null, exitCode: null, killed: false,
    stdout: new PassThrough(), stderr: new PassThrough(),
  });
  const audioOutput = new PassThrough();
  handle.stdio = [null, handle.stdout, handle.stderr, audioOutput];
  const children = new Set();
  // A relay may continue sending old-session datagrams briefly after close.
  // Never reuse the metadata socket's RTP ports for the live session.
  const metadataPort = 20000 + randomInt(17000) * 2;
  const livePort = metadataPort + 1000;
  const ports = port => ['-min_port', String(port), '-max_port', String(port + 20)];
  let stopping = false, started = false, exitCode = 0, exitSignal = null, metadataTimer;
  handle.enableAudio = () => { if (started || stopping) return false; includeAudio = true; return true; };
  function finish() {
    if (!stopping || children.size || handle.exitCode !== null) return;
    clearTimeout(metadataTimer);
    handle.exitCode = exitCode;
    handle.stdout.end(); audioOutput.end(); handle.stderr.end();
    handle.emit('exit', exitCode, exitSignal);
  }
  handle.kill = (signal = 'SIGTERM') => {
    stopping = true; handle.killed = true; exitSignal = signal;
    clearTimeout(metadataTimer);
    for (const child of children) {
      if (signal !== 'SIGKILL') { child.stdin?.end(); child.stdio?.[3]?.end(); }
      try { child.kill(signal); } catch {}
    }
    finish(); return true;
  };
  function fail(message) {
    if (stopping) return;
    handle.stderr.write(message + '\n');
    exitCode = 1; handle.kill();
  }
  function child(args, stdio, onClose) {
    const process = spawn(args[0], args.slice(1), { stdio });
    children.add(process);
    process.on('error', () => fail('packet_preview_process_error'));
    process.on('close', (code) => {
      children.delete(process);
      if (!stopping) onClose(code);
      finish();
    });
    return process;
  }
  function audioDescription(stream) {
    if (!includeAudio) return null;
    if (!stream) { onAudioUnavailable('摄像头没有可用音轨，视频继续播放'); return null; }
    if (stream.codec_name === 'aac') {
      const extra = decodeHexDump(stream.extradata);
      const names = { 1: 'Main', 2: 'LC', 3: 'SSR', 4: 'LTP' };
      const rates = [96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350];
      const info = { ...stream, profile: Object.values(names).includes(stream.profile) ? stream.profile : names[extra[0] >> 3],
        sample_rate: Number(stream.sample_rate) || rates[((extra[0] & 7) << 1) | (extra[1] >> 7)],
        channels: stream.channels || ((extra[1] >> 3) & 15) };
      adtsFrame(Buffer.alloc(1), info); // validate before opening decoder inputs
      return { stream: info, format: 'aac', packet: data => adtsFrame(data, info) };
    }
    const format = { pcm_alaw: 'alaw', pcm_mulaw: 'mulaw' }[stream.codec_name];
    if (format) return { stream, format, packet: data => data };
    onAudioUnavailable('摄像头音轨格式暂不支持，视频继续播放');
    return null;
  }
  function start(metadata) {
    started = true;
    const video = metadata.streams?.find(stream => stream.codec_type === 'video');
    if (video?.codec_name !== 'h264') return fail('packet_assembly_unsupported_codec');
    let audio;
    try { audio = audioDescription(metadata.streams.find(stream => stream.codec_type === 'audio')); }
    catch { onAudioUnavailable('摄像头音轨参数不可用，视频继续播放'); audio = null; }
    const videoInput = ['-f', 'h264', '-framerate', '15', '-fpsprobesize', '0',
      '-probesize', '2000000', '-analyzeduration', '200000', '-err_detect', 'explode', '-i', 'pipe:0'];
    const audioInput = audio ? ['-f', audio.format,
      ...(audio.format === 'aac' ? [] : ['-ar', String(audio.stream.sample_rate), '-ac', String(audio.stream.channels)]),
      '-probesize', '32768', '-analyzeduration', '200000', '-i', 'pipe:3'] : [];
    const decoder = child(['ffmpeg', '-hide_banner', '-loglevel', 'warning', ...videoInput, ...audioInput,
      '-map', '0:v:0', '-an', '-vf', `setpts=N/(15*TB),scale=${width}:-2:in_range=tv:out_range=pc,format=yuvj420p`,
      '-enc_time_base', '1:1000', '-fps_mode', 'passthrough', '-threads', '2', '-q:v', '7',
      '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
      ...(audio ? ['-map', '1:a:0', '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', '-flush_packets', '1', '-f', 's16le', 'pipe:4'] : []),
    ], ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'], () => fail('packet_preview_decoder_closed'));
    handle.pid = decoder.pid;
    decoder.stdout.pipe(handle.stdout);
    decoder.stderr.on('data', data => { if (!stopping) handle.stderr.write(data); });
    decoder.stdin.on('error', () => fail('packet_preview_video_pipe_closed'));
    decoder.stdio[3].on('error', () => fail('packet_preview_audio_pipe_closed'));
    if (audio) decoder.stdio[4].pipe(audioOutput);
    const extra = annexBExtra(decodeHexDump(video.extradata));
    if (extra.length) decoder.stdin.write(extra);
    const probe = child(['ffprobe', '-v', 'error', '-nofind_stream_info', '-fflags', '+noparse+nofillin',
      '-rtsp_transport', rtspTransport,
      ...(rtspTransport === 'udp' ? [...ports(livePort), '-buffer_size', '16777216', '-reorder_queue_size', '4096', '-max_delay', '3000000'] : []),
      '-allowed_media_types', audio ? 'video+audio' : 'video',
      '-show_packets', '-show_data', '-show_entries', 'packet=codec_type,stream_index,pts_time,flags,data', '-of', 'json=compact=1', url,
    ], ['ignore', 'pipe', 'pipe'], () => fail('packet_preview_source_closed'));
    const assembler = createAccessUnitAssembler({ onFrame(frame) {
      if (decoder.stdin.writableLength > 16 * 1024 * 1024) return fail('packet_preview_video_queue_limit');
      decoder.stdin.write(frame);
    } });
    let lastVideoPacketAt = 0, lastAudioPacketAt = 0, packets = 0;
    const reader = createPacketReader({ onPacket(packet) {
      if (stopping || !packet.data) return;
      const data = decodeHexDump(packet.data);
      if (packet.stream_index === video.index) { lastVideoPacketAt = Date.now(); packets++; assembler.push(packet, data); }
      else if (audio && packet.stream_index === audio.stream.index) {
        lastAudioPacketAt = Date.now();
        if (decoder.stdio[3].writableLength > 2 * 1024 * 1024) return fail('packet_preview_audio_queue_limit');
        decoder.stdio[3].write(audio.packet(data));
      }
    } });
    probe.stdout.on('data', data => {
      if (!stopping) { try { reader.push(data); } catch { fail('packet_preview_invalid_packet'); } }
    });
    // Source errors can contain credentials: only emit fixed classifications.
    probe.stderr.on('data', data => {
      if (!stopping && /401|Unauthorized|Connection refused|timed out/i.test(String(data)))
        handle.stderr.write('packet_preview_source_connection_error\n');
    });
    handle.packetStatus = () => ({ ...assembler.stats(), packets, audioFormat: audio?.format || null, packetBufferedChars: reader.bufferedChars(), sourcePid: probe.pid,
      videoPacketAgeMs: lastVideoPacketAt ? Date.now() - lastVideoPacketAt : null,
      audioPacketAgeMs: lastAudioPacketAt ? Date.now() - lastAudioPacketAt : null,
      videoQueueBytes: decoder.stdin.writableLength, audioQueueBytes: decoder.stdio[3].writableLength });
  }
  const cached = metadataCache.get(url);
  if (cached && Date.now() - cached.at < 15 * 60 * 1000) {
    queueMicrotask(() => { if (!stopping) { try { start(cached.value); } catch { fail('packet_preview_metadata_invalid'); } } });
    return handle;
  }
  let text = '';
  const metadata = child(['ffprobe', '-v', 'error', '-rtsp_transport', rtspTransport,
    ...(rtspTransport === 'udp' ? ports(metadataPort) : []), '-nofind_stream_info', '-show_streams', '-show_data', '-of', 'json', url],
    ['ignore', 'pipe', 'pipe'], (code) => {
      clearTimeout(metadataTimer);
      if (code !== 0) return fail('packet_preview_metadata_failed');
      try {
        const value = JSON.parse(text);
        if (value.streams?.some(s => s.codec_type === 'video' && s.codec_name === 'h264')) metadataCache.set(url, { value, at: Date.now() });
        start(value);
      } catch { fail('packet_preview_metadata_invalid'); }
    });
  handle.pid = metadata.pid;
  metadata.stdout.on('data', data => {
    text += String(data);
    if (text.length > 1024 * 1024) fail('packet_preview_metadata_limit');
  });
  metadata.stderr.on('data', () => {});
  metadataTimer = setTimeout(() => fail('packet_preview_metadata_timeout'), 5000);
  metadataTimer.unref();
  return handle;
}
module.exports = { spawnPacketPreview };
