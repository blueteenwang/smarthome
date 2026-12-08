function deriveCameraProfile(s, camera = {}) {
  // Decision matrix: codec × resolution → optimal pipeline.
  //   Software-decode benchmark: 4K HEVC ≈ 0.18× realtime, 1080p HEVC ≈ 0.7×,
  //   1080p H.264 ≈ 3×, 720p H.264 ≈ 6×. Stream mode needs ≥1.5× to avoid drift.
  const codec = (s.codec_name || "").toLowerCase();
  const isHEVC = codec === "hevc" || codec === "h265";
  const isH264 = codec === "h264";
  const w = Number(s.width) || 1920;
  const h = Number(s.height) || 1080;
  const is4K = w >= 3000;
  const is1080p = w >= 1700 && w < 3000;
  const [num, den] = (s.r_frame_rate || "15/1").split("/").map(Number);
  const reportedFps = den > 0 ? Math.round(num / den) : 15;
  // Some RTSP relays expose the 90 kHz RTP clock as r_frame_rate. It is a
  // timestamp timebase, not an actual camera frame rate.
  const fps = reportedFps > 120 || reportedFps < 1 ? 15 : reportedFps;

  let mode, sw, sf, qv, snapMs, reason;
  if (isHEVC && is4K) {
    mode = "snapshot";
    sw = 640;
    sf = 4;
    qv = 12;
    snapMs = 3000;
    reason = "4K HEVC 软解 ~0.18× realtime → 走 snapshot 轮询";
  } else if (isHEVC && is1080p) {
    mode = "snapshot";
    sw = 720;
    sf = 6;
    qv = 10;
    snapMs = 2000;
    reason = "1080p HEVC 软解 ~0.7× realtime → 仍建议 snapshot";
  } else if (isHEVC) {
    mode = "snapshot";
    sw = 640;
    sf = 6;
    qv = 10;
    snapMs = 2500;
    reason = `${w}x${h} HEVC → snapshot`;
  } else if (isH264 && is4K) {
    // Some NVR/Surveillance Station RTSP relays emit damaged slices when a
    // long-lived client decodes their 4K H.264 stream. ffmpeg then conceals the
    // missing macroblocks as large grey areas. Snapshot mode reconnects on a
    // keyframe and only publishes frames that pass the health check.
    mode = "snapshot";
    sw = 1280;
    sf = Math.min(fps, 12);
    qv = 8;
    snapMs = 750;
    reason = "4K H.264 源流完整性优先 → snapshot 避免灰块残影";
  } else if (isH264 && is1080p) {
    mode = "stream";
    sw = 1280;
    sf = Math.min(fps, 15);
    qv = 7;
    snapMs = 1000;
    reason = "1080p H.264 → 直连 stream";
  } else if (isH264) {
    mode = "stream";
    sw = Math.min(w, 1280);
    sf = Math.min(fps, 25);
    qv = 6;
    snapMs = 1000;
    reason = `${w}x${h} H.264 → 实时 stream`;
  } else {
    mode = "snapshot";
    sw = 640;
    sf = 5;
    qv = 10;
    snapMs = 3000;
    reason = `未知 codec=${codec} → 保守 snapshot`;
  }
  if (camera.forceSnapshotMode) {
    mode = "snapshot";
    sw = Math.min(w, 1280);
    snapMs = 750;
    reason = "源流存在损坏切片 → 常驻快照模式";
  }
  return {
    codec,
    width: w,
    height: h,
    fps,
    isHEVC,
    is4K,
    recommendedMode: mode,
    recommendedStreamWidth: sw,
    recommendedStreamFps: sf,
    recommendedQv: qv,
    recommendedSnapshotIntervalMs: snapMs,
    detectedAt: Date.now(),
    reason,
  };
}
module.exports = { deriveCameraProfile };
