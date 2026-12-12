const {projectSensorSpatialEvidence}=require('./sensor-spatial-context');
const {createHash} = require('node:crypto');

// Read-only projection of the one household state into its saved spatial model.
// It never reads storage, starts a subscription, infers identity or grants actions.
const MAX_AGE_MS = 60000;
const DISPLAY_ATTRIBUTES = new Set(['brightness','rgb_color','color_temp_kelvin','current_position','current_tilt_position','percentage','temperature','current_temperature','target_temp_low','target_temp_high','humidity','unit_of_measurement','device_class','hvac_action']);
const CHANGE_FIELDS = new Set(['state',...DISPLAY_ATTRIBUTES]);
const changeNames = {state:'状态',brightness:'亮度',current_position:'开合位置',current_tilt_position:'叶片位置',percentage:'档位',temperature:'目标温度',current_temperature:'温度',humidity:'湿度',rgb_color:'颜色',color_temp_kelvin:'色温'};
const stateNames = {on:'开启',off:'关闭',open:'打开',closed:'合拢',opening:'正在打开',closing:'正在合拢',home:'在家',not_home:'离家',unknown:'未知',unavailable:'离线'};
const safeText = (value, length = 160) => typeof value === 'string' ? value.slice(0,length) : '';
const timestamp = value => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string' || !value) return null;
  const parsed = Date.parse(value);return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};
const scalar = value => typeof value === 'number' ? (Number.isFinite(value) ? value : null) : typeof value === 'boolean' ? value : typeof value === 'string' ? value.slice(0,160) : null;
const confidence = value => typeof value === 'number' && Number.isFinite(value) ? Math.max(0,Math.min(1,value)) : 0;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const values = value => value && typeof value === 'object' ? Object.values(value) : [];
const entityIdentifier = value => typeof value === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(value);

