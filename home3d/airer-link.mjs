// Read-only physical-device association. HA entity names and identifier text do
// not establish that a cover and a light belong to the same appliance.
export function resolveAirerLight(placement,catalog){
 const devices=Array.isArray(catalog?.devices)?catalog.devices:[];
 const explicit=placement?.airer?.lightEntityId;
 if(explicit==='none')return null;
 if(explicit!==undefined&&explicit!==null&&explicit!==''&&explicit!=='auto'){
  if(typeof explicit!=='string'||!/^light\.[a-zA-Z0-9_]+$/.test(explicit))return null;
  const matches=devices.filter(entity=>entity?.entity_id===explicit);
  return matches.length===1?matches[0]:null;
 }
 const sources=devices.filter(entity=>entity?.entity_id===placement?.entityId);
 if(sources.length!==1)return null;
 const deviceId=sources[0].deviceId;
 if(typeof deviceId!=='string'||!deviceId.trim())return null;
 const matches=devices.filter(entity=>typeof entity?.entity_id==='string'&&entity.entity_id.startsWith('light.')&&entity.deviceId===deviceId);
 return matches.length===1?matches[0]:null;
}
