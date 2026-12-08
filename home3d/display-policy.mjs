import {furnitureLightIds} from './light-circuit.mjs';
import {deviceChoices as laundryDeviceChoices,deviceGroups as laundryGroups} from './device-groups.mjs';
import {ambiguousLaundryBucket} from './laundry-groups.mjs';

/** Read-only counts for exactly placed room entities; no inferred ownership or alarms. */
export function roomDeviceSummary(room, placements, devices, {now=Date.now(),groups=[]}={}) {
  const counts={running:0,lightOn:0,attention:0,stale:0,offline:0,unknown:0,needsSync:0};
  if(!room?.id)return {...counts,label:'暂无设备状态'};
  const rows=new Map((devices||[]).filter(d=>typeof d?.entity_id==='string').map(d=>[d.entity_id,d]));
  const assigned=new Map();
  for(const p of placements||[]) {
    if(typeof p?.entityId!=='string'||!p.roomId)continue;
    if(!assigned.has(p.entityId))assigned.set(p.entityId,new Set());
    assigned.get(p.entityId).add(p.roomId);
  }
  const ids=new Set([...assigned].filter(([,rooms])=>rooms.size===1&&rooms.has(room.id)).map(([id])=>id));
  const keys=new Map();
  for(const group of groups||[]) {
    const members=(group?.members||[]).map(d=>rows.get(d?.entity_id)).filter(Boolean);
    const registryIds=new Set(members.map(d=>d.deviceId));
    if(members.length<2||registryIds.size!==1||typeof members[0].deviceId!=='string'||!members[0].deviceId.trim()||ambiguousLaundryBucket(members))continue;
    // A group may have another room's diagnostics: count only explicit local placements.
    for(const d of members)if(ids.has(d.entity_id))keys.set(d.entity_id,'device:'+d.deviceId);
  }
  const buckets={running:new Set(),lightOn:new Set(),attention:new Set(),stale:new Set()};
  const unavailableReasons=new Map(),reasonRank={unknown:1,needsSync:2,offline:3};
  for(const id of ids) {
    const d=rows.get(id),key=keys.get(id)||'entity:'+id;
    const state=d?.state,observation=d?.stateObservation;
    const at=observation?.confirmedAt;
    const expired=Number.isFinite(at)&&(!Number.isFinite(now)||at>now||now-at>60000);
    if(!d||d.available===false||observation?.status==='stale'||expired||typeof state!=='string'||!state||['unknown','unavailable'].includes(state)) {
      const reason=!d||observation?.status==='stale'||expired?'needsSync':d.available===false||state==='unavailable'?'offline':'unknown';
      const previous=unavailableReasons.get(key);
      if(!previous||reasonRank[reason]>reasonRank[previous])unavailableReasons.set(key,reason);
      buckets.stale.add(key);continue;
    }
    const domain=id.split('.')[0],a=d.attributes||{};
    if(domain==='light'&&state==='on')buckets.lightOn.add(key);
    if(domain==='binary_sensor'&&state==='on'&&['smoke','gas','moisture','problem','battery'].includes(a.device_class))buckets.attention.add(key);
    const ancillary=['diagnostic','config'].includes(d.entityCategory||d.entity_category||a.entity_category);
    const running=!ancillary&&(domain==='fan'&&state==='on'||
      domain==='cover'&&['opening','closing'].includes(state)||
      domain==='media_player'&&state==='playing'||
      domain==='vacuum'&&['cleaning','returning'].includes(state)||
      domain==='climate'&&state!=='off'&&['heating','cooling','drying','fan'].includes(a.hvac_action)||
      domain==='humidifier'&&state==='on');
    if(running)buckets.running.add(key);
  }
  for(const field of Object.keys(buckets))counts[field]=buckets[field].size;
  for(const reason of unavailableReasons.values())counts[reason]++;
  const labels=[];
  if(counts.lightOn)labels.push('亮灯 '+counts.lightOn);
  if(counts.running)labels.push('运行 '+counts.running);
  if(counts.attention)labels.push('需关注 '+counts.attention);
  if(counts.offline)labels.push('离线 '+counts.offline);
  if(counts.unknown)labels.push('状态未知 '+counts.unknown);
  if(counts.needsSync)labels.push('需同步 '+counts.needsSync);
  return {...counts,label:labels.join(' · ')||(ids.size?'暂无运行设备':'暂无设备状态')};
}
// Presentation policy never changes HA ownership or sends device actions.
export function devicesForRoom(layout, catalog, room, role, showAux = false) {
  const placed = new Map(layout.devices.filter(p => p.roomId === room.id).map(p => [p.entityId, p]));
  const entities = new Map(catalog.devices.map(d => [d.entity_id, d]));
  const ids = new Set(placed.keys());
  const linked=new Map();
  for(const item of room.decor?.items||[]){
    if(item.hidden)continue;
    const mirror=item.appearance?.type==='mirror_cabinet'||['mirror_cabinet','triple_mirror_cabinet'].includes(item.model),background=item.appearance?.type==='wallpanel'||item.model==='layered_headboard_wall',kind=mirror?'mirror_light':background?'background_light':'cabinet_light',label=mirror?'镜灯':background?'背景灯':'柜灯';
    for(const id of furnitureLightIds(item)){
      const device=entities.get(id);if(device&&role(device)==='auxiliary')continue;
      ids.add(id);if(!linked.has(id))linked.set(id,[]);
      linked.get(id).push({roomId:room.id,itemId:item.id,name:item.name||label,kind,label});
    }
  }
  for (const d of catalog.devices) {
    if (!layout.hiddenDevices?.includes(d.entity_id) && room.spaceId &&
        [d.space?.id, d.space?.registryId, ...(d.space?.sourceAreaIds || [])].includes(room.spaceId)) ids.add(d.entity_id);
  }
  const choices=new Set(laundryDeviceChoices(catalog.devices,{placedIds:[...placed.keys()],showAux}).map(d=>d.entity_id));
  const laundry=new Set(laundryGroups(catalog.devices,{placedIds:[...placed.keys()]}).flatMap(g=>g.members.filter(d=>d===g.primary||placed.has(d.entity_id)).map(d=>d.entity_id)));
  return [...ids].filter(id=>!entities.has(id)||choices.has(id)||linked.has(id)).filter(id => linked.has(id) || laundry.has(id) || showAux || placed.get(id)?.featured || !entities.has(id) || role(entities.get(id)) === 'primary')
    .map(id => ({ id, device: entities.get(id), placement: placed.get(id),...(linked.has(id)?{linkedFurniture:linked.get(id),...(!placed.has(id)?{positionKind:'furniture_linked'}:{})}:{}) }));
}
export function visiblePlacements(layout, catalog, showAux = false, role) {
  const entities = new Map(catalog.devices.map((d) => [d.entity_id, d]));
  return layout.devices.filter(
    (p) =>
      showAux ||
      p.featured === true ||
      (entities.has(p.entityId) &&
        role(entities.get(p.entityId)) === "primary"),
  );
}
export function displayPlacements(layout, catalog, { showAux = false, editing = false, role, autoPlace }) {
  const saved = new Set(layout.devices.map(p => p.entityId));
  const candidates=laundryDeviceChoices(catalog.devices,{placedIds:[...saved],showAux});
  const primaryIds=laundryGroups(catalog.devices,{placedIds:[...saved]}).map(g=>g.primary.entity_id);
  const view=editing?layout:autoPlace(layout,{...catalog,devices:candidates},{primaryIds}).layout;
  const choices=new Set(candidates.map(d=>d.entity_id));
  const laundry=new Set(laundryGroups(catalog.devices,{placedIds:[...saved]}).flatMap(g=>g.members.filter(d=>d===g.primary||saved.has(d.entity_id)).map(d=>d.entity_id)));
  return visiblePlacements(view, catalog, showAux, d=>laundry.has(d.entity_id)?'primary':role(d)).filter(p=>choices.has(p.entityId)||!catalog.devices.some(d=>d.entity_id===p.entityId)).map(p => saved.has(p.entityId) ? p : { ...p, inferredPosition: true });
}
const deviceTypeWords = Object.freeze({
  light: '灯 灯光 照明', switch: '开关 插座', cover: '窗帘 遮阳 百叶 卷帘', airer: '晾衣架 晾晒 隐形 明装',
  fan: '风扇', climate: '空调 温控 暖气', media_player: '影音 电视 音箱 播放器',
  vacuum: '扫地机 扫地机器人 吸尘器', camera: '摄像头 摄像机',
  sensor: '传感器', binary_sensor: '传感器 感应器', lock: '门锁',
  humidifier: '加湿器', water_heater: '热水器', scene: '场景', button: '按钮',
});
const searchable = value => typeof value === 'string' ? value.normalize('NFKC').toLocaleLowerCase() : '';
export function catalogPage({
  layout, catalog, role, query = '', showAux = false, spaceId = '', placement = '', limit = 40,
}) {
  const placements = new Map(layout.devices.map(p => [p.entityId, p]));
  const placed = new Set(placements.keys());
  const hidden = new Set(layout.hiddenDevices || []);
  const rooms = new Map((layout.rooms || []).map(room => [room.id, room]));
  const spaces = new Map((catalog.spaces || []).map(space => [space.id, space.name]));
  const words = searchable(query).trim().split(/\s+/u).filter(Boolean);
  const candidates=laundryDeviceChoices(catalog.devices,{placedIds:[...placed],showAux});
  const groups=laundryGroups(catalog.devices,{placedIds:[...placed]});
  const laundry=new Set(groups.flatMap(g=>g.members.filter(d=>d===g.primary||placed.has(d.entity_id)).map(d=>d.entity_id)));
  const memberNames=new Map(groups.flatMap(g=>g.members.map(d=>[d.entity_id,g.members.map(m=>[m.entity_id,m.name,m.display_name,m.attributes?.friendly_name,m.state].filter(Boolean).join(' ')).join(' ')])));
  const matches = candidates.filter(d => {
    if (!showAux && !laundry.has(d.entity_id) && role(d) !== 'primary') return false;
    if (spaceId && d.space?.id !== spaceId && d.space?.registryId !== spaceId && !d.space?.sourceAreaIds?.includes(spaceId)) return false;
    if (placement && placed.has(d.entity_id) !== (placement === 'placed')) return false;
    const positioned = placements.get(d.entity_id);
    if (placement === 'placed' && (positioned?.hidden || hidden.has(d.entity_id))) return false;
    if (!words.length) return true;
    const room = rooms.get(positioned?.roomId);
    const domain = d.entity_id.split('.')[0];
    const sourceSpaces = [d.space?.id, d.space?.registryId, ...(d.space?.sourceAreaIds || []), room?.spaceId];
    const haystack = [d.display_name, d.displayName, d.name, d.attributes?.friendly_name,
      d.entity_id, memberNames.get(d.entity_id), positioned?.name, room?.name, d.space?.name,
      ...sourceSpaces.map(id => spaces.get(id)), domain, deviceTypeWords[domain],
      d.device_class, d.attributes?.device_class].map(searchable).join(' ');
    return words.every(word => haystack.includes(word));
  });
  return {items: matches.slice(0, limit), total: matches.length, remaining: Math.max(0, matches.length - limit)};
}

