/** Pure, bounded sensor-installation evidence; never a person's position or an action grant. */
const MAX_SENSOR_EVIDENCE=8,MAX_AGE_MS=60000;
const finite=Number.isFinite;
const id=value=>typeof value==='string'&&value.length<=160&&/^[a-z0-9_]+\.[a-z0-9_]+$/.test(value)?value:null;
const text=(value,max=96)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>]/g,' ').slice(0,max):'';
function inside(point,room){let yes=false;const points=room?.points;if(!Array.isArray(points)||points.length<3)return false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[j],b=points[i];if(![a?.x,a?.z,b?.x,b?.z].every(finite))return false;const dx=b.x-a.x,dz=b.z-a.z,n=dx*dx+dz*dz,t=n?Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.z-a.z)*dz)/n)):0;if(Math.hypot(point.x-a.x-dx*t,point.z-a.z-dz*t)<=.03)return true;if((b.z>point.z)!==(a.z>point.z)&&point.x<(a.x-b.x)*(point.z-b.z)/(a.z-b.z)+b.x)yes=!yes;}return yes;}
function installation(position,provenance,{room,layout,entityId}){
 if(!position||position.frame!=='room-local'||!['explicit','inferred'].includes(provenance)||!['x','y','z','rotation'].every(k=>finite(position[k]))||position.y<0||!finite(room?.height)||position.y>room.height||!inside(position,room))return null;
 const placements=(layout?.devices||[]).filter(p=>p.entityId===entityId);if(placements.length!==1)return null;const p=placements[0];if(p.roomId!==room.id||(p.inferredPosition===true?'inferred':'explicit')!==provenance||['x','y','z','rotation'].some(k=>Math.abs((p[k]??0)-position[k])>.001))return null;
 return{frame:'room-local',provenance,x:position.x,y:position.y,z:position.z,rotation:position.rotation};
}
function clean(row,{room,layout,now,disconnected=false}={}){
 if(disconnected||!finite(now)||!row||!id(row.entityId)||row.roomId!==room?.id||!['motion','presence'].includes(row.signalKind)||typeof row.nativeActive!=='boolean'||!finite(row.observedAt)||row.observedAt<=0||row.observedAt>now||now-row.observedAt>=MAX_AGE_MS||!finite(row.expiresAt)||row.expiresAt<=now||!['local','room','unknown'].includes(row.scopeKind)||!['embedded-controller','presence','motion'].includes(row.sensorClass)||!['explicit','inferred','unplaced'].includes(row.placementProvenance))return null;
 const expiresAt=Math.min(row.expiresAt,row.observedAt+MAX_AGE_MS),position=installation(row.position,row.placementProvenance,{room,layout,entityId:row.entityId});
 const coverageVerified=row.coverageVerified===true&&row.scopeKind==='room'&&row.sensorClass==='presence'&&row.placementProvenance==='explicit'&&!!position;
 return{entityId:row.entityId,label:text(row.label)||'传感器',roomId:room.id,signalKind:row.signalKind,nativeActive:row.nativeActive,observedAt:row.observedAt,expiresAt,sensorClass:row.sensorClass,scopeKind:row.scopeKind,nearField:row.nearField===true,placementProvenance:row.placementProvenance,position,
  ...(finite(row.rangeMeters)&&row.rangeMeters>0&&row.rangeMeters<=30&&row.rangeApproximate===true&&row.rangeBasis==='reported-setting'?{rangeMeters:row.rangeMeters,rangeApproximate:true,rangeBasis:'reported-setting'}:{}),coverageVerified,wholeRoomNegative:coverageVerified&&row.wholeRoomNegative===true,
  ...(row.scopeSuppressed===true?{scopeSuppressed:true,suppressionReason:text(row.suppressionReason,160)||'该局部证据不足以判断整个空间无人',suppressionCode:text(row.suppressionCode,64)}:{}),canLocatePerson:false,canInferCount:false};
}
function sanitizeSensorSpatialEvidence(rows,options={}){
 const seen=new Set();return(Array.isArray(rows)?rows:[]).slice(0,256).map(row=>clean(row,options)).filter(row=>{if(!row||seen.has(row.entityId))return false;seen.add(row.entityId);return true;}).sort((a,b)=>b.observedAt-a.observedAt||a.entityId.localeCompare(b.entityId)).slice(0,MAX_SENSOR_EVIDENCE);
}
function projectSensorSpatialEvidence({state,room,layout,now=Date.now(),disconnected=false}={}){
 const suppressed=Array.isArray(state?.occupancy?.decision?.scopeSuppressedEvidence)?state.occupancy.decision.scopeSuppressedEvidence:[];
 const rows=Object.values(state?.occupancyEvidence||{}).slice(0,256).flatMap(item=>{const scope=item?.spatialScope;if(item?.adapter!=='ha'||!scope||scope.version!==1||scope.roomId!==room?.id||scope.canLocatePerson!==false||scope.canInferCount!==false||typeof scope.canSupportRoomPositive!=='boolean'||scope.canSupportRoomPositive!==true||typeof scope.wholeRoomNegative!=='boolean'||typeof scope.coverageVerified!=='boolean')return[];const entityId=id(scope.sourceBoundEntityId)||id(item.sourceId);if(!entityId)return[];const reason=suppressed.find(row=>row.adapter==='ha'&&(row.eventId===item.eventId||row.sourceId===item.sourceId));return[{entityId,label:item.sourceLabel,roomId:scope.roomId,signalKind:item.signalKind,nativeActive:item.active,observedAt:item.observedAt,expiresAt:item.expiresAt,sensorClass:scope.sensorClass,scopeKind:scope.kind,nearField:scope.nearField,placementProvenance:scope.placementProvenance,position:scope.position,rangeMeters:scope.rangeMeters,rangeApproximate:scope.rangeApproximate,rangeBasis:scope.rangeBasis,coverageVerified:scope.coverageVerified,wholeRoomNegative:scope.wholeRoomNegative,...(reason?{scopeSuppressed:true,suppressionReason:reason.reason,suppressionCode:reason.reasonCode}:{})}];});
 return sanitizeSensorSpatialEvidence(rows,{room,layout,now,disconnected});
}
module.exports={projectSensorSpatialEvidence,sanitizeSensorSpatialEvidence,MAX_SENSOR_EVIDENCE};
