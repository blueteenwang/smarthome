/** Pure preview command builder. Never opens a camera or inspects host hardware. */
function buildPreviewArgs({
  url,
  width = 960,
  fps = 10,
  rtspTransport = "tcp",
  highResolutionSource = false,
  includeAudio = false,
  sourceFps = fps,
  probeSeconds = 0.2,
}) {
  return [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-fflags",
    "+discardcorrupt",
    "-err_detect",
    "explode",
    // Keep source timestamps out of preview pacing. Some relays deliver valid
    // images with discontinuous RTP clocks, which can starve the fps filter.
    "-fpsprobesize",
    "0",
    ...(!includeAudio ? ["-allowed_media_types","video"] : []),
    "-probesize",
    probeSeconds > 5 ? "20000000" : "5000000",
    "-analyzeduration",
    String(Math.max(0.2, Math.min(25, probeSeconds)) * 1000000),
    "-rtsp_transport",
    rtspTransport,
    ...(rtspTransport === "udp"
      ? [
          "-buffer_size",
          "16777216",
          "-reorder_queue_size",
          "4096",
          "-rtbufsize",
          "64M",
          "-max_delay",
          "3000000",
        ]
      : []),
    "-use_wallclock_as_timestamps",
    "1",
    "-i",
    url,
    "-map",
    "0:v:0",
    "-an",
    "-vf",
    // MJPEG has no playback clock. Give every selected image a unique encoder
    // timestamp: RTSP wallclock timestamps can repeat when packets arrive in a
    // burst, which otherwise makes the MJPEG encoder terminate with EINVAL.
    `select='not(mod(n,${Math.max(1, Math.ceil(sourceFps / fps))}))',setpts=N/(${fps}*TB),scale=${width}:-2:in_range=tv:out_range=pc,format=yuvj420p`,
    "-enc_time_base",
    "1:1000",
    "-q:v",
    "7",
    "-threads",
    "2",
    "-thread_type",
    "slice",
    "-fps_mode",
    "passthrough",
    "-flush_packets",
    "1",
    "-f",
    "image2pipe",
    "-vcodec",
    "mjpeg",
    "pipe:1",
    // A separate child-process fd carries raw mono PCM while retaining the
    // same RTSP input session. The optional map keeps video usable on cameras
    // that expose no audio track.
    ...(includeAudio
      ? [
          "-map",
          "0:a:0?",
          "-vn",
          "-acodec",
          "pcm_s16le",
          "-ar",
          "16000",
          "-ac",
          "1",
          "-fflags",
          "nobuffer",
          "-flush_packets",
          "1",
          "-f",
          "s16le",
          "pipe:3",
        ]
      : []),
  ];
}
module.exports = { buildPreviewArgs };
