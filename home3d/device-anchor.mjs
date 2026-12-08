// Screen-space guidance only. Call for the selected device in browse mode;
// neither the projected anchor nor the arranged marker is a saved position.
export function selectedAnchorGeometry({anchor, marker, width, height, blockedRects = [], selected = true} = {}) {
  if (!selected || !anchor?.visible || !marker?.visible ||
      ![width, height, anchor.x, anchor.y, marker.x, marker.y].every(Number.isFinite) ||
      width <= 0 || height <= 0) return null;
  const points = [anchor, marker];
  if (points.some(p => p.x < 0 || p.x > width || p.y < 0 || p.y > height) ||
      Math.hypot(marker.x - anchor.x, marker.y - anchor.y) <= 8) return null;
  for (const rect of blockedRects) {
    const left = rect.left ?? rect.x, top = rect.top ?? rect.y;
    const right = rect.right ?? left + rect.width, bottom = rect.bottom ?? top + rect.height;
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) continue;
    // Slab intersection includes a small margin for the line and anchor dot.
    // Suppress the entire guide rather than drawing across interface panels.
    let entry = 0, exit = 1;
    for (const [start, delta, min, max] of [
      [anchor.x, marker.x - anchor.x, left - 4, right + 4],
      [anchor.y, marker.y - anchor.y, top - 4, bottom + 4],
    ]) {
      if (delta === 0) {
        if (start < min || start > max) { entry = 1; exit = 0; break; }
      } else {
        const a = (min - start) / delta, b = (max - start) / delta;
        entry = Math.max(entry, Math.min(a, b));
        exit = Math.min(exit, Math.max(a, b));
      }
    }
    if (entry <= exit) return null;
  }
  return {width, height,
    line: {x1: anchor.x, y1: anchor.y, x2: marker.x, y2: marker.y},
    point: {x: anchor.x, y: anchor.y}};
}

export class DeviceAnchorOverlay {
  constructor({host}) {
    this.signature = null;
    const doc = host.ownerDocument;
    this.svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('aria-hidden', 'true');
    this.svg.setAttribute('focusable', 'false');
    this.svg.setAttribute('class', 'device-anchor-overlay');
    Object.assign(this.svg.style, {position: 'absolute', inset: '0', width: '100%', height: '100%',
      pointerEvents: 'none', overflow: 'hidden'});
    this.svg.setAttribute('pointer-events', 'none');
    host.append(this.svg);
  }
  update(geometry) {
    if (!geometry) { this.clear(); return; }
    const {width, height, line, point} = geometry;
    const values = line && point ? [width, height, line.x1, line.y1, line.x2, line.y2, point.x, point.y] : [];
    if (values.length !== 8 || !values.every(Number.isFinite) || width <= 0 || height <= 0) {
      this.clear(); return;
    }
    const signature = JSON.stringify(values);
    if (signature === this.signature) return;
    this.clear();
    this.signature = signature;
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const make = (tag, attrs) => {
      const node = this.svg.ownerDocument.createElementNS(this.svg.namespaceURI, tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
      this.svg.append(node);
    };
    make('line', {x1: line.x1, y1: line.y1, x2: line.x2, y2: line.y2,
      stroke: 'var(--accent, #67d7dc)', 'stroke-width': 1.5, 'stroke-opacity': .75,
      'stroke-dasharray': '3 3', 'vector-effect': 'non-scaling-stroke'});
    make('circle', {cx: point.x, cy: point.y, r: 3, fill: 'var(--accent, #67d7dc)',
      stroke: 'var(--bg, #14252d)', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke'});
  }
  clear() {
    if (this.signature === null) return;
    this.signature = null;
    this.svg.replaceChildren();
    this.svg.removeAttribute('viewBox');
  }
}
