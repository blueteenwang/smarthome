const SVG = 'http://www.w3.org/2000/svg';
const finite = Number.isFinite;
const rounded = value => Math.round(value * 1000) / 1000;

/** A view-only locator. Room actions remain owned by the existing application. */
export class SpatialNavigationMap {
  constructor({host, onRoom, onInteract, worldPoint, interiorPoint}) {
    this.host = host;
    this.onRoom = onRoom;
    this.worldPoint = worldPoint;
    this.interiorPoint = interiorPoint;
    this.document = host.ownerDocument;
    this.roomNodes = new Map();
    this.node = this.document.createElement('details');
    this.node.className = 'h3-navigation-map';
    this.node.open = true;
    this.node.setAttribute('aria-label', '户型定位');
    this.node.addEventListener('pointerdown', () => onInteract?.());
    this.summary = this.document.createElement('summary');
    this.summary.textContent = '户型定位';
    this.node.append(this.summary);
    this.svg = this.svgNode('svg', {'data-navigation-map-geometry':'', role:'group', 'aria-label':'户型与当前查看位置'});
    this.roomsLayer = this.svgNode('g');
    this.pointsLayer = this.svgNode('g', {'aria-hidden':'true', 'pointer-events':'none'});
    this.pose = this.svgNode('g', {'aria-hidden':'true', 'pointer-events':'none'});
    this.poseDot = this.svgNode('circle', {class:'h3-map-eye'});
    this.poseArrow = this.svgNode('path', {class:'h3-map-heading'});
    this.pose.append(this.poseDot, this.poseArrow);
    this.svg.append(this.roomsLayer, this.pointsLayer, this.pose);
    this.node.append(this.svg);
    this.select = this.document.createElement('select');
    this.select.setAttribute('aria-label', '在户型中定位房间');
    this.select.onchange = () => this.choose(this.select.value);
    this.node.append(this.select);
    this.feedback = this.document.createElement('p');
    this.feedback.className = 'h3-map-feedback';
    this.feedback.setAttribute('role', 'status');
    this.feedback.hidden = true;
    this.node.append(this.feedback);
    this.node.addEventListener('keydown', event => {
      if (['Escape', 'Enter', ' '].includes(event.key)) onInteract?.();
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (event.target === this.select) return;
      if (this.node.open) {
        event.preventDefault();
        this.node.open = false;
        this.summary.focus();
      }
    });
    host.append(this.node);
    this.setVisible(false);
  }

  svgNode(name, attributes = {}) {
    const node = this.document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  setVisible(visible) {
    visible = Boolean(visible);
    if (this.visible === visible) return;
    this.visible = visible;
    this.node.hidden = !visible;
    if (visible) this.layout = null;
  }

  choose(id) {
    if (!id || !this.visible || !this.roomNodes.has(id)) return false;
    const accepted = this.onRoom(id);
    if (accepted === false) {
      this.feedback.textContent = '暂时无法定位，请先结束当前操作。';
      this.feedback.hidden = false;
      this.select.value = this.currentRoomId || '';
      return false;
    }
    this.feedback.hidden = true;
    return true;
  }

  renderRooms(layout) {
    this.layout = layout;
    this.roomsLayer.replaceChildren();
    this.roomNodes.clear();
    this.select.replaceChildren();
    const placeholder = this.document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '定位房间';
    this.select.append(placeholder);
    const all = [];
    for (const room of layout.rooms || []) {
      const points = (room.points || []).map(point => this.worldPoint(room, point));
      if (points.length < 3 || points.some(p => !finite(p.x) || !finite(p.z))) continue;
      all.push(...points);
      const group = this.svgNode('g', {class:'h3-map-room', 'data-map-room':room.id, role:'button', tabindex:'0', 'aria-label':'定位到' + room.name});
      const path = this.svgNode('path', {d:points.map((p, i) => (i ? 'L' : 'M') + p.x + ',' + p.z).join(' ') + 'Z'});
      const center = this.worldPoint(room, this.interiorPoint(room.points));
      const label = this.svgNode('text', {x:center.x, y:center.z, 'text-anchor':'middle', 'dominant-baseline':'central', 'pointer-events':'none'});
      label.textContent = String(room.name || '房间').slice(0, 6);
      group.append(path, label);
      group.addEventListener('click', () => this.choose(room.id));
      group.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        this.choose(room.id);
      });
      this.roomsLayer.append(group);
      this.roomNodes.set(room.id, group);
      const option = this.document.createElement('option');
      option.value = room.id;
      option.textContent = room.name || '房间';
      this.select.append(option);
    }
    const xs = all.map(p => p.x), zs = all.map(p => p.z);
    this.span = all.length ? Math.max(1, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) : 1;
    const padding = this.span * .06;
    this.svg.setAttribute('viewBox', all.length ? [Math.min(...xs) - padding, Math.min(...zs) - padding, Math.max(.1, Math.max(...xs) - Math.min(...xs)) + padding * 2, Math.max(.1, Math.max(...zs) - Math.min(...zs)) + padding * 2].join(' ') : '0 0 1 1');
    for (const group of this.roomNodes.values()) group.querySelector('text').setAttribute('font-size', this.span * .045);
    this.poseDot.setAttribute('r', this.span * .018);
    const r = this.span * .045;
    this.poseArrow.setAttribute('d', `M0,${-r * 1.8} L${-r * .65},${-r * .35} L${r * .65},${-r * .35}Z`);
    this.poseKey = null;
    this.points = null;
    this.currentRoomId = null;
  }

  update(layout, snapshot, visible) {
    this.setVisible(visible);
    if (!this.visible || !layout) return;
    if (this.layout !== layout) this.renderRooms(layout);
    const id = snapshot?.currentRoomId || '';
    if (id !== this.currentRoomId) {
      this.roomNodes.get(this.currentRoomId)?.removeAttribute('data-current');
      this.roomNodes.get(id)?.setAttribute('data-current', 'true');
      this.currentRoomId = id;
      this.select.value = this.roomNodes.has(id) ? id : '';
    }
    const interior = snapshot?.mode === 'interior';
    const eye = snapshot?.eye;
    const valid = interior && eye && finite(eye.x) && finite(eye.z) && finite(snapshot.heading);
    const key = valid ? [rounded(eye.x), rounded(eye.z), rounded(snapshot.heading)].join('|') : 'hidden';
    if (key !== this.poseKey) {
      this.poseKey = key;
      this.pose.setAttribute('visibility', valid ? 'visible' : 'hidden');
      if (valid) this.pose.setAttribute('transform', `translate(${eye.x} ${eye.z}) rotate(${snapshot.heading * 180 / Math.PI})`);
    }
    const points = interior ? snapshot?.waypoints : null;
    if (points !== this.points) {
      this.points = points;
      this.pointsLayer.replaceChildren();
      for (const point of points || []) if(point.valid!==false)this.pointsLayer.append(this.svgNode('circle', {cx:point.point.x, cy:point.point.z, r:this.span * .012, class:'h3-map-waypoint'}));
    }
  }

  dispose() { this.node.remove(); }
}
