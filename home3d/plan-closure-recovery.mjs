/** Conservatively undo closing artefacts for an auxiliary contour profile only. */
export function recoverSingleRegionClosure({ originalMask, closedMask, width, height }) {
  const size = width * height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 1536 || height > 1536 || !Number.isSafeInteger(size) || size > 1536 * 1536 ||
      !originalMask || !closedMask || originalMask.length !== size || closedMask.length !== size) {
    throw new TypeError('Invalid closure mask dimensions');
  }
  const mask = new Uint8Array(size), labels = new Int32Array(size), queue = new Int32Array(size);
  for (let p = 0; p < size; p++) {
    if ((originalMask[p] !== 0 && originalMask[p] !== 1) ||
        (closedMask[p] !== 0 && closedMask[p] !== 1)) throw new TypeError('Closure masks must be binary');
    // A closing implementation may erode image edges; original evidence remains immutable.
    mask[p] = originalMask[p] || closedMask[p];
  }
  const areas = [0], exterior = [false];
  let label = 0;
  for (let seed = 0; seed < size; seed++) {
    if (mask[seed] || labels[seed]) continue;
    const id = ++label;
    let head = 0, tail = 1, touches = false;
    queue[0] = seed; labels[seed] = id;
    while (head < tail) {
      const p = queue[head++], x = p % width;
      if (x === 0 || x === width - 1 || p < width || p >= size - width) touches = true;
      for (const n of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
        if (n >= 0 && n < size && !mask[n] && !labels[n]) { labels[n] = id; queue[tail++] = n; }
      }
    }
    areas[id] = tail; exterior[id] = touches;
  }
  const seen = new Uint8Array(size);
  const stats = { freeRegions: label, addedComponents: 0, restoredComponents: 0, restoredPixels: 0,
    rejected: { boundary: 0, largeComponent: 0, noRegion: 0, multipleRegions: 0, exteriorRegion: 0, hugeRegion: 0 } };
  for (let seed = 0; seed < size; seed++) {
    if (!mask[seed] || originalMask[seed] || seen[seed]) continue;
    let head = 0, tail = 1, touches = false;
    const neighbors = new Set();
    queue[0] = seed; seen[seed] = 1;
    while (head < tail) {
      const p = queue[head++], x = p % width;
      if (x === 0 || x === width - 1 || p < width || p >= size - width) touches = true;
      for (const n of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) {
        if (n < 0 || n >= size) continue;
        // Use the labels from the unchanged closed topology, never previously restored pixels.
        if (labels[n]) neighbors.add(labels[n]);
        else if (mask[n] && !originalMask[n] && !seen[n]) { seen[n] = 1; queue[tail++] = n; }
      }
    }
    stats.addedComponents++;
    const id = neighbors.values().next().value;
    const reason = touches ? 'boundary' : tail > size * 0.01 ? 'largeComponent' :
      neighbors.size === 0 ? 'noRegion' : neighbors.size !== 1 ? 'multipleRegions' :
      exterior[id] ? 'exteriorRegion' : areas[id] > size * 0.5 ? 'hugeRegion' : null;
    if (reason) { stats.rejected[reason]++; continue; }
    for (let k = 0; k < tail; k++) mask[queue[k]] = 0;
    stats.restoredComponents++; stats.restoredPixels += tail;
  }
  return { mask, stats };
}
