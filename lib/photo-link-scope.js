// Private, deterministic evidence scopes. No IO, configuration reads, or model
// payloads are created here. Identical HA entity IDs do not prove physical identity.
const {createHash} = require('node:crypto');
const PREFIX = 'photo-link-v1:';
const TRUSTED = new Set(['user-binding','ha-registry','ha-area']);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 500 && value.trim() === value &&
  !['__proto__','constructor','prototype'].includes(value);
const entityId = value => identifier(value) && /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(value);
const hashString = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const createdAt = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
function photoLinkSource(config) {
  let url = null;
  const value = config?.homeAssistant?.url;
  try {
    if (typeof value === 'string' && value.trim()) {
      const parsed = new URL(value.trim());
      if (['http:','https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
        parsed.hash = '';url = parsed.href;
      }
    }
  } catch { /* An unknown source never becomes a stable identity. */ }
  let unknownInput;
  try { unknownInput=JSON.stringify(value??null); } catch { unknownInput='invalid-type:'+typeof value; }
  // Even an unusable source is a distinct local context. Never return its raw
  // input, and never make userinfo/invalid URLs eligible for a stable scope.
  return {version:1,known:url !== null,digest:digest(url===null?{version:1,unknownHaSource:unknownInput}:{version:1,haUrl:url})};
}
function photoLinkAllowed(context, id) {
  if (!context?.room || !entityId(id) || !Array.isArray(context.devices) || context.photoLinkDeniedIds?.includes(id)) return false;
  const matches = context.devices.filter(device => device?.entity_id === id);
  if (matches.length !== 1) return false;
  const space = matches[0].space;
  if (space === undefined || space === null) return true; // Explicit legacy placement, not stable evidence.
  if (typeof space !== 'object' || Array.isArray(space)) return false;
  if (space.provenance !== undefined && !TRUSTED.has(space.provenance)) return false;
  if (space.sourceAreaIds !== undefined && (!Array.isArray(space.sourceAreaIds) || space.sourceAreaIds.length > 1000 || space.sourceAreaIds.some(value => !identifier(value)))) return false;
  const references = [...(space.sourceAreaIds || [])];
  const primary = space.registryId === undefined ? space.id : space.registryId;
  if (primary !== undefined) { if (!identifier(primary)) return false; references.push(primary); }
  if (space.sourceArea !== undefined) {
    if (!space.sourceArea || space.sourceArea.available === false || (space.sourceArea.available !== undefined && typeof space.sourceArea.available !== 'boolean') || !identifier(space.sourceArea.id)) return false;
    references.push(space.sourceArea.id);
  }
  for (const key of ['id','device_id','unique_id','platform','config_entry_id']) {
    const value=matches[0][key];if(value!==undefined&&value!==null&&!identifier(value))return false;
  }
  return !identifier(context.room.spaceId) || references.length === 0 || references.includes(context.room.spaceId);
}
function ownership(device, room) {
  const space = device.space;
  if (!space || typeof space !== 'object' || !TRUSTED.has(space.provenance)) return null;
  const primary = space.registryId === undefined ? space.id : space.registryId;
  if (!identifier(primary)) return null;
  if (space.sourceAreaIds !== undefined && (!Array.isArray(space.sourceAreaIds) || space.sourceAreaIds.length > 1000 || space.sourceAreaIds.some(id => !identifier(id)))) return null;
  const areas = [...new Set(space.sourceAreaIds || [])].sort();
  let sourceArea = null;
  if (space.sourceArea !== undefined) {
    if (!space.sourceArea || space.sourceArea.available !== true || !identifier(space.sourceArea.id)) return null;
    sourceArea = space.sourceArea.id;
    if (!areas.includes(sourceArea)) areas.push(sourceArea);
    areas.sort();
  }
  if (room.spaceId !== primary && !areas.includes(room.spaceId)) return null;
  // Consume only optional registry metadata already present in the local
  // descriptor. Do not fetch registries or infer it from names or addresses.
  const identity = {};
  for (const key of ['id','device_id','unique_id','platform','config_entry_id']) {
    const value = device[key];
    if (value === undefined || value === null) continue;
    if (!identifier(value)) return null;
    identity[key] = value;
  }
  return digest({version:1,provenance:space.provenance,registryId:primary,sourceAreaIds:areas,sourceArea,identity});
}
function uniqueRows(values,key) {
  const counts = new Map();
  for (const value of values) counts.set(value?.[key],(counts.get(value?.[key]) || 0)+1);
  return values.filter(value => value && counts.get(value[key]) === 1);
}
function createPhotoLinkScopes({room, devices, images, config} = {}) {
  const source = photoLinkSource(config);
  if (!source.known || !room || !identifier(room.id) || !identifier(room.spaceId) || !Array.isArray(devices) || !Array.isArray(images)) return null;
  const photos = uniqueRows(images,'id').filter(image => identifier(image.id) && createdAt(image.createdAt)).map(image => Object.freeze({id:image.id,createdAt:image.createdAt}));
  const entities = [];
  for (const device of uniqueRows(devices,'entity_id')) {
    if (!entityId(device.entity_id) || !photoLinkAllowed({room,devices},device.entity_id)) continue;
    const owner = ownership(device,room);if (!owner) continue;
    entities.push(Object.freeze({entityId:device.entity_id,ownershipHash:owner}));
  }
  return Object.freeze({version:1,room:Object.freeze({id:room.id,spaceId:room.spaceId}),sourceHash:source.digest,
    photos:Object.freeze(photos),devices:Object.freeze(entities)});
}
function photoLinkScope(context, photoId, deviceId) {
  const value = context?.photoLinkScopes;
  if (!photoLinkAllowed(context,deviceId)) return null;
  if (!value || value.version !== 1 || !identifier(value.room?.id) || !identifier(value.room?.spaceId) || !hashString(value.sourceHash) ||
    context.room?.id !== value.room.id || context.room?.spaceId !== value.room.spaceId || !Array.isArray(value.photos) || !Array.isArray(value.devices) || !identifier(photoId) || !entityId(deviceId)) return null;
  const photos = value.photos.filter(photo => photo?.id === photoId), devices = value.devices.filter(device => device?.entityId === deviceId);
  if (photos.length !== 1 || devices.length !== 1 || !createdAt(photos[0].createdAt) || !hashString(devices[0].ownershipHash)) return null;
  return PREFIX + digest({version:1,room:value.room,sourceHash:value.sourceHash,photo:photos[0],device:devices[0]});
}
module.exports = {createPhotoLinkScopes, photoLinkScope, photoLinkSource, photoLinkAllowed};
