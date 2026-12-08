// Explicit local reads only; importing this module performs no filesystem IO.
const {photoLinkAllowed} = require('./photo-link-scope');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {readRecord, unverified, problem} = require('./services/room-experience-evidence');
const {viewState} = require('./room-view-model');
const {photoOverlays, markerRevision, photoAnchorCurrent, photoAnchorSuppressed} = require('./services/room-overlay-helper');
const coordinate = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
const keyOf = row => JSON.stringify([row.photoId, row.entityId]);
const signature = row => JSON.stringify([row.x, row.y, row.objectId || null]);
function unique(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return new Set([...counts].filter(([,count]) => count === 1).map(([value]) => value));
}
function scope({layout, context, images}) {
  const hidden = new Set(layout.hiddenDevices || []);
  const devices = unique(context.devices.filter(device => photoLinkAllowed(context,device.entity_id)).map(device => device.entity_id));
  for (const id of hidden) devices.delete(id);
  const objects = unique(context.objects.map(object => object.id));
  const room = layout.rooms.find(room => room.id === context.room.id);
  if (!room) throw problem('空间关联上下文不可用', 503);
  for (const item of room.decor?.items || []) if (item.hidden === true) objects.delete(room.id + '::' + item.id);
  return {devices, objects, photos: unique(images.map(image => image.id))};
}
function localRow(anchor, photoId, allowed) {
  if (!allowed.photos.has(photoId) || !allowed.devices.has(anchor.entityId) || !coordinate(anchor.x) || !coordinate(anchor.y) ||
    anchor.objectId && !allowed.objects.has(anchor.objectId)) return null;
  return {photoId, entityId: anchor.entityId, x: anchor.x, y: anchor.y, ...(anchor.objectId ? {objectId: anchor.objectId} : {})};
}
function addGroup(groups, row) {
  const key = keyOf(row), group = groups.get(key) || [];
  group.push(row); groups.set(key, group);
}
function contradictory(groups) {
  return new Set([...groups].filter(([,rows]) => new Set(rows.map(signature)).size > 1).map(([key]) => key));
}
function confirmedPhotoLinks({layout, context, images, record}) {
  try {
    const revision = markerRevision(record), allowed = scope({layout, context, images});
    if (record.roomId !== context.room.id || typeof context.fingerprint !== 'string' || !context.fingerprint) throw Error();
    for (const field of ['bindings', 'confirmations']) if (record[field] !== undefined && (!record[field] || typeof record[field] !== 'object' || Array.isArray(record[field]))) throw Error();
    for (const field of ['manualAnchors', 'removedAnchors']) if (record[field] !== undefined && !Array.isArray(record[field])) throw Error();
    const suppressed = row => photoAnchorSuppressed(record,context,row.photoId,row.entityId);
    const manual = new Map(), invalidManual = new Set();
    for (const anchor of record.manualAnchors || []) {
      if (!anchor || !photoAnchorCurrent(anchor,context) || suppressed(anchor) || !allowed.photos.has(anchor.photoId) || !allowed.devices.has(anchor.entityId)) continue;
      const row = localRow(anchor, anchor.photoId, allowed);
      if (!row) invalidManual.add(keyOf(anchor)); else addGroup(manual, row);
    }
    const base = viewState(unverified(record, context), images, context), inferred = new Map();
    for (const view of base.views) {
      if (view.quality?.usable !== true) continue;
      for (const anchor of view.anchors) {
        if (anchor.origin !== 'user' || anchor.verified !== true || suppressed({...anchor,photoId:view.photoId})) continue;
        // A loaded confirmation must meet the same strict coordinate contract
        // as a new marker; coercible legacy values cannot authorize reuse.
        const confirmation = record.confirmations?.[view.photoId]?.[anchor.entityId];
        const binding = record.bindings?.[anchor.objectId];
        const confirmed = confirmation?.context === context.fingerprint && coordinate(confirmation.x) && coordinate(confirmation.y) &&
          coordinate(anchor.x) && coordinate(anchor.y) && Math.hypot(confirmation.x-anchor.x, confirmation.y-anchor.y) < .025;
        const bound = binding?.context === context.fingerprint && binding.entityId === anchor.entityId;
        if (!confirmed && !bound) continue;
        const row = localRow(anchor, view.photoId, allowed); if (row) addGroup(inferred, row);
      }
    }
    const blocked = contradictory(manual);
    for (const key of invalidManual) blocked.add(key);
    for (const key of contradictory(inferred)) if (!manual.has(key)) blocked.add(key);
    const effective = photoOverlays(base, record, images, context), groups = new Map();
    for (const view of effective.views) for (const anchor of view.anchors) {
      if (anchor.origin !== 'user' || anchor.verified !== true || suppressed({...anchor,photoId:view.photoId})) continue;
      const row = localRow(anchor, view.photoId, allowed); if (!row || blocked.has(keyOf(row))) continue;
      const source = anchor.manual === true ? manual : inferred;
      if (!source.get(keyOf(row))?.some(candidate => signature(candidate) === signature(row))) continue;
      addGroup(groups, row);
    }
    const conflicts = contradictory(groups);
    const links = [...groups].filter(([key]) => !conflicts.has(key)).map(([,rows]) => rows[0]).sort((a,b) => keyOf(a).localeCompare(keyOf(b), 'en'));
    const digest = createHash('sha256').update(JSON.stringify({version:1,markerRevision:revision,links})).digest('hex');
    return {links, digest, count:links.length};
  } catch (error) {
    if (error.status === 503) throw error;
    throw problem('已确认照片关联暂时无法读取，请检查本机存储', 503);
  }
}
function readConfirmedPhotoLinks({dataDir, roomId, layout, context, images}) {
  if (typeof dataDir !== 'string' || !dataDir || typeof roomId !== 'string' || roomId !== context?.room?.id) throw problem('空间关联读取上下文不可用',503);
  const file = path.join(dataDir, 'home3d-data', 'room-view-' + createHash('sha256').update(roomId).digest('hex').slice(0,20) + '.json');
  const record = readRecord(fs, file, roomId);
  return confirmedPhotoLinks({layout, context, images, record});
}
function projectConfirmedPhotoLinks({links, context, images}) {
  const devices = unique(context.devices.filter(device => photoLinkAllowed(context,device.entity_id)).map(device => device.entity_id)), objects = unique(context.objects.map(object => object.id)), photos = unique(images.map(image => image.id));
  const deviceIds = new Map(context.devices.map((device,index) => [device.entity_id,'device-'+(index+1)]));
  const objectIds = new Map(context.objects.map((object,index) => [object.id,'object-'+(index+1)]));
  const photoIds = new Map(images.map((image,index) => [image.id,'photo-'+(index+1)]));
  const groups = new Map();
  for (const link of links) {
    const row = localRow(link, link.photoId, {devices,objects,photos});
    if (row) addGroup(groups,row);
  }
  const blocked = contradictory(groups);
  return [...groups].filter(([key]) => !blocked.has(key)).map(([,rows]) => {
    const row=rows[0];return {photoId:photoIds.get(row.photoId), entityId:deviceIds.get(row.entityId), ...(row.objectId ? {objectId:objectIds.get(row.objectId)} : {}),
      photo2d:{x:row.x,y:row.y}, source:'user-confirmed'};
  });
}
module.exports = {confirmedPhotoLinks, readConfirmedPhotoLinks, projectConfirmedPhotoLinks};
