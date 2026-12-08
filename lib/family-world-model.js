/** Pure household context assembly. No network, persistence, inference or actuation. */
const {createHash}=require('node:crypto');
const Layout=require('../home-layout-model');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const time=value=>{const n=typeof value==='number'?value:Date.parse(value);return Number.isFinite(n)?n:null;};
const clone=value=>structuredClone(value);
function buildFamilyWorld({layout={rooms:[],devices:[]},catalog={devices:[]},observations=[],sources=[],reviews=[],now=Date.now(),staleAfterMs=60000}={}){
 const rooms=(layout.rooms||[]).map(room=>({id:room.id,name:room.name,geometry:room.points?{points:clone(room.points),height:room.height,source:'saved-layout',measurement:'not-verified'}:null}));
 const knownRooms=new Set(rooms.map(r=>r.id)),placements=new Map((layout.devices||[]).map(p=>[p.entityId,p]));
 const sourceById=new Map(sources.map(s=>[s.id,{id:s.id,kind:s.kind||'unknown',observedAt:s.observedAt||null}]));
 const decisions=new Map(reviews.map(r=>[r.id,r]));
 const items=[],pending=[];
 for(const [index,observation] of observations.entries()){
  const roomId=knownRooms.has(observation.roomId)?observation.roomId:null;
  const evidence=(observation.sourceIds||[]).filter(id=>sourceById.has(id)).map(id=>clone(sourceById.get(id)));
  const id=observation.id||'object-'+digest([observation.roomId,observation.kind,observation.name,index]);
  const claim={roomId,kind:observation.kind||'unknown',name:String(observation.name||'待识别物品'),pose:observation.pose?clone(observation.pose):null,dimensions:observation.dimensions?clone(observation.dimensions):null,evidence};
  const room=rooms.find(r=>r.id===roomId),pose=claim.pose,dimensions=claim.dimensions;
  const invalid=pose&&(!Number.isFinite(pose.x)||!Number.isFinite(pose.z)||Math.abs(pose.x)>80||Math.abs(pose.z)>80||room?.geometry?.points&&!Layout.inside(pose,room.geometry.points))?'物品位置无效或超出空间':dimensions&&Object.values(dimensions).some(n=>!Number.isFinite(n)||n<=0||n>30)?'物品尺寸无效':null;
  const fingerprint=digest(claim),decision=decisions.get(id);
  const reviewed=!invalid&&decision?.fingerprint===fingerprint&&decision.decision==='reviewed';
  const item={id,...claim,fingerprint,certainty:'estimated',review:reviewed?'reviewed':'pending',method:observation.method||'supplied-observation',validation:invalid};
  items.push(item);
  if(!reviewed)pending.push({id,fingerprint,type:'object-placement',roomId,label:item.name,reason:invalid||(!roomId?'尚未确定所属空间':!evidence.length?'尚无可追溯图像证据':'照片参考布置，尺寸与位置未测量'),canReview:!invalid&&!!roomId&&evidence.length>0});
 }
 const observedAt=time(catalog.updatedAt),devices=[];
 for(const device of catalog.devices||[]){
  if(!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(device.entity_id||''))continue;
  const placement=placements.get(device.entity_id);
  const candidates=rooms.filter(room=>{
   const saved=(layout.rooms||[]).find(r=>r.id===room.id);
   return saved?.spaceId&&[device.space?.registryId,device.space?.id].includes(saved.spaceId)&&device.space?.provenance!=='name-inference';
  });
  const placedRoom=placement&&knownRooms.has(placement.roomId)?placement.roomId:null;
  const conflicts=placedRoom&&candidates.length===1&&candidates[0].id!==placedRoom;
  const roomId=conflicts?null:placedRoom||(candidates.length===1?candidates[0].id:null);
  const membership=conflicts?'conflict':placedRoom?'saved-layout':roomId?'device-registry':'unassigned';
  const sample={entityId:device.entity_id,name:device.attributes?.friendly_name||device.entity_id,domain:device.entity_id.split('.')[0],state:device.state||'unknown',available:!['unknown','unavailable'].includes(device.state),roomId,membership,position:placement?{x:placement.x,y:placement.y,z:placement.z,certainty:'estimated'}:null,
   lastChanged:device.last_updated||null,observedAt:observedAt===null?null:new Date(observedAt).toISOString(),freshness:observedAt===null||now-observedAt>staleAfterMs?'stale':'fresh',stateEvidence:'integration-report',attributes:pickAttributes(device.attributes)};
  devices.push(sample);
  if(!roomId)pending.push({id:'membership-'+digest(device.entity_id),fingerprint:digest([device.entity_id,placedRoom,candidates.map(r=>r.id)]),type:'device-membership',roomId:null,label:sample.name,reason:conflicts?'已有布局与设备注册区域冲突':'缺少明确空间归属；未按名称自动绑定',canReview:false});
 }
 return {version:1,revision:digest([rooms,items.map(i=>i.fingerprint),devices.map(d=>[d.entityId,d.roomId,d.membership]),[...sourceById.keys()]]),generatedAt:new Date(now).toISOString(),rooms,items,devices,sources:[...sourceById.values()],pending,
  people:{state:'unknown'},environment:{state:devices.some(d=>['sensor','binary_sensor'].includes(d.domain))?'reported':'unknown'},vision:{live:false,state:observations.length?'static-observations':'unknown'},
  coverage:{rooms:rooms.length,objects:items.length,devices:devices.length,unassigned:devices.filter(d=>!d.roomId).length,stale:devices.filter(d=>d.freshness==='stale').length,reviewed:items.filter(i=>i.review==='reviewed').length},
  limits:['图像物品为参考观察，不代表精确测量','设备状态来自集成回报，不代表实物执行已验证','未提供的人员和环境信息保持未知']};
}
function pickAttributes(attributes={}){
 const result={};for(const key of ['temperature','current_temperature','humidity','brightness','current_position','percentage','unit_of_measurement','device_class'])if(['number','string','boolean'].includes(typeof attributes[key]))result[key]=attributes[key];return result;
}
function recordReview(world,previous,{ids,decision='reviewed',generatedAt,revision},now=Date.now()){
 if(revision!==undefined?revision!==world.revision:generatedAt!==world.generatedAt)throw Object.assign(Error('资料已变化，请重新查看待核对项'),{status:409});
 if(!Array.isArray(ids)||!ids.length||ids.length>100||!['reviewed','undo'].includes(decision))throw Object.assign(Error('核对请求无效'),{status:400});
 const unique=new Set(ids);if(unique.size!==ids.length)throw Object.assign(Error('核对项不能重复'),{status:400});
 const facts=new Map(world.items.map(item=>[item.id,item]));
 for(const id of ids){const fact=facts.get(id);if(!fact||!fact.roomId||!fact.evidence.length||fact.validation)throw Object.assign(Error('此项目尚无充分资料，不能批量确认'),{status:400});}
 const next=new Map(previous.map(r=>[r.id,r]));
 for(const id of ids){if(decision==='undo')next.delete(id);else next.set(id,{id,fingerprint:facts.get(id).fingerprint,decision:'reviewed',reviewedAt:new Date(now).toISOString()});}
 return [...next.values()];
}
function applyDeviceEvent(world,event,receivedAt=Date.now()){
 const index=world.devices.findIndex(d=>d.entityId===event.entity_id);if(index<0)return world;
 const previous=world.devices[index],oldTime=time(previous.lastChanged),newTime=time(event.last_updated);
 if(oldTime!==null&&newTime!==null&&newTime<oldTime)return world;
 const next=clone(world);next.devices[index]={...previous,state:event.state||'unknown',available:!['unknown','unavailable'].includes(event.state),lastChanged:event.last_updated||previous.lastChanged,observedAt:new Date(receivedAt).toISOString(),freshness:'fresh',stateEvidence:'integration-report',attributes:{...previous.attributes,...pickAttributes(event.attributes)}};
 next.coverage.stale=next.devices.filter(d=>d.freshness==='stale').length;return next;
}
module.exports={buildFamilyWorld,recordReview,applyDeviceEvent};
