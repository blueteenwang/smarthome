// Shared presentation model: associations only, never device commands or geometry.
import * as LayoutModule from '../home-layout-model.js';
import * as AppearanceModule from '../home-appearance-model.js';
import {recessedRowMetrics} from './recessed-light-row.mjs';
const G=()=>globalThis.HomeLayout||LayoutModule.default;
const A=()=>globalThis.HomeObjectAppearance||AppearanceModule.default;
const circuitPattern=/^(light|switch)\.[a-z0-9_]{1,173}$/;
function nativeCount(appearance={}){
 const model=A().deviceModel(appearance)||appearance.model;
 if(model==='recessed_light_row')return recessedRowMetrics(appearance).count;
 return ['twin_recessed_light','paired_pendant_light','paired_flat_pendant_light'].includes(model)?2:1;
}
/** All visible candidates, or only members already associated with circuitId. */
export function listCircuitMembers(layout,circuitId){
 const rows=[],rooms=new Map((layout.rooms||[]).map(room=>[room.id,room])),hidden=new Set(layout.hiddenDevices||[]);
 for(const placement of layout.devices||[]){
  const room=rooms.get(placement.roomId),id=placement.entityId,appearance=placement.appearance;
  if(!room||hidden.has(id)||!circuitPattern.test(id||''))continue;
  const explicit=appearance?.type==='light'||appearance?.model&&A().normalizeDevice(appearance)?.type==='light';
  if(!explicit&&(!id.startsWith('light.')||appearance&&appearance.type!=='auto'))continue;
  rows.push({key:'device::'+id,kind:'device',fixed:true,count:nativeCount(appearance),roomId:room.id,roomName:room.name||'未命名空间',name:placement.name||'灯具',circuitId:id,enabled:true});
 }
 for(const room of layout.rooms||[])for(const item of room.decor?.items||[]){
  if(item.hidden)continue;
  const common={fixed:false,count:1,roomId:room.id,roomName:room.name||'未命名空间',itemId:item.id,itemName:item.name||'家具'};
  if(G().supportsFurnitureLight(item))rows.push({...common,key:JSON.stringify([room.id,item.id,'builtin']),kind:'builtin',name:(item.name||'家具')+' · 内置灯',...(item.lightEntityId?{circuitId:item.lightEntityId}:{}),enabled:item.builtInLightsEnabled!==false});
  for(const light of item.decorativeLights||[])rows.push({...common,key:JSON.stringify([room.id,item.id,'custom',light.id]),kind:'custom',lightId:light.id,name:light.name||'装饰灯',...(light.lightEntityId?{circuitId:light.lightEntityId}:{}),enabled:true});
 }
 return circuitId===undefined?rows:rows.filter(row=>row.circuitId===circuitId);
}
/** Apply a full checkbox selection for one circuit against current visible keys. */
export function applyCircuitMembers(layout,{circuitId,selectedKeys,eligible=false}={}){
 if(!circuitPattern.test(circuitId||''))throw new Error('灯光回路标识无效');
 if(!Array.isArray(selectedKeys)||selectedKeys.some(key=>typeof key!=='string'))throw new Error('灯光成员选择无效');
 const rows=listCircuitMembers(layout),current=new Map(rows.map(row=>[row.key,row]));
 for(const key of selectedKeys){
  const row=current.get(key);if(!row)throw new Error('灯光成员已变化，请刷新后重试');
  if(row.fixed&&row.circuitId!==circuitId)throw new Error('固定灯具不能改绑到其他回路');
  if(!row.fixed&&row.circuitId!==circuitId&&(eligible!==true||row.enabled===false))throw new Error(row.enabled===false?'此内置灯布局已停用，不能新增关联':'此灯光回路暂不可用，不能新增关联');
 }
 const selected=new Set(selectedKeys),next=structuredClone(layout);
 for(const row of rows){
  if(row.fixed)continue;
  const checked=selected.has(row.key),previous=row.circuitId;
  if(checked&&(previous===circuitId||eligible!==true||row.enabled===false)||!checked&&previous!==circuitId)continue;
  const item=next.rooms.find(room=>room.id===row.roomId).decor.items.find(item=>item.id===row.itemId),target=row.kind==='builtin'?item:item.decorativeLights.find(light=>light.id===row.lightId);
  if(checked)target.lightEntityId=circuitId;else delete target.lightEntityId;
 }
 return G().validate(next);
}
