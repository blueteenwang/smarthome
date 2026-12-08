const {createHash}=require('node:crypto');
const {candidates}=require('./room-generation-model');
function roomContext(layout,roomId,catalog){
  const room=layout.rooms.find(r=>r.id===roomId);
  if(!room)throw Error('空间不存在，请重新载入');
  const devices=candidates(layout,room,catalog);
  const objects=(room.decor?.reconstruction?.items||[]).map((item,index)=>({id:room.id+'::observed_'+index,name:item.name,kind:item.kind,x:item.x,z:item.z,width:item.width,depth:item.depth,height:item.height}));
  const fingerprint=createHash('sha256').update(JSON.stringify({roomId,points:room.points,objects:objects.map(({id,name,kind})=>({id,name,kind})),devices:devices.map(d=>({id:d.entity_id,name:d.attributes?.friendly_name}))})).digest('hex');
  return {room,devices,objects,fingerprint};
}
function normalizeViews(raw,photoIds,context){
  if(!Array.isArray(raw?.views))throw Error('模型未返回照片定位结果');
  const ids=new Set(photoIds),objects=new Set(context.objects.map(v=>v.id)),devices=new Set(context.devices.map(v=>v.entity_id)),seenPhotos=new Set();
  const number=(n,min,max)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
  const text=(s,max=100)=>String(s||'').replace(/[\u0000-\u001f]/g,' ').slice(0,max);
  return raw.views.filter(v=>ids.has(v.photoId)&&!seenPhotos.has(v.photoId)&&seenPhotos.add(v.photoId)).map(view=>{
    const usable=view.quality?.usable===true;
    const seen=new Set();
    const anchors=usable&&Array.isArray(view.anchors)?view.anchors.filter(a=>a&&
      ((a.objectId&&objects.has(a.objectId))||(a.entityId&&devices.has(a.entityId)))&&
      (!a.objectId||objects.has(a.objectId))&&(!a.entityId||devices.has(a.entityId))&&
      number(a.x,0,1)&&number(a.y,0,1)&&number(a.confidence,0,1)&&a.visible===true&&a.confidence>=.6
    ).slice(0,60).map(a=>({objectId:objects.has(a.objectId)?a.objectId:null,entityId:devices.has(a.entityId)?a.entityId:null,
      x:Math.max(.025,Math.min(.975,a.x)),y:Math.max(.035,Math.min(.965,a.y)),confidence:a.confidence,
      evidence:text(a.evidence,180),verified:false,origin:'model'})).filter(a=>{
        const key=a.entityId?'device:'+a.entityId:'object:'+a.objectId;if(seen.has(key))return false;seen.add(key);return true;
      }):[];
    return {photoId:view.photoId,label:text(view.label||'参考视角',35),quality:{usable,reason:text(view.quality?.reason||(!usable?'照片质量不足或尚未确认':''),160)},anchors};
  });
}
function viewState(record,photos,context){
  const valid=record.analysis?.context===context.fingerprint;
  const views=valid?(record.analysis.views||[]).filter(v=>photos.some(p=>p.id===v.photoId)).map(v=>({...v,anchors:v.anchors.map(a=>{
    const confirmed=a.entityId&&record.confirmations?.[v.photoId]?.[a.entityId];
    if(confirmed?.context===context.fingerprint&&Math.hypot(confirmed.x-a.x,confirmed.y-a.y)<.025)return {...a,verified:true,origin:'user'};
    const manual=a.objectId&&record.bindings?.[a.objectId],object=context.objects.find(o=>o.id===a.objectId);
    const allowedView=manual&&!Object.hasOwn(manual,'photoIds')||Array.isArray(manual?.photoIds)&&manual.photoIds.length<=12&&new Set(manual.photoIds).size===manual.photoIds.length&&manual.photoIds.every(id=>typeof id==='string'&&id)&&manual.photoIds.includes(v.photoId);
    return manual&&manual.context===context.fingerprint&&allowedView&&object&&manual.name===object.name&&manual.kind===object.kind&&context.devices.some(d=>d.entity_id===manual.entityId)?{...a,entityId:manual.entityId,verified:true,origin:'user'}:{...a,verified:false,origin:'model'};
  })})):[];
  return {views,stale:Boolean(record.analysis&&!valid),needsAnalysis:photos.some(p=>!views.some(v=>v.photoId===p.id)),model:record.analysis?.model||null,analyzedAt:valid?record.analysis.at:null};
}
module.exports={roomContext,normalizeViews,viewState};
