const Layout = require('../home-layout-model');
const KINDS = new Set(Layout.reconstructionKinds);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const cross=(a,b)=>a.x*b.z-a.z*b.x;
const difference=(a,b)=>({x:a.x-b.x,z:a.z-b.z});
function insideBoundary(point,polygon){
  return Layout.inside(point,polygon)||polygon.some((a,index)=>{
    const b=polygon[(index+1)%polygon.length],edge=difference(b,a),offset=difference(point,a);
    return Math.abs(cross(edge,offset))<=1e-8&&point.x>=Math.min(a.x,b.x)-1e-8&&point.x<=Math.max(a.x,b.x)+1e-8&&point.z>=Math.min(a.z,b.z)-1e-8&&point.z<=Math.max(a.z,b.z)+1e-8;
  });
}
function edgeInside(a,b,polygon){
  const direction=difference(b,a),length=direction.x**2+direction.z**2,cuts=[0,1];
  for(let index=0;index<polygon.length;index++){
    const c=polygon[index],d=polygon[(index+1)%polygon.length],other=difference(d,c),offset=difference(c,a),denominator=cross(direction,other);
    if(Math.abs(denominator)>1e-10){
      const t=cross(offset,other)/denominator,u=cross(offset,direction)/denominator;
      if(t>=0&&t<=1&&u>=0&&u<=1)cuts.push(t);
    }else if(Math.abs(cross(offset,direction))<=1e-8){
      for(const point of [c,d]){const v=difference(point,a),t=(v.x*direction.x+v.z*direction.z)/length;if(t>0&&t<1)cuts.push(t);}
    }
  }
  cuts.sort((x,y)=>x-y);
  for(let index=1;index<cuts.length;index++){
    if(cuts[index]-cuts[index-1]<=1e-10)continue;
    const t=(cuts[index]+cuts[index-1])/2;
    if(!insideBoundary({x:a.x+t*direction.x,z:a.z+t*direction.z},polygon))return false;
  }
  return true;
}
function furnitureFits(item,room){
  if(!item||!KINDS.has(item.kind)||!['x','z','y','width','depth','height','rotation'].every(key=>finite(item[key]))||
    item.y<0||item.height<=0||item.width<=0||item.depth<=0||item.y+item.height>room.height)return false;
  const angle=item.rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>({x:item.x+x*item.width/2*cos-z*item.depth/2*sin,z:item.z+x*item.width/2*sin+z*item.depth/2*cos}));
  return corners.every((corner,index)=>insideBoundary(corner,room.points)&&edgeInside(corner,corners[(index+1)%4],room.points));
}
// Meter-space oriented footprints. Contact is allowed; positive intersection
// at the same height is not. This does not claim clearance or photo accuracy.
function furnitureCorners(item) {
  const angle = item.rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z]) => ({
    x: item.x + x * item.width / 2 * cos - z * item.depth / 2 * sin,
    z: item.z + x * item.width / 2 * sin + z * item.depth / 2 * cos,
  }));
}
function furnitureOverlap(a,b) {
  if (Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y) <= 1e-8) return false;
  const polygons = [furnitureCorners(a),furnitureCorners(b)];
  for (const points of polygons) for (let i=0;i<2;i++) {
    const edge=difference(points[i+1],points[i]), normal={x:-edge.z,z:edge.x};
    const spans=polygons.map(polygon=>polygon.map(point=>point.x*normal.x+point.z*normal.z));
    if (Math.min(Math.max(...spans[0]),Math.max(...spans[1])) - Math.max(Math.min(...spans[0]),Math.min(...spans[1])) <= 1e-8) return false;
  }
  return true;
}
function preservedFurniture(room) {
  // Only the measured-schema layer has an exact footprint. Custom model items
  // have no stored dimensions; do not pretend their render-time fit is known.
  return (room.decor?.reconstruction?.items || []).flatMap((item,index)=>{
    const override=room.decor?.items?.find(entry=>entry.id==='observed_'+index);
    if(override?.hidden)return [];
    const scale=override?.scale || 1;
    return [{...item,x:override?.x ?? item.x,z:override?.z ?? item.z,rotation:override?.rotation ?? item.rotation,
      width:item.width*scale,depth:item.depth*scale,height:item.height*scale}];
  });
}
function furnitureSelectionConflicts(room,items,{preserveExisting=false}={}) {
  const conflicts=[],preserved=preserveExisting?preservedFurniture(room):[];
  for(let i=0;i<items.length;i++) {
    if(preserved.some(other=>furnitureOverlap(items[i],other)))conflicts.push({index:i,reason:'overlap-preserved'});
    for(let j=0;j<i;j++)if(furnitureOverlap(items[i],items[j]))conflicts.push({index:i,otherIndex:j,reason:'overlap-suggestion'});
  }
  return conflicts;
}
function candidates(layout, room, catalog) {
  const placed = new Set(layout.devices.filter(p => p.roomId === room.id).map(p => p.entityId));
  const counts = new Map();
  for (const device of catalog.devices) counts.set(device.entity_id, (counts.get(device.entity_id) || 0) + 1);
  return catalog.devices.filter(d => counts.get(d.entity_id) === 1 &&
    /^(light|cover|climate|fan|switch|media_player|vacuum)\./.test(d.entity_id) && Layout.displayRole(d) === 'primary' &&
    (placed.has(d.entity_id) || (room.spaceId && d.space?.provenance !== 'name-inference' && d.space?.sourceArea?.available !== false &&
      [d.space?.id, d.space?.registryId, ...(d.space?.sourceAreaIds || [])].includes(room.spaceId))) &&
    !layout.devices.some(p => p.entityId === d.entity_id && p.roomId !== room.id));
}
function buildRoomGeneration(layout, roomId, raw, devices, {requirePlacementReview=false} = {}) {
  const next = structuredClone(layout), room = next.rooms.find(r => r.id === roomId);
  if (!room || !Array.isArray(raw?.items) || raw.items.length > 40 ||
    (raw.devices !== undefined && (!Array.isArray(raw.devices) || raw.devices.length > 600)))
    throw Error('模型未返回有效空间物品，请换角度补充照片后重试');
  const xs = room.points.map(p => p.x), zs = room.points.map(p => p.z);
  const minX = Math.min(...xs), minZ = Math.min(...zs), width = Math.max(...xs) - minX, depth = Math.max(...zs) - minZ;
  const manualItems = room.decor?.items || [];
  const existing = next.devices.filter(device => device.roomId === room.id);
  const review = { version: 1, suggested: { furniture: 0, devicePositionsAdded: 0, devicePositionsUpdated: 0 },
    preserved: { manualFurniture: manualItems.length, manualDevicePositions: existing.filter(device => device.inferredPosition !== true || device.featured === false).length, deviceStyles: existing.filter(device => device.appearance).length, roomStyle: room.decor ? 1 : 0 },
    hidden: { devices: 0 }, needsReview: { devices: 0, furniture: 0 }, rejected: { devices: 0, furniture: 0 } };
  function position(value) {
    if (!value || !finite(value.u) || !finite(value.v) || value.u < 0 || value.u > 1 || value.v < 0 || value.v > 1) return null;
    const point = { x: minX + value.u * width, z: minZ + value.v * depth };
    return Layout.inside(point, room.points) ? point : null;
  }
  function optional(value, min, max, fallback) {
    if (value === undefined) return fallback;
    return finite(value) && value >= min && value <= max ? value : null;
  }
  const items = [], furnitureReview = [], furnitureDiagnostics = [];
  const appendPreserved = manualItems.length > 0 || room.decor?.kind === 'none';
  for (const [index, value] of raw.items.entries()) {
    // Retain a bounded explanation for every returned object, never the raw
    // model object. Missing geometry is evidence to review, not a missing item.
    const name=typeof value?.name==='string'?value.name.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,60):'';
    const diagnostic={id:'furniture-'+(index+1),kind:KINDS.has(value?.kind)?value.kind:'unknown',
      label:name||'未命名物品 '+(index+1),status:'rejected',reason:'invalid-type'};
    furnitureDiagnostics.push(diagnostic);
    const stop=(status,reason)=>{diagnostic.status=status;diagnostic.reason=reason;review[status==='rejected'?'rejected':'needsReview'].furniture++;};
    if (!value || !KINDS.has(value.kind)) { stop('rejected','invalid-type');continue; }
    if (!name) { stop('rejected','invalid-name');continue; }
    if(!finite(value.u)||!finite(value.v)||value.u<0||value.u>1||value.v<0||value.v>1){stop('unlocated','invalid-position');continue;}
    const point = position(value);
    if (!point) { stop('unlocated','outside-room');continue; }
    const size = { y: optional(value.y, 0, room.height, 0), width: optional(value.width, .05, 12, 1),
      depth: optional(value.depth, .03, 12, .5), height: optional(value.height, .02, 6, .6), rotation: optional(value.rotation, -180, 180, 0) };
    if (size.y===null||size.height===null||size.y+size.height>room.height) { stop('unlocated','invalid-height');continue; }
    if (Object.values(size).includes(null)) { stop('rejected','invalid-size');continue; }
    const item={kind:value.kind,name,color:/^#[a-f0-9]{6}$/i.test(value.color)?value.color:'#b7b2a6',...point,...size};
    if(!furnitureFits(item,room)){stop('unlocated','outside-room');continue;}
    if(appendPreserved&&(room.decor?.reconstruction?.items.length||0)>=50){stop('unlocated','capacity-limit');continue;}
    diagnostic.status='candidate';diagnostic.reason=requirePlacementReview?'placement-unconfirmed':'valid-candidate';
    furnitureReview.push({id:diagnostic.id,label:item.name,kind:item.kind,mode:appendPreserved?'append-preserved':'replace-generated',
      defaultSelected:!appendPreserved&&!requirePlacementReview,...(requirePlacementReview?{placementStatus:'unconfirmed'}:{}),item});
    // Preserve observed_<index> overrides by appending only after explicit
    // selection; the default proposal never renumbers the manual layer.
    if(appendPreserved){review.needsReview.furniture++;continue;}
  }
  const collisionIssues=furnitureSelectionConflicts(room,furnitureReview.map(row=>row.item),{preserveExisting:appendPreserved});
  for(const issue of collisionIssues){
    const row=furnitureReview[issue.index];
    row.defaultSelected=false;
    if(issue.reason==='overlap-preserved')row.blockedReason=issue.reason;
    else {
      const other=furnitureReview[issue.otherIndex];other.defaultSelected=false;
      row.conflictsWith=[...new Set([...(row.conflictsWith||[]),other.id])];
      other.conflictsWith=[...new Set([...(other.conflictsWith||[]),row.id])];
    }
  }
  const unmeasuredManual=manualItems.some(item=>Layout.furnitureModel(item)&&!item.hidden);
  for(const row of furnitureReview){
    if(unmeasuredManual)row.needsReviewReason='manual-footprint-unverified';
    const diagnostic=furnitureDiagnostics.find(value=>value.id===row.id);
    if(row.blockedReason)diagnostic.reason=row.blockedReason;
    else if(row.conflictsWith?.length)diagnostic.reason='overlap-suggestion';
    else if(row.needsReviewReason)diagnostic.reason=row.needsReviewReason;
    if(row.defaultSelected)items.push(row.item);
    else if(!appendPreserved)review.needsReview.furniture++;
  }
  if (items.length) {
    room.decor = { ...(room.decor || { kind: 'auto', floor: ['oak', 'walnut', 'stone', 'tile'].includes(raw.floor) ? raw.floor : 'stone',
      wallColor: /^#[a-f0-9]{6}$/i.test(raw.wallColor) ? raw.wallColor : '#e5e1d6' }), reconstruction: { items } };
    review.suggested.furniture = items.length;
  }
  const allowed = new Map(candidates(layout, room, { devices }).map(device => [device.entity_id, device]));
  const proposed = new Map();
  for (const value of raw.devices || []) {
    if (!value || typeof value.entityId !== 'string' || !allowed.has(value.entityId)) { review.rejected.devices++; continue; }
    const values = proposed.get(value.entityId) || [];values.push(value);proposed.set(value.entityId, values);
  }
  const hidden = new Set(next.hiddenDevices || []), deviceReview = [];
  function describe(entityId, status, reason) {
    const device = allowed.get(entityId), old = existing.find(item => item.entityId === entityId);
    const label = [old?.name, device?.attributes?.friendly_name, device?.name].find(value => typeof value === 'string' && value.trim()) || entityId;
    deviceReview.push({ entityId, label: label.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120), status, reason });
  }
  for (const entityId of allowed.keys()) {
    const old = next.devices.find(p => p.entityId === entityId), values = proposed.get(entityId) || [];
    if (hidden.has(entityId)) { review.hidden.devices++; describe(entityId, 'hidden', 'hidden-preserved'); continue; }
    if (old && (old.inferredPosition !== true || old.featured === false)) { describe(entityId, 'manual', 'manual-preserved'); continue; }
    if (values.length !== 1) { review.needsReview.devices++; describe(entityId, 'unresolved', values.length ? 'duplicate' : 'missing'); continue; }
    const suggestion = values[0], point = position(suggestion);
    const y = optional(suggestion.y, 0, room.height, old?.y ?? .8), rotation = optional(suggestion.rotation, -180, 180, old?.rotation ?? 0);
    if (!point || y === null || rotation === null) { review.needsReview.devices++; describe(entityId, 'unresolved', 'invalid'); continue; }
    // A suggestion is still inferred. It confers no identity or action authority.
    const placement = { ...(old || {}), entityId, roomId: room.id, ...point, y, rotation, inferredPosition: true };
    if (old) { Object.assign(old, placement); review.suggested.devicePositionsUpdated++; }
    else { next.devices.push(placement); review.suggested.devicePositionsAdded++; }
    describe(entityId, old ? 'updated' : 'added', 'suggested');
  }
  const count = review.suggested.devicePositionsAdded + review.suggested.devicePositionsUpdated;
  const summary = `新增家具建议${items.length}件，设备位置建议${count}个；保留人工家具${review.preserved.manualFurniture}件、人工设备位置${review.preserved.manualDevicePositions}个、隐藏设备${review.hidden.devices}个。待核对家具${review.needsReview.furniture}件、设备${review.needsReview.devices}个；拒绝家具${review.rejected.furniture}件、设备${review.rejected.devices}条。建议位置尚未经人工确认。`;
  return { furnitureDiagnosticsVersion: 1, furnitureDiagnostics, spatialReviewVersion: 1, layout: Layout.validate(next), summary, items: items.length, devices: count, unmatched: review.rejected.devices, review, deviceReview, furnitureReview };
}
module.exports = { candidates, buildRoomGeneration, furnitureFits, furnitureOverlap, preservedFurniture, furnitureSelectionConflicts };
