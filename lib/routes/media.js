const fs = require("node:fs");

/** media HTTP endpoints. Dependencies are supplied by the application composition root. */
function createMediaRoutes({
  MediaHub,
  LiveCameras,
  SNAPSHOT_PATH,
  getBadFrameStreak,
  cameraProcesses,
  captureSnapshot,
  config,
  detectStreamProfile,
  getLastSnapshotTime,
  setLastSnapshotTime,
  primaryCameraUrl,
  spawn,
  stopSnapshotDaemon,
  streamConsumers,
  getStreamProfile,
}) {
  return [
    {
      name: "ANY /api/stream/profile",
      matches: (req, pathname) => pathname === "/api/stream/profile",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
        });
        return res.end(
          JSON.stringify({
            ...getStreamProfile(),
            badFrameStreak: getBadFrameStreak(),
            ageMs: getStreamProfile().detectedAt
              ? Date.now() - getStreamProfile().detectedAt
              : null,
          }),
        );
      },
    },
    {
      name: "POST /api/stream/redetect",
      matches: (req, pathname) =>
        pathname === "/api/stream/redetect" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const profile = await detectStreamProfile();
        // Also kill any running stream ffmpeg so new profile takes effect on next reconnect
        for (const child of cameraProcesses) {
          try {
            child.kill("SIGKILL");
          } catch {}
        }
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
        });
        return res.end(JSON.stringify({ ok: true, profile }));
      },
    },
    {
      name: "ANY /api/media/live",
      matches: (req, pathname) => pathname === "/api/media/live",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        stopSnapshotDaemon("shared live media hub taking over snapshots");
        res.writeHead(200, {
          "Content-Type": `multipart/x-mixed-replace; boundary=${MediaHub.boundary}`,
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          "X-Accel-Buffering": "no",
          Connection: "close",
        });
        try {
          res.flushHeaders();
          req.socket.setNoDelay(true);
        } catch (e) {}
        MediaHub.addVideoClient(res);
        const cleanup = () => MediaHub.removeVideoClient(res);
        req.on("aborted", cleanup);
        res.on("close", cleanup);
        res.on("error", cleanup);
        return;
      },
    },
    {
      name: "ANY /api/media/status",
      matches: (req, pathname) => pathname === "/api/media/status",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        const status={...MediaHub.status()};
        if(LiveCameras)status.sourceGeneration=LiveCameras.primaryStatus()?.sourceGeneration??null;
        return res.end(JSON.stringify(status));
      },
    },
    {
      name: "ANY /api/camera/live",
      matches: (req, pathname) => pathname === "/api/camera/live",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(307, {
          Location: "/api/media/live",
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      },
    },
    {
      name: "ANY /api/camera/frame",
      matches: (req, pathname) => pathname === "/api/camera/frame",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(307, {
          Location: "/api/snapshot",
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      },
    },
    {
      name: "ANY /api/snapshot",
      matches: (req, pathname) => pathname === "/api/snapshot",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const cached = MediaHub.snapshot?.();
        const stat = fs.existsSync(SNAPSHOT_PATH)
          ? fs.statSync(SNAPSHOT_PATH)
          : null;
        const useMemory = cached && Date.now() - cached.at < 3000;
        const at = useMemory ? cached.at : stat?.mtimeMs;
        if (at) {
          const etag =
            '"' +
            Math.round(at) +
            "-" +
            (useMemory ? cached.jpeg.length : stat.size) +
            '"';
          const headers = {
            "Content-Type": "image/jpeg",
            "Cache-Control": "private, no-cache",
            ETag: etag,
            "X-Frame-Age-Ms": String(Math.max(0, Math.round(Date.now() - at))),
          };
          if (req.headers["if-none-match"] === etag) {
            res.writeHead(304, headers);
            return res.end();
          }
          res.writeHead(200, headers);
          return res.end(
            useMemory ? cached.jpeg : fs.readFileSync(SNAPSHOT_PATH),
          );
        }
        res.writeHead(404);
        return res.end(JSON.stringify({ error: "No snapshot" }));
      },
    },
    {
      name: "ANY /api/stream/fmp4",
      matches: (req, pathname) => pathname === "/api/stream/fmp4",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        // Low-latency fMP4 + MSE pipeline:
        //  - 4K Baseline 5.1 from Synology ssrtspd is rejected by macOS VideoToolbox
        //    (kVTVideoDecoderBadDataErr / -12909 in Chrome/Safari).
        //  - Workaround: ultrafast re-encode to 1080p Constrained Baseline 4.0,
        //    universally accepted by VTDecoder. CPU ~18% on M-series for 4K→1080p.
        //  - frag_duration 200ms → low end-to-end delay (<1s typical).
        res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          Expires: "0",
          "X-Accel-Buffering": "no",
          Connection: "close",
        });
        try {
          res.flushHeaders();
        } catch (e) {}
        try {
          req.socket.setNoDelay(true);
        } catch (e) {}

        const rtspUrl = primaryCameraUrl();
        const ff = spawn(
          "ffmpeg",
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-fflags",
            "nobuffer+flush_packets+genpts",
            "-flags",
            "low_delay",
            "-rtsp_transport",
            "tcp",
            "-probesize",
            "500000",
            "-analyzeduration",
            "500000",
            "-rtbufsize",
            "4M",
            "-max_delay",
            "500000",
            "-i",
            rtspUrl,
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            "scale=1280:720",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "zerolatency",
            "-profile:v",
            "baseline",
            "-level",
            "4.0",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "28",
            "-g",
            "30", // keyframe every 1s @ 30fps for fast MSE startup
            "-keyint_min",
            "30",
            "-sc_threshold",
            "0",
            "-f",
            "mp4",
            "-movflags",
            "frag_keyframe+empty_moov+default_base_moof+separate_moof",
            "-frag_duration",
            "200000",
            "-reset_timestamps",
            "1",
            "-flush_packets",
            "1",
            "pipe:1",
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );

        console.log(
          `[fMP4] Client connected (pid=${ff.pid}, 1080p baseline 4.0 reencode for VTDecoder compat)`,
        );
        streamConsumers.count++;

        ff.stdout.on("data", (chunk) => {
          if (!res.write(chunk)) {
            ff.stdout.pause();
            res.once("drain", () => {
              try {
                ff.stdout.resume();
              } catch (e) {}
            });
          }
        });
        ff.stderr.on("data", (d) => {
          const s = d.toString();
          if (
            s.includes("error") ||
            s.includes("Error") ||
            s.includes("Invalid")
          ) {
            console.log(`[fMP4/ff] ${s.trim().slice(0, 200)}`);
          }
        });

        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          streamConsumers.count = Math.max(0, streamConsumers.count - 1);
          try {
            ff.kill("SIGKILL");
          } catch (e) {}
          console.log(
            `[fMP4] Client disconnected (pid=${ff.pid}, ${streamConsumers.count} remaining)`,
          );
        };
        req.on("close", cleanup);
        req.on("end", cleanup);
        ff.on("exit", () => {
          try {
            res.end();
          } catch (e) {}
        });
        return;
      },
    },
    {
      name: "GET /api/stream/codec",
      matches: (req, pathname) =>
        pathname === "/api/stream/codec" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        try {
          // ffprobe to extract codec_tag_string + profile + level for accurate MSE codec string
          const probe = spawn("ffprobe", [
            "-v",
            "error",
            "-rtsp_transport",
            "tcp",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,codec_tag_string,profile,level,width,height",
            "-of",
            "json",
            "-i",
            primaryCameraUrl(),
          ]);
          let out = "";
          let err = "";
          probe.stdout.on("data", (d) => (out += d));
          probe.stderr.on("data", (d) => (err += d));
          const timer = setTimeout(() => {
            try {
              probe.kill("SIGKILL");
            } catch (e) {}
          }, 8000);
          probe.on("close", () => {
            clearTimeout(timer);
            try {
              const info = JSON.parse(out).streams?.[0] || {};
              // Build MSE codec string for HEVC: hvc1.{profile_id}.{compat_flags}.L{level}.B0
              // profile_id: Main=1, Main10=2, MainSP=3
              // level value from ffprobe is level*30 (e.g. 4K Main L5.0 = 150)
              // NOTE: /api/stream/fmp4 outputs 1080p Constrained Baseline level 4.0
              // (re-encoded from source for VTDecoder compatibility, regardless of
              //  what the source codec is). Always return that codec string so the
              //  browser-side MSE.isTypeSupported check reflects the actual stream.
              const mse = "avc1.42E028"; // baseline + constraint_set1_flag + level 4.0
              const outWidth = 1280;
              const outHeight = 720;
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  srcCodec: info.codec_name,
                  srcProfile: info.profile,
                  srcLevel: info.level,
                  srcWidth: info.width,
                  srcHeight: info.height,
                  codec: "h264",
                  profile: "Constrained Baseline",
                  level: 40,
                  width: outWidth,
                  height: outHeight,
                  mseCodec: mse,
                  mseMime: `video/mp4; codecs="${mse}"`,
                  transcoded: true,
                }),
              );
              return;
            } catch (e) {
              res.writeHead(500, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({ error: e.message, stderr: err.slice(0, 200) }),
              );
              return;
            }
          });
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: e.message }));
        }
        return;
      },
    },
    {
      name: "ANY /api/stream",
      matches: (req, pathname) => pathname === "/api/stream",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        stopSnapshotDaemon("live stream client connected");
        const boundary = "ffmpegmjpeg";
        res.writeHead(200, {
          "Content-Type": `multipart/x-mixed-replace; boundary=${boundary}`,
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          Expires: "0",
          "X-Accel-Buffering": "no",
          Connection: "close",
        });
        // Force headers out immediately so browser starts the multipart parser
        try {
          res.flushHeaders();
        } catch (e) {}
        try {
          req.socket.setNoDelay(true);
        } catch (e) {}

        const rtspUrl = primaryCameraUrl();
        // Adaptive: prefer auto-detected profile values; fall back to config; final to defaults
        // Before profile probing succeeds, honour the explicit camera settings
        // instead of the conservative 8 FPS placeholder stored in streamProfile.
        const fps = getStreamProfile().detectedAt
          ? getStreamProfile().recommendedStreamFps
          : Math.max(8, Math.min(config.camera.streamFps || 15, 15));
        const width = getStreamProfile().detectedAt
          ? getStreamProfile().recommendedStreamWidth
          : Math.min(config.camera.streamWidth || 1280, 1280);
        const qv = String(getStreamProfile().recommendedQv || 10);

        // Low-latency ffmpeg pipeline:
        //  - probesize/analyzeduration tiny → skip the 1-2s stream-analysis phase
        //  - nobuffer + low_delay + flush_packets → don't buffer demuxer output
        //  - -r N at INPUT side decimates frames cheaply (no fps-filter buffering)
        //  - -threads 1 → no multi-frame thread queue (1 frame in = 1 frame out)
        //  - rtbufsize 1M → enough for 4K I-frames but no more
        const snapW = config.camera.snapshotWidth || 640;
        const ff = spawn(
          "ffmpeg",
          [
            "-hide_banner",
            "-loglevel",
            "error",
            // 4K RTSP access units can be much larger than the old 2M/200ms
            // low-latency window. Dropping a late slice corrupts the remainder of
            // the decoded frame (large grey blocks / stale silhouettes), so keep a
            // modest jitter buffer and favour complete frames over sub-second lag.
            "-fflags",
            "genpts+discardcorrupt",
            "-strict",
            "experimental",
            "-probesize",
            "2000000", // include a complete 4K keyframe + SPS/PPS
            "-analyzeduration",
            "1000000", // 1s startup analysis for stable timestamps
            "-rtsp_transport",
            "tcp",
            "-rtbufsize",
            "16M", // absorb large 4K I-frames and LAN jitter
            "-max_delay",
            "1000000", // favour frame integrity over minimum latency
            "-i",
            rtspUrl,
            // Output 1: live MJPEG stream to client (low-latency)
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            `scale=${width}:-2:in_range=tv:out_range=pc,fps=${fps}:round=zero,format=yuvj420p`,
            "-q:v",
            qv, // adaptive: smaller frames = faster transit
            "-threads",
            "2",
            "-fps_mode",
            "cfr",
            "-flush_packets",
            "1",
            "-f",
            "mpjpeg",
            "-boundary_tag",
            boundary,
            "pipe:1",
            // Output 2: periodic snapshot file (1 frame every 5s) for AI/rules
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            `scale=${snapW}:-2:in_range=tv:out_range=pc,fps=1/2,format=yuvj420p`,
            "-q:v",
            "5",
            "-threads",
            "1",
            "-update",
            "1",
            "-y",
            SNAPSHOT_PATH,
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );

        console.log(
          `[Stream] Client connected (pid=${ff.pid}, ${width}p@${fps}fps low-latency)`,
        );
        streamConsumers.count++;

        // Manual write loop (avoid Node's pipe high-water-mark buffering of ~16KB)
        ff.stdout.on("data", (chunk) => {
          if (!res.write(chunk)) {
            // Backpressure — pause ffmpeg until drain
            ff.stdout.pause();
            res.once("drain", () => {
              try {
                ff.stdout.resume();
              } catch (e) {}
            });
          }
        });
        ff.stderr.on("data", (d) => {
          const s = d.toString();
          if (s.includes("error") || s.includes("Error")) {
            console.log(`[Stream/ff] ${s.trim().slice(0, 200)}`);
          }
        });

        // Watch for snapshot file updates from stream's second output (every ~5s)
        // and bump lastSnapshotTime so periodic AI analysis sees fresh frames.
        let lastWatchedMtime = 0;
        const snapWatcher = setInterval(() => {
          try {
            if (fs.existsSync(SNAPSHOT_PATH)) {
              const st = fs.statSync(SNAPSHOT_PATH);
              if (st.mtimeMs > lastWatchedMtime && st.size > 5000) {
                lastWatchedMtime = st.mtimeMs;
                setLastSnapshotTime(st.mtimeMs);
              }
            }
          } catch (e) {}
        }, 2000);

        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          clearInterval(snapWatcher);
          streamConsumers.count = Math.max(0, streamConsumers.count - 1);
          try {
            ff.kill("SIGKILL");
          } catch (e) {}
          console.log(
            `[Stream] Client disconnected (pid=${ff.pid}, ${streamConsumers.count} remaining)`,
          );
        };

        req.on("close", cleanup);
        req.on("end", cleanup);
        ff.on("exit", () => {
          try {
            res.end();
          } catch (e) {}
        });
        return;
      },
    },
    {
      name: "POST /api/capture",
      matches: (req, pathname) =>
        pathname === "/api/capture" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const success = await captureSnapshot();
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({ success, timestamp: getLastSnapshotTime() }),
        );
      },
    },
  ];
}

module.exports = { createMediaRoutes };
