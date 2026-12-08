const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {writeJsonAtomic}=require('../atomic-json');
const {SpaceRegistry}=require('../spatial-intelligence');
const {sourceConfig}=require('../space-sources');
const MAX_BYTES=16*1024*1024;
const hash=value=>createHash('sha256').update(value).digest('hex');
function stable(value){
  if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')+'}';
  return JSON.stringify(value);
}
const text=value=>typeof value==='string'&&value.length>0&&value.length<=255;
const entityId=value=>text(value)&&/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const fail=(message,status=503)=>Object.assign(Error(message),{status,authorityAvailable:false});
function sync(value){if(value&&typeof value.then==='function'){value.catch?.(()=>{});throw fail('HA空间核对依赖必须同步完成')}return value}
function own(value){return Object.fromEntries(Object.entries(value))}
function createHaSpaceReconciliation({registry,dataDir,invalidateGrants,onChanged,getSourceIdentity}){
  if(!(registry instanceof SpaceRegistry)||typeof dataDir!=='string')throw fail('HA空间核对服务配置无效');
  for(const callback of [invalidateGrants,onChanged,getSourceIdentity])if(typeof callback!=='function'||callback.constructor.name==='AsyncFunction')throw fail('HA空间核对依赖必须同步配置');
  const file=path.join(dataDir,'ha-space-source.json');
  let busy=false,phase='idle',lastAccepted=null,lastObserved=null,lastEntityIds=[];
  function sourceHash(){let value;try{value=sync(getSourceIdentity())}catch{throw fail('HA来源身份暂时无法核对')}if(typeof value!=='string'||!value||value.length>16384)throw fail('HA来源身份暂时无法核对');return hash(value)}
  function configHash(){
    const config=sourceConfig(registry);
    const referenced=new Set([...Object.values(config.areaBindings),...Object.values(registry.bindings),...Object.keys(registry.environmentSources)]);
    const rooms=config.rooms.filter(room=>referenced.has(room.id)||referenced.has(room.name))
      .map(({id,name})=>({id,name})).sort((a,b)=>a.id.localeCompare(b.id));
    return hash(stable({rooms,areaBindings:config.areaBindings,managedAreas:config.managedAreas,bindings:registry.bindings,environmentSources:registry.environmentSources}));
  }
  function validateRecord(record){
    if(!record||record.version!==1||!digest(record.sourceHash)||!digest(record.configHash)||!digest(record.checksum)||(typeof record.acceptedAt!=='string'||!Number.isFinite(Date.parse(record.acceptedAt)))||!Array.isArray(record.areas)||record.areas.length>1000||!Array.isArray(record.entities)||record.entities.length>50000)throw Error();
    if(Object.keys(record).some(key=>!['version','sourceHash','configHash','areas','entities','acceptedAt','checksum'].includes(key)))throw Error();
    const {checksum,...body}=record;if(hash(stable(body))!==checksum)throw Error();
    const areas=new Set(),entities=new Set();
    for(const area of record.areas){if(!text(area.id)||!text(area.name)||areas.has(area.id)||Object.keys(area).some(key=>!['id','name'].includes(key)))throw Error();areas.add(area.id)}
    for(const entity of record.entities){
      if(!entityId(entity.entityId)||entities.has(entity.entityId)||(entity.areaId!==null&&!text(entity.areaId))||typeof entity.available!=='boolean'||
        (entity.available?(!text(entity.spaceId)||!text(entity.spaceName)||!['user-binding','ha-registry','ha-area'].includes(entity.provenance)):(entity.spaceId!==null||entity.spaceName!==null||entity.provenance!==null))||
        Object.keys(entity).some(key=>!['entityId','areaId','spaceId','spaceName','available','provenance'].includes(key)))throw Error();
      entities.add(entity.entityId);
    }
    return record;
  }
  function load(){
    let raw;
    try{const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_BYTES)return {status:'corrupt',record:null};raw=fs.readFileSync(file)}catch(error){return {status:error.code==='ENOENT'?'missing':'io-error',record:null}}
    try{return {status:'valid',record:validateRecord(JSON.parse(raw.toString('utf8')))}}catch{return {status:'corrupt',record:null,raw}}
  }
  let stored=load();
  if(stored.record){lastAccepted=stored.record;lastEntityIds=stored.record.entities.map(entity=>entity.entityId)}
  function cloneRegistry(){try{return Object.assign(Object.create(Object.getPrototypeOf(registry)),structuredClone(own(registry)))}catch{throw fail('HA空间状态不能安全准备')}}
  function unavailable(){
    for(const [id,area] of registry.haBindings)registry.lastKnownHaBindings.set(id,area);
    registry.haRooms=[];registry.haBindings=new Map();registry.registrySynced=false;
  }
  function notify(value){try{if(sync(onChanged(value))===false)throw Error()}catch{unavailable();phase='failed';throw fail('HA空间事实清理未完成，当前来源仍不可用')}}
  function projection(target,ids,source,config){
    const entities=[...new Set([...ids,...Object.keys(target.bindings)])].sort().map(id=>{
      if(!entityId(id))throw fail('HA实体目录格式无效');
      const resolved=target.resolve({entity_id:id});
      const authoritative=resolved&&['user-binding','ha-registry','ha-area'].includes(resolved.provenance)&&resolved.registryId&&resolved.sourceArea?.available!==false;
      return {entityId:id,areaId:target.haBindings.get(id)||null,spaceId:authoritative?resolved.registryId:null,spaceName:authoritative?resolved.name:null,available:Boolean(authoritative),provenance:authoritative?resolved.provenance:null};
    });
    const body={version:1,sourceHash:source,configHash:config,areas:target.haRooms.map(({id,name})=>({id,name})).sort((a,b)=>a.id.localeCompare(b.id)),entities,acceptedAt:new Date().toISOString()};
    return {...body,checksum:hash(stable(body))};
  }
  function suspend(){
    const loaded=load(),trusted=loaded.record||lastAccepted;
    let source,identityError;
    try{source=sourceHash()}catch(error){identityError=error}
    try{
      lastObserved=projection(cloneRegistry(),[...lastEntityIds,...registry.haBindings.keys()],source||'0'.repeat(64),configHash());
      lastEntityIds=lastObserved.entities.map(entity=>entity.entityId);
    }finally{unavailable()}
    stored=loaded;phase='pending';
    const sourceVerified=Boolean(source&&trusted&&trusted.sourceHash===source);
    let notificationError;
    try{notify({phase,authorityAvailable:false,sourceVerified})}catch(error){notificationError=error}
    let invalidated=false,attempted=false;
    if(!sourceVerified){
      const affected=scopeSet();related(affected,trusted);related(affected,lastObserved);
      const impact={affectedSpaceIds:[...affected.ids].sort(),affectedSpaceNames:[...affected.names].sort()};
      if(impact.affectedSpaceIds.length||impact.affectedSpaceNames.length){
        attempted=true;
        try{if(sync(invalidateGrants({...impact,reason:'ha-source-identity-unverified'}))===false)throw Error();invalidated=true}
        catch{const error=fail('HA来源身份撤权未完成，当前来源仍不可用');error.grantsInvalidationAttempted=true;error.reauthorizationRequired=true;throw error}
      }
    }
    const problem=identityError||notificationError;
    if(problem){problem.grantsInvalidated=invalidated;problem.grantsInvalidationAttempted=attempted;problem.reauthorizationRequired=attempted;throw problem}
    return {phase,authorityAvailable:false,baselineStatus:stored.status,sourceVerified,grantsInvalidated:invalidated,grantsInvalidationAttempted:attempted};
  }
  function pending(){
    if(busy)throw fail('正在核对HA空间来源',409);
    busy=true;
    try{return suspend()}
    catch(error){unavailable();phase='failed';try{notify({phase,authorityAvailable:false,sourceVerified:false})}catch{}throw error}
    finally{busy=false}
  }
  function failed(){
    if(busy)throw fail('正在核对HA空间来源',409);
    unavailable();phase='failed';notify({phase,authorityAvailable:false});return {phase,authorityAvailable:false,baselineStatus:stored.status};
  }
  function normalized(input){
    if(!input||!Array.isArray(input.areas)||!Array.isArray(input.devices)||!Array.isArray(input.entities)||input.areas.length>1000||input.devices.length>50000||input.entities.length>50000)throw fail('HA空间目录无效');
    const seenAreas=new Set(),seenDevices=new Set(),seenEntities=new Set();
    return {
      areas:input.areas.map(area=>{if(!text(area?.area_id)||!text(area.name)||seenAreas.has(area.area_id))throw fail('HA空间目录无效');seenAreas.add(area.area_id);return {area_id:area.area_id,name:area.name}}),
      devices:input.devices.map(device=>{if(!text(device?.id)||seenDevices.has(device.id)||(device.area_id!=null&&!text(device.area_id)))throw fail('HA设备归属目录无效');seenDevices.add(device.id);return {id:device.id,area_id:device.area_id||null}}),
      entities:input.entities.map(entity=>{if(!entityId(entity?.entity_id)||seenEntities.has(entity.entity_id)||(entity.area_id!=null&&!text(entity.area_id))||(entity.device_id!=null&&!text(entity.device_id)))throw fail('HA实体归属目录无效');seenEntities.add(entity.entity_id);return {entity_id:entity.entity_id,area_id:entity.area_id||null,device_id:entity.device_id||null}}),
    };
  }
  function scopeSet(){return {ids:new Set(),names:new Set()}}
  function addScope(result,row,record){
    if(!row?.available)return;
    result.ids.add(row.spaceId);result.names.add(row.spaceName);
    if(row.areaId){result.ids.add(row.areaId);const area=record.areas.find(area=>area.id===row.areaId);if(area)result.names.add(area.name)}
  }
  function related(result,record){
    if(!record)return;
    for(const row of record.entities)addScope(result,row,record);
    for(const area of record.areas){
      const owner=registry.areaOwner(area.id),room=registry.rooms.find(room=>room.id===owner);
      if(!registry.managedAreas||room){result.ids.add(area.id);result.names.add(area.name);if(room){result.ids.add(room.id);result.names.add(room.name)}}
    }
    for(const owner of Object.values(registry.areaBindings)){const room=registry.rooms.find(room=>room.id===owner);if(room){result.ids.add(room.id);result.names.add(room.name)}}
  }
  function areaScopes(record){
    const scopes=new Map();
    for(const area of record.areas){
      const owner=registry.areaOwner(area.id),room=registry.rooms.find(room=>room.id===owner);
      if(registry.managedAreas&&!room)continue;
      const id=room?.id||area.id,name=room?.name||area.name;
      if(!scopes.has(id))scopes.set(id,{id,name,areas:[]});
      scopes.get(id).areas.push(area);
    }
    return scopes;
  }
  function difference(before,after,resetReason){
    const affected=scopeSet();
    if(resetReason){related(affected,before);related(affected,after)}else{
      const old=new Map(before.entities.map(entity=>[entity.entityId,entity])),next=new Map(after.entities.map(entity=>[entity.entityId,entity]));
      for(const id of new Set([...old.keys(),...next.keys()])){
        const left=old.get(id),right=next.get(id);
        if(stable([left?.available||false,left?.spaceId||null,left?.spaceName||null])!==stable([right?.available||false,right?.spaceId||null,right?.spaceName||null])){addScope(affected,left,before);addScope(affected,right,after)}
      }
      const oldSpaces=areaScopes(before),newSpaces=areaScopes(after);
      for(const id of new Set([...oldSpaces.keys(),...newSpaces.keys()])){
        const left=oldSpaces.get(id),right=newSpaces.get(id);
        if(Boolean(left)!==Boolean(right)||left?.name!==right?.name)for(const space of [left,right])if(space){
          affected.ids.add(space.id);affected.names.add(space.name);
          for(const area of space.areas){affected.ids.add(area.id);affected.names.add(area.name)}
        }
      }
    }
    return {affectedSpaceIds:[...affected.ids].sort(),affectedSpaceNames:[...affected.names].sort()};
  }
  function persist(record,loaded){
    try{
      fs.mkdirSync(dataDir,{recursive:true,mode:0o700});fs.chmodSync(dataDir,0o700);
      if(loaded.status==='io-error'||(loaded.status==='corrupt'&&!loaded.raw))throw Error();
      if(loaded.status==='corrupt'){
        const isolated=file+'.corrupt-'+hash(loaded.raw).slice(0,16);
        if(!fs.existsSync(isolated)){fs.copyFileSync(file,isolated,fs.constants.COPYFILE_EXCL);fs.chmodSync(isolated,0o600)}
      }
      if(Buffer.byteLength(JSON.stringify(record))>MAX_BYTES)throw Error();
      writeJsonAtomic(file,record);fs.chmodSync(file,0o600);
    }catch{throw fail('HA空间对照暂时无法保存，当前来源仍不可用')}
  }
  function accept(input){
    if(busy)throw fail('正在核对HA空间来源',409);
    busy=true;let invalidated=false,attempted=false;
    try{
      const suspension=suspend();invalidated=suspension.grantsInvalidated;attempted=suspension.grantsInvalidationAttempted;stored=load();
      const source=sourceHash(),config=configHash(),next=cloneRegistry(),directory=normalized(input);
      next.syncHaRegistry(directory);
      const record=projection(next,directory.entities.map(entity=>entity.entity_id),source,config);
      const previous=stored.record||lastAccepted||lastObserved;
      const resetReason=stored.status!=='valid'?stored.status:stored.record.sourceHash!==source?'source-changed':stored.record.configHash!==config?'config-changed':null;
      const affected=difference(previous,record,resetReason);
      const comparable=value=>value?stable({sourceHash:value.sourceHash,configHash:value.configHash,areas:value.areas,entities:value.entities}):null;
      const changed=comparable(previous)!==comparable(record);
      if(affected.affectedSpaceIds.length||affected.affectedSpaceNames.length){
        attempted=true;try{if(sync(invalidateGrants({...affected,reason:'ha-space-registry-changed'}))===false)throw Error()}catch{throw fail('HA空间授权撤销未完成，当前来源仍不可用')}
        invalidated=true;
      }
      if(sourceHash()!==source||configHash()!==config)throw fail('HA连接或空间配置已改变，请重新核对',409);
      persist(record,stored);
      Object.assign(registry,own(next));
      notify({phase:'accepted',authorityAvailable:true,...affected,grantsInvalidated:invalidated,resetReason,changed});
      lastAccepted=record;lastEntityIds=record.entities.map(entity=>entity.entityId);stored={status:'valid',record};phase='accepted';
      return {phase,authorityAvailable:true,...affected,grantsInvalidated:invalidated,baselineStatus:'valid',resetReason,changed};
    }catch(error){unavailable();phase='failed';try{notify({phase,authorityAvailable:false,sourceVerified:false})}catch{}error.authorityAvailable=false;error.grantsInvalidated=invalidated||error.grantsInvalidated===true;error.grantsInvalidationAttempted=attempted||error.grantsInvalidationAttempted===true;error.reauthorizationRequired=error.grantsInvalidationAttempted;throw error}
    finally{busy=false}
  }
  function rebase(){
    if(busy)throw fail('正在核对HA空间来源',409);
    busy=true;
    try{
      const loaded=load(),source=sourceHash(),config=configHash();
      if(!loaded.record||loaded.record.sourceHash!==source)throw fail('没有可安全重建的HA空间对照');
      const next=cloneRegistry();
      if(!registry.registrySynced)next.syncHaRegistry({areas:loaded.record.areas.map(area=>({area_id:area.id,name:area.name})),devices:[],entities:loaded.record.entities.map(entity=>({entity_id:entity.entityId,area_id:entity.areaId}))});
      const record=projection(next,loaded.record.entities.map(entity=>entity.entityId),source,config);
      persist(record,loaded);lastAccepted=record;lastEntityIds=record.entities.map(entity=>entity.entityId);stored={status:'valid',record};
      return {phase:'rebased',authorityAvailable:registry.registrySynced,baselineStatus:'valid'};
    }catch(error){unavailable();phase='failed';try{notify({phase,authorityAvailable:false,sourceVerified:false})}catch{}throw error}finally{busy=false}
  }
  return {pending,accept,failed,rebase};
}
module.exports={createHaSpaceReconciliation};