export function reconcileSave(current, submitted, saved) {
  const changedDuringSave =
    JSON.stringify(current) !== JSON.stringify(submitted);
  return {
    layout: changedDuringSave
      ? { ...current, revision: saved.revision }
      : saved,
    saved,
    changedDuringSave,
  };
}

// Keep the selected room readable when projected labels compete for space.
export function unclutterLabels(items, selectedId) {
  const occupied = [],
    visible = new Set();
  for (const item of [...items].sort(
    (a, b) => Number(b.id === selectedId) - Number(a.id === selectedId),
  )) {
    if (!item.visible) continue;
    const box = {
      left: item.x - item.width / 2 - 4,
      right: item.x + item.width / 2 + 4,
      top: item.y - (item.height || 20) / 2,
      bottom: item.y + (item.height || 20) / 2,
    };
    if (
      occupied.some(
        (r) =>
          box.left < r.right &&
          box.right > r.left &&
          box.top < r.bottom &&
          box.bottom > r.top,
      )
    )
      continue;
    occupied.push(box);
    visible.add(item.id);
  }
  return visible;
}

export function frameCamera(
  points,
  aspect,
  fov,
  top = false,
  overview = false,
  reverseX = false,
) {
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y || 0),
    zs = points.map((p) => p.z);
  const target = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
    z: (Math.min(...zs) + Math.max(...zs)) / 2,
  };
  const normalize = (v) => {
    const n = Math.hypot(v.x, v.y, v.z);
    return { x: v.x / n, y: v.y / n, z: v.z / n };
  };
  // A narrow screen needs a view along the long axis rather than a wide diagonal.
  const portraitOverview = overview && aspect < 0.8;
  const direction = normalize(
    top
      ? { x: 0, y: 1, z: 0.001 }
      : overview
        ? { x: reverseX ? (portraitOverview ? -0.28 : -0.8) : 0.12, y: 1.85, z: 1 }
        : { x: 0.65, y: 0.8, z: 0.85 },
  );
  const right = normalize({ x: direction.z, y: 0, z: -direction.x });
  const up = normalize({
    x: -direction.y * direction.x,
    y: direction.x ** 2 + direction.z ** 2,
    z: -direction.y * direction.z,
  });
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const tanV = Math.tan((fov * Math.PI) / 360) * (portraitOverview ? 0.88 : 0.78),
    tanH = Math.tan((fov * Math.PI) / 360) * Math.max(0.1, aspect) * (portraitOverview ? 0.9 : 0.8);
  const offset = (p) => ({
    x: p.x - target.x,
    y: (p.y || 0) - target.y,
    z: p.z - target.z,
  });
  const fitDistance = () =>
    Math.max(
      6,
      ...points.map((p) => {
        const v = offset(p);
        return Math.max(
          Math.abs(dot(v, right)) / tanH + dot(v, direction),
          Math.abs(dot(v, up)) / tanV + dot(v, direction),
        );
      }),
    );
  let distance = fitDistance();
  for (let pass = 0; pass < 6; pass++) {
    const projected = points.map((p) => {
      const v = offset(p),
        depth = distance - dot(v, direction);
      return { x: dot(v, right) / depth, y: dot(v, up) / depth };
    });
    const shiftX =
      ((Math.min(...projected.map((p) => p.x)) +
        Math.max(...projected.map((p) => p.x))) /
        2) *
      distance;
    const shiftY =
      ((Math.min(...projected.map((p) => p.y)) +
        Math.max(...projected.map((p) => p.y))) /
        2) *
      distance;
    target.x += right.x * shiftX + up.x * shiftY;
    target.y += right.y * shiftX + up.y * shiftY;
    target.z += right.z * shiftX + up.z * shiftY;
    distance = fitDistance();
  }
  return {
    target,
    direction,
    right,
    up,
    distance,
    position: {
      x: target.x + direction.x * distance,
      y: target.y + direction.y * distance,
      z: target.z + direction.z * distance,
    },
  };
}

