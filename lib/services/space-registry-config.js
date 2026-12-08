const fs=require('node:fs');
const {createHmac,randomBytes}=require('node:crypto');
const {writeJsonAtomic}=require('../atomic-json');
const {SpaceRegistry}=require('../spatial-intelligence');
const {sourceConfig,uniqueRoom}=require('../space-sources');
const {addSpace:appendSpace}=require('../space-config');

const reserved=value=>['__proto__','constructor','prototype'].includes(value);
const validEntityId=value=>typeof value==='string'&&value.length<=255&&/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(value)&&!value.split('.').some(reserved);
const dictionary=value=>value&&typeof value==='object'&&!Array.isArray(value);
function failure(message,status=503,extra={}){return Object.assign(Error(message),{status,...extra})}
function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
  return JSON.stringify(value);
}
function revisionOf(document){
  const value=document.spaceRegistry?.revision;
  if(value===undefined)return 0;
  if(!Number.isSafeInteger(value)||value<0)throw failure('空间来源版本损坏，请检查配置');
  return value;
}
function stateOf(document){
  if(!document||typeof document!=='object'||Array.isArray(document)||
    (document.spaceRegistry!==undefined&&(!document.spaceRegistry||typeof document.spaceRegistry!=='object'||Array.isArray(document.spaceRegistry))))throw failure('空间来源配置不可用');
  const settings=document.spaceRegistry||{};
  const bindings=settings.bindings===undefined?{}:settings.bindings,environmentSources=settings.environmentSources===undefined?{}:settings.environmentSources;
  if(!dictionary(bindings)||Object.entries(bindings).some(([id,space])=>!validEntityId(id)||typeof space!=='string'||!space||reserved(space))||
    !dictionary(environmentSources)||Object.entries(environmentSources).some(([space,metrics])=>reserved(space)||!dictionary(metrics)||Object.entries(metrics).some(([metric,id])=>!['temperature','humidity','illuminance'].includes(metric)||!validEntityId(id))))throw failure('设备或环境来源配置损坏，请检查配置');
  return { ...sourceConfig({rooms:document.rooms,areaBindings:settings.areaBindings,managedAreas:settings.managedAreas}),bindings,environmentSources};
}
function owned(object){return Object.fromEntries(Object.entries(object))}
function writable(object){
  return Object.isExtensible(object)&&Object.values(Object.getOwnPropertyDescriptors(object)).every(item=>'value' in item&&item.writable&&item.configurable);
}
function replaceOwned(target,next){
  for(const key of Object.keys(target))if(!Object.hasOwn(next,key))delete target[key];
  Object.assign(target,next);
}
function syncResult(value){
  if(value&&typeof value.then==='function'){
    value.catch?.(()=>{});
    throw failure('空间来源保存依赖必须同步完成');
  }
  return value;
}
function createSpaceRegistryConfig({config,configPath,registry,write=writeJsonAtomic,read=file=>JSON.parse(fs.readFileSync(file,'utf8')),invalidateGrants,onChanged=()=>{},readDevice}){
  if(!(registry instanceof SpaceRegistry)||!config||typeof config!=='object'||Array.isArray(config))throw failure('空间来源写服务未正确配置');
  for(const method of [write,read,onChanged])if(typeof method!=='function'||method.constructor.name==='AsyncFunction')throw failure('空间来源保存依赖必须同步配置');
  stateOf(config);revisionOf(config);
  const secret=randomBytes(32);let saving=false;
  function load(){
    let disk;try{disk=syncResult(read(configPath))}catch{throw failure('空间来源配置暂时无法读取')}
    const memoryState=stateOf(config),diskState=stateOf(disk),runtimeState={...sourceConfig(registry),bindings:registry.bindings,environmentSources:registry.environmentSources};
    const revision=revisionOf(config);
    if(revision!==revisionOf(disk)||canonical(memoryState)!==canonical(diskState)||canonical(memoryState)!==canonical(runtimeState))throw failure('空间来源已在其它位置更新，请重新载入',409);
    return {disk,revision,state:diskState};
  }
  function directory(){
    return {synced:registry.registrySynced,rooms:registry.haRooms,entities:[...registry.haBindings].sort(([a],[b])=>a.localeCompare(b)),history:[...registry.lastKnownHaBindings].sort(([a],[b])=>a.localeCompare(b)),knownAreas:[...registry.knownAreas].sort(([a],[b])=>a.localeCompare(b))};
  }
  function candidate(proposal){
    if(!writable(config)||!writable(registry))throw failure('空间来源配置不能安全更新');
    let clone;
    try{clone=Object.assign(Object.create(Object.getPrototypeOf(registry)),structuredClone(owned(registry)))}catch{throw failure('空间来源运行状态不能安全准备')}
    clone.applySources(proposal);
    return clone;
  }
  function summary(input,proposal,next){
    const before=registry.allRooms(),after=next.allRooms();
    const global=input.operation==='familyScope';
    const target=global?null:uniqueRoom(proposal.rooms,input.spaceId)||proposal.rooms.find(room=>room.id===registry.resolveSpace(input.spaceId)?.id);
    if(!global&&!target)throw failure('预览的家庭空间已改变',409);
    const previous=global?null:registry.rooms.find(room=>room.id===target.id)||registry.resolveSpace(input.spaceId);
    const previousIds=Object.entries(registry.areaBindings).filter(([,owner])=>owner===target?.id).map(([id])=>id);
    const selectedIds=Object.entries(proposal.areaBindings).filter(([,owner])=>owner===target?.id).map(([id])=>id);
    const vanished=before.filter(room=>!after.some(other=>other.id===room.id));
    const availableAreas=registry.sourceAreas().filter(area=>area.available);
    const belongs=(owner,areaId)=>!owner.managedAreas||Boolean(owner.areaOwner(areaId));
    const excluded=availableAreas.filter(area=>belongs(registry,area.id)&&!belongs(next,area.id));
    const included=availableAreas.filter(area=>!belongs(registry,area.id)&&belongs(next,area.id));
    const merged=vanished.filter(room=>availableAreas.some(area=>area.id===room.id)&&next.areaOwner(room.id));
    const removed=vanished.filter(room=>!merged.includes(room)&&(!availableAreas.some(area=>area.id===room.id)||!belongs(next,room.id)));
    const involved=new Set([...previousIds,...selectedIds,...excluded.map(area=>area.id),...included.map(area=>area.id)]);
    const sources=registry.sourceAreas().filter(area=>involved.has(area.id));
    const sourceNames=new Set(sources.map(area=>area.name));
    const aliasRooms=[...registry.rooms,...next.rooms].filter(room=>sourceNames.has(room.name));
    const affectedSpaceIds=[...new Set([target?.id,previous?.id,...involved,...vanished.map(room=>room.id),...aliasRooms.map(room=>room.id)].filter(Boolean))].sort();
    const affectedSpaceNames=[...new Set([target?.name,previous?.name,...sources.map(area=>area.name),...vanished.map(room=>room.name)].filter(Boolean))].sort();
    return {affectedSpaceIds,affectedSpaceNames,proposal:{operation:global?'familyScope':'areas',...(!global?{spaceId:target.id,spaceName:target.name}:{}),managedAreas:proposal.managedAreas,
      addedAreaIds:selectedIds.filter(id=>!previousIds.includes(id)).sort(),removedAreaIds:previousIds.filter(id=>!selectedIds.includes(id)).sort(),
      sourceAreas:sources.map(area=>({...area})),removedSpaceIds:removed.map(room=>room.id).sort(),removedSpaceNames:removed.map(room=>room.name).sort(),
      mergedSpaceIds:merged.map(room=>room.id).sort(),mergedSpaceNames:merged.map(room=>room.name).sort(),
      excludedAreaIds:excluded.map(area=>area.id).sort(),excludedAreaNames:excluded.map(area=>area.name).filter(Boolean).sort(),
      includedAreaIds:included.map(area=>area.id).sort(),includedAreaNames:included.map(area=>area.name).filter(Boolean).sort(),requiresReauthorization:true}};
  }
  function prepare(input,current){
    if(!input||!Number.isSafeInteger(input.revision)||input.revision<0)throw failure('请提供有效的空间来源版本',400);
    if(input.revision!==current.revision)throw failure('空间来源版本已更新，请重新预览',409);
    const operation=input.operation===undefined?'areas':input.operation;
    let proposal;
    if(operation==='familyScope'){
      parameters(input,['operation','managedAreas','revision','previewToken']);
      if(typeof input.managedAreas!=='boolean')throw failure('请选择明确的家庭范围模式',400);
      proposal=registry.prepareFamilyScope({managedAreas:input.managedAreas});
    }else if(operation==='areas'){
      parameters(input,['operation','spaceId','areaIds','managedAreas','revision','previewToken']);
      if(input.managedAreas!==undefined){
        if(typeof input.managedAreas!=='boolean')throw failure('家庭范围模式无效',400);
        if(input.managedAreas!==registry.managedAreas)throw failure('家庭范围需通过独立全局操作修改，请重新核对',409);
      }
      proposal=registry.prepareAreaBindings({spaceId:input.spaceId,areaIds:input.areaIds,managedAreas:registry.managedAreas});
    }else throw failure('空间来源操作无效',400);
    const next=candidate(proposal),details=summary(input,proposal,next);
    const noChange=canonical(proposal)===canonical(sourceConfig(registry));
    details.proposal.noChange=noChange;details.proposal.requiresReauthorization=!noChange;
    const token=createHmac('sha256',secret).update(canonical({operation,revision:current.revision,state:current.state,directory:directory(),proposal})).digest('hex');
    return {proposal,next,details,noChange,previewToken:token};
  }
  function view(){const current=load();return {revision:current.revision,...registry.snapshot()}}
  function preview(input){const current=load(),prepared=prepare(input,current);return {revision:current.revision,previewToken:prepared.previewToken,...prepared.details}}
  function persist(current,next,details,{invalidate=false,notify=true}={}){
    const document=structuredClone(current.disk),revision=current.revision+1;
    document.rooms=structuredClone(next.rooms);
    document.spaceRegistry={...(document.spaceRegistry||{}),areaBindings:structuredClone(next.areaBindings),managedAreas:next.managedAreas,
      bindings:structuredClone(next.bindings),environmentSources:structuredClone(next.environmentSources),revision};
    const runtime=owned(next),snapshot=next.snapshot();
    try{syncResult(write(configPath,document))}catch{throw failure('空间来源保存未完成，请检查存储并重新核对')}
    replaceOwned(config,document);replaceOwned(registry,runtime);
    const result={saved:true,revision,registry:snapshot,...details,grantsInvalidated:invalidate,reauthorizationRequired:invalidate};
    if(notify)try{syncResult(onChanged({revision,affectedSpaceIds:result.affectedSpaceIds,affectedSpaceNames:result.affectedSpaceNames,registry:snapshot}))}catch{result.projectionRefreshFailed=true}
    return result;
  }
  function save(input){
    if(saving)throw failure('正在保存空间来源，请稍后重试',409);
    if(typeof input?.previewToken!=='string'||!/^[a-f0-9]{64}$/.test(input.previewToken))throw failure('请先预览并确认空间来源变化',400);
    saving=true;let invalidated=false,attempted=false;
    try{
      const current=load(),prepared=prepare(input,current);
      if(input.previewToken!==prepared.previewToken)throw failure('目录或空间来源已改变，请重新预览',409);
      if(prepared.noChange)return {saved:true,unchanged:true,revision:current.revision,registry:registry.snapshot(),...prepared.details,grantsInvalidated:false,reauthorizationRequired:false};
      if(current.revision===Number.MAX_SAFE_INTEGER)throw failure('空间来源版本不能继续增加');
      if(typeof invalidateGrants!=='function'||invalidateGrants.constructor.name==='AsyncFunction')throw failure('空间授权撤销服务不可用');
      attempted=true;
      try{if(syncResult(invalidateGrants({affectedSpaceIds:prepared.details.affectedSpaceIds,affectedSpaceNames:prepared.details.affectedSpaceNames,reason:'space-sources-changed'}))===false)throw Error()}catch{throw failure('无法完成受影响授权撤销，空间来源尚未保存')}
      invalidated=true;
      // Revocation is synchronous, but callbacks can re-enter other writers or
      // refresh the HA directory. Recheck the full preview before touching disk.
      const latest=load(),rechecked=prepare(input,latest);
      if(input.previewToken!==rechecked.previewToken)throw failure('撤销授权后目录已改变，请重新预览',409);
      return persist(latest,rechecked.next,rechecked.details,{invalidate:true});
    }catch(error){
      error.grantsInvalidationAttempted=attempted;
      error.grantsInvalidated=invalidated;
      error.reauthorizationRequired=attempted;
      throw error;
    }finally{saving=false}
  }
  function optionalRevision(input,current){
    if(input.revision!==undefined){
      if(!Number.isSafeInteger(input.revision)||input.revision<0)throw failure('请提供有效的空间来源版本',400);
      if(input.revision!==current.revision)throw failure('空间来源版本已更新，请重新核对',409);
    }
  }
  function parameters(input,allowed){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.includes(key)))throw failure('空间配置参数无效',400);
  }
  function deviceFor(entityId){
    if(!validEntityId(entityId))throw failure('请选择有效的HA设备实体',400);
    if(typeof readDevice!=='function'||readDevice.constructor.name==='AsyncFunction')throw failure('当前设备目录校验不可用');
    let device;try{device=syncResult(readDevice(entityId))}catch{throw failure('当前设备状态暂时无法核对')}
    if(!device||typeof device!=='object'||Array.isArray(device)||
      ![device.entity_id,device.entityId].some(id=>id===entityId)||[device.entity_id,device.entityId].some(id=>id!==undefined&&id!==entityId))throw failure('设备已不在当前目录，请同步后重新选择',409);
    return {entity_id:entityId,attributes:device.attributes&&typeof device.attributes==='object'&&!Array.isArray(device.attributes)?device.attributes:{}};
  }
  function bindingImpact(previous,target,entityId){
    const historicalId=registry.lastKnownHaBindings.get(entityId),historical=registry.sourceAreas().find(area=>area.id===historicalId)||registry.knownAreas.get(historicalId);
    // Historical source evidence can broaden revocation, never grant a new scope.
    const ids=new Set([previous?.registryId||previous?.id,target.id,previous?.sourceArea?.id,target.sourceArea?.id,historicalId,historical?.spaceId].filter(Boolean));
    const aliases=registry.sourceAreas().filter(area=>ids.has(area.spaceId)||ids.has(area.id));
    return {affectedSpaceIds:[...new Set([...ids,...aliases.map(area=>area.id)])].sort(),affectedSpaceNames:[...new Set([previous?.name,target.name,historical?.name,historical?.spaceName,...aliases.map(area=>area.name)].filter(Boolean))].sort()};
  }
  function prepareBinding(kind,input,current){
    parameters(input,kind==='environment'?['entityId','spaceId','metric','revision']:['entityId','spaceId','revision']);optionalRevision(input,current);
    if(typeof input.spaceId!=='string'||!input.spaceId.trim()||input.spaceId.length>240||reserved(input.spaceId))throw failure('请选择有效的家庭空间',400);
    const device=deviceFor(input.entityId),next=candidate(sourceConfig(registry)),local=uniqueRoom(next.rooms,input.spaceId),target=local?next.descriptor(local):next.resolveSpace(input.spaceId);
    if(!target||reserved(target.id))throw failure('目标家庭空间不存在或有歧义',400);
    const previous=next.resolve(device);let binding;
    if(kind==='environment'){
      if(!['temperature','humidity','illuminance'].includes(input.metric)||!input.entityId.startsWith('sensor.')||device.attributes.device_class!==input.metric)throw failure('请选择支持该环境指标的传感器',400);
      if(!previous||!['user-binding','ha-registry','ha-area'].includes(previous.provenance)||previous.registryId!==target.id||previous.sourceArea?.available===false)throw failure('环境来源必须权威归属于该家庭空间',400);
      binding=next.bindEnvironmentSource(target.id,input.metric,input.entityId);
    }else{
      binding={entityId:input.entityId,spaceId:target.id,spaceName:target.name};
      if(!Object.hasOwn(next.bindings,input.entityId)||previous?.registryId!==target.id)binding=next.bind(input.entityId,target.id);
    }
    const state={...sourceConfig(next),bindings:next.bindings,environmentSources:next.environmentSources};
    const details={binding,...bindingImpact(previous,target,input.entityId)},noChange=canonical(state)===canonical(current.state);
    const proof=canonical({revision:current.revision,state:current.state,directory:directory(),kind,proposal:state,previous,
      device:{entity_id:device.entity_id,deviceClass:device.attributes.device_class,unit:device.attributes.unit_of_measurement,areaId:device.attributes.area_id,areaName:device.attributes.area_name}});
    return {next,details,noChange,proof};
  }
  function bind(kind,input){
    if(saving)throw failure('正在保存空间配置，请稍后重试',409);
    saving=true;let attempted=false,invalidated=false;
    try{
      const current=load(),prepared=prepareBinding(kind,input,current);
      if(prepared.noChange)return {saved:true,unchanged:true,revision:current.revision,registry:registry.snapshot(),...prepared.details,grantsInvalidated:false,reauthorizationRequired:false};
      if(current.revision===Number.MAX_SAFE_INTEGER)throw failure('空间来源版本不能继续增加');
      if(typeof invalidateGrants!=='function'||invalidateGrants.constructor.name==='AsyncFunction')throw failure('空间授权撤销服务不可用');
      attempted=true;
      try{if(syncResult(invalidateGrants({affectedSpaceIds:prepared.details.affectedSpaceIds,affectedSpaceNames:prepared.details.affectedSpaceNames,reason:'space-binding-changed'}))===false)throw Error()}catch{throw failure('无法完成受影响授权撤销，空间配置尚未保存')}
      invalidated=true;
      const latest=load();let rechecked;
      try{rechecked=prepareBinding(kind,input,latest)}catch(error){if(error.status===400)throw failure('设备或空间已经改变，请重新核对',409);throw error}
      if(prepared.proof!==rechecked.proof)throw failure('设备或空间已经改变，请重新核对',409);
      return persist(latest,rechecked.next,rechecked.details,{invalidate:true});
    }catch(error){error.grantsInvalidationAttempted=attempted;error.grantsInvalidated=invalidated;error.reauthorizationRequired=attempted;throw error}
    finally{saving=false}
  }
  function addSpace(input){
    if(saving)throw failure('正在保存空间配置，请稍后重试',409);
    parameters(input,['name']);
    saving=true;
    try{
      const current=load();
      if(typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>40)throw failure('空间名称需1–40个字符',400);
      if(registry.allRooms().some(room=>room.name===input.name.trim()))throw failure('空间名称已存在',400);
      if(current.revision===Number.MAX_SAFE_INTEGER)throw failure('空间来源版本不能继续增加');
      let rooms;try{rooms=appendSpace(registry.rooms,input.name)}catch{throw failure('无法新增空间，请检查名称和空间数量',400)}
      const next=candidate({...sourceConfig(registry),rooms}),space=structuredClone(rooms.at(-1));
      return persist(current,next,{space,affectedSpaceIds:[],affectedSpaceNames:[]},{notify:false});
    }finally{saving=false}
  }
  return {view,preview,save,bindEntity:input=>bind('entity',input),bindEnvironment:input=>bind('environment',input),addSpace};
}
module.exports={createSpaceRegistryConfig};
