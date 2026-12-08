const fs = require("node:fs");

// Refresh from a newer, usable candidate before the accepted evidence expires.
// Provider latency consumes part of that lifetime; never resend the same frame.
function freshnessRefreshDue({analysis, frameAt, now, maxAgeMs = 15000, busy = false}) {
  if (busy || !analysis?.frameTimestamp || frameAt <= analysis.frameTimestamp ||
      frameAt > now + 1000 || now - frameAt > maxAgeMs) return false;
  const latency = Math.max(0, Number(analysis.performance?.last?.totalMs) || 5000);
  const refreshAfter = Math.max(1000, maxAgeMs - latency - 1000);
  return now - analysis.frameTimestamp >= refreshAfter;
}

/** Background loops are explicitly started and stopped by the composition root. */
function createPeriodicTasks({
  MediaHub,
  SNAPSHOT_PATH,
  Vision,
  analyzeSnapshot,
  broadcastVision,
  captureAll,
  config,
  detectStreamProfile,
  readVisualFingerprint,
  refreshSnapshot,
  sampleEnvHistory,
  startSnapshotDaemon,
  transcribeAudio,
  visualDifference,
  timers = globalThis,
}) {
  let running = false;
  let generation = 0, perceptionEpoch = 0;
  const intervals = new Set(),
    timeouts = new Set();
  function setInterval(callback, delay) {
    const id = timers.setInterval(() => {
      if (running) callback();
    }, delay);
    intervals.add(id);
    return id;
  }
  function setTimeout(callback, delay) {
    if (!running) return null;
    const id = timers.setTimeout(() => {
      timeouts.delete(id);
      if (running) callback();
    }, delay);
    timeouts.add(id);
    return id;
  }
  function startPeriodicTasks() {
    const audioEnabled = config.audio?.enabled === true;
    const captureFreq = (config.camera.captureIntervalSec || 60) * 1000;

    const cameraVoiceOwnsRtsp =
      config.voiceControl?.enabled &&
      (config.voiceControl.audioSource || "rtsp") === "rtsp";

    // Background perception shares the same ingest even when the page is away.
    if (MediaHub.status().configured) MediaHub.backgroundVideo = true;
    if (!cameraVoiceOwnsRtsp && !MediaHub.backgroundVideo && !MediaHub.status().running) {
      detectStreamProfile()
        .then((profile) => {
          if (
            profile.recommendedMode === "snapshot" &&
            !MediaHub.status().running
          )
            startSnapshotDaemon();
        })
        .catch(() => {});
    }
    // Re-probe every 10 minutes to catch quality / codec changes
    setInterval(() => {
      if (!MediaHub.backgroundVideo && !MediaHub.status().running) detectStreamProfile().catch(() => {});
    }, 600000);

    // Environment snapshot sampling: every 30s for sparkline history
    sampleEnvHistory().catch(() => {});
    setInterval(
      () => sampleEnvHistory().catch((e) => console.error("[Env]", e.message)),
      30000,
    );

    // Self-rescheduling rolling snapshot loop —— spawn-on-demand 模式下消除固定周期空窗。
    // 每次完成立即（500ms 后）发起下次 refresh，4K HEVC 实测节奏 ~3s/帧，比 15s setInterval 快 5×。
    const snapshotGeneration = generation;
    const snapshotLoop = async () => {
      if (!running || snapshotGeneration !== generation) return;
      try {
        await refreshSnapshot();
      } catch (e) {}
      if (running && snapshotGeneration === generation) setTimeout(snapshotLoop, 500);
    };
    snapshotLoop();

    // Event-driven visual perception. A tiny 16×16 grayscale fingerprint is
    // computed locally for each new candidate snapshot. Material changes trigger
    // fast analysis; static scenes use the configured heartbeat interval.
    let lastCandidateMtime = 0;
    let previousFingerprint = null;
    let lastAnalyzedFingerprint = null;
    let lastTriggeredAt = 0;
    let perceptionCheckRunning = false;
    const motionThreshold = 0.035;
    setInterval(async () => {
      if (config.perception?.enabled===false || perceptionCheckRunning || !fs.existsSync(SNAPSHOT_PATH)) return;
      if (Vision.shouldAnalyze && !Vision.shouldAnalyze()) return;
      let stat;
      try {
        stat = fs.statSync(SNAPSHOT_PATH);
      } catch {
        return;
      }
      if (stat.mtimeMs <= lastCandidateMtime || stat.size < 5000) return;
      lastCandidateMtime = stat.mtimeMs;
      perceptionCheckRunning = true;
      const observedPerception=perceptionEpoch;
      try {
        const fingerprint = await readVisualFingerprint();
        const frameDelta = visualDifference(previousFingerprint, fingerprint);
        const analyzedDelta = visualDifference(
          lastAnalyzedFingerprint,
          fingerprint,
        );
        previousFingerprint = fingerprint;
        if(!running||snapshotGeneration!==generation||observedPerception!==perceptionEpoch||config.perception?.enabled===false)return;
        const now = Date.now();
        const heartbeatMs =
          Math.max(10, config.ai?.analysisIntervalSec || 60) * 1000;
        const firstAnalysis = !Vision.lastAnalysis.timestamp && !Vision.busy;
        const materialChange =
          frameDelta >= motionThreshold && analyzedDelta >= motionThreshold;
        const heartbeatDue = now - Vision.lastAnalysis.timestamp >= heartbeatMs;
        const freshnessDue = freshnessRefreshDue({analysis:Vision.lastAnalysis,frameAt:stat.mtimeMs,now,
          maxAgeMs:Math.max(5000,Math.min(120000,Number(config.ai?.maxFrameAgeMs)||15000)),busy:Vision.busy});
        const changeDebounced = now - lastTriggeredAt >= Math.max(1000, Number(config.ai?.sceneChangeMinIntervalMs) || 2000);
        broadcastVision({
          type: "observing",
          frameDelta: +frameDelta.toFixed(4),
          materialChange,
        });
        if (
          firstAnalysis ||
          heartbeatDue ||
          freshnessDue ||
          (materialChange && changeDebounced)
        ) {
          const reason = firstAnalysis
            ? "first-frame"
            : materialChange
              ? "scene-change"
              : freshnessDue ? "freshness-refresh" : "heartbeat";
          lastTriggeredAt = now;
          lastAnalyzedFingerprint = Buffer.from(fingerprint);
          analyzeSnapshot(reason).catch((error) =>
            console.error("[Vision] analysis error:", error.message),
          );
        }
      } catch (error) {
        console.warn("[Vision] perception check failed:", error.message);
      } finally {
        perceptionCheckRunning = false;
      }
    }, 1000);

    // Optional audio capture is explicit. Video already has its own shared loop.
    if (audioEnabled) setInterval(async () => {
      const captureGeneration = generation, capturedPerception=perceptionEpoch;
      if (config.audio?.enabled !== true || config.perception?.enabled===false) return;
      try {
        const result = await captureAll();
        // Paused cameras and HA-only sources have no RTSP capture result.
        if (result?.audio && running && captureGeneration === generation && capturedPerception===perceptionEpoch && config.audio?.enabled === true && config.perception?.enabled!==false) {
          setTimeout(
            () => {
              if (!running || captureGeneration !== generation || capturedPerception!==perceptionEpoch || config.audio?.enabled !== true || config.perception?.enabled===false) return;
              transcribeAudio().catch((e) => console.error("[Audio] Transcribe error:", e.message));
            },
            2000,
          );
        }
      } catch {
        console.warn("[Capture] periodic capture unavailable");
      }
    }, captureFreq);

    // No initial captureAll — snapshot refresh handles first frame.
    // First full capture (with audio) will run after captureFreq interval.
  }
  return {
    invalidatePerception(){perceptionEpoch++;},
    start() {
      if (running) return;
      running = true;
      generation++;
      Vision?.start?.();
      startPeriodicTasks();
    },
    stop() {
      running = false;
      generation++;
      const hadBackgroundVideo = MediaHub.backgroundVideo;
      MediaHub.backgroundVideo = false;
      if (hadBackgroundVideo) MediaHub.removeVideoClient?.(null);
      Vision?.stop?.();
      for (const id of intervals) timers.clearInterval(id);
      for (const id of timeouts) timers.clearTimeout(id);
      intervals.clear();
      timeouts.clear();
    },
  };
}
module.exports = { createPeriodicTasks, freshnessRefreshDue };
