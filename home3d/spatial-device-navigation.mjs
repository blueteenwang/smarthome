import {deviceGroups} from './device-groups.mjs';

// Navigation only. Preserve the clicked entity; a sibling model is a camera target,
// never a replacement command target or a new control grant.
export function spatialDeviceNavigationTarget(catalog,layout,id) {
  const devices=catalog?.devices||[];
  if(!devices.some(device=>device.entity_id===id))return null;
  const hidden=new Set(layout?.hiddenDevices||[]);
  const visible=new Set((layout?.devices||[]).filter(placement=>!placement.hidden&&!hidden.has(placement.entityId)).map(placement=>placement.entityId));
  if(visible.has(id))return {id,focusId:id};
  const group=deviceGroups(devices).find(group=>group.members.some(device=>device.entity_id===id));
  const candidates=group?.members.filter(device=>visible.has(device.entity_id))||[];
  return {id,focusId:candidates.length===1?candidates[0].entity_id:null};
}
