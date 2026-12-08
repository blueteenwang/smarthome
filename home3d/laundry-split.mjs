import '../home-appearance-model.js';
const A=globalThis.HomeObjectAppearance;
const entityPattern=/^[a-z0-9_]+\.[a-z0-9_]+$/;
function number(value,label){if(typeof value!=='number'||!Number.isFinite(value))throw Error(label+'无效');return value;}

// A pure editor transaction. sourceFrame is a renderer snapshot in room-local
// metres, with y measured from the furniture floor. No HA identity is inferred.
export function splitLaundryFurniture(layout,roomId,itemId,{washerEntityId,dryerEntityId,sourceFrame,sourceModel,deviceFloorOffset=.12}={}) {
  if(!layout||!Array.isArray(layout.rooms)||!Array.isArray(layout.devices))throw Error('布局无效');
  if(typeof itemId!=='string'||!/^[a-z0-9_]{1,60}$/.test(itemId))throw Error('家具标识无效');
  const next=structuredClone(layout),room=next.rooms.find(room=>room.id===roomId);
  if(!room)throw Error('空间不存在');
  const items=room.decor?.items||[],matches=items.filter(item=>item.id===itemId);
  if(matches.length>1)throw Error('家具标识不能重复');
  const original=matches[0];
  if(original?.hidden)throw Error('此组合已隐藏或已拆分');
  if(!original&&!sourceFrame)throw Error('请选择现有洗烘组合');
  const model=sourceModel||A.furnitureModel(original||{});
  if(!['stacked_washer','stacked_washer_overhead'].includes(model))throw Error('仅洗烘叠放组合可以拆分');
  // If the source has a declared model, a snapshot cannot change its identity.
  if(original&&(original.model||original.appearance)&&A.furnitureModel(original)!==model)throw Error('洗烘组合样式不一致');
  const frame=sourceFrame||original;
  const x=number(frame.x,'横向位置'),z=number(frame.z,'纵向位置'),y=number(frame.y??0,'高度');
  const rotation=number(frame.rotation??0,'方向'),scale=number(frame.scale??1,'比例');
  const axisScale={x:frame.axisScale?.x??1,y:frame.axisScale?.y??1,z:frame.axisScale?.z??1};
  if(scale<=0||Object.values(axisScale).some(value=>typeof value!=='number'||!Number.isFinite(value)||value<=0))throw Error('洗烘组合比例无效');
  number(deviceFloorOffset,'设备地面偏移');
  const bound=washerEntityId!==undefined||dryerEntityId!==undefined;
  if(bound&&(![washerEntityId,dryerEntityId].every(id=>typeof id==='string'&&id.length<=180&&entityPattern.test(id))||washerEntityId===dryerEntityId))throw Error('请选择两个不同的真实设备');
  if(new Set(next.devices.map(item=>item.entityId)).size!==next.devices.length)throw Error('设备不能重复放置');
  const base=itemId.slice(0,48),keys={washer:base+'_washer',dryer:base+'_dryer',cabinet:base+'_cabinet'};
  const needed=[...(bound?[]:['washer','dryer']),...(model==='stacked_washer_overhead'?['cabinet']:[])];
  if(needed.some(kind=>items.some(item=>item.id===keys[kind])))throw Error('拆分后的家具标识已存在');
  const color=original?.color??frame.color;
  if(color!==undefined&&!/^#[a-f0-9]{6}$/i.test(color))throw Error('家具颜色无效');
  const position={x,z,rotation,scale,axisScale};
  const makeFurniture=(kind,type,style,height)=>({id:keys[kind],appearance:{type,style,material:'default'},name:{washer:'洗衣机',dryer:'烘干机',cabinet:'洗烘上柜'}[kind],...position,y:height,...(color&&kind!=='cabinet'?{color}:{}),hidden:false});
  const additions=[];
  if(bound){
    const deviceAxis={x:axisScale.x*scale,y:axisScale.y*scale,z:axisScale.z*scale};
    for(const [kind,entityId,height] of [['washer',washerEntityId,y],['dryer',dryerEntityId,y+.92*scale*axisScale.y]]){
      const index=next.devices.findIndex(item=>item.entityId===entityId),previous=index>=0?next.devices[index]:{};
      const placement={...previous,entityId,roomId,x,z,y:height+deviceFloorOffset,rotation:-rotation,appearance:A.normalizeDevice({type:kind,axisScale:deviceAxis,...(color?{color}:{})})};
      delete placement.inferredPosition;delete placement.hidden;
      if(index>=0)next.devices[index]=placement;else next.devices.push(placement);
      if(Array.isArray(next.hiddenDevices))next.hiddenDevices=next.hiddenDevices.filter(id=>id!==entityId);
    }
  }else {
    additions.push(makeFurniture('washer','washer','standard',y),makeFurniture('dryer','dryer','standard',y+.92*scale*axisScale.y));
  }
  if(model==='stacked_washer_overhead')additions.push(makeFurniture('cabinet','sideboard','laundry_tower',y));
  if(items.length+(original?0:1)+additions.length>40)throw Error('每个空间最多 40 件家具');
  room.decor={...room.decor,items:[...items.filter(item=>item.id!==itemId),{...(original||{}),id:itemId,hidden:true},...additions]};
  return next;
}
