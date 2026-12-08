// Pure, local geometry. A measured segment calibrates the entire image, including
// its margins; no OCR, camera, HA or model requests are involved.
const finite = value => typeof value === 'number' && Number.isFinite(value);
const point = value => value && finite(value.u) && finite(value.v) && value.u >= 0 && value.u <= 1 && value.v >= 0 && value.v <= 1;
export function calibrationFromSegment(plan, segment) {
  if (!plan || !finite(plan.width) || !finite(plan.depth) || plan.width < 1 || plan.depth < 1 || plan.width > 120 || plan.depth > 120)
    throw Error('请先导入有效户型底图');
  if (!point(segment?.start) || !point(segment?.end) || !finite(segment.lengthMeters) || segment.lengthMeters < .1 || segment.lengthMeters > 120)
    throw Error('请选择图内两个端点，并输入 0.1–120 米的实际长度');
  const distance = Math.hypot((segment.end.u - segment.start.u) * plan.width, (segment.end.v - segment.start.v) * plan.depth);
  if (distance / Math.max(plan.width, plan.depth) < .01)
    throw Error('标定线太短，请选择图中更长的一段已知尺寸');
  const factor = segment.lengthMeters / distance, width = plan.width * factor, depth = plan.depth * factor;
  if (!finite(factor) || width < 1 - 1e-9 || width > 120 + 1e-9 || depth < 1 - 1e-9 || depth > 120 + 1e-9)
    throw Error('校准后的图纸宽或长超出 1–120 米，请检查端点与实际长度');
  return { ...structuredClone(plan), width: Math.round(width * 1e12) / 1e12, depth: Math.round(depth * 1e12) / 1e12,
    calibration: { method: 'segment', start: { u: segment.start.u, v: segment.start.v }, end: { u: segment.end.u, v: segment.end.v }, lengthMeters: segment.lengthMeters } };
}
function edgeInside(a, b, polygon, Model) {
  const dx = b.x - a.x, dz = b.z - a.z, cuts = [0, 1];
  for (let i = 0; i < polygon.length; i++) {
    const c = polygon[i], d = polygon[(i + 1) % polygon.length], ex = d.x - c.x, ez = d.z - c.z,
      denominator = dx * ez - dz * ex;
    if (Math.abs(denominator) < 1e-10) continue;
    const ox = c.x - a.x, oz = c.z - a.z, t = (ox * ez - oz * ex) / denominator, u = (ox * dz - oz * dx) / denominator;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
  }
  cuts.sort((x, y) => x - y);
  for (let i = 1; i < cuts.length; i++) {
    const t = (cuts[i] + cuts[i - 1]) / 2;
    if (!Model.inside({ x: a.x + t * dx, z: a.z + t * dz }, polygon)) return false;
  }
  return true;
}
function furnitureWarnings(room, Model) {
  const warnings = [];
  for (const [index, item] of (room.decor?.reconstruction?.items || []).entries()) {
    const override = room.decor?.items?.find(value => value.id === 'observed_' + index);
    if (override?.hidden) continue;
    const x = override?.x ?? item.x, z = override?.z ?? item.z, rotation = override?.rotation ?? item.rotation,
      scale = override?.scale ?? 1, angle = rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v]) => ({
      x: x + u * item.width * scale * (override?.axisScale?.x??1) / 2 * c - v * item.depth * scale * (override?.axisScale?.z??1) / 2 * s,
      z: z + u * item.width * scale * (override?.axisScale?.x??1) / 2 * s + v * item.depth * scale * (override?.axisScale?.z??1) / 2 * c,
    }));
    if (corners.some((p,i) => !Model.inside(p,room.points) || !edgeInside(p,corners[(i+1)%4],room.points,Model)))
      warnings.push({ code: 'furniture-boundary', roomId: room.id, itemId: 'observed_' + index,
        message: '有照片参考家具在校准后超出空间边界；尺寸已保留，请调整位置或移除该建议。' });
  }
  if (room.decor?.items?.some(item => (Model.furnitureModel?.(item)??item.model) && !item.hidden))
    warnings.push({ code: 'manual-furniture-review', roomId: room.id,
      message: '人工家具的模型比例已保留，请核对校准后的占位与间距。' });
  return warnings;
}
/** Return one undoable candidate; never mutate the input or resize known items. */
export function calibrateLayout(layout, segment, Model = globalThis.HomeLayout) {
  if (!Model?.validate || !Model?.inside) throw Error('空间几何模块尚未就绪');
  const next = Model.validate(layout), previous = next.plan;
  if (!previous) throw Error('请先导入户型底图');
  const calibrated = calibrationFromSegment(previous, segment), factor = calibrated.width / previous.width;
  next.plan = calibrated;
  for (const room of next.rooms) {
    room.x = previous.x + (room.x - previous.x) * factor;
    room.z = previous.z + (room.z - previous.z) * factor;
    room.points = room.points.map(p => ({ x: p.x * factor, z: p.z * factor }));
    for (const opening of room.openings) opening.width *= factor;
    // Group offsets decor.x/z are normalized; item overrides are room-local metres.
    for (const item of room.decor?.items || []) {
      if (item.x !== undefined) item.x *= factor;
      if (item.z !== undefined) item.z *= factor;
    }
    for (const item of room.decor?.reconstruction?.items || []) { item.x *= factor; item.z *= factor; }
  }
  for (const device of next.devices) { device.x *= factor; device.z *= factor; }
  let validated;
  try { validated = Model.validate(next); }
  catch (error) { throw Error('校准后的布局超出可编辑范围，未修改草稿：' + error.message); }
  return { layout: validated, factor, warnings: validated.rooms.flatMap(room => furnitureWarnings(room, Model)) };
}
