// Registry identity owns membership. Names only rank recommendations in the chooser.
export const fridgeFurniture=item=>item?.appearance?.type==='fridge'||['fridge','four_door_fridge'].includes(item?.model);
export function fridgeFurnitureRecord(layout,selection){
 if(selection?.type!=='furniture'||typeof selection.id!=='string')return null;
 const [roomId,key]=selection.id.split('::'),room=layout?.rooms?.find(r=>r.id===roomId),item=room?.decor?.items?.find(i=>i.id===key);
 return item&&fridgeFurniture(item)?{room,item,id:selection.id}:null;
}
const supported=d=>/^(sensor|binary_sensor|switch|select|number)\./.test(d?.entity_id||'');
export function fridgeBindingGroup(layout,selection,catalog={}){
 const record=fridgeFurnitureRecord(layout,selection);if(!record?.item.haDeviceId||record.item.hidden)return null;
 const deviceId=record.item.haDeviceId,ready=catalog.sourceReady!==false&&catalog.stateObservation?.status!=='stale';
 const members=(catalog.devices||[]).filter(d=>d.deviceId===deviceId&&supported(d));
 return {kind:'fridge',deviceId,name:record.item.name||'冰箱',roomId:record.room.id,furnitureId:record.id,ready,members:ready?members:members.map(d=>({...d,available:false,stateObservation:{...d.stateObservation,status:'stale'}}))};
}
export function boundFridgeEntities(layout,catalog){
 const ids=new Set();for(const room of layout?.rooms||[])for(const item of room.decor?.items||[]){if(item.hidden||!fridgeFurniture(item)||!item.haDeviceId)continue;for(const d of catalog?.devices||[])if(d.deviceId===item.haDeviceId&&supported(d))ids.add(d.entity_id);}return ids;
}
export function fridgeBindingCatalog(catalog={}){
 const groups=new Map();for(const d of catalog.devices||[]){if(typeof d.deviceId!=='string'||!d.deviceId||!supported(d))continue;if(!groups.has(d.deviceId))groups.set(d.deviceId,[]);groups.get(d.deviceId).push(d);}
 return {...catalog,devices:[...groups].map(([deviceId,members])=>{const example=members.find(d=>/冰箱|refrigerator|fridge/i.test(d.attributes?.friendly_name||d.name||''))||members[0],name=example.attributes?.friendly_name||example.name||'HA 设备';return {entity_id:deviceId,deviceId,state:members.some(d=>d.available!==false&&!['unavailable','unknown'].includes(d.state))?'on':'unavailable',space:example.space,attributes:{friendly_name:name.replace(/\s+.+$/,'')},recommended:members.some(d=>/冰箱|refrigerator|fridge/i.test(d.attributes?.friendly_name||d.name||''))};})};
}
