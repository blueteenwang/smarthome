import {layoutUuid} from './layout-id.mjs';
// Layout-only editor assistance. Geometry comes from the live renderer; no device requests.
import {snapFurniture,findDuplicatePlacement} from './furniture-assist.mjs';
const G=globalThis.HomeLayout;
export function captureFurnitureDrag({layout,scene,id}) {
  const item=scene?.furnitureData?.(id),geometry=scene?.furnitureGeometry?.(id);
  const room=layout.rooms.find(room=>room.id===item?.roomId);
  if(!item||item.hidden||!room||!geometry)return null;
  return {id,item,room,shape:geometry.shape,others:geometry.others,doors:geometry.doors};
}
export function furnitureMove({context,point,enabled=true}) {
  if(!context)return null;
  return snapFurniture({room:context.room,shape:context.shape,others:context.others,doors:context.doors,point,enabled});
}
export function furnitureGuides(context,result) {
  if(!context||!result)return [];
  let guides=result.guides||[];
  const shape=result.conflict?.shape;
  if(shape&&[shape.x,shape.z,shape.width,shape.depth,shape.rotation].every(Number.isFinite)){
    const a=-shape.rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>({x:shape.x+x*shape.width/2*c-z*shape.depth/2*s,z:shape.z+x*shape.width/2*s+z*shape.depth/2*c}));
    guides=corners.map((from,i)=>({from,to:corners[(i+1)%4],kind:'conflict'}));
  }
  return guides.map(guide=>({...guide,from:G.localToWorld(context.room,guide.from),to:G.localToWorld(context.room,guide.to)}));
}
export function duplicateFurnitureLayout({layout,scene,id,makeId=()=>layoutUuid(globalThis.crypto).replaceAll('-','')}) {
  const context=captureFurnitureDrag({layout,scene,id});
  if(!context?.item.model)throw Error('请先选择家具样式，再复制这个对象。');
  const target=findDuplicatePlacement({room:context.room,shape:context.shape,others:[...context.others,{...context.shape,id}],doors:context.doors});
  if(!target)throw Error('没有足够的空位放置副本，请先腾出空间。');
  if(!scene.furnitureFits(id,target.position))throw Error('副本会与家具或空间边界冲突，请先腾出空间。');
  const key='copy_'+makeId(),selection={type:'furniture',id:context.room.id+'::'+key};
  const original=context.room.decor.items.find(item=>item.id===context.item.key)||{};
  const patch={appearance:G.Appearance.normalizeFurniture(original.appearance?original:{model:context.item.model}),name:(context.item.label+' 副本').slice(0,60),...target.position,rotation:original.rotation??context.item.rotation,scale:original.scale??context.item.scale};
  if(original.axisScale)patch.axisScale={...original.axisScale};
  if(original.lightEntityId)patch.lightEntityId=original.lightEntityId;
  if(original.builtInLightsEnabled!==undefined)patch.builtInLightsEnabled=original.builtInLightsEnabled;
  if(original.decorativeLights)patch.decorativeLights=structuredClone(original.decorativeLights);
  if(context.item.color)patch.color=context.item.color;
  return {layout:G.setFurniture(layout,selection.id,patch),selection};
}

export function furnitureHint(result) {
  if(!result)return '拖动调整位置';
  if(!result.valid)return result.message;
  const spacing=result.guides?.find(guide=>guide.kind==='distance'&&guide.targetId&&Number.isFinite(guide.distance));
  return [result.message,spacing?`距家具 ${spacing.distance.toFixed(2)} 米`:null].filter(Boolean).join(' · ');
}
