import '../home-device-identity.js';

const text=value=>typeof value==='string'?value.trim():'';
const entityId=device=>text(device?.entity_id);
const compare=(a,b)=>entityId(a)<entityId(b)?-1:entityId(a)>entityId(b)?1:0;
function isLaundry(device) {
  if(globalThis.HomeDeviceIdentity?.identity(device)?.visualModel==='washer')return true;
  const attributes=device?.attributes||{};
  if(['washer','dryer','washing_machine'].includes(attributes.device_class))return true;
  const evidence=[device?.name,device?.display_name,device?.displayName,device?.model,attributes.friendly_name,attributes.entity_name,attributes.display_name,attributes.model].map(text).join(' ');
  return /洗衣机|干衣机|烘干机|\bwashing[\s_-]+machine\b|\bdryer\b/i.test(evidence);
}

// Conflicting appliance evidence is a reason to retain entries, never to invent subgroups.
function explicitApplianceKind(device) {
  const attributes=device?.attributes||{};
  const evidence=[device?.name,device?.display_name,device?.displayName,device?.model,attributes.friendly_name,attributes.entity_name,attributes.display_name,attributes.model].map(text).join(' ');
  const washer=['washer','washing_machine'].includes(attributes.device_class)||/洗衣机|\bwashing[\s_-]+machine\b/i.test(evidence);
  const dryer=attributes.device_class==='dryer'||/干衣机|烘干机|\bdryer\b/i.test(evidence);
  return washer&&!dryer?'washer':dryer&&!washer?'dryer':null;
}
export function ambiguousLaundryBucket(members) {
  const kinds=new Set((members||[]).map(explicitApplianceKind));
  return kinds.has('washer')&&kinds.has('dryer');
}

const powerEvidence=device=>/电源|开关机|(?:^|[\s._-])power(?:$|[\s._-])/i.test([device?.entity_id,device?.attributes?.entity_name,device?.attributes?.friendly_name].filter(Boolean).join(' '));
export function laundryPowerMember(group) {
  return group?.members.find(d=>entityId(d).startsWith('switch.')&&powerEvidence(d));
}
const rank=device=>entityId(device).startsWith('switch.')&&powerEvidence(device)?0:/^(sensor|binary_sensor)\./.test(entityId(device))?1:2;

/** Display grouping only; registry identity never changes entity control targets. */
export function laundryGroups(devices,{placedIds=[]}={}) {
  const placed=new Set(placedIds),buckets=new Map();
  for(const device of devices||[]) {
    const id=device?.deviceId;
    if(typeof id!=='string'||!id.trim())continue;
    if(!buckets.has(id))buckets.set(id,[]);
    buckets.get(id).push(device);
  }
  const groups=[];
  for(const members of buckets.values()) {
    if(!members.some(isLaundry)||ambiguousLaundryBucket(members))continue;
    members.sort((a,b)=>Number(placed.has(entityId(b)))-Number(placed.has(entityId(a)))||rank(a)-rank(b)||compare(a,b));
    const primary=members[0],named=members.find(isLaundry);
    const original=globalThis.HomeDeviceIdentity?.identity(named)?.name||text(named?.attributes?.friendly_name)||entityId(named);
    const name=original.match(/^.*?(?:洗衣机|干衣机|烘干机|washing[\s_-]+machine|\bdryer\b)/i)?.[0]||original;
    groups.push({primary,members,name});
  }
  return groups.sort((a,b)=>compare(a.primary,b.primary));
}

/** Keep original records and saved coordinates; default view has one entry per machine. */
export function laundryDeviceChoices(devices,{placedIds=[],showAux=false}={}) {
  if(showAux)return [...(devices||[])];
  const hidden=new Set();
  for(const {primary,members} of laundryGroups(devices,{placedIds}))
    for(const member of members)if(member!==primary)hidden.add(member);
  return (devices||[]).filter(device=>!hidden.has(device));
}

export function laundryNames(devices,options={}) {
  return new Map(laundryGroups(devices,options).flatMap(g=>g.members.map(d=>[d.entity_id,g.name])));
}
