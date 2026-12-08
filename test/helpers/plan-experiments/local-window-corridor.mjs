// Experimental, local pixel evidence only. No room creation, model, IO, or global state.
export function extractLocalWindowCorridors({ data, width, height, referenceSide, acceptSegment }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 ||
      width > 1536 || height > 1536 || data?.length !== width * height * 4) throw Error('墙线证据图片尺寸无效');
  if (referenceSide !== undefined && (!Number.isFinite(referenceSide) || referenceSide < 16 || referenceSide > 3072))
    throw Error('墙线参考尺度无效');
  if (acceptSegment !== undefined && typeof acceptSegment !== 'function') throw Error('墙线证据过滤器无效');
  const size = width * height, side = referenceSide ?? Math.min(width, height);
  const neutral = new Uint8Array(size), color = new Uint8Array(size), white = new Uint8Array(size), mask = new Uint8Array(size);
  const minLength = Math.max(12, side * .045), maxThickness = Math.max(3, side * .012 + 1.5);
  const anchorLength = Math.max(5, Math.round(side * .012)), maxGap = Math.max(3, Math.round(side * .035));
  const radius = Math.min(64, Math.max(12, anchorLength * 4, Math.ceil(maxThickness * 4)));
  const seedLimit = 2048, attemptLimit = 256, pixelLimit = Math.floor(size * .025), segments = [];
  const stats = { seeds: 0, candidateAttempts: 0, addedPixels: 0, rejectedDirection: 0, rejectedAnchors: 0,
    rejectedProfiles: 0, rejectedBackground: 0, rejectedPolicy: 0, rejectedBudget: 0, duplicateCandidates: 0,
    seedLimit, attemptLimit, segmentLimit: 128, pixelLimit };
  for (let i = 0; i < size; i++) {
    const p = i * 4, alpha = data[p + 3] / 255, r = data[p] * alpha + 255 * (1 - alpha);
    const g = data[p + 1] * alpha + 255 * (1 - alpha), b = data[p + 2] * alpha + 255 * (1 - alpha);
    const high = Math.max(r, g, b), low = Math.min(r, g, b), light = .2126 * r + .7152 * g + .0722 * b;
    neutral[i] = Number(light < 205 && (high - low <= 20 || high <= 60));
    color[i] = Number(alpha > .8 && high - low > 28 && light > 65 && light < 245);
    white[i] = Number(low > 235 && high - low < 12);
  }
  function at(array, x, y) {
    x = Math.round(x); y = Math.round(y);
    return x >= 0 && x < width && y >= 0 && y < height ? array[y * width + x] : 0;
  }
  function fit(x, y) {
    let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (let py = Math.max(0, y - radius); py <= Math.min(height - 1, y + radius); py++)
      for (let px = Math.max(0, x - radius); px <= Math.min(width - 1, x + radius); px++) {
        if ((px - x) ** 2 + (py - y) ** 2 > radius * radius) continue;
        if (!neutral[py * width + px]) continue;
        n++; sx += px; sy += py; xx += px * px; yy += py * py; xy += px * py;
      }
    if (n < anchorLength) return null;
    const cx = sx / n, cy = sy / n, vx = xx / n - cx * cx, vy = yy / n - cy * cy, covariance = xy / n - cx * cy;
    const spread = Math.hypot(vx - vy, 2 * covariance), major = (vx + vy + spread) / 2, minor = (vx + vy - spread) / 2;
    if (major < anchorLength || major < Math.max(1, minor) * 4) return null;
    const angle = .5 * Math.atan2(2 * covariance, vx - vy), ux = Math.cos(angle), uy = Math.sin(angle);
    const along = (x - cx) * ux + (y - cy) * uy;
    return { x: cx + along * ux, y: cy + along * uy, ux, uy };
  }
  function support(origin, ux, uy, distance, sign) {
    let run = 0;
    for (let k = 0; k < anchorLength; k++) run += at(neutral, origin.x + ux * (distance + sign * k), origin.y + uy * (distance + sign * k));
    return run >= Math.ceil(anchorLength * .8);
  }
  function profile(origin, ux, uy, distance) {
    const vx = -uy, vy = ux, x = origin.x + ux * distance, y = origin.y + uy * distance;
    const limit = Math.ceil(maxThickness + 2), search = Math.ceil(maxThickness / 2);
    let nearest = null;
    for (let k = 0; k <= search && nearest === null; k++) for (const v of k ? [-k, k] : [0])
      if (at(color, x + vx * v, y + vy * v)) { nearest = v; break; }
    if (nearest === null) return null;
    let low = nearest, high = nearest;
    while (low > -limit && at(color, x + vx * (low - 1), y + vy * (low - 1))) low--;
    while (high < limit && at(color, x + vx * (high + 1), y + vy * (high + 1))) high++;
    return { low, high, thin: low > -limit && high < limit && high - low + 1 <= maxThickness };
  }
  function candidate(origin, ux, uy) {
    if (!support(origin, ux, uy, -1, -1)) { stats.rejectedAnchors++; return; }
    let start = -1;
    for (let k = 0; k <= maxGap; k++) if (at(color, origin.x + ux * k, origin.y + uy * k)) { start = k; break; }
    if (start < 0) { stats.rejectedAnchors++; return; }
    let end = -1, thin = 0, total = 0, run = 0, worst = 0, low = Infinity, high = -Infinity;
    const samples = [], maxDistance = Math.ceil(Math.hypot(width, height));
    for (let d = start; d <= maxDistance; d++) {
      const x = origin.x + ux * d, y = origin.y + uy * d;
      if (x < 0 || x >= width || y < 0 || y >= height) break;
      const p = profile(origin, ux, uy, d);
      if (!p) {
        for (let gap = 0; gap <= maxGap; gap++) {
          if (support(origin, ux, uy, d + gap, 1)) { end = d + gap; break; }
        }
        break;
      }
      total++;
      if (p.thin) { thin++; run = 0; low = Math.min(low, p.low); high = Math.max(high, p.high); samples.push(d); }
      else { run++; worst = Math.max(worst, run); }
    }
    if (end < 0) { stats.rejectedAnchors++; return; }
    if (total < minLength || thin < total * .8 || worst > Math.max(3, Math.ceil(total * .12)) ||
        high - low + 1 > maxThickness || total / (high - low + 1) < 7) { stats.rejectedProfiles++; return; }
    const thickness = high - low + 1, halfWidth = Math.max(Math.abs(low), Math.abs(high));
    let positive = 0, negative = 0;
    for (const d of samples) {
      const distance = Math.max(3, thickness * 2), x = origin.x + ux * d, y = origin.y + uy * d;
      positive += at(white, x - uy * distance, y + ux * distance);
      negative += at(white, x + uy * distance, y - ux * distance);
    }
    if (Math.max(positive, negative) < samples.length * .65) { stats.rejectedBackground++; return; }
    const a = { x: origin.x, z: origin.y }, b = { x: origin.x + ux * end, z: origin.y + uy * end };
    if ([a, b].some(p => p.x < 0 || p.x >= width || p.z < 0 || p.z >= height)) { stats.rejectedAnchors++; return; }
    const segment = { kind: 'window-band', a, b, center: { x: (a.x + b.x) / 2, y: (a.z + b.z) / 2, z: (a.z + b.z) / 2 },
      axis: { x: ux, y: uy, z: uy }, length: total, thickness, halfWidth,
      anchors: { a: { distance: start, length: anchorLength }, b: { distance: end - start - total, length: anchorLength } }, confidence: 'candidate' };
    if (segments.some(s => Math.abs(s.axis.x * ux + s.axis.z * uy) > .99 &&
        Math.hypot(s.center.x - segment.center.x, s.center.z - segment.center.z) < maxThickness * 2)) {
      stats.duplicateCandidates++; return;
    }
    if (acceptSegment && acceptSegment(segment) === false) { stats.rejectedPolicy++; return; }
    const pixels = new Set();
    for (let u = 0; u <= end; u += .5) for (let v = low; v <= high; v++) {
      const x = Math.round(origin.x + ux * u - uy * v), y = Math.round(origin.y + uy * u + ux * v);
      if (x >= 0 && x < width && y >= 0 && y < height) pixels.add(y * width + x);
    }
    let added = 0;
    for (const p of pixels) if (!mask[p]) added++;
    if (segments.length >= 128 || stats.addedPixels + added > pixelLimit) { stats.rejectedBudget++; return; }
    for (const p of pixels) mask[p] = 1;
    stats.addedPixels += added; segments.push(segment);
  }
  const cell = Math.max(2, Math.ceil(maxThickness)), columns = Math.ceil(width / cell), used = new Uint8Array(columns * Math.ceil(height / cell));
  for (let y = 1; y < height - 1 && stats.seeds < seedLimit && stats.candidateAttempts < attemptLimit; y++)
    for (let x = 1; x < width - 1 && stats.seeds < seedLimit && stats.candidateAttempts < attemptLimit; x++) {
      if (!neutral[y * width + x]) continue;
      let touchesColor = false;
      for (let dy = -1; dy <= 1 && !touchesColor; dy++) for (let dx = -1; dx <= 1; dx++)
        if (color[(y + dy) * width + x + dx]) { touchesColor = true; break; }
      if (!touchesColor) continue;
      const bin = Math.floor(y / cell) * columns + Math.floor(x / cell);
      if (used[bin]) continue;
      used[bin] = 1; stats.seeds++;
      const direction = fit(x, y);
      if (!direction) { stats.rejectedDirection++; continue; }
      for (const sign of [-1, 1]) {
        if (stats.candidateAttempts >= attemptLimit) break;
        stats.candidateAttempts++; candidate(direction, direction.ux * sign, direction.uy * sign);
      }
    }
  return { mask, segments, stats, width, height };
}