/** Choose a small, stable set of useful controls; every device remains in the list. */
export function devicePins(placements, catalog, selectedId = null) {
  const states = new Map((catalog.devices || []).map((d) => [d.entity_id, d]));
  const ranks = {
    light: 0,
    cover: 1,
    climate: 2,
    fan: 3,
    media_player: 4,
    switch: 5,
    camera: 6,
    binary_sensor: 7,
    sensor: 8,
  };
  const counts = new Map();
  // Reserve one representative of each control type before filling with lights.
  const representatives = new Set(), domains = new Set();
  for (const p of placements) {
    const domain = p.entityId.split(".")[0], key = p.roomId + ":" + domain;
    if (states.has(p.entityId) && domain in ranks && !domains.has(key)) {
      domains.add(key);
      representatives.add(p.entityId);
    }
  }
  return [...placements]
    .filter((p) => states.has(p.entityId))
    .sort(
      (a, b) =>
        Number(b.entityId === selectedId) - Number(a.entityId === selectedId) ||
        Number(!!b.featured) - Number(!!a.featured) ||
        Number(representatives.has(b.entityId)) - Number(representatives.has(a.entityId)) ||
        (ranks[a.entityId.split(".")[0]] ?? 9) -
          (ranks[b.entityId.split(".")[0]] ?? 9) ||
        a.entityId.localeCompare(b.entityId),
    )
    .filter((p) => {
      const domain = p.entityId.split(".")[0];
      if (!(domain in ranks) && !p.featured && p.entityId !== selectedId)
        return false;
      const count = counts.get(p.roomId) || 0;
      if ((count >= 6 || count >= 4 && !representatives.has(p.entityId)) && !p.featured && p.entityId !== selectedId) return false;
      counts.set(p.roomId, count + 1);
      return true;
    });
}
export function pinState(device) {
  if (
    !device ||
    device.available === false ||
    device.stateObservation?.status === "stale" ||
    typeof device.state !== "string" ||
    !device.state ||
    ["unknown", "unavailable"].includes(device.state)
  )
    return { kind: "unavailable", label: "状态不可用" };
  const domain = device.entity_id.split(".")[0];
  if(domain==='cover'&&['opening','closing'].includes(device.state)){
    const door=['door','garage','gate','window','damper','awning'].includes(device.attributes?.device_class);
    return {kind:'on',label:device.state==='opening'?'正在打开':door?'正在关闭':'正在合拢'};
  }
  if (domain === "sensor") {
    const value = String(device.state).slice(0, 80);
    const unit = typeof device.attributes?.unit_of_measurement === "string"
      ? device.attributes.unit_of_measurement.slice(0, 20) : "";
    return { kind: "off", label: value + unit };
  }
  if (domain === "binary_sensor") {
    const active = device.state === "on";
    const deviceClass = device.attributes?.device_class;
    const label = deviceClass === "motion"
      ? active ? "检测到移动" : "未检测到移动"
      : ["occupancy", "presence"].includes(deviceClass)
        ? active ? "检测到在场" : "未检测到在场"
        : active ? "检测信号有效" : "未检测到信号";
    return { kind: active ? "on" : "off", label };
  }
  const off = ["off", "closed", "idle", "standby", "paused"].includes(
    device.state,
  );
  return {
    kind: off ? "off" : "on",
    label:
      domain === "cover"
        ? off
          ? "已合拢"
          : "已打开"
        : off
          ? "已关闭"
          : "运行中",
  };
}
export function pinIcon(domain) {
  const paths = {
    light: "M8 13c0-2-3-3-3-6a5 5 0 0 1 10 0c0 3-3 4-3 6M8 16h4M8 19h4M8 13h4",
    airer: "M2 3h16M4 3v8m12-8v8M2 12h16M6 12l-2 5h7l-2-5",
    cover: "M3 3h14M4 4v13l5-3V4m7 0v13l-5-3V4",
    climate: "M3 4h14v7H3zM6 8h8M6 14v3m4-3v3m4-3v3",
    fan: "M10 10c-7 0-5-8-1-7 3 0 1 5 1 7Zm0 0c4-6 9 0 6 3-2 2-5-2-6-3Zm0 0c3 6-5 9-6 5-1-3 4-4 6-5Z",
    media_player: "M2 4h16v11H2zM7 18h6M10 15v3",
    switch: "M10 2v7m-4-5a7 7 0 1 0 8 0",
    camera: "M2 5h11v10H2zM13 8l5-3v10l-5-3M5 8h4",
    presence: "M10 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4M6 17v-5a4 4 0 0 1 8 0v5M3 6L1 10l2 4m14-8 2 4-2 4",
    motion: "M11 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4M7 9l3-2 3 4 4 1M10 8l-2 5-4 4m4-4 5 1 1 4M2 6h4M1 10h3",
    temperature: "M8 12V4a2 2 0 0 1 4 0v8a4 4 0 1 1-4 0M10 8v7M14 4h3m-3 4h2",
    humidity: "M10 2C8 6 4 9 4 13a6 6 0 0 0 12 0c0-4-4-7-6-11M7 13a3 3 0 0 0 3 3",
    sensor: "M4 4h12v12H4zM7 7h6v6H7zM1 7h3m-3 6h3m12-6h3m-3 6h3M7 1v3m6-3v3M7 16v3m6-3v3",
    media: "M2 4h16v11H2zM7 18h6M10 15v3",
    fridge: "M5 2h10v16H5zM5 8h10M8 5v1m0 5v3",
    washer: "M3 2h14v16H3zM3 6h14M5 4h1m2 0h1M10 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8",
    vacuum: "M3 10a7 7 0 1 0 14 0 7 7 0 0 0-14 0M6 6h8M8 10h4M8 17v2m4-2v2",
    device: "M4 3h12v14H4zM7 7h6M7 10h6M9 14h2",
  };
  return `<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[domain] || paths.device}"/></svg>`;
}

