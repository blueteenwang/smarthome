import {laundryGroups,laundryPowerMember,ambiguousLaundryBucket} from './laundry-groups.mjs';

const id=d=>typeof d?.entity_id==='string'?d.entity_id:'';
const domain=d=>id(d).split('.')[0];
const compare=(a,b)=>id(a).localeCompare(id(b),'en');
const controls=['climate','cover','media_player','vacuum','camera','fan','light','switch'];
const states=new Set(['sensor','binary_sensor']);
const category=d=>d?.entityCategory||d?.entity_category||d?.attributes?.entity_category;
const ancillary=d=>states.has(domain(d))||category(d)==='diagnostic'||category(d)==='config';
const displayName=d=>d?.displayName||d?.display_name||d?.name||d?.attributes?.friendly_name||id(d);

/** Presentation only: exact HA registry identity, never inferred from a name or state. */
export function deviceGroups(devices,{placedIds=[]}={}) {
  const rows=devices||[],placed=new Set(placedIds);
  const groups=laundryGroups(rows,{placedIds}).map(g=>({...g,kind:'laundry'}));
  const laundry=new Set(groups.flatMap(g=>g.members));
  const buckets=new Map();
  for(const d of rows) {
    if(laundry.has(d)||typeof d?.deviceId!=='string'||!d.deviceId.trim())continue;
    if(!buckets.has(d.deviceId))buckets.set(d.deviceId,[]);
    buckets.get(d.deviceId).push(d);
  }
  for(const members of buckets.values()) {
    if(ambiguousLaundryBucket(members))continue;
    const endpoints=members.filter(d=>controls.includes(domain(d))&&!ancillary(d));
    const counts=new Map();
    for(const d of endpoints)counts.set(domain(d),(counts.get(domain(d))||0)+1);
    // Multiple channels do not identify which endpoint owns a diagnostic. Keep all visible.
    if([...counts.values()].some(n=>n>1))continue;
    const principal=endpoints.filter(d=>!['light','fan'].includes(domain(d)));
    if(principal.length>1)continue;
    // A switch without explicit ancillary metadata is an independent control, never guessed power.
    if(endpoints.some(d=>domain(d)==='switch')&&endpoints.length>1)continue;
    const supported=members.filter(d=>ancillary(d)||endpoints.includes(d));
    if(supported.length<2)continue;
    const candidates=principal.length?principal:endpoints.length?endpoints:supported;
    const ordered=[...candidates].sort((a,b)=>Number(placed.has(id(b)))-Number(placed.has(id(a)))||controls.indexOf(domain(a))-controls.indexOf(domain(b))||compare(a,b));
    const primary=ordered[0];
    groups.push({primary,members:[...supported].sort((a,b)=>a===primary?-1:b===primary?1:compare(a,b)),name:displayName(primary),kind:'registry',controlPrimary:endpoints.includes(primary)?primary:undefined});
  }
  return groups.sort((a,b)=>compare(a.primary,b.primary));
}

export function deviceChoices(devices,{placedIds=[],showAux=false}={}) {
  if(showAux)return [...(devices||[])];
  const hidden=new Set(deviceGroups(devices,{placedIds}).flatMap(g=>g.members.filter(d=>d!==g.primary)));
  return (devices||[]).filter(d=>!hidden.has(d));
}
export function deviceNames(devices,options={}) {
  return new Map(deviceGroups(devices,options).flatMap(g=>g.members.map(d=>[id(d),g.name])));
}
export function groupForDevice(groupsOrDevices,device,options={}) {
  const rows=groupsOrDevices||[];
  const groups=rows.some(g=>Array.isArray(g?.members))?rows:deviceGroups(rows,options);
  const target=typeof device==='string'?device:id(device);
  return groups.find(g=>g.members.some(d=>d===device||id(d)===target));
}
/** Actual service targets only; diagnostic switches never become a power shortcut. */
export function groupCommonDevices(group) {
  if(!group)return [];
  if(group.kind==='laundry')return [laundryPowerMember(group)].filter(Boolean);
  return (group.members||[]).filter(d=>!ancillary(d)&&(d===group.primary||['light','fan'].includes(domain(d)))&&controls.includes(domain(d)));
}
