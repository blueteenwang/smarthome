const Layout=require('../home-layout-model');
const Pose=require('./camera-pose-map');
const finite=Number.isFinite;
const inside=(point,room)=>Layout.inside(Layout.worldToLocal(room,point),room.points);
function partialSupport({previous,kind,bbox,confidence,frameAt,viewSafe}){
 if(!viewSafe||kind!=='person'||confidence<.5||!finite(frameAt)||!Array.isArray(bbox)||bbox.length!==4||!bbox.every(finite)||bbox[1]+bbox[3]<.995)return null;
 const last=previous?._partialSupport,old=previous?.bbox;
 let coherent=false;
 if(last&&old&&last.lastAt<frameAt&&frameAt-last.lastAt<=4000&&(last.count>=3||frameAt-last.startedAt<=6000)){
  const[x,y,w,h]=bbox,[a,b,c,d]=old,intersection=Math.max(0,Math.min(x+w,a+c)-Math.max(x,a))*Math.max(0,Math.min(y+h,b+d)-Math.max(y,b));
  coherent=intersection/(w*h+c*d-intersection)>=.6;
 }
 if(!coherent)return{count:1,startedAt:frameAt,lastAt:frameAt};
 return{count:Math.min(16,last.count+(frameAt-last.lastAt>=500?1:0)),startedAt:last.startedAt,lastAt:frameAt};
}
function eligible(point,{layout,camera,pose,roomId}){
 const refs=new Set([camera.spaceId,...(camera.spaceReferences||[]),...(camera.coverageSpaceIds||[])]);
 const rooms=(layout.rooms||[]).filter(room=>(refs.has(room.spaceId)||refs.has(room.id))&&inside(point,room));
 return rooms.length===1&&(!roomId||rooms[0].id===roomId)&&(!pose||Pose.visibleFloor(pose,point,layout))?rooms[0]:null;
}
/** Display-only uncertainty; a clipped detection never becomes a measured foot point. */
function partialPosition({ground,previous,kind,bbox,confidence,pose,camera,layout,imageSize,frameAt,now,viewSafe,support}){
 if(!viewSafe||!finite(frameAt)||!finite(now)||now-frameAt<0||now-frameAt>=5000)return null;
 if(ground)return{position:{x:ground.x,z:ground.z},roomId:ground.roomId,positionEvidence:{method:'ground',label:'位置估计',radiusMeters:.25,observedAt:frameAt}};
 const confirmed=Number.isInteger(support?.count)&&support.count>=3&&support.count<=16&&support.lastAt===frameAt&&finite(support.startedAt)&&frameAt-support.startedAt>=1500;
 if(kind!=='person'||confidence<.5||confidence<.6&&!confirmed||!camera||!layout)return null;
 let valid=null;if(pose)try{valid=Pose.validatePose(pose,{layout,camera});if(pose.geometrySignature!==undefined&&pose.geometrySignature!==valid.geometrySignature)return null;}catch{return null;}
 const evidence=previous?.positionEvidence,age=now-evidence?.observedAt;
 if(previous?.kind==='person'&&previous.cameraId===camera.id&&previous.position&&['ground','recent'].includes(evidence?.method)&&finite(age)&&age>=0&&age<10000&&evidence.observedAt<=frameAt&&eligible(previous.position,{layout,camera,pose:valid,roomId:previous.roomId})){
  return{position:{...previous.position},roomId:previous.roomId,positionEvidence:{method:'recent',label:'最近位置',radiusMeters:Math.min(3,.35+age/1000*.15),observedAt:evidence.observedAt}};
 }
 // Without a trustworthy anchor, only strong fresh upper-body evidence can
 // define a bounded range. This is not a seated-pose classifier.
 if(!valid||confidence<.7&&!confirmed||!Array.isArray(bbox)||bbox.length!==4||!bbox.every(finite))return null;
 const[x,y,w,h]=bbox;if(x<0||y<.01||w<.04||h<.08||x+w>1||y+h<.995||y+h>1.001)return null;
 const ray=Pose.viewRay(valid,{x:x+w/2,y:y+h*.12},imageSize);
 if(!ray||ray.direction.y>=-.08)return null;
 const candidates=[];let roomId=null;
 for(const height of [.8,1,1.2,1.45,1.65]){
  if(height>=valid.y-.1)continue;
  const distance=(height-valid.y)/ray.direction.y;
  if(!finite(distance)||distance<=0||distance>20)return null;
  const point={x:valid.x+ray.direction.x*distance,z:valid.z+ray.direction.z*distance};
  const room=eligible(point,{layout,camera,pose:valid,roomId});if(!room)return null;
  roomId=room.id;candidates.push(point);
 }
 if(candidates.length<3)return null;
 const first=candidates[0],last=candidates.at(-1),position={x:(first.x+last.x)/2,z:(first.z+last.z)/2};
 const span=Math.hypot(first.x-last.x,first.z-last.z);if(span<.1||!eligible(position,{layout,camera,pose:valid,roomId}))return null;
 const radiusMeters=Math.max(confidence<.7?1:.8,span/2+(confidence<.7?.55:.35));if(radiusMeters>3)return null;
 return{position,roomId,positionEvidence:{method:'body_estimate',label:'位置估计',radiusMeters,observedAt:frameAt}};
}
module.exports={partialPosition,partialSupport};
