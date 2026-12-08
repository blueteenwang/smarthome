const { buildPreviewArgs } = require("../rtsp-preview-profile");
const { createMediaPreview } = require("../media-preview");
const { spawnRelayPreview } = require("../adapters/go2rtc-preview");
const { spawnNativePreview } = require("../adapters/rtsp-native-preview");
const { deriveCameraProfile } = require("./camera-profile");
const fs = require("node:fs");
const url = require("node:url");

/** Owns capture locks, source profile and media hub for one application instance. */
function createCameraRuntime({
  AUDIO_PATH,
  CameraRegistry,
  SNAPSHOT_PATH,
  config,
  exec,
  execFile,
  primaryCameraUrl,
  spawn,
  getVoicePipeline,
  snapshotFallback = true,
}) {
  // ============ RTSP Unified Capture (Video + Audio) ============
  let lastSnapshotTime = 0;
  let isCapturing = false;
  let captureFailCount = 0;
  const streamConsumers = { count: 0 }; // tracks /api/stream consumers to avoid RTSP contention
  let isSnapshotRefreshing = false; // fast snapshot-only capture mutex
  let snapshotRefreshProcess = null;

  // ============ Auto-Adaptive Stream Profile ============
  // Detected at startup + on bad-frame recovery. Drives stream mode/width/fps decisions
  // so the dashboard adapts to whatever the camera is currently configured to output.
  let streamProfile = {
    codec: null,
    width: null,
    height: null,
    fps: null,
    isHEVC: false,
    is4K: false,
    recommendedMode: "snapshot", // 'snapshot' (poll latest jpeg) or 'stream' (live MJPEG)
    recommendedStreamWidth: 720,
    recommendedStreamFps: 8,
    recommendedQv: 10,
    recommendedSnapshotIntervalMs: 3000,
    detectedAt: 0,
    reason: "pending",
  };

  const deriveProfile = (stream) => deriveCameraProfile(stream, config.camera);

  function detectStreamProfile() {
    return new Promise((resolve) => {
      const url = primaryCameraUrl();
      if (!url) return resolve(streamProfile);
      execFile(
        "ffprobe",
        [
          "-v",
          "error",
          "-rtsp_transport",
          "tcp",
          "-timeout",
          "8000000",
          "-analyzeduration",
          "25000000",
          "-probesize",
          "20000000",
          "-i",
          url,
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=codec_name,width,height,r_frame_rate",
          "-of",
          "json",
        ],
        { timeout: 35000, killSignal: "SIGKILL" },
        (err, stdout) => {
          if (err || !stdout) {
            console.warn("[Profile] probe failed; retaining previous profile");
            return resolve(streamProfile);
          }
          try {
            const data = JSON.parse(stdout);
            if (!data.streams || !data.streams[0])
              throw new Error("no video stream");
            const next = deriveProfile(data.streams[0]);
            const changed =
              streamProfile.codec !== next.codec ||
              streamProfile.width !== next.width ||
              streamProfile.height !== next.height ||
              streamProfile.fps !== next.fps;
            streamProfile = next;
            console.log(
              `[Profile]${changed ? " 🔄 CHANGED" : ""} ${next.codec} ${next.width}x${next.height}@${next.fps}fps → mode=${next.recommendedMode} ${next.recommendedStreamWidth}p@${next.recommendedStreamFps}fps q=${next.recommendedQv} (${next.reason})`,
            );
            // The boot-time compatibility hint may start UDP before the real source
            // dimensions are known. If probing reveals a smaller stream and UDP has
            // not produced a frame, immediately retry the fast TCP profile.
            if (
              typeof MediaHub !== "undefined" &&
              next.width < 3000 &&
              MediaHub.currentTransport === "udp" &&
              MediaHub.videoBytes === 0
            ) {
              MediaHub.transportFallback = "tcp";
              MediaHub.lastError = "已根据实时码流切换 TCP";
              MediaHub.restart("profile resolved to non-4K source");
            }
          } catch (e) {
            console.warn("[Profile] parse error:", e.message);
          }
          resolve(streamProfile);
        },
      );
    });
  }

  // ============ Frame Health Check ============
  // Decode an 8×8 sample of the latest JPEG, compare RGB means to detect:
  //   - green screen (HEVC decode artifact when SPS/PPS goes stale)
  //   - all-black (sensor signal lost)
  //   - all-white (sensor blowout)
  function checkSnapshotHealth(filePath) {
    return new Promise((resolve) => {
      if (!fs.existsSync(filePath))
        return resolve({ ok: false, reason: "no-file" });
      const sz = fs.statSync(filePath).size;
      if (sz < 3000) return resolve({ ok: false, reason: `too-small(${sz}b)` });

      const cmd = `ffmpeg -hide_banner -v error -i "${filePath}" -vf "scale=8:8" -f rawvideo -pix_fmt rgb24 -`;
      exec(
        cmd,
        { encoding: "buffer", timeout: 3000, maxBuffer: 4096 },
        (err, stdout) => {
          if (err || !stdout || stdout.length < 192) {
            return resolve({ ok: false, reason: "decode-fail" });
          }
          let r = 0,
            g = 0,
            b = 0;
          for (let i = 0; i < 192; i += 3) {
            r += stdout[i];
            g += stdout[i + 1];
            b += stdout[i + 2];
          }
          r = (r / 64) | 0;
          g = (g / 64) | 0;
          b = (b / 64) | 0;
          const greenDom = g - Math.max(r, b);
          const isGreen = greenDom > 30 && g > 80; // pure green decode artifact
          const sum = r + g + b;
          const isBlack = sum < 30; // total signal loss
          const isWhite = r > 245 && g > 245 && b > 245; // total blowout
          let reason = "ok";
          if (isGreen) reason = `green-screen(g-max=${greenDom})`;
          else if (isBlack) reason = "all-black";
          else if (isWhite) reason = "all-white";
          resolve({ ok: reason === "ok", mean: { r, g, b }, reason });
        },
      );
    });
  }

  let badFrameStreak = 0;
  let lastRecoverAt = 0;
  function recordFrameHealth(health) {
    if (health.ok) {
      if (badFrameStreak > 0)
        console.log(
          `[Health] frames healthy again (was streak ${badFrameStreak})`,
        );
      badFrameStreak = 0;
      return;
    }
    badFrameStreak++;
    console.warn(
      `[Health] bad frame ${badFrameStreak}/3 — ${health.reason} mean=${JSON.stringify(health.mean || {})}`,
    );
    if (badFrameStreak >= 3 && Date.now() - lastRecoverAt > 30000) {
      lastRecoverAt = Date.now();
      badFrameStreak = 0;
      console.warn(
        "[Health] 🔧 recovering snapshot pipeline without touching live media",
      );
      if (snapshotDaemon && !snapshotDaemon.killed) {
        try {
          snapshotDaemon.kill("SIGTERM");
        } catch {}
      }
      // Live media owns a separate lifecycle. A stale snapshot result must never
      // kill a newly-established browser stream from the same camera address.
      if (!MediaHub.status().running)
        setTimeout(() => detectStreamProfile().catch(() => {}), 2000);
    }
  }

  // ============ End auto-adaptive modules ============

  // Fast snapshot capture: -t 5 gets enough HEVC data, -frames:v 1 outputs first decoded frame,
  // scale=640:-2 reduces decode from 150s to ~10s. Proven working.
  // ============ Snapshot Daemon (keep-alive ffmpeg) ============
  // 替代每 3s spawn 一次 ffmpeg 的冷启动开销。常驻一个 ffmpeg 持续把 RTSP
  // 解码并以 -update 1 -y 模式持续覆写 SNAPSHOT_PATH，前端轮询拿到的总是最新一帧。
  // 4K HEVC 软解 0.18× 上限不变，但消除每次 spawn 的 1-2s RTSP 握手 + buffer 等待。
  let snapshotDaemon = null;
  let snapshotDaemonStartedAt = 0;
  let daemonRestartTimer = null;
  let snapshotDaemonRequested = false;
  let snapshotPipeBuffer = Buffer.alloc(0);
  let lastSnapshotHealthCheckAt = 0;

  function startSnapshotDaemon() {
    if (snapshotDaemon && snapshotDaemon.exitCode === null) return;
    if (
      isSnapshotRefreshing ||
      (snapshotRefreshProcess && snapshotRefreshProcess.exitCode === null)
    ) {
      snapshotDaemonRequested = true;
      return;
    }
    snapshotDaemonRequested = false;
    if (typeof MediaHub !== "undefined" && MediaHub.status().running) return;
    // 让出权限给 voice rtsp 模式与活跃 stream client
    if (
      getVoicePipeline() &&
      getVoicePipeline().running &&
      getVoicePipeline().audioSource === "rtsp"
    ) {
      console.log("[Daemon] paused — voice pipeline holds RTSP");
      return;
    }
    if (streamConsumers.count > 0) {
      console.log("[Daemon] paused — /api/stream client active");
      return;
    }

    const rtspUrl = primaryCameraUrl();
    if (!rtspUrl) return;
    // 用 profile 推荐值（snapshot mode 下：4K HEVC=640p/4fps/q12, 1080p HEVC=720p/6fps/q10）
    const width = streamProfile.recommendedStreamWidth || 640;
    // daemon fps 取一半以减少 CPU；解码 0.18× 已是上限，编码端高 fps 浪费
    const fps = Math.max(
      2,
      Math.min(streamProfile.recommendedStreamFps || 4, 5),
    );
    const qv = String(streamProfile.recommendedQv || 12);
    const highResolutionSource = streamProfile.width
      ? streamProfile.width >= 3000
      : config.camera.forceSnapshotMode === true;
    const rtspTransport = highResolutionSource ? "udp" : "tcp";
    const strictSnapshotDecode =
      rtspTransport === "tcp" && config.camera.forceSnapshotMode !== true;

    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-fflags",
      strictSnapshotDecode ? "genpts+discardcorrupt" : "genpts",
      ...(strictSnapshotDecode ? ["-err_detect", "explode"] : []),
      "-rtsp_transport",
      rtspTransport,
      "-buffer_size",
      highResolutionSource ? "16777216" : "4194304",
      "-reorder_queue_size",
      highResolutionSource ? "4096" : "0",
      "-probesize",
      highResolutionSource ? "16M" : "2M",
      "-analyzeduration",
      highResolutionSource ? "4M" : "1M",
      "-rtbufsize",
      highResolutionSource ? "64M" : "16M",
      "-max_delay",
      highResolutionSource ? "3000000" : "0",
      "-i",
      rtspUrl,
      "-an",
      "-vf",
      `scale=${width}:-2:in_range=tv:out_range=pc,fps=2:round=down,format=yuvj420p`,
      "-q:v",
      qv,
      "-threads",
      "0",
      "-f",
      "image2pipe",
      "-vcodec",
      "mjpeg",
      "pipe:1",
    ];

    snapshotPipeBuffer = Buffer.alloc(0);
    snapshotDaemon = spawn("ffmpeg", args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    snapshotDaemonStartedAt = Date.now();
    const launchedPid = snapshotDaemon.pid;
    console.log(
      `[Daemon] ✅ started pid=${launchedPid} → ${width}p@${fps}fps q=${qv} transport=${rtspTransport}`,
    );

    snapshotDaemon.stderr.on("data", (chunk) => {
      const txt = chunk.toString();
      if (txt.includes("401") || txt.includes("Unauthorized")) {
        console.error(`[Daemon] RTSP 401 — credentials expired`);
      } else if (
        txt.includes("Connection refused") ||
        txt.includes("Connection timed out")
      ) {
        console.error(`[Daemon] RTSP connection error`);
      }
    });

    snapshotDaemon.stdout.on("data", (chunk) => {
      snapshotPipeBuffer = Buffer.concat([snapshotPipeBuffer, chunk]);
      while (true) {
        const soi = snapshotPipeBuffer.indexOf(Buffer.from([0xff, 0xd8]));
        if (soi < 0) {
          snapshotPipeBuffer = Buffer.alloc(0);
          break;
        }
        const eoi = snapshotPipeBuffer.indexOf(
          Buffer.from([0xff, 0xd9]),
          soi + 2,
        );
        if (eoi < 0) {
          if (soi > 0) snapshotPipeBuffer = snapshotPipeBuffer.subarray(soi);
          if (snapshotPipeBuffer.length > 8 * 1024 * 1024)
            snapshotPipeBuffer = Buffer.alloc(0);
          break;
        }
        const jpeg = snapshotPipeBuffer.subarray(soi, eoi + 2);
        snapshotPipeBuffer = snapshotPipeBuffer.subarray(eoi + 2);
        if (jpeg.length < 5000) continue;
        try {
          const nextPath = `${SNAPSHOT_PATH}.next`;
          fs.writeFileSync(nextPath, jpeg);
          fs.renameSync(nextPath, SNAPSHOT_PATH);
          lastSnapshotTime = Date.now();
        } catch (e) {
          console.warn("[Daemon] snapshot publish failed:", e.message);
        }
      }
    });

    snapshotDaemon.on("exit", (code, signal) => {
      if (snapshotDaemon && snapshotDaemon.pid !== launchedPid) return; // stale exit handler
      console.warn(
        `[Daemon] ffmpeg exited code=${code} signal=${signal} (lifetime ${Math.round((Date.now() - snapshotDaemonStartedAt) / 1000)}s)`,
      );
      snapshotDaemon = null;
      if (daemonRestartTimer) clearTimeout(daemonRestartTimer);
      // MediaHub publishes its own periodic snapshots from the same RTSP ingest.
      // Do not bring up a second decoder while the shared pipeline is healthy.
      if (typeof MediaHub !== "undefined" && MediaHub.status().running) return;
      // 退避重启：避免 RTSP 频繁重连引起摄像头封禁
      daemonRestartTimer = setTimeout(startSnapshotDaemon, 3000);
    });
  }

  function stopSnapshotDaemon(reason) {
    if (daemonRestartTimer) {
      clearTimeout(daemonRestartTimer);
      daemonRestartTimer = null;
    }
    if (snapshotDaemon && snapshotDaemon.exitCode === null) {
      const daemonToStop = snapshotDaemon;
      console.log(`[Daemon] 🛑 stopping (${reason})`);
      if (!daemonToStop.killed) {
        try {
          daemonToStop.kill("SIGTERM");
        } catch (_) {}
      }
      const forceTimer = setTimeout(() => {
        if (daemonToStop.exitCode === null) {
          try {
            daemonToStop.kill("SIGKILL");
          } catch {}
        }
      }, 1500);
      forceTimer.unref();
    }
  }

  function refreshSnapshot() {
    if (CameraRegistry.primary()?.source === "ha") {
      const source = CameraRegistry.primary();
      return CameraRegistry.frame(source.id)
        .then((frame) => {
          if (CameraRegistry.primary() !== source) return false;
          fs.writeFileSync(SNAPSHOT_PATH, frame);
          lastSnapshotTime = Date.now();
          return true;
        })
        .catch(() => false);
    }
    if (MediaHub.backgroundVideo && primaryCameraUrl()) MediaHub.ensureStarted();
    if (
      typeof MediaHub !== "undefined" &&
      (MediaHub.status().running ||
        MediaHub.videoClients.size > 0 ||
        MediaHub.audioSubscribers.size > 0 ||
        MediaHub.restartTimer)
    )
      return Promise.resolve(
        !!MediaHub.snapshot() && Date.now() - MediaHub.snapshot().at < 8000,
      );
    if (snapshotDaemonRequested) return Promise.resolve(false);
    // Daemon 在跑（实测对 4K HEVC ssrtspd 不可行，已禁用启动）：仅做健康检测
    if (
      snapshotDaemon &&
      !snapshotDaemon.killed &&
      snapshotDaemon.exitCode === null
    ) {
      if (!fs.existsSync(SNAPSHOT_PATH)) return Promise.resolve(false);
      const st = fs.statSync(SNAPSHOT_PATH);
      const fresh = st.size > 5000 && st.mtimeMs > Date.now() - 8000;
      if (fresh) {
        lastSnapshotTime = st.mtimeMs;
        if (Date.now() - lastSnapshotHealthCheckAt > 3000) {
          lastSnapshotHealthCheckAt = Date.now();
          checkSnapshotHealth(SNAPSHOT_PATH)
            .then(recordFrameHealth)
            .catch(() => {});
        }
      }
      return Promise.resolve(fresh);
    }

    // 主路径: spawn-on-demand（消除 daemon 多连接冲突）
    if (isCapturing || isSnapshotRefreshing) return Promise.resolve(false);
    if (streamConsumers.count > 0) return Promise.resolve(false);
    if (
      getVoicePipeline() &&
      getVoicePipeline().running &&
      getVoicePipeline().audioSource === "rtsp"
    )
      return Promise.resolve(false);

    isSnapshotRefreshing = true;
    const rtspUrl = primaryCameraUrl();
    const width =
      streamProfile.recommendedStreamWidth ||
      config.camera.snapshotWidth ||
      640;
    return new Promise((resolve) => {
      const ff = spawn(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-fflags",
          "nobuffer+flush_packets",
          "-flags",
          "low_delay",
          "-rtsp_transport",
          "tcp",
          "-probesize",
          "200K",
          "-analyzeduration",
          "200K",
          "-i",
          rtspUrl,
          "-t",
          "4",
          "-an",
          "-vf",
          `scale=${width}:-2:in_range=tv:out_range=pc`,
          "-frames:v",
          "1",
          "-update",
          "1",
          "-q:v",
          "5",
          "-y",
          SNAPSHOT_PATH,
        ],
        { stdio: ["ignore", "ignore", "ignore"] },
      );
      snapshotRefreshProcess = ff;
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        if (ff.exitCode === null)
          try {
            ff.kill("SIGKILL");
          } catch {}
      }, 12000);
      ff.on("close", () => {
        clearTimeout(timeout);
        if (snapshotRefreshProcess !== ff) return resolve(false);
        snapshotRefreshProcess = null;
        isSnapshotRefreshing = false;
        if (snapshotDaemonRequested) {
          snapshotDaemonRequested = false;
          setTimeout(startSnapshotDaemon, 250);
        }
        if (fs.existsSync(SNAPSHOT_PATH)) {
          const st = fs.statSync(SNAPSHOT_PATH);
          const ok = st.size > 5000 && st.mtimeMs > Date.now() - 25000;
          if (ok) {
            lastSnapshotTime = Date.now();
            console.log(
              `[Camera] Snapshot refreshed (${Math.round(st.size / 1024)}KB)`,
            );
            checkSnapshotHealth(SNAPSHOT_PATH)
              .then(recordFrameHealth)
              .catch(() => {});
          } else {
            console.log(
              `[Camera] Snapshot stale (mtime ${new Date(st.mtimeMs).toLocaleTimeString()}, size ${st.size})`,
            );
            recordFrameHealth({ ok: false, reason: "stale-mtime" });
          }
          resolve(ok);
        } else {
          console.log(
            `[Camera] Snapshot failed: ${timedOut ? "timeout" : "no file"}`,
          );
          recordFrameHealth({ ok: false, reason: "no-output" });
          resolve(false);
        }
      });
      ff.on("error", () => {
        clearTimeout(timeout);
        if (snapshotRefreshProcess === ff) snapshotRefreshProcess = null;
        isSnapshotRefreshing = false;
        resolve(false);
      });
    });
  }

  // Single ffmpeg process captures both snapshot and audio simultaneously
  function captureAll() {
    if (config.audio?.enabled !== true)
      return refreshSnapshot().then(video => ({ video, audio: false }));
    // Mutex with refreshSnapshot — but signal `skipped:true` so the fallback
    // analysis path (uses latest in-memory snapshot) still runs.
    if (isCapturing || isSnapshotRefreshing)
      return Promise.resolve({ video: false, audio: false, skipped: true });
    if (
      typeof MediaHub !== "undefined" &&
      (MediaHub.status().running ||
        MediaHub.videoClients.size ||
        MediaHub.audioSubscribers.size ||
        MediaHub.restartTimer)
    )
      return Promise.resolve({ video: false, audio: false, skipped: true });

    // If a live stream is active, skip RTSP capture (camera allows limited concurrent connections).
    // The stream itself keeps frames flowing; AI analysis can re-use the most recent in-memory snapshot.
    if (streamConsumers.count > 0) {
      console.log(
        `[Capture] Skipped (${streamConsumers.count} stream client(s) active)`,
      );
      return Promise.resolve({ video: false, audio: false, skipped: true });
    }

    // The persistent snapshot daemon already owns the RTSP video connection.
    // Opening the legacy combined video/audio capture in parallel can overload
    // the NVR relay and reintroduce damaged H.264 slices.
    if (
      snapshotDaemon &&
      !snapshotDaemon.killed &&
      snapshotDaemon.exitCode === null
    ) {
      console.log("[Capture] Skipped (snapshot daemon owns RTSP)");
      return Promise.resolve({ video: false, audio: false, skipped: true });
    }

    // If voice control pipeline is running AND using RTSP audio source,
    // it owns the RTSP audio path. Skip captureAll to avoid camera lockout.
    // When voice uses local mic (avfoundation), no RTSP conflict exists.
    if (
      getVoicePipeline() &&
      getVoicePipeline().running &&
      getVoicePipeline().audioSource === "rtsp"
    ) {
      console.log("[Capture] Skipped (voice pipeline active on RTSP)");
      return Promise.resolve({ video: false, audio: false, skipped: true });
    }

    if (captureFailCount > 3) {
      const backoffSec = Math.min(captureFailCount * 30, 300);
      console.log(
        `[Capture] Backing off for ${backoffSec}s (${captureFailCount} failures)`,
      );
      captureFailCount++;
      if (captureFailCount > 10) captureFailCount = 0;
      return Promise.resolve({ video: false, audio: false });
    }

    isCapturing = true;
    const duration = config.audio?.captureDurationSec || 10;

    return new Promise((resolve) => {
      const rtspUrl = primaryCameraUrl();
      // One ffmpeg, two outputs: I-frame snapshot + WAV audio
      if (!rtspUrl) {
        isCapturing = false;
        return resolve(null);
      }
      const args = [
        "-rtsp_transport",
        "tcp",
        "-i",
        rtspUrl,
        "-t",
        String(duration),
        "-vf",
        "select=eq(pict_type\\,I),scale=iw:ih:in_range=tv:out_range=pc,format=yuvj420p",
        "-fps_mode",
        "vfr",
        "-update",
        "1",
        "-q:v",
        "2",
        "-y",
        SNAPSHOT_PATH,
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "16000",
        "-ac",
        "1",
        "-y",
        AUDIO_PATH,
      ];
      execFile(
        "ffmpeg",
        args,
        { timeout: (duration + 15) * 1000 },
        (error, stdout) => {
          isCapturing = false;

          const videoStat =
            fs.existsSync(SNAPSHOT_PATH) && fs.statSync(SNAPSHOT_PATH);
          const videoOk =
            videoStat &&
            videoStat.size > 5000 &&
            videoStat.mtimeMs > Date.now() - (duration + 5) * 1000;
          const audioOk =
            fs.existsSync(AUDIO_PATH) && fs.statSync(AUDIO_PATH).size > 1000;

          if (!videoOk && !audioOk) {
            captureFailCount++;
            console.error(
              `[Capture] Both failed (attempt ${captureFailCount}):`,
              (stdout || error?.message || "").slice(0, 100),
            );
          } else {
            captureFailCount = 0;
            if (videoOk) {
              lastSnapshotTime = Date.now();
              console.log(
                `[Capture] Snapshot saved at ${new Date().toLocaleTimeString()}`,
              );
            }
            if (audioOk) {
              console.log(
                `[Capture] Audio saved (${Math.round(fs.statSync(AUDIO_PATH).size / 1024)}KB)`,
              );
            }
          }

          resolve({ video: videoOk, audio: audioOk });
        },
      );
    });
  }

  // Legacy wrapper for snapshot-only trigger
  function captureSnapshot() {
    return captureAll().then((r) => r.video);
  }

  const preview = createMediaPreview();
  const MediaHub = {
    ff: null,
    videoClients: preview.clients,
    idleTimer: null,
    ffHasAudio: false,
    audioSubscribers: new Set(),
    jpegBuffer: Buffer.alloc(0),
    restartTimer: null,
    lastSnapshotPublish: 0,
    lastMetricsAt: 0,
    reconnectAt: 0,
    retryAttempts: 0,
    activeProbeSeconds: 0.2,
    videoBytes: 0,
    lastVideoAt: 0,
    firstFrameAt: 0,
    lastFrameAt: 0,
    maxFrameGapMs: 0,
    ffStartedAt: 0,
    watchdogTimer: null,
    audioBytes: 0,
    audioUnavailable: false,
    lastError: null,
    transportFallback: null,
    backgroundVideo: false,
    packetAssemblyUnsupported: false,
    currentTransport: null,
    corruptFrames: 0,
    lastCorruptFrameAt: 0,
    boundary: "novahubframe",

    ensureStarted() {
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
      if (!primaryCameraUrl()) return;
      if (!this.ff && this.reconnectAt > Date.now()) return;
      if (this.ff && this.ff.exitCode === null) return;
      // Some NVRs allow only one active media delivery session per RTSP URL.
      // Wait for the snapshot daemon's TEARDOWN to reach the server before
      // opening the shared live session, otherwise the new connection may
      // complete RTSP negotiation but receive zero RTP packets.
      if (snapshotDaemon && snapshotDaemon.exitCode === null) {
        stopSnapshotDaemon("shared media hub waiting for RTSP handoff");
        if (this.restartTimer) clearTimeout(this.restartTimer);
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          this.ensureStarted();
        }, 1500);
        return;
      }
      stopSnapshotDaemon("shared media hub starting");
      if (snapshotRefreshProcess && !snapshotRefreshProcess.killed) {
        try {
          snapshotRefreshProcess.kill("SIGKILL");
        } catch {}
        snapshotRefreshProcess = null;
        isSnapshotRefreshing = false;
      }
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }
      this.corruptFrames = 0;
      this.corruptBurst = 0;
      this.lastCorruptFrameAt = 0;
      if (!this.audioUnavailable) this.lastError = null;
      // The dashboard preview favours immediate interaction over surveillance
      // recording quality. Large MJPEG frames plus animated glass UI saturate
      // Chromium's compositor and make the whole home view feel sluggish.
      const width = Math.min(config.camera.streamWidth || 960, 960);
      const fps = Math.max(2, Math.min(config.camera.streamFps || 10, 22));
      const includeAudio =
        this.audioSubscribers.size > 0 && !this.audioUnavailable;
      // forceSnapshotMode is also a persisted compatibility hint, so the first
      // client after boot gets the safe transport even before ffprobe completes.
      const highResolutionSource = streamProfile.width
        ? streamProfile.width >= 3000
        : config.camera.forceSnapshotMode === true;
      // Reliable transport remains TCP across recovery. UDP loss previously
      // produced concealed macroblocks and vertical smearing.
      const packetAssembly = !this.packetAssemblyUnsupported && new URL(primaryCameraUrl()).protocol === "rtsp:" && /\/Sms=/i.test(new URL(primaryCameraUrl()).pathname);
      const rtspTransport = "tcp";
      this.currentTransport = rtspTransport;
      this.activeProbeSeconds = this.retryAttempts > 0 ? 5 : 0.2;
      const args = buildPreviewArgs({
        url: primaryCameraUrl(),
        width,
        fps,
        rtspTransport,
        highResolutionSource,
        includeAudio,
        // Relay metadata can describe the encoder's nominal rate while actual
        // delivery is slower. Sampling against it makes reconnects lose most
        // images. Do not decimate based on this unverified source estimate.
        sourceFps: fps,
        probeSeconds: this.activeProbeSeconds,
      });
      this.jpegBuffer = Buffer.alloc(0);
      preview.reset();
      this.ffHasAudio = includeAudio;
      this.audioBytes = 0;
      this.lastVideoAt = Date.now();
      this.ffStartedAt = Date.now();
      this.firstFrameAt = 0;
      this.lastFrameAt = 0;
      this.maxFrameGapMs = 0;
      this.videoBytes = 0;
      const relayBinary = process.env.HOMESENSE_GO2RTC_BIN || config.camera.go2rtcBinary;
      this.ingestBackend = relayBinary ? "go2rtc" : packetAssembly ? "native-rtp" : "ffmpeg";
      this.ff = relayBinary ? spawnRelayPreview({ spawn, url: primaryCameraUrl(), width, includeAudio, binary: relayBinary, onAudioUnavailable: (message) => { this.audioUnavailable = true; this.ffHasAudio = false; this.lastError = message; getVoicePipeline()?.onSharedAudioUnavailable?.(message); } }) : packetAssembly ? spawnNativePreview({ spawn, url: primaryCameraUrl(), width, includeAudio, rtspTransport,
        onAudioUnavailable: (message) => { this.audioUnavailable = true; this.ffHasAudio = false; this.lastError = message; getVoicePipeline()?.onSharedAudioUnavailable?.(message); },
      }) : spawn("ffmpeg", args, {
        stdio: ["ignore", "pipe", "pipe", "pipe"],
      });
      const pid = this.ff.pid;
      const activeChild = this.ff;
      console.log(
        `[MediaHub] starting capture backend=${this.ingestBackend} startedAt=${this.ffStartedAt} pid=${pid} targetWidth=${width} targetFps=${fps} transport=${rtspTransport} audio=${includeAudio}`,
      );
      this.ff.stdout.on("data", (chunk) => {
        if (this.ff !== activeChild || this.ff.killed) return;
        this.videoBytes += chunk.length;
        this.lastVideoAt = Date.now();
        for (const jpeg of preview.push(chunk)) {
          const receivedAt = Date.now();
          if (!this.firstFrameAt) this.firstFrameAt = receivedAt;
          if (this.lastFrameAt)
            this.maxFrameGapMs = Math.max(this.maxFrameGapMs, receivedAt - this.lastFrameAt);
          this.lastFrameAt = receivedAt;
          if (preview.stats().completeFrames >= 8) this.retryAttempts = 0;
          if (Date.now() - this.lastMetricsAt >= 10000) {
            this.lastMetricsAt = Date.now();
            const metrics = preview.stats();
            console.log(
              `[MediaHub] preview frames=${metrics.completeFrames} fps=${metrics.observedFps} dropped=${metrics.droppedPreviewFrames} firstMs=${this.firstFrameAt - this.ffStartedAt} maxGapMs=${this.maxFrameGapMs} audioBytes=${this.audioBytes} viewers=${this.videoClients.size}`,
            );
          }
          if (
            jpeg.length > 5000 &&
            Date.now() - this.lastSnapshotPublish > 3000
          ) {
            this.lastSnapshotPublish = Date.now();
            try {
              const next = `${SNAPSHOT_PATH}.hub-next`;
              fs.writeFileSync(next, jpeg);
              fs.renameSync(next, SNAPSHOT_PATH);
              lastSnapshotTime = Date.now();
            } catch (e) {}
          }
        }
      });
      if (includeAudio)
        this.ff.stdio[3].on("data", (chunk) => {
          if (this.ff !== activeChild || this.ff.killed) return;
          this.audioBytes += chunk.length;
          for (const subscriber of this.audioSubscribers) {
            try {
              subscriber(chunk);
            } catch (e) {
              this.audioSubscribers.delete(subscriber);
            }
          }
        });
      let ffmpegError = "";
      this.ff.stderr.on("data", (d) => {
        const s = d.toString().trim();
        ffmpegError = `${ffmpegError}\n${s}`.slice(-4000);
        const corruptSignals = s.match(
          /corrupt|missing reference|decode_slice_header|Invalid data found|error while decoding|Decoding error|out of range|missed \d+ packets|missing picture|No start code|Error splitting|Invalid NAL|non-existing PPS/gi,
        );
        if (corruptSignals) {
          this.corruptBurst = (Date.now() - this.lastCorruptFrameAt < 5000 ? this.corruptBurst || 0 : 0) + corruptSignals.length;
          this.corruptFrames += corruptSignals.length;
          console.warn(`[MediaHub] decode damage count=${corruptSignals.length}`);
          this.lastCorruptFrameAt = Date.now();
          this.lastError = "源流存在解码错误，正在过滤损坏帧";
          if (this.corruptBurst >= 3 && Date.now() - this.ffStartedAt > 30000) {
            this.lastError = "源流解码异常，正在通过 TCP 自动恢复";
            this.restart("damaged video; reconnecting TCP");
          }
        }
        if (s && this.videoBytes === 0)
          console.error("[MediaHub/ffmpeg]", s.slice(0, 1600));
      });
      this.ff.on("exit", (code, signal) => {
        if (this.ff !== activeChild) return;
        if (ffmpegError.includes("packet_assembly_unsupported")) this.packetAssemblyUnsupported = true;
        this.ff = null;
        console.warn(`[MediaHub] exited code=${code} signal=${signal} reason=${ffmpegError.match(/packet_preview_[a-z_]+|packet_assembly_[a-z_]+/)?.[0] || "none"}`);
        if (
          includeAudio &&
          /Error while opening decoder|AudioToolbox init error|Error opening output file pipe:3|does not contain any stream|matches no streams/i.test(
            ffmpegError,
          )
        ) {
          this.audioUnavailable = true;
          this.lastError =
            "摄像头 AAC 音轨无法解码，已自动保持视频并暂停摄像头语音";
          if (typeof getVoicePipeline() !== "undefined")
            getVoicePipeline()?.onSharedAudioUnavailable?.(this.lastError);
        }
        if (this.videoClients.size || this.audioSubscribers.size || this.backgroundVideo) {
          this.retryAttempts = Math.min(this.retryAttempts + 1, 5);
          const delay = Math.min(30000, 1500 * 2 ** (this.retryAttempts - 1));
          this.reconnectAt = Date.now() + delay;
          this.restartTimer = setTimeout(() => {
            this.reconnectAt = 0;
            this.restartTimer = null;
            this.ensureStarted();
          }, delay);
        } else if (snapshotFallback && !daemonRestartTimer) {
          // Snapshot compatibility mode needs a continuously advancing local
          // frame source after the live client disconnects. Hand ownership back
          // only after this FFmpeg process has fully exited.
          daemonRestartTimer = setTimeout(() => {
            daemonRestartTimer = null;
            startSnapshotDaemon();
          }, 1500);
        }
      });
      if (!this.watchdogTimer) {
        this.watchdogTimer = setInterval(() => {
          const hasConsumers =
            this.videoClients.size > 0 || this.audioSubscribers.size > 0 || this.backgroundVideo;
          // High-resolution RTSP relays may need several seconds to negotiate and
          // deliver the first complete IDR. Native RTP can remain connected while
          // a relay supplies sparse pictures; never restart it at every short gap.
          const startupGraceMs = this.activeProbeSeconds > 5 ? 45000 : 30000;
          const metrics = preview.stats();
          const stallLimitMs =
            metrics.completeFrames > 0 ? (this.ff?.packetStatus?.().nativeRtp ? 45000 : 6000) : startupGraceMs;
          const stalled =
            this.ff &&
            this.ff.exitCode === null &&
            !this.ff.killed &&
            (metrics.frameAgeMs ?? Date.now() - this.ffStartedAt) >
              stallLimitMs;
          if (hasConsumers && stalled) {
            console.warn('[MediaHub] stalled packet status', JSON.stringify({ingest:this.ff.packetStatus?.()||null,frames:metrics.completeFrames,videoBytes:this.videoBytes,audioBytes:this.audioBytes,viewers:this.videoClients.size}));
            if (
              this.ffHasAudio &&
              !metrics.completeFrames &&
              !this.audioBytes
            ) {
              this.audioUnavailable = true;
              this.lastError = "摄像头音视频握手超时，正在恢复仅视频预览";
              getVoicePipeline()?.onSharedAudioUnavailable?.(this.lastError);
            }
            this.transportFallback = "tcp";
            this.lastError = "画面停止更新，正在通过 TCP 自动恢复";
            this.restart(
              `no video data for ${Math.round((Date.now() - this.lastVideoAt) / 1000)}s`,
            );
          }
        }, 2000);
      }
    },
    addVideoClient(res) {
      preview.add(res);
      this.ensureStarted();
    },
    /** Ends FFmpeg cleanly so its RTSP demuxer can send TEARDOWN. */
    stopProcess(reason) {
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
      const processToStop = this.ff;
      if (!processToStop || processToStop.exitCode !== null) return;
      if (processToStop.killed) return;
      console.log(`[MediaHub] stopping gracefully (${reason})`);
      try {
        processToStop.kill("SIGTERM");
      } catch {
        return;
      }
      const forceTimer = setTimeout(() => {
        if (processToStop.exitCode === null) {
          try {
            processToStop.kill("SIGKILL");
          } catch {}
        }
      }, 1500);
      forceTimer.unref();
    },
    removeVideoClient(res) {
      preview.remove(res);
      if (
        !this.videoClients.size &&
        !this.audioSubscribers.size &&
        !this.backgroundVideo &&
        this.ff &&
        this.ff.exitCode === null
      ) {
        if (this.idleTimer) clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => {
          this.idleTimer = null;
          if (!this.videoClients.size && !this.audioSubscribers.size && !this.backgroundVideo)
            this.stopProcess("idle preview lease expired");
        }, 10000);
        this.idleTimer.unref();
      }
    },
    subscribeAudio(fn) {
      this.audioSubscribers.add(fn);
      // A video-only input deliberately excludes the audio track. Upgrade the
      // shared ingest once; keep viewers attached while its decoder reconnects.
      if (this.ff && this.ff.exitCode === null && !this.ffHasAudio && !this.audioUnavailable) {
        if (this.ff.enableAudio?.()) this.ffHasAudio = true;
        else this.restart("camera audio joined video-only preview");
      }
      this.ensureStarted();
    },
    unsubscribeAudio(fn) {
      this.audioSubscribers.delete(fn);
      this.removeVideoClient(null);
    },
    resetPreviewCache() {
      this.packetAssemblyUnsupported = false;
      this.retryAttempts = 0;
      this.reconnectAt = 0;
      this.firstFrameAt = 0;
      this.lastFrameAt = 0;
      this.maxFrameGapMs = 0;
      preview.reset();
    },
    snapshot() {
      return preview.snapshot();
    },
    status() {
      const running = !!(this.ff && this.ff.exitCode === null),
        stopping = running && this.ff.killed,
        videoAgeMs = this.lastVideoAt ? Date.now() - this.lastVideoAt : null,
        highResolutionSource = streamProfile.width
          ? streamProfile.width >= 3000
          : config.camera.forceSnapshotMode === true;
      return {
        ...preview.stats(),
        ingestBackend: this.ingestBackend || null,
        packetIngest: this.ff?.packetStatus?.() || null,
        awaitingSourceFrame: running && !stopping && this.ff?.packetStatus?.().nativeRtp === true && preview.stats().completeFrames > 0 && preview.stats().frameAgeMs < 45000,
        firstFrameMs: this.firstFrameAt ? this.firstFrameAt - this.ffStartedAt : null,
        maxFrameGapMs: this.maxFrameGapMs,
        configured: !!primaryCameraUrl(),
        cameraName: CameraRegistry?.primary?.()?.name || null,
        reconnectInMs: Math.max(0, this.reconnectAt - Date.now()),
        running,
        stopping,
        healthy:
          running &&
          !stopping &&
          preview.stats().completeFrames > 0 &&
          preview.stats().frameAgeMs < 6000,
        starting: running && !stopping && !preview.stats().completeFrames,
        pid: this.ff?.pid || null,
        videoClients: this.videoClients.size,
        audioSubscribers: this.audioSubscribers.size,
        videoBytes: this.videoBytes,
        videoAgeMs,
        audioBytes: this.audioBytes,
        previewFps: Math.max(2, Math.min(config.camera.streamFps || 10, 22)),
        previewWidth: Math.min(config.camera.streamWidth || 960, 960),
        sourceWidth: streamProfile.width,
        sourceHeight: streamProfile.height,
        sourceCodec: streamProfile.codec,
        rtspTransport: this.currentTransport || this.transportFallback || "tcp",
        corruptFrames: this.corruptFrames,
        lastCorruptFrameAt: this.lastCorruptFrameAt || null,
        audioUnavailable: this.audioUnavailable,
        lastError: this.lastError,
      };
    },
    restart(reason) {
      if (!this.ff || this.ff.exitCode !== null || this.ff.killed) return;
      console.log(`[MediaHub] restarting (${reason})`);
      this.stopProcess(reason);
    },
  };
  return {
    detectStreamProfile,
    startSnapshotDaemon,
    stopSnapshotDaemon,
    refreshSnapshot,
    captureAll,
    captureSnapshot,
    MediaHub,
    streamConsumers,
    get lastSnapshotTime() {
      return lastSnapshotTime;
    },
    set lastSnapshotTime(value) {
      lastSnapshotTime = value;
    },
    get badFrameStreak() {
      return badFrameStreak;
    },
    set badFrameStreak(value) {
      badFrameStreak = value;
    },
    get streamProfile() {
      return streamProfile;
    },
    set streamProfile(value) {
      streamProfile = value;
    },
    get snapshotRefreshProcess() {
      return snapshotRefreshProcess;
    },
    set snapshotRefreshProcess(value) {
      snapshotRefreshProcess = value;
    },
  };
}
module.exports = { createCameraRuntime };
