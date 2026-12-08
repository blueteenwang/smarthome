const {createHash}=require('node:crypto');
const {roomContext}=require('../room-view-model');
const {createPhotoLinkScopes,photoLinkSource}=require('../photo-link-scope');
const hash=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const problem=(message,status=409)=>Object.assign(Error(message),{status});
function readRecord(fs,file,roomId){
  try{const value=JSON.parse(fs.readFileSync(file,'utf8'));if(!value||value.roomId!==roomId||typeof value!=='object')throw Error();return value}
  catch(error){if(error.code==='ENOENT')return {roomId,preferences:{},bindings:{}};throw problem('空间资料暂时无法读取，请检查存储后重试',503)}
}
function evidence({store,photos,config,roomId,catalog,record}){
  const layout=store.get(),images=photos.list(roomId),context=roomContext(layout,roomId,catalog);
  context.fingerprint=hash({version:2,haSource:photoLinkSource(config),context:context.fingerprint,room:context.room,placements:layout.devices.filter(d=>d.roomId===roomId),plan:layout.plan||null,images:images.map(p=>({id:p.id,createdAt:p.createdAt}))});
  context.photoLinkDeniedIds=[...new Set(layout.hiddenDevices||[])];
  context.photoLinkScopes=createPhotoLinkScopes({room:context.room,devices:context.devices.filter(device=>!(layout.hiddenDevices||[]).includes(device.entity_id)),images,config});
  const token=hash({context:context.fingerprint,bindings:record.bindings||{},confirmations:record.confirmations||{},manualAnchors:record.manualAnchors||[],removedAnchors:record.removedAnchors||[],markerRevision:record.markerRevision||0,model:config.ai?.model,endpoint:config.ai?.baseUrl});
  return {layout,images,context,token};
}
function requireConsent(input,token){
  if(input.consent!==true)throw problem('请明确同意将本次所列图片发送至配置的视觉模型',403);
  requireToken(input.contextToken,token);
}
function requireToken(value,token){if(typeof value!=='string'||value!==token)throw problem('空间、图片或模型已改变，请重新查看并确认')}
function writeRecord(write,file,value){
  try{write(file,value)}catch{throw problem('空间资料暂时无法保存，请检查存储后重试',503)}
}
function cancellationToken(input={}){
  if(!Object.hasOwn(input,'contextToken'))return null;
  if(typeof input.contextToken!=='string'||!input.contextToken||input.contextToken.length>128)throw problem('取消任务标识无效',400);
  return input.contextToken;
}
function unverified(record,context){
  if(!record.analysis)return record;
  return {...record,bindings:Object.fromEntries(Object.entries(record.bindings||{}).filter(([,b])=>b.context===context.fingerprint)),analysis:{...record.analysis,views:(record.analysis.views||[]).map(v=>({...v,anchors:(v.anchors||[]).map(a=>({...a,verified:false,origin:'model'}))}))}};
}
// Public catalog identifiers and names stay local. The model sees only temporary
// identifiers that are valid for this single request, never HA routing data.
function modelContext(context){
  const objects=context.objects.map((o,i)=>({...o,id:'object-'+(i+1),name:o.kind||'object'}));
  const devices=context.devices.map((d,i)=>({entity_id:'device-'+(i+1),attributes:{friendly_name:d.entity_id.split('.')[0]}}));
  const objectIds=new Map(objects.map((o,i)=>[o.id,context.objects[i].id])),deviceIds=new Map(devices.map((d,i)=>[d.entity_id,context.devices[i].entity_id]));
  return {restoreEntityId:id=>deviceIds.get(id)||null,context:{...context,objects,devices},payload:{room:{points:context.room.points},objects,devices:devices.map(d=>({entityId:d.entity_id,kind:d.attributes.friendly_name}))},restore:views=>views.map(v=>({...v,anchors:v.anchors.map(a=>({...a,objectId:objectIds.get(a.objectId)||null,entityId:deviceIds.get(a.entityId)||null,verified:false,origin:'model'}))}))};
}
module.exports={hash,problem,readRecord,writeRecord,evidence,requireConsent,requireToken,cancellationToken,unverified,modelContext};
