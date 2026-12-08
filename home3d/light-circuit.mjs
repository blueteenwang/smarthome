// Presentation-only circuit adapter. Native entity IDs and control capabilities
// remain unchanged; callers must explicitly opt a switch into a lamp visual.
import * as LayoutModule from '../home-layout-model.js';
const G=()=>globalThis.HomeLayout||LayoutModule.default;
const EMPTY=Object.freeze({});
export function lightBindingCandidate(device){
 return /^(light|switch)\.[a-z0-9_]+$/.test(device?.entity_id||'')&&G().displayRole(device)!=='auxiliary';
}
export function explicitSwitchLight(device,placement={}){
 return device?.entity_id?.startsWith('switch.')&&placement.appearance?.type==='light'&&lightBindingCandidate(device);
}
export function lightCircuitObservation(device,{allowMappedSwitch=false,sourceReady=true}={}){
 const actual=device?.entity_id?.startsWith('light.'),mapped=allowMappedSwitch===true&&device?.entity_id?.startsWith('switch.')&&lightBindingCandidate(device);
 const known=sourceReady!==false&&(actual||mapped)&&device.available!==false&&device.stateObservation?.status!=='stale'&&['on','off'].includes(device.state);
 return {known:Boolean(known),on:Boolean(known&&device.state==='on'),mappedSwitch:Boolean(mapped),attributes:actual?device.attributes||EMPTY:EMPTY};
}
export function lightBindingChoices(devices,currentId=''){
 const eligible=(devices||[]).filter(d=>lightBindingCandidate(d)&&d.available!==false&&d.stateObservation?.status!=='stale'&&!['unknown','unavailable'].includes(d.state));
 const rows=eligible.map(device=>({id:device.entity_id,device,current:device.entity_id===currentId}));
 if(currentId&&!rows.some(r=>r.id===currentId))rows.unshift({id:currentId,device:(devices||[]).find(d=>d.entity_id===currentId),current:true,unavailable:true});
 return rows;
}
export function furnitureLightBindings(item){
 const entries=[];
 if(item?.builtInLightsEnabled!==false&&G().supportsFurnitureLight(item)&&/^(light|switch)\.[a-z0-9_]+$/.test(item.lightEntityId||''))entries.push({id:'builtin',kind:'builtin',lightEntityId:item.lightEntityId});
 for(const light of item?.decorativeLights||[])if(/^(light|switch)\.[a-z0-9_]+$/.test(light.lightEntityId||''))entries.push({id:light.id,kind:'custom',lightEntityId:light.lightEntityId,light});
 return entries;
}
export function furnitureLightIds(item){return [...new Set(furnitureLightBindings(item).map(binding=>binding.lightEntityId))]}
export function linkedFurnitureLightContext(layout,id){
 const entries=[];for(const room of layout?.rooms||[])for(const item of room.decor?.items||[]){
  if(!item.hidden&&furnitureLightIds(item).includes(id))entries.push({roomId:room.id,roomName:room.name,itemId:item.id,name:item.name||'关联家具'});
 }
 return entries;
}