function clock(value) {
  // HA last_changed/last_updated and catalog fetch time are not observation clocks.
  return timestamp(value?.receivedAt) ?? timestamp(value?.observedAt) ?? timestamp(value?.state?.receivedAt) ?? timestamp(value?.state?.observedAt) ?? timestamp(value?.state?.updatedAt) ?? timestamp(value?.updatedAt);
}
function freshness(at, now, expiresAt, disconnected = false) {
  if (disconnected) return 'stale';
  if (!at || at > now) return 'unknown';
  const expiry = timestamp(expiresAt);
  return now - at > MAX_AGE_MS || expiry !== null && expiry <= now ? 'stale' : 'fresh';
}
// Display leases are derived from source clocks, never projection/HTTP time.
function displayExpiry(at, expiresAt) {
  return at === null ? null : Math.min(at + MAX_AGE_MS, timestamp(expiresAt) ?? Infinity);
}
function attributes(input) {
  const result = {};
  for (const [key,value] of Object.entries(input || {})) {
    if (!DISPLAY_ATTRIBUTES.has(key)) continue;
    if (key === 'rgb_color') {
      if (Array.isArray(value) && value.length === 3 && value.every(n => Number.isFinite(n) && n >= 0 && n <= 255)) result[key] = [...value];
    } else if (scalar(value) !== null) result[key] = scalar(value);
  }
  return result;
}
function geometry(room) {
  const points = Array.isArray(room.points) ? room.points.filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.z)).map(p=>({x:p.x,z:p.z})) : [];
  if (points.length < 3) return null;
  const result = {points,source:'saved-layout',certainty:'estimated',openings:[]};
  for (const key of ['x','z','rotation','height']) if (Number.isFinite(room[key])) result[key] = room[key];
  for (const opening of room.openings || []) {
    if (!['door','window'].includes(opening?.type)) continue;
    const clean = {type:opening.type};
    for (const key of ['wall','offset','width']) if (Number.isFinite(opening[key])) clean[key] = opening[key];
    result.openings.push(clean);
  }
  return result;
}
function explicitSpace(device) {
  const space = device?.space;
  if (!space || space.provenance === 'name-inference' || space.sourceArea?.available === false) return null;
  return typeof space.registryId === 'string' && space.registryId || typeof space.id === 'string' && space.id || null;
}
function uniqueRoom(rooms, ref) {
  if (typeof ref !== 'string' || !ref) return null;
  const matched = rooms.filter(room=>room.id === ref || room.spaceId === ref);
  return matched.length === 1 ? matched[0].id : null;
}
function factSources(value) {
  return (Array.isArray(value?.sources) ? value.sources : []).map(source=>({adapter:safeText(source?.adapter,40),...(typeof source?.eventId === 'string' ? {eventId:source.eventId} : {}),...(source?.contributing===false?{contributing:false}:{})}));
}
function haOnly(value) {
  const sources = factSources(value);
  return !sources.length || sources.every(source=>source.adapter === 'ha');
}
function projectValue(input, {now, disconnected, allowed, fallback = 'unknown', label} = {}) {
  const at = timestamp(input?.receivedAt) ?? timestamp(input?.observedAt) ?? timestamp(input?.updatedAt);
  const invalidTime = input && Object.hasOwn(input,'expiresAt') && input.expiresAt !== null && timestamp(input.expiresAt) === null;
  const conflict = input?.phase === 'conflict' || input?.decision?.status === 'conflict' || !!input?.conflicts?.length;
  const state = invalidTime ? 'unknown' : freshness(at,now,input?.expiresAt,disconnected && haOnly(input));
  const valid = state === 'fresh' && input && !['unknown','unavailable','none','null',''].includes(input.value) && (allowed ? allowed.includes(input.value) : scalar(input.value) !== null) && !conflict;
  const value = valid ? input.value : fallback;
  const reason = invalidTime ? 'invalid-evidence-time' : conflict ? 'conflict' : state === 'stale' ? (disconnected && haOnly(input) ? 'source-unavailable' : 'expired') : !valid ? 'insufficient-evidence' : 'observed';
  return {value,kind:input?.kind === 'fact' ? 'fact' : 'inference',freshness:state,observedAt:at,expiresAt:timestamp(input?.expiresAt),confidence:valid ? confidence(input.confidence ?? 1) : 0,reason,...(label ? {label:label(value,reason)} : {}),sources:factSources(input)};
}
function roomState(household, room) {
  const candidates = [...new Set([room.spaceId,room.id].filter(Boolean))].map(key=>household.spaces?.[key]).filter(Boolean);
  if (!candidates.length) return null;
  if (candidates.length > 1 && candidates.some(value=>value.occupancy?.value !== candidates[0].occupancy?.value)) return {occupancy:{value:'unknown',decision:{status:'conflict'}}};
  return candidates[0];
}
function display(value, field) {
  if(value===null||value===undefined)return '未知';
  if(field==='brightness'&&typeof value==='number')return Math.round(value/255*100)+'%';
  if(['current_position','current_tilt_position','percentage'].includes(field)&&typeof value==='number')return value+'%';
  if (field === 'state') return stateNames[value] || safeText(String(value),80);
  if (Array.isArray(value)) return value.join(', ');
  return value === null || value === undefined ? '未知' : safeText(String(value),80);
}
function cleanChanges(event) {
  const supplied = event.changes || event.payload?.changes;
  const rows = Array.isArray(supplied) ? supplied : supplied && typeof supplied === 'object' ? Object.entries(supplied).flatMap(([field,row])=>field === 'attributes' && row && typeof row === 'object' ? Object.entries(row).map(([attribute,change])=>({field:attribute,...change})) : [{field,...row}]) : [];
  const clean = [];
  for (const row of rows) {
    const field = safeText(row?.field || row?.attribute,50).replace(/^attributes\./,'');
    if (!CHANGE_FIELDS.has(field)) continue;
    const from = row.from ?? row.before ?? row.oldValue ?? null, to = row.to ?? row.after ?? row.newValue ?? null;
    const pair = key => field === 'rgb_color' && Array.isArray(key) && key.length === 3 && key.every(Number.isFinite) ? [...key] : scalar(key);
    const a = pair(from), b = pair(to);
    if (JSON.stringify(a) !== JSON.stringify(b)) clean.push({field,from:a,to:b});
  }
  // Compatibility for old locally retained events without change envelopes.
  if (!clean.length && event.type === 'device.state.changed') {
    const entity = event.payload?.new_state || event.payload;
    const old = event.oldState || event.previousState || event.payload?.old_state;
    const to = scalar(entity?.state), from = scalar(old?.state ?? old?.value ?? old);
    if (to !== null) clean.push({field:'state',from,to});
  }
  return clean.slice(0,12);
}
function recentChanges(events, rooms, devices, people, now) {
  const deviceMap = new Map(devices.map(device=>[device.entityId,device]));
  const personMap = new Map(people.map(person=>[person.id,person]));
  const seen = new Set(), summaries = [];
  const accepted = new Set(['device.state.changed','device.removed','device.state.removed','space.occupancy.observed','activity.observed','person.identity.observed','person.presence.observed','device.action.verified']);
  for (const event of [...events].slice(-2000)) {
    if (!accepted.has(event?.type) || event.observationKind === 'snapshot') continue;
    const at = timestamp(event.occurredAt) ?? timestamp(event.receivedAt), receivedAt = timestamp(event.receivedAt) ?? at;
    if (!at || at > now || !receivedAt || receivedAt > now) continue;
    const entityId = typeof event.payload?.entity_id === 'string' ? event.payload.entity_id : typeof event.entityId === 'string' ? event.entityId : null;
    const device = deviceMap.get(entityId), householdPerson = device?.domain === 'person';
    const personId = householdPerson ? entityId : typeof event.personId === 'string' ? event.personId : null;
    const directRoom = uniqueRoom(rooms,event.spaceId);
    const roomId = householdPerson ? null : device?.roomId || directRoom;
    // Device events cannot borrow a space reference when the entity belongs elsewhere.
    if (!householdPerson && (!roomId || entityId && (!device || device.roomId !== roomId))) continue;
    const changes = cleanChanges(event);
    const key = event.id || hash([event.type,entityId,personId,at,changes]);
    if (seen.has(key)) continue;seen.add(key);
    const presenceSensor=device?.domain==='binary_sensor'&&['occupancy','presence','motion'].includes(event.payload?.attributes?.device_class||device.attributes?.device_class);
    const describe=(value,field)=>presenceSensor&&field==='state'&&['on','off'].includes(value)?(value==='on'?'检测到人':'未检测到人'):display(value,field);
    let label;
    if (device && event.changes?.removed?.after === true) label = device.name+' · 已从 HA 移除';
    else if (device) label = device.name + (changes.length ? ' · '+changes.map(change=>(change.field === 'state' ? '' : (changeNames[change.field] || change.field)+' ')+describe(change.from,change.field)+' → '+describe(change.to,change.field)).join('；') : householdPerson ? ' · 在家状态变化' : ' · 设备状态变化');
    else if (event.type === 'space.occupancy.observed') label = event.payload?.active === true ? '检测到有人' : event.payload?.active === false ? '收到无人观察' : '人员状态待确认';
    else if (event.type === 'activity.observed') label = '活动观察 · '+safeText(event.payload?.label || '待确认活动');
    else label = (personMap.get(personId)?.name || '人员')+' · 收到身份或位置观察';
    const runId = event.runId || event.payload?.runId;
    const system = ['system','automation','device-actions'].includes(event.source?.adapter) && typeof runId === 'string' && !!runId && event.type === 'device.action.verified';
    summaries.push({id:safeText(key,160),type:event.type,roomId,...(entityId ? {entityId} : {}),...(personId ? {personId} : {}),occurredAt:at,receivedAt,label:safeText(label,500),changes,actor:system ? 'system' : 'unknown',...(system ? {runId:safeText(runId,100)} : {})});
  }
  return summaries.sort((a,b)=>b.occurredAt-a.occurredAt || b.receivedAt-a.receivedAt || a.id.localeCompare(b.id));
}