/** Place names around controls before hiding them, keeping selected items first. */
export function arrangeRoomLabels(rooms, pins) {
  const occupied = pins
    .filter((p) => p.visible)
    .map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height || 40 }));
  return rooms.map((room) => {
    if (!room.visible) return { ...room, visible: false };
    for (const [dx, dy] of [
      [0, 30],
      [0, 52],
      [0, -32],
      [0, -54],
      [-50, 0],
      [50, 0],
      [-50, 32],
      [50, 32],
      // Presence badges widen room names. Try a finite second ring before
      // hiding the room, without moving controls or forcing an overlap.
      [0, 76],
      [0, -78],
      [0, 100],
      [0, -102],
      [-80, 0],
      [80, 0],
      [-80, 52],
      [80, 52],
      [-80, -54],
      [80, -54],
      [-80, 100],
      [80, 100],
      [-80, -102],
      [80, -102],
    ]) {
      const candidate = { ...room, x: room.x + dx, y: room.y + dy, height: 24 };
      const overlaps = occupied.some(
        (p) =>
          Math.abs(candidate.x - p.x) < (candidate.width + p.width) / 2 + 5 &&
          Math.abs(candidate.y - p.y) < (candidate.height + p.height) / 2 + 4,
      );
      if (!overlaps) {
        occupied.push(candidate);
        return candidate;
      }
    }
    return { ...room, visible: false };
  });
}

