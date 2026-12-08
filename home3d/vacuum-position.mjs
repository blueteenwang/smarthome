/** Pure map-to-floor positioning. Never treats a saved appliance placement as telemetry. */
const FIELDS=['position','robot_position','robot_location','current_position'];
const finite=Number.isFinite;
const verifiedMappings=new WeakMap();
const fail=message=>{throw Error(message);};
function stamp(value){if(typeof value==='number')return value>1e11?value:null;const n=typeof value==='string'?Date.parse(value):NaN;return finite(n)?n:null;}
function coordinates(value,axes){if(!value||typeof value!=='object'||Array.isArray(value))return null;const a=value[axes[0]],b=value[axes[1]];return finite(a)&&finite(b)?{x:a,y:b}:null;}
export function positionFields(entity){const a=entity?.attributes||{};return FIELDS.flatMap(field=>[['x','y'],['x','z']].filter(axes=>coordinates(a[field],axes)).map(axes=>({field,axes})));}
function descriptor(input){if(!input||input.version!==1||typeof input.entityId!=='string'||!input.entityId.startsWith('vacuum.')||typeof input.sourceKey!=='string'||!input.sourceKey||typeof input.mapId!=='string'||!input.mapId||!FIELDS.includes(input.field)||!['x,y','x,z'].includes(input.axes?.join(',')))fail('请选择有效的机器人坐标来源和地图');const b=input.mapBounds;if(!b||![b.minX,b.minY,b.maxX,b.maxY].every(finite)||b.maxX<=b.minX||b.maxY<=b.minY)fail('地图坐标范围无效');return{version:1,entityId:input.entityId,sourceKey:input.sourceKey,mapId:input.mapId,field:input.field,axes:[...input.axes],mapBounds:{minX:b.minX,minY:b.minY,maxX:b.maxX,maxY:b.maxY}};}
function cameraFor(d,layout,roomIds){return{id:d.entityId,source:'vacuum_map',calibrationSourceKey:JSON.stringify([d.sourceKey,d.mapId,d.field,d.axes,d.mapBounds]),spaceReferences:(layout?.rooms||[]).filter(r=>roomIds.includes(r.id)).map(r=>r.spaceId)};}
function normalized(p,b){return{x:.05+.9*(p.x-b.minX)/(b.maxX-b.minX),y:.05+.9*(p.y-b.minY)/(b.maxY-b.minY)};}
function core(options){const g=options.geometry||globalThis.CameraFloorMap;if(!g?.validateCalibration||!g?.projectDetection)fail('地图位置映射尚未就绪');return g;}
export function createVacuumCalibration(input,options={}){const d=descriptor(input),roomIds=input.roomIds;if(!Array.isArray(roomIds)||!roomIds.length)fail('请选择地图对应的空间');const points=(input.points||[]).map(p=>({image:normalized(p.map,d.mapBounds),floor:p.floor}));const mapping=core(options).validateCalibration({imageSize:{width:1000,height:1000},roomIds,points},{layout:options.layout,camera:cameraFor(d,options.layout,roomIds)});return{...d,roomIds:[...roomIds],mapping};}
export function vacuumState(entity){const value=entity?.state;return({cleaning:'cleaning',returning:'returning',docked:'docked',paused:'paused',error:'error',idle:'idle',unavailable:'unavailable'})[value]||'unknown';}
export function projectVacuumPosition(entity,calibration,options={}){
 const state=vacuumState(entity),result={state,position:null,positionStatus:'unconfigured',accuracy:'estimated'};if(!calibration)return result;
 try{
  const d=descriptor(calibration),id=entity?.entity_id||entity?.entityId;if(id!==d.entityId||options.sourceKey!==d.sourceKey||options.mapId!==d.mapId)return{...result,positionStatus:'source_changed'};
  if(state==='unavailable'||state==='unknown')return{...result,positionStatus:'unavailable'};
  const a=entity.attributes||{},value=a[d.field],p=coordinates(value,d.axes);if(!p)return{...result,positionStatus:'missing'};
  // A state timestamp is accepted only when the caller explicitly declares its semantics.
  const at=stamp(value.updated_at??value.timestamp??a.position_updated_at??(options.allowStateTimestamp===true?entity.last_updated:null)),now=options.now??Date.now(),age=now-at,maxAge=Math.min(30000,Math.max(1000,options.maxAgeMs??10000));
  if(at===null||!finite(now)||age<0||age>maxAge)return{...result,positionStatus:'stale'};
  const image=normalized(p,d.mapBounds);if(p.x<d.mapBounds.minX||p.y<d.mapBounds.minY||p.x>d.mapBounds.maxX||p.y>d.mapBounds.maxY)return{...result,positionStatus:'outside'};
  const g=core(options),camera=cameraFor(d,options.layout,calibration.roomIds);
  if(calibration.mapping?.geometrySignature!==g.geometrySignature(options.layout,camera,calibration.roomIds))return{...result,positionStatus:'geometry_changed'};
  const fingerprint=JSON.stringify([calibration.mapping.geometrySignature,calibration.mapping.points]);let verified=verifiedMappings.get(calibration);
  if(verified?.stamp!==fingerprint){const mapping=g.validateCalibration({imageSize:{width:1000,height:1000},roomIds:calibration.roomIds,points:calibration.mapping.points},{layout:options.layout,camera});verified={stamp:fingerprint,mapping};verifiedMappings.set(calibration,verified);}
  // Floor's bbox API projects its bottom centre; use an infinitesimal anchor, never a guessed body box.
  const epsilon=1e-7,position=g.projectDetection(verified.mapping,[image.x-epsilon/2,image.y-epsilon,epsilon,epsilon],{layout:options.layout,camera,imageSize:{width:1000,height:1000}});
  return position?{...result,position:{x:position.x,z:position.z,roomId:position.roomId},positionStatus:'fresh',observedAt:at}:{...result,positionStatus:'outside'};
 }catch{return{...result,positionStatus:'invalid'};}
}
export function vacuumSourceInfo(entity,selection={}){const field=selection.field,axes=selection.axes;if(typeof selection.sourceKey!=='string'||!selection.sourceKey||!positionFields(entity).some(p=>p.field===field&&p.axes.join(',')===axes?.join(',')))return null;const raw=entity.attributes?.map_id??entity.attributes?.current_map_id,mapId=typeof raw==='string'||typeof raw==='number'?String(raw):'default',entityId=entity.entity_id||entity.entityId;return{entityId,mapId,sourceKey:JSON.stringify([selection.sourceKey,entityId,field,axes,mapId]),field,axes:[...axes]};}
export function vacuumSourceKey(entity,selection={}){return vacuumSourceInfo(entity,selection)?.sourceKey||null;}
export function validateVacuumMap(value,options={}){const d=descriptor(value),points=value.mapping?.points;if(!Array.isArray(points))fail('地图对应点无效');return createVacuumCalibration({...d,roomIds:value.roomIds,points:points.map(p=>({map:{x:d.mapBounds.minX+(p.image.x-.05)/.9*(d.mapBounds.maxX-d.mapBounds.minX),y:d.mapBounds.minY+(p.image.y-.05)/.9*(d.mapBounds.maxY-d.mapBounds.minY)},floor:p.floor}))},options);}