// Display-only policy. Raw recentChanges remains available to history and agents.
const ENVIRONMENT_CHANGES = {
  temperature:{threshold:.5,unit:'°C'},humidity:{threshold:5,unit:'%'},
  carbon_dioxide:{threshold:100,unit:'ppm'},pm25:{threshold:5,unit:'µg/m³'},
  illuminance:{threshold:50,unit:'lx'}
};
const SAFETY_CLASSES = new Set(['smoke','moisture','gas','carbon_monoxide','safety','problem','tamper','heat','battery']);
const BINARY_CLASSES = new Set([...SAFETY_CLASSES,'motion','occupancy','presence','door','window','opening','lock','connectivity']);
const FUNCTIONAL_DOMAINS = new Set(['light','cover','climate','fan','switch','media_player','lock','alarm_control_panel','vacuum','humidifier','water_heater','siren','valve','person']);
function householdActivity(changes, directory, events) {
  const eventMap = new Map(events.map(e=>[e.id,e]));
  const rows = [], groups = new Map();
  const number = value => typeof value==='number' ? (Number.isFinite(value)?value:null) : typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value)) ? Number(value) : null;
  const formatted = (value,field,unit) => {
    if (value===null||value===undefined) return '未知';
    if(field==='brightness')return Math.round(Number(value)/255*100)+'%';
    const n=number(value);
    if(n!==null)return new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(n)+(unit||(['current_position','current_tilt_position','percentage','humidity'].includes(field)?'%':''));
    return display(value,field);
  };
  for(const row of [...changes].reverse()) {
    if(!row.entityId){rows.push({...row,category:row.type.startsWith('person.')||row.type.startsWith('space.')?'people':'activity'});continue;}
    const entry=directory.get(row.entityId)||{}, event=eventMap.get(row.id), domain=row.entityId.split('.')[0];
    const metadata={...entry.attributes,...event?.payload?.attributes,...event?.payload?.new_state?.attributes};
    const kind=metadata.device_class, eventAttributes=event?.payload?.new_state?.attributes||event?.payload?.attributes;
    const category=eventAttributes&&Object.hasOwn(eventAttributes,'entity_category')?eventAttributes.entity_category:entry.entity_category??entry.attributes?.entity_category;
    const stateChange=row.changes.find(c=>c.field==='state');
    const safety=domain==='binary_sensor'&&SAFETY_CLASSES.has(kind);
    const availability=stateChange&&[stateChange.from,stateChange.to].some(v=>['unavailable','unknown'].includes(v));
    const removed=['device.removed','device.state.removed'].includes(row.type)||event?.changes?.removed?.after===true;
    const meaningful=FUNCTIONAL_DOMAINS.has(domain)||domain==='binary_sensor'&&BINARY_CLASSES.has(kind)||domain==='sensor'&&Boolean(ENVIRONMENT_CHANGES[kind]);
    if(safety||meaningful&&(availability||removed)){
      const name=safeText(entry.attributes?.friendly_name||row.label.split(' · ')[0]);
      const value=removed?'已从 HA 移除':availability?stateChange.to==='unavailable'?'设备离线':stateChange.to==='unknown'?'状态待确认':'状态恢复':stateChange?.to==='on'?'触发告警':stateChange?.to==='off'?'告警解除':null;
      rows.push({...row,label:value?name+' · '+value:row.label,category:'alert'});continue;
    }
    if(category==='diagnostic'||category==='config')continue;
    const environmental=domain==='sensor'&&ENVIRONMENT_CHANGES[kind];
    if(!FUNCTIONAL_DOMAINS.has(domain)&&!(domain==='binary_sensor'&&BINARY_CLASSES.has(kind))&&!environmental)continue;
    const name=safeText(entry.attributes?.friendly_name||row.label.split(' · ')[0]);
    const metrics=row.changes.filter(c=>environmental?c.field==='state':!['unit_of_measurement','device_class'].includes(c.field));
    if(!metrics.length)continue;
    for(const change of metrics){
      const metric=environmental||(change.field==='current_temperature'?ENVIRONMENT_CHANGES.temperature:change.field==='humidity'?ENVIRONMENT_CHANGES.humidity:null);
      const unit=change.field==='state'?metadata.unit_of_measurement||metric?.unit:change.field==='current_temperature'||change.field==='temperature'?metadata.temperature_unit||'°C':change.field==='color_temp_kelvin'?' K':'';
      const label=()=>{
        let value=formatted(change.to,change.field,unit);
        if(domain==='binary_sensor'&&change.field==='state'){
          const on=change.to==='on';
          value=kind==='motion'?(on?'检测到移动':'未检测到移动'):['presence','occupancy'].includes(kind)?(on?'检测到有人':'未检测到存在'):['door','window','opening'].includes(kind)?(on?'已打开':'已关闭'):kind==='connectivity'?(on?'连接恢复':'连接中断'):value;
        }
        return name+' · '+(change.field==='state'?'':(changeNames[change.field]||change.field)+' ')+value;
      };
      const item={...row,changes:[{...change}],label:label(),category:metric?'environment':domain==='person'?'people':'device'};
      if(metric){
        const from=number(change.from), to=number(change.to);
        if(from===null||to===null){if(change.from!==change.to)rows.push(item);continue;}
        const source=JSON.stringify(event?.source||{}),key=[row.entityId,change.field,kind,unit,source].join('|'),prior=groups.get(key);
        if(prior&&row.occurredAt-prior.firstAt<=120000&&row.occurredAt>=prior.occurredAt){prior.changes[0].to=change.to;prior.label=item.label;prior.occurredAt=row.occurredAt;prior.receivedAt=row.receivedAt;prior.id=row.id;prior.count++;}
        else{const group={...item,firstAt:row.occurredAt,count:1,threshold:unit==='°F'?.9:metric.threshold};groups.set(key,group);rows.push(group);}
      }else if(['brightness','current_position','current_tilt_position','percentage','rgb_color','color_temp_kelvin'].includes(change.field)){
        const key=[row.entityId,change.field,JSON.stringify(event?.source||{})].join('|'),prior=groups.get(key);
        const direction=number(change.from)!==null&&number(change.to)!==null?Math.sign(number(change.to)-number(change.from)):null;
        if(direction!==null&&prior&&prior.direction===direction&&row.occurredAt-prior.firstAt<=10000&&row.occurredAt>=prior.occurredAt){prior.changes[0].to=change.to;prior.label=item.label;prior.occurredAt=row.occurredAt;prior.receivedAt=row.receivedAt;prior.id=row.id;prior.count++;}
        else{const group={...item,firstAt:row.occurredAt,count:1,direction};groups.set(key,group);rows.push(group);}
      }else rows.push(item);
    }
  }
  return rows.filter(row=>row.threshold===undefined||Math.abs(number(row.changes[0].to)-number(row.changes[0].from))>=row.threshold)
    .sort((a,b)=>b.occurredAt-a.occurredAt||b.receivedAt-a.receivedAt||a.id.localeCompare(b.id))
    .map(({firstAt,threshold,direction,...row})=>row);
}