// Keep markers close to their real projection. Dense leftovers stay reachable
// in the room device list; spreading them across the whole floor invents places.
export function arrangeDevicePins(pins, width, height, {blockedRects = [], selectedId = null, previousPositions = []} = {}) {
  const occupied = [], nearLimit = 76, selectedLimit = 192;
  const blocked = blockedRects.map(rect => ({
    left: rect.left ?? rect.x, top: rect.top ?? rect.y,
    right: rect.right ?? (rect.left ?? rect.x) + rect.width,
    bottom: rect.bottom ?? (rect.top ?? rect.y) + rect.height,
  })).filter(rect => Object.values(rect).every(Number.isFinite) && rect.right > rect.left && rect.bottom > rect.top);
  const previous = new Map((Array.isArray(previousPositions) ? previousPositions : []).map(pin => [pin.id, pin]));
  const result = [...pins];
  const order = pins.map((pin, index) => ({pin, index})).sort(
    (a, b) => Number(b.pin.id === selectedId) - Number(a.pin.id === selectedId),
  );
  for (const {pin, index} of order) {
    if (!pin.visible) continue;
    if (![width, height, pin.x, pin.y, pin.width, pin.height].every(Number.isFinite) ||
        pin.width <= 0 || pin.height <= 0 || height < pin.height) {
      result[index] = {...pin, visible: false}; continue;
    }
    let placed = null;
    const arrange = (markerWidth, compact, limit) => {
      if (width < markerWidth) return;
      const tryPosition = (x, y) => {
        if (Math.hypot(x-pin.x,y-pin.y) > limit) return false;
        const left=x-markerWidth/2,right=x+markerWidth/2,top=y-pin.height/2,bottom=y+pin.height/2;
        if (left<0 || right>width || top<0 || bottom>height) return false;
        if (blocked.some(rect=>left<rect.right+5&&right>rect.left-5&&top<rect.bottom+5&&bottom>rect.top-5)) return false;
        if (occupied.some(p=>Math.abs(p.x-x)<(p.width+markerWidth)/2+5&&Math.abs(p.y-y)<(p.height+pin.height)/2+5)) return false;
        placed={...pin,x,y,width:markerWidth,compact,anchorX:pin.x,anchorY:pin.y};occupied.push(placed);return true;
      };
      const old=previous.get(pin.id);
      if (old?.visible&&old.width===markerWidth&&old.height===pin.height&&
          Number.isFinite(old.anchorX)&&Number.isFinite(old.anchorY)&&
          Math.hypot(old.anchorX-pin.x,old.anchorY-pin.y)<=6&&tryPosition(old.x,old.y)) {
        placed.anchorX=old.anchorX;placed.anchorY=old.anchorY;return;
      }
      const candidates=[[pin.x,pin.y],
        [Math.max(markerWidth/2,Math.min(width-markerWidth/2,pin.x)),Math.max(pin.height/2,Math.min(height-pin.height/2,pin.y))]];
      for(const rect of blocked)candidates.push(
        [rect.left-markerWidth/2-5,pin.y],[rect.right+markerWidth/2+5,pin.y],
        [pin.x,rect.top-pin.height/2-5],[pin.x,rect.bottom+pin.height/2+5]);
      const stepX=markerWidth+8,stepY=pin.height+8;
      for(let dx=-Math.ceil(limit/stepX);dx<=Math.ceil(limit/stepX);dx++)
        for(let dy=-Math.ceil(limit/stepY);dy<=Math.ceil(limit/stepY);dy++)
          candidates.push([pin.x+dx*stepX,pin.y+dy*stepY]);
      candidates.sort((a,b)=>Math.hypot(a[0]-pin.x,a[1]-pin.y)-Math.hypot(b[0]-pin.x,b[1]-pin.y));
      for(const [x,y] of candidates)if(tryPosition(x,y))return;
    };
    const selected=pin.id===selectedId,mayCompact=selected&&pin.width>pin.height;
    arrange(pin.width,false,nearLimit);
    if(!placed&&mayCompact)arrange(pin.height,true,nearLimit);
    // Only the selected marker may make a bounded detour around a panel;
    // its existing anchor guide explains the offset without changing geometry.
    if(!placed&&selected)arrange(mayCompact?pin.height:pin.width,mayCompact,selectedLimit);
    result[index]=placed||{...pin,visible:false};
  }
  return result;
}

