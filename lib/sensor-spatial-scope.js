/** Pure installation context for native HA occupancy signals. Never a person position or coverage cone. */
const {createHash}=require('node:crypto');
const finite=Number.isFinite;
const idOf=e=>typeof e?.entity_id==='string'?e.entity_id:'';
const deviceId=e=>typeof(e?.deviceId??e?.device_id)==='string'?(e.deviceId??e.device_id):null;
function nativeSignal(entity){const id=idOf(entity),kind=entity?.attributes?.device_class;if(id.startsWith('binary_sensor.')&&['motion','presence','occupancy'].includes(kind))return kind==='motion'?'motion':'presence';if(id.startsWith('sensor.')&&/_(occupancy_status|has_someone_duration|no_one_duration)(?:_p_\d+_\d+)?$/i.test(id))return'presence';return null;}
function miotSource(entity){return /^((?:xiaomi|miot)_(?:[a-z]{2}_)?(?:\d+_[a-z0-9]+|blt_\d+_[a-z0-9]+_[a-z0-9]+))_[a-z][a-z0-9_]*_p_\d+_\d+$/i.exec(idOf(entity).split('.').slice(1).join('.'))?.[1]||null;}
function sameHardware(a,b){const x=deviceId(a),y=deviceId(b);if(x&&y)return x===y;const prefix=miotSource(a);return!!prefix&&prefix===miotSource(b);}
// Duration/status sibling channels describe one physical sensor. Only its
// observed primary occupancy endpoint may lend a saved installation point;
// controller relay, light, mute and configuration placements are never anchors.
function installation(entity,layout,entities){
 const devices=Array.isArray(layout?.devices)?layout.devices:[],exact=devices.filter(p=>p.entityId===idOf(entity));if(exact.length)return{placements:exact,boundId:idOf(entity)};
 const primary=(Array.isArray(entities)?entities:[]).filter(e=>/^sensor\..+_occupancy_status_p_\d+_\d+$/i.test(idOf(e))&&sameHardware(entity,e));
 const ids=[...new Set(primary.map(idOf))],placements=devices.filter(p=>ids.includes(p.entityId));return{placements,boundId:placements.length===1?placements[0].entityId:null};
}
function reportedRange(entity){const value=entity?.state;if(typeof value!=='string'&&typeof value!=='number')return null;const unit=entity?.attributes?.unit_of_measurement;let n;if(typeof value==='number'||/^\s*\d+(?:\.\d+)?\s*$/.test(value)){if(!['m','cm','mm'].includes(unit))return null;n=Number(value)*(unit==='cm'?.01:unit==='mm'?.001:1);}else{const match=/(\d+(?:\.\d+)?)\s*(mm|cm|m|米)/i.exec(value);if(!match)return null;n=Number(match[1])*(match[2].toLowerCase()==='cm'?.01:match[2].toLowerCase()==='mm'?.001:1);}return finite(n)&&n>0&&n<=30?n:null;}
function classification(entity,entities,registryDevice){
 const signal=nativeSignal(entity);if(!signal)return{sensorClass:'unknown',nearField:false,classificationBasis:'unsupported-native-entity'};
 const group=(Array.isArray(entities)?entities:[]).filter(e=>sameHardware(entity,e));
 const rangeSource=group.find(e=>/(?:detection_distance|detection_range|maximum_distance|max_distance)_p_\d+_\d+$/i.test(idOf(e))&&reportedRange(e)!==null),range=rangeSource?reportedRange(rangeSource):null;
 const channels=new Set(group.map(e=>/_(?:on|mode)_p_(\d+)_\d+$/i.exec(idOf(e))?.[1]).filter(Boolean));
 const displayConfig=group.some(e=>/_(?:.*screen.*|mic_mute|microphone_mute|mute)_p_\d+_\d+$/i.test(idOf(e)));
 const registryMatches=registryDevice&&deviceId(entity)&&registryDevice.id===deviceId(entity),model=[...(registryMatches?[registryDevice.model,registryDevice.model_id]:[]),entity?.attributes?.model].filter(v=>typeof v==='string').join(' ');
 const controllerModel=/(?:^|[._\s-])oh4w(?:$|[._\s-])|智能中控屏|smart[ _-]*(?:control[ _-]*)?(?:screen|panel)/i.test(model);
 const companions=range!==null&&range<=1.5&&(channels.size>=2||displayConfig);
 const embedded=controllerModel||companions;
 return{sensorClass:embedded?'embedded-controller':signal,nearField:embedded,classificationBasis:controllerModel?'native-hardware-model':companions?'same-hardware-reported-range-and-controller-capabilities':'native-signal-capability',...(range!==null?{rangeMeters:range,rangeApproximate:true,rangeBasis:'reported-setting'}:{})};
}
function geometry(room){return!!room&&typeof room.id==='string'&&finite(room.height)&&room.height>0&&Array.isArray(room.points)&&room.points.length>=3&&room.points.length<=256&&room.points.every(p=>finite(p.x)&&finite(p.z));}
function contains(room,p){let inside=false;for(let i=0,j=room.points.length-1;i<room.points.length;j=i++){const a=room.points[j],b=room.points[i],dx=b.x-a.x,dz=b.z-a.z,n=dx*dx+dz*dz,t=n?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/n)):0;if(Math.hypot(p.x-a.x-dx*t,p.z-a.z-dz*t)<=.03)return true;if((a.z>p.z)!==(b.z>p.z)&&p.x<(b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x)inside=!inside;}return inside;}
function references(entity,space){const out=new Set();for(const s of[space,entity?.space])if(s&&typeof s==='object'&&s.provenance!=='name-inference')for(const value of[s.id,s.registryId,...(Array.isArray(s.sourceAreaIds)?s.sourceAreaIds:[])])if(typeof value==='string'&&value)out.add(value);for(const value of[entity?.spaceId,entity?.area_id])if(typeof value==='string'&&value)out.add(value);return out;}
// A trusted native HA area remains useful without a 3D floor plan. This is
// room-positive context only, never installation geometry or absence coverage.
function trustedArea(entity,space){const source=space??entity?.space;if(!source||!['ha-registry','ha-area','user-binding'].includes(source.provenance)||source.available===false||source.sourceArea?.available===false)return null;const id=[source.registryId,source.id,...(Array.isArray(source.sourceAreaIds)?source.sourceAreaIds:[])].find(v=>typeof v==='string'&&v.trim()&&v.length<=160&&!/[\u0000-\u001f]/.test(v));return id||null;}
/** Certificate fingerprint excludes visual style: a renderer choice never changes sensing authority. */
function sensorSpatialSignature(entity,room,placement){if(!geometry(room)||!placement)return null;return createHash('sha256').update(JSON.stringify({entityId:idOf(entity),hardware:deviceId(entity)||miotSource(entity),room:{id:room.id,x:room.x??0,z:room.z??0,rotation:room.rotation??0,height:room.height,points:room.points},placement:{roomId:placement.roomId,x:placement.x,y:placement.y,z:placement.z,rotation:placement.rotation??0,inferred:placement.inferredPosition===true}})).digest('hex');}
function resolveSensorSpatialScope(entity,{layout,entities=[],space,registryDevice,coverageProof}={}){
 const signal=nativeSignal(entity),type=classification(entity,entities,registryDevice),rooms=Array.isArray(layout?.rooms)?layout.rooms:[],anchor=installation(entity,layout,entities),placements=anchor.placements,refs=references(entity,space),area=trustedArea(entity,space),bound=rooms.filter(r=>refs.has(r.id)||typeof r.spaceId==='string'&&refs.has(r.spaceId)),placement=placements.length===1?placements[0]:null,placedRoom=placement?rooms.find(r=>r.id===placement.roomId):null;
 const mismatch=placements.length>1||bound.length>1||!!(placedRoom&&(bound.length===1&&placedRoom.id!==bound[0].id||area&&bound.length===0&&typeof placedRoom.spaceId==='string'&&placedRoom.spaceId.length>0&&!refs.has(placedRoom.id)&&!refs.has(placedRoom.spaceId))),room=mismatch?null:placedRoom||bound[0],provenance=placement?(placement.inferredPosition===true?'inferred':'explicit'):'unplaced';
 const valid=!!(room&&placement&&placement.roomId===room.id&&geometry(room)&&[placement.x,placement.y,placement.z,placement.rotation??0].every(finite)&&placement.y>=0&&placement.y<=room.height+.05&&contains(room,placement));
 const signature=valid?sensorSpatialSignature(entity,room,placement):null;
 const result={version:1,kind:valid&&provenance==='explicit'?(type.nearField?'local':'room'):'unknown',...(room?{roomId:room.id,...(typeof room.spaceId==='string'?{spaceId:room.spaceId}:area?{spaceId:area}:{})}:area&&!mismatch?{spaceId:area}:{}),...type,...(anchor.boundId&&placement?{sourceBoundEntityId:anchor.boundId}:{}),placementProvenance:provenance,canSupportRoomPositive:!!signal&&!mismatch&&(!!room&&(bound.length===1||provenance==='explicit'&&valid)||!room&&!!area),canLocatePerson:false,canInferCount:false,wholeRoomNegative:false,coverageVerified:false,...(mismatch?{bindingMismatch:true}:{}),...(signature?{geometrySignature:signature}:{}),...(valid?{position:{x:placement.x,y:placement.y,z:placement.z,rotation:placement.rotation??0,frame:'room-local'},positionAccuracy:'installation-estimate'}:{})};
 if(!signal)result.kind='unknown';
 // Runtime currently supplies no coverage certificate. A future verified proof
 // must bind the native level sensor to this exact room and installation pose.
 if(signal==='presence'&&result.kind==='room'&&provenance==='explicit'&&coverageProof?.verified===true&&coverageProof.kind==='whole-room'&&coverageProof.entityId===idOf(entity)&&coverageProof.roomId===room.id&&signature&&coverageProof.geometrySignature===signature){result.wholeRoomNegative=true;result.coverageVerified=true;}
 return result;
}
module.exports={resolveSensorSpatialScope,sensorSpatialSignature};
