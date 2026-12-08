const {problem}=require('./room-experience-evidence');
const {photoLinkScope,photoLinkAllowed}=require('../photo-link-scope');
const photoCoordinate=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1;
function photoAnchorCurrent(anchor,context){
  if(!anchor||typeof anchor!=='object'||!photoCoordinate(anchor.x)||!photoCoordinate(anchor.y))return false;
  if(Object.hasOwn(anchor,'photoScope'))return typeof anchor.photoScope==='string'&&anchor.photoScope===photoLinkScope(context,anchor.photoId,anchor.entityId);
  return anchor.context===context.fingerprint;
}
function photoAnchorSuppressed(record,context,photoId,entityId){
  const removed=Array.isArray(record.removedAnchors)?record.removedAnchors:[];
  if(removed.some(anchor=>anchor.photoId===photoId&&anchor.entityId===entityId))return true;
  const manual=Array.isArray(record.manualAnchors)?record.manualAnchors:[];
  // An explicit stable-scope record takes authority over every older inferred
  // confirmation for the pair, including when that stable record is invalid.
  return manual.some(anchor=>anchor?.photoId===photoId&&anchor.entityId===entityId&&(Object.hasOwn(anchor,'photoScope')?!photoAnchorCurrent(anchor,context):anchor.context===context.fingerprint&&(!photoCoordinate(anchor.x)||!photoCoordinate(anchor.y))));
}
function overlayInput(input,{photo=false}={}){
  const allowed=new Set(['entityId','x','y','contextToken','markerRevision','remove',...(photo?['photoId']:[])]);
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.has(key)))throw problem('设备标记参数无效',400);
  if(typeof input.entityId!=='string'||!input.entityId||input.entityId.length>256)throw problem('请选择真实设备',400);
  if(photo&&(typeof input.photoId!=='string'||!input.photoId||input.photoId.length>160))throw problem('请选择参考照片',400);
  if(input.remove!==undefined&&typeof input.remove!=='boolean')throw problem('移除标记参数无效',400);
  if(!Number.isSafeInteger(input.markerRevision)||input.markerRevision<0)throw problem('请重新读取设备标记版本',400);
  if(input.remove!==true){
    if(![input.x,input.y].every(value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1))throw problem('请在画面内选择设备位置',400);
    if(typeof input.contextToken!=='string'||!input.contextToken)throw problem('画面已改变，请重新查看后标记');
  }
  return input;
}
function markerRevision(record){
  if(record.markerRevision===undefined)return 0;
  if(!Number.isSafeInteger(record.markerRevision)||record.markerRevision<0)throw problem('设备标记版本损坏，请检查本机存储',503);
  return record.markerRevision;
}
function requireMarkerRevision(input,record){
  if(input.markerRevision!==markerRevision(record))throw problem('设备标记已被更新，请重新查看后操作');
}
function advanceMarkerRevision(record){
  const revision=markerRevision(record);
  if(revision===Number.MAX_SAFE_INTEGER)throw problem('设备标记版本不可继续更新',503);
  record.markerRevision=revision+1;
}
function requireDevice(context,entityId){
  if(!context.devices.some(device=>device.entity_id===entityId))throw problem('请只标记本空间已关联的真实设备',400);
}
function publicAnchor(anchor){return {objectId:null,entityId:anchor.entityId,x:anchor.x,y:anchor.y,verified:true,origin:'user',manual:true}}
function mergeAnchors(inferred=[],manual=[]){
  const seen=new Set();
  return [...manual.map(publicAnchor),...inferred.toSorted((a,b)=>Number(b.origin==='user')-Number(a.origin==='user'))].filter(anchor=>{
    const key=anchor.entityId?'device:'+anchor.entityId:anchor.objectId?'object:'+anchor.objectId:null;
    if(!key||seen.has(key))return false;seen.add(key);return true;
  });
}
function photoOverlays(experience,record,images,context){
  const devices=new Set(context.devices.filter(device=>photoLinkAllowed(context,device.entity_id)).map(device=>device.entity_id));
  const all=Array.isArray(record.manualAnchors)?record.manualAnchors:[];
  const suppressed=(photoId,entityId)=>photoAnchorSuppressed(record,context,photoId,entityId);
  const valid=all.filter(anchor=>!suppressed(anchor.photoId,anchor.entityId)&&photoAnchorCurrent(anchor,context)&&devices.has(anchor.entityId)&&images.some(image=>image.id===anchor.photoId));
  const views=experience.views.map(view=>({...view,anchors:mergeAnchors(view.anchors.filter(anchor=>(!anchor.entityId||devices.has(anchor.entityId))&&!suppressed(view.photoId,anchor.entityId)),valid.filter(anchor=>anchor.photoId===view.photoId))}));
  for(const image of images){const manual=valid.filter(anchor=>anchor.photoId===image.id),old=all.filter(anchor=>anchor.photoId===image.id&&devices.has(anchor.entityId));if(old.length&&!views.some(view=>view.photoId===image.id))views.push({photoId:image.id,label:'人工设备标记',quality:{usable:true,reason:''},anchors:mergeAnchors([],manual)})}
  for(const view of views)view.manualEntityIds=[...new Set(all.filter(anchor=>anchor.photoId===view.photoId&&devices.has(anchor.entityId)).map(anchor=>anchor.entityId))];
  return {...experience,views,markerRevision:markerRevision(record),manualEntityIds:[...new Set(all.filter(anchor=>devices.has(anchor.entityId)).map(anchor=>anchor.entityId))],manualAnchorCount:valid.length,hiddenManualAnchorCount:all.length-valid.length};
}
module.exports={photoAnchorCurrent,photoAnchorSuppressed,markerRevision,requireMarkerRevision,advanceMarkerRevision,overlayInput,requireDevice,mergeAnchors,photoOverlays};