/** Plain presentation data; no HTML, network access or inferred identity. */
export function deviceSelectionSummary({placement, device, room} = {}) {
  if (!placement) return null;
  const text = (value, fallback) => typeof value === 'string' && value.trim() ? value.trim().slice(0,120) : fallback;
  const name = text(placement.name,text(device?.attributes?.friendly_name,'设备'));
  const roomName = text(room?.name,'空间未关联');
  const state = pinState(device);
  const position = placement.inferredPosition ? '位置示意' : '布局位置';
  return {name,roomName,state:state.kind,stateLabel:state.label,position,
    label:[name,roomName,state.label,position].join(' · ')};
}

// Keep a pointer gesture attached to its marker while the projected scene moves.
export function bindDevicePin(node, {activate, details, hold = () => {}}) {
  let press = null;
  const cancel = () => { press = null; hold(false); };
  node.onpointerdown = event => {
    if (event.button !== 0 || event.isPrimary === false || node.disabled) return;
    press = {id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
    hold(true);
    try { node.setPointerCapture(event.pointerId); } catch {}
  };
  node.onpointermove = event => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX-press.x,event.clientY-press.y)>8) press.moved=true;
  };
  node.onpointerup = event => {
    if (press?.id !== event.pointerId) return;
    const accepted = !press.moved && !node.disabled &&
      Math.hypot(event.clientX-press.x,event.clientY-press.y)<=8;
    press = null;
    // Activate before releasing the marker: touch compatibility clicks can be late.
    try { if (accepted) activate(); } finally { hold(false); }
    try { node.releasePointerCapture(event.pointerId); } catch {}
  };
  node.onpointercancel = cancel;
  node.onlostpointercapture = cancel;
  node.onclick = event => {
    // Pointer gestures activate on release; retain keyboard and assistive clicks.
    if (event.detail === 0 && !node.disabled) activate();
  };
  node.oncontextmenu = event => {event.preventDefault();cancel();details();};
}

// Screen proximity only: these groups never merge HA identities or send a batch action.
export function mediaPinGroups(anchors,width,height,{distance=44}={}){
  const groups=[];
  anchors.forEach((anchor,index)=>{
    const usable=Number.isFinite(anchor.x)&&Number.isFinite(anchor.y)&&width>0&&height>0;
    const nearby=usable?groups.filter(group=>group.indices.some(i=>Number.isFinite(anchors[i].x)&&Number.isFinite(anchors[i].y)&&Math.hypot((anchor.x-anchors[i].x)*width,(anchor.y-anchors[i].y)*height)<distance)):[];
    if(!nearby.length){groups.push({indices:[index],x:anchor.x,y:anchor.y});return;}
    const first=nearby[0];first.indices.push(index);
    for(const group of nearby.slice(1)){first.indices.push(...group.indices);groups.splice(groups.indexOf(group),1);}
    first.indices.sort((a,b)=>a-b);first.x=first.indices.reduce((sum,i)=>sum+anchors[i].x,0)/first.indices.length;first.y=first.indices.reduce((sum,i)=>sum+anchors[i].y,0)/first.indices.length;
  });return groups;
}
