const id=device=>typeof device?.entity_id==='string'?device.entity_id:'';
const domain=device=>id(device).split('.')[0];
const available=device=>device?.available!==false&&device?.stateObservation?.status!=='stale'&&!['unknown','unavailable'].includes(device?.state);
function sameSpace(device,room,layout){
 const space=device?.space,areas=[space?.id,space?.registryId,...(space?.sourceAreaIds||[])].filter(Boolean);
 if(room?.spaceId&&space?.provenance!=='name-inference'&&areas.length)return areas.includes(room.spaceId);
 return Boolean(room&&layout?.devices?.some(p=>p.entityId===id(device)&&p.roomId===room.id));
}
export function recommendedBindingType(device,kind,layout){
 if(!kind||kind==='any')return true;
 if(kind==='light')return domain(device)==='light'||domain(device)==='switch'&&layout?.devices?.some(p=>p.entityId===id(device)&&p.appearance?.type==='light');
 if(kind==='washer')return ['washer','washing_machine'].includes(device?.attributes?.device_class);
 if(kind==='dryer')return device?.attributes?.device_class==='dryer';
 return domain(device)===kind;
}
/** Filters only the chooser, never the binding. Current values stay visible under every filter. */
export function bindingCandidates({catalog={},layout,roomId,kind='any',scope='room',typeMode='recommended',query='',currentIds=[],eligible=()=>true,recommends}={}){
 const devices=Array.isArray(catalog.devices)?catalog.devices:[],room=layout?.rooms?.find(r=>r.id===roomId),currents=new Set(currentIds.filter(x=>typeof x==='string'&&x)),seen=new Set(),words=String(query).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),rows=[];
 for(const device of devices){const key=id(device);if(!key||seen.has(key))continue;seen.add(key);const current=currents.has(key),inRoom=sameSpace(device,room,layout),recommended=Boolean(recommends?recommends(device):recommendedBindingType(device,kind,layout)),ready=catalog.sourceReady!==false&&catalog.stateObservation?.status!=='stale'&&available(device)&&eligible(device),matchesScope=scope==='all'||(scope==='other'?!inRoom:inRoom),matchesType=typeMode==='compatible'||recommended,text=[key,device.attributes?.friendly_name,device.displayName,device.display_name,device.name,device.space?.name].filter(x=>typeof x==='string').join(' ').toLocaleLowerCase(),matchesSearch=words.every(word=>text.includes(word));
  if(current||ready&&matchesScope&&matchesType&&matchesSearch)rows.push({id:key,device,current,inRoom,recommended,unavailable:!ready,retained:current&&!(ready&&matchesScope&&matchesType&&matchesSearch)});
 }
 for(const key of currents)if(!seen.has(key))rows.push({id:key,current:true,unavailable:true,retained:true,inRoom:false,recommended:false});
 return rows.sort((a,b)=>Number(b.current)-Number(a.current)||Number(b.inRoom)-Number(a.inRoom)||Number(b.recommended)-Number(a.recommended)||a.id.localeCompare(b.id,'en'));
}
export const bindingCandidateLabel=row=>row.current&&!row.device?'当前关联设备暂不可用':(row.current?(row.unavailable?'当前关联（需检查）：':'当前关联：'):'')+(row.device?.attributes?.friendly_name||row.device?.displayName||row.device?.name||row.id)+(row.device?.space?.name?' · '+row.device.space.name:' · 未分配空间');
