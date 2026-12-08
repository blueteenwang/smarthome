/** Pure, room-local lighting estimate. No scene resources or device actions. */
const finite=Number.isFinite;
const rotate=(x,z,degrees)=>{const a=degrees*Math.PI/180;return{x:x*Math.cos(a)+z*Math.sin(a),z:-x*Math.sin(a)+z*Math.cos(a)}};
// Positions match the normalized passive geometry, not the device's floor anchor.
export const DESK_EMITTERS=Object.freeze({desk_bar_lamp:Object.freeze({x:0,y:.40,z:-.0265,baseRadius:.1}),desk_1s_lamp:Object.freeze({x:-.05*.30/.29,y:.414,z:0,baseRadius:.12}),desk_lamp:Object.freeze({x:0,y:.4,z:0,baseRadius:.1})});
export function deskField(source,room,geometry){
 const placement=source.placement||{},settings=source.settings||{},appearance=placement.appearance||{};
 const model=geometry.deviceModel?.(appearance)||appearance.model||({desk_bar:'desk_bar_lamp',desk_1s:'desk_1s_lamp',desk:'desk_lamp'}[appearance.style]);
 const pose=DESK_EMITTERS[model]||DESK_EMITTERS.desk_lamp,scale=finite(placement.scale)?placement.scale:1,axes=appearance.axisScale||{},sx=scale*(axes.x||1),sy=scale*(axes.y||1),sz=scale*(axes.z||1);
 const anchor=finite(placement.x)&&finite(placement.z)?{x:placement.x,z:placement.z}:geometry.interior(room.points),offset=rotate(pose.x*sx,pose.z*sz,placement.rotation||0);
 const origin={x:anchor.x+offset.x,z:anchor.z+offset.z},baseY=finite(placement.y)?placement.y:null,height=baseY===null?(finite(source.profile?.height)?source.profile.height:1.05):baseY+pose.y*sy;
 let support=null;
 for(const item of baseY===null?[]:room.decor?.items||[]){
  if(item.hidden||item.roomId&&item.roomId!==room.id)continue;
  if((geometry.furnitureType?.(item)||item.appearance?.type)!=='desk')continue;
  const d=geometry.furnitureDimensions?.(item);if(!d||![d.width,d.depth,d.height].every(v=>finite(v)&&v>0))continue;
  const top=.12+(item.y||0)+d.height;if(Math.abs(baseY-top)>.03)continue;
  const local=rotate(anchor.x-item.x,anchor.z-item.z,item.rotation||0),margin=pose.baseRadius*Math.max(sx,sz);
  if(Math.abs(local.x)+margin>d.width/2+.001||Math.abs(local.z)+margin>d.depth/2+.001)continue;
  if(!support||top>support.top)support={item,d,top};
 }
 const receiverY=support?support.top+.005:.145;
 let heading=(settings.direction||0)*Math.PI/180;
 const saved=placement.lighting||{},explicit=finite(saved.direction)||finite(saved.tilt);
 if(support&&!explicit)heading=(support.item.rotation||0)*Math.PI/180;
 const receiverPolygon=support?[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>{const p=rotate(x*support.d.width/2,z*support.d.depth/2,-(support.item.rotation||0));return{x:support.item.x+p.x,z:support.item.z+p.z};}):undefined;
 let target={...origin};
 if(support&&!explicit){target={x:(anchor.x+support.item.x)/2,z:(anchor.z+support.item.z)/2};}
 else{const distance=Math.min(settings.range||1,Math.max(0,height-receiverY)*Math.tan((settings.tilt||0)*Math.PI/180));target={x:origin.x+Math.sin(heading)*distance,z:origin.z-Math.cos(heading)*distance};}
 let previous=origin;
 for(let i=1;i<=32;i++){const p={x:origin.x+(target.x-origin.x)*i/32,z:origin.z+(target.z-origin.z)*i/32};if(!geometry.inside(p,room.points)){target=previous;break;}previous=p;}
 const range=settings.range||1,rx=support?Math.min(range,support.d.width*.45):range,rz=support?Math.min(range,support.d.depth*.45):range;
 return{origin,target,height,receiverY,...(receiverPolygon?{receiverPolygon}:{}),heading,rx,rz,supportId:support?.item.key??support?.item.id??null};
}