function projectHouseholdContext({layout = {},catalog = {},household = {},events = [],now = Date.now(),realtime} = {}) {
  if (!Number.isFinite(now)) throw Error('Household observation time must be finite');
  const status = realtime?.status || realtime || {};
  const snapshotAt = timestamp(status.snapshotVerifiedAt);
  const snapshotFresh = status.snapshotAvailable === true && freshness(snapshotAt,now) === 'fresh' && status.sourceReady !== false;
  // A successful, current REST snapshot can confirm facts while the event
  // transport reconnects; it cannot bypass an explicit source-identity fence.
  const eventOffline = status.connected === false || status.authenticated === false || status.sourceReady === false;
  const disconnected = !snapshotFresh && (eventOffline || status.snapshotAvailable === false && status.authenticated !== true);
  const rooms = (Array.isArray(layout.rooms) ? layout.rooms : []).filter(room=>typeof room?.id === 'string').map(room=>({id:room.id,name:safeText(room.name || room.id),spaceId:typeof room.spaceId === 'string' ? room.spaceId : null,geometry:geometry(room),devices:[],people:[],activities:[],environment:{},recentChanges:[]}));
  const placements = new Map((Array.isArray(layout.devices) ? layout.devices : []).filter(row=>typeof row?.entityId === 'string').map(row=>[row.entityId,row]));
  const hidden = new Set(layout.hiddenDevices || []), directory = new Map();
  for (const device of catalog.devices || []) if (entityIdentifier(device?.entity_id)) directory.set(device.entity_id,device);
  // The normal control catalog deliberately excludes person entities. Retain
  // their independently observed household presence without inventing controls
  // or turning a friendly name into an account/member binding.
  for (const [id,person] of Object.entries(household.devices || {})) {
    if (entityIdentifier(id) && id.startsWith('person.') && !directory.has(id)) directory.set(id,{entity_id:id,attributes:{friendly_name:person?.name || id}});
  }
  for (const id of placements.keys()) if (!directory.has(id)) directory.set(id,{entity_id:id,missing:true});
  const devices = [];
  for (const [entityId,entry] of directory) {
    const observed = household.devices?.[entityId], at = clock(observed), fresh = freshness(at,now,observed?.state?.expiresAt,disconnected || entry.missing === true);
    const raw = typeof observed?.state === 'object' ? observed.state.value : observed?.state;
    const known = fresh === 'fresh' && typeof raw === 'string' && !['unknown','unavailable','none','null',''].includes(raw) && observed?.available !== false;
    const placement = placements.get(entityId), placedRoom = placement && rooms.some(room=>room.id === placement.roomId) ? placement.roomId : null;
    const registryRoom = uniqueRoom(rooms,explicitSpace(entry));
    const manual = placedRoom && placement.inferredPosition !== true;
    const conflict = placedRoom && placement.inferredPosition === true && registryRoom && registryRoom !== placedRoom;
    const roomId = manual ? placedRoom : conflict ? null : registryRoom || placedRoom;
    const device = {entityId,name:safeText(entry.attributes?.friendly_name || observed?.name || entityId),domain:entityId.split('.')[0],roomId,spaceId:explicitSpace(entry),membership:manual ? 'saved-layout' : conflict ? 'conflict' : registryRoom ? 'device-registry' : placedRoom ? 'inferred' : 'unassigned',position:placement && placedRoom && [placement.x,placement.z].every(Number.isFinite) ? {x:placement.x,z:placement.z,...(Number.isFinite(placement.y) ? {y:placement.y} : {}),...(Number.isFinite(placement.rotation) ? {rotation:placement.rotation} : {}),provenance:placement.inferredPosition === true ? 'inferred' : 'user'} : null,state:known ? raw : 'unknown',freshness:fresh,available:known,observedAt:at,expiresAt:displayExpiry(at,observed?.state?.expiresAt),attributes:known ? attributes(observed?.attributes) : {},source:'ha',displayed:!hidden.has(entityId)&&placement?.featured!==false};
    devices.push(device);
    const room = rooms.find(room=>room.id === roomId);if (room) room.devices.push(device);
  }
  devices.sort((a,b)=>a.entityId.localeCompare(b.entityId));
  const people = [];
  for (const device of devices.filter(device=>device.domain === 'person')) {
    const presence = device.available ? device.state === 'home' ? 'home' : device.state === 'not_home' ? 'away' : 'unknown' : 'unknown';
    people.push({id:device.entityId,name:device.name,source:'ha-person',presence,roomId:null,freshness:device.freshness,observedAt:device.observedAt,expiresAt:device.expiresAt,identity:{status:'ha-configured',confidence:device.available ? 1 : 0},reason:'HA人员实体仅表示在家状态，不证明具体房间或账号身份'});
  }
  for (const [id,input] of Object.entries(household.people || {})) {
    const identity = input?.identity;
    const identityState = projectValue(identity,{now,disconnected,allowed:undefined});
    const valid = identityState.freshness === 'fresh' && identityState.value !== 'unknown' && identityState.confidence > 0;
    const sourceIds = new Set(factSources(identity).map(source=>source.eventId).filter(Boolean));
    const matchedLocations = events.filter(event=>event?.type === 'person.identity.observed' && (event.personId || event.payload?.personId) === id && sourceIds.has(event.id)).sort((a,b)=>(timestamp(b.receivedAt)||0)-(timestamp(a.receivedAt)||0));
    const locations = valid ? matchedLocations.filter(event=>freshness(timestamp(event.receivedAt),now,identity?.expiresAt) === 'fresh') : [];
    const location = locations[0], candidateRoom = location ? uniqueRoom(rooms,location.spaceId) : null;
    const locationConflict = Boolean(input?.spaceId) && uniqueRoom(rooms,input.spaceId) !== candidateRoom;
    const ambiguous = locations.length > 1 && locations[0].receivedAt === locations[1].receivedAt && locations[0].spaceId !== locations[1].spaceId;
    const identityExpiry = displayExpiry(identityState.observedAt,identityState.expiresAt);
    const locationBasis = location || matchedLocations.find(event=>timestamp(event.receivedAt) !== null && timestamp(event.receivedAt) <= now);
    const locationExpiry = locationBasis ? displayExpiry(timestamp(locationBasis.receivedAt),identity?.expiresAt) : null;
    const expiresAt = identityExpiry === null ? null : Math.min(identityExpiry,locationExpiry ?? Infinity);
    const displayFreshness = identityState.freshness === 'fresh' && expiresAt !== null && expiresAt <= now ? 'stale' : identityState.freshness;
    people.push({id,name:safeText(input?.name || id),source:'identity-observation',presence:'unknown',roomId:valid && !ambiguous && !locationConflict ? candidateRoom : null,freshness:displayFreshness,observedAt:identityState.observedAt,expiresAt,identity:{status:valid ? 'inferred' : 'unknown',confidence:valid ? identityState.confidence : 0},reason:valid ? '身份观察，不作为登录或执行授权' : '没有新鲜身份观察'});
  }
  people.sort((a,b)=>a.id.localeCompare(b.id));
  for (const room of rooms) {
    room.devices.sort((a,b)=>a.entityId.localeCompare(b.entityId));
    const state = roomState(household,room);
    room.sensorEvidence = projectSensorSpatialEvidence({state,room:layout.rooms.find(saved=>saved.id===room.id),layout,now,disconnected});
    room.occupancy = projectValue(state?.occupancy,{now,disconnected,allowed:['occupied','vacant'],label:(value,reason)=>value === 'occupied' ? '有人' : value === 'vacant' ? '无人' : reason === 'conflict' ? '证据冲突' : '待确认'});
    room.occupancy.peopleConfirmed = state?.occupancy?.peopleConfirmed === true;
    room.occupancy.targetKind = room.occupancy.peopleConfirmed ? 'person' : ['cat','dog'].includes(state?.occupancy?.targetKind) ? state.occupancy.targetKind : 'unknown-object';
    const phase = state?.occupancy?.phase;
    if (['presence','motion-active','motion-held','absence-pending','vacant','conflict','unknown'].includes(phase)) {
      room.occupancy.phase = phase;
      if (room.occupancy.freshness === 'fresh' && room.occupancy.reason !== 'source-unavailable') {
        if (room.occupancy.value === 'occupied' && phase === 'motion-held') room.occupancy.label = '可能仍有人';
        if (room.occupancy.value === 'unknown' && phase === 'absence-pending') room.occupancy.label = '等待离开确认';
      }
    }
    if(room.occupancy.value==='occupied'&&!room.occupancy.peopleConfirmed)room.occupancy.label=room.occupancy.targetKind==='cat'?'检测到猫':room.occupancy.targetKind==='dog'?'检测到狗':phase==='motion-active'?'检测到活动':phase==='motion-held'?'活动待确认':'检测到持续存在';
    room.people = people.filter(person=>person.roomId === room.id);
    for (const [metric,value] of Object.entries(state?.environment || {})) {
      if (!['temperature','humidity','illuminance','co2','pm25','noise','air_quality'].includes(metric)) continue;
      room.environment[metric] = {...projectValue(value,{now,disconnected,fallback:null}),unit:safeText(value?.unit,30)};
    }
    for (const activity of values(household.activities)) {
      if (uniqueRoom(rooms,activity?.spaceId) !== room.id) continue;
      const label = projectValue(activity.label,{now,disconnected});
      if (label.value === 'unknown' || label.freshness !== 'fresh') continue;
      room.activities.push({id:safeText(activity.id,100),label:safeText(label.value),kind:'inference',confidence:label.confidence,freshness:label.freshness,observedAt:label.observedAt,expiresAt:displayExpiry(label.observedAt,label.expiresAt),...(typeof activity.personId === 'string' ? {personId:activity.personId} : {})});
    }
  }
  const changes = recentChanges(Array.isArray(events) ? events : [],rooms,devices,people,now);
  const activityChanges = householdActivity(changes,directory,events);
  for (const room of rooms) { room.recentChanges = changes.filter(change=>change.roomId === room.id).slice(0,20); room.activityChanges=activityChanges.filter(change=>change.roomId===room.id).slice(0,20); }
  const result = {version:1,rooms,devices,people,recentChanges:changes.slice(0,100),activityChanges:activityChanges.slice(0,100),connection:{state:disconnected ? 'offline' : snapshotFresh || status.connected === true && status.authenticated === true ? 'online' : 'unknown',transport:snapshotFresh && eventOffline ? 'snapshot' : status.connected === true && status.authenticated === true ? 'events' : 'unknown'},coverage:{rooms:rooms.length,devices:devices.length,unassignedDevices:devices.filter(device=>!device.roomId).length,positionedDevices:devices.filter(device=>device.position).length,freshDevices:devices.filter(device=>device.freshness === 'fresh'&&device.available).length,unknownDevices:devices.filter(device=>!device.available).length,identifiedRoomPeople:people.filter(person=>person.roomId).length,haPeople:people.filter(person=>person.source === 'ha-person').length}};
  return {...result,revision:hash(result),generatedAt:now};
}

module.exports = {projectHouseholdContext,householdActivity};
