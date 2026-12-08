/** Compensate only nonuniform furniture axes. Native scene resources remain caller-owned. */
export function syncFurnitureFixedParts(object,axes={}){
 const factors={};for(const axis of['x','y','z']){const value=axes?.[axis]??1;if(typeof value!=='number'||!Number.isFinite(value)||value<=0)throw new TypeError('家具轴比例无效');factors[axis]=value;}
 object?.traverse?.(node=>{const tag=node.userData?.furnitureFixedPart;if(!tag)return;
  if(!tag.base){tag.base={position:{x:node.position.x,y:node.position.y,z:node.position.z},scale:{x:node.scale.x,y:node.scale.y,z:node.scale.z}};}
  for(const axis of['x','y','z']){const anchor=tag.anchor?.[axis]??0;node.scale[axis]=tag.base.scale[axis]/factors[axis];node.position[axis]=tag.base.position[axis]+anchor*(1-1/factors[axis]);}
 });
 return object;
}
