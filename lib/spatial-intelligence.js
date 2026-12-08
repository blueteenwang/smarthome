/**
 * Spatial intelligence above the normalized household state.
 *
 * This layer owns explicit room bindings, sensor health, room context
 * transitions and inert intervention candidates. It never controls devices;
 * authorization remains the automation engine's responsibility.
 */

const {problem,identifier,sourceConfig,uniqueRoom}=require('./space-sources');
class SpaceRegistry {
  constructor(config = {}) {
    Object.assign(this,sourceConfig(config));
    this.bindings = { ...(config.bindings || {}) };
    this.environmentSources = structuredClone(config.environmentSources || {});
    this.unassigned = new Map();
    this.haRooms = [];
    this.haBindings = new Map();
    this.lastKnownHaBindings = new Map();
    this.knownAreas = new Map();
    this.registrySynced = false;
  }
  areaOwner(id){return Object.hasOwn(this.areaBindings,id)?this.areaBindings[id]:undefined}
  sourceAreas(){
    const current=new Map(this.haRooms.map(area=>[area.id,area]));
    return [...new Set([...current.keys(),...Object.keys(this.areaBindings)])].map(id=>{
      const area=current.get(id)||this.knownAreas.get(id),spaceId=this.areaOwner(id),room=this.rooms.find(room=>room.id===spaceId);
      return {id,name:area?.name||null,available:current.has(id),...(room?{spaceId:room.id,spaceName:room.name}:{})};
    });
  }
  allRooms() {
    sourceConfig(this);
    const rooms=this.managedAreas?[...this.rooms]:[...this.rooms,...this.haRooms.filter(area=>!this.areaOwner(area.id)&&!this.rooms.some(room=>room.id===area.id||room.name===area.name))];
    const areas=this.sourceAreas();
    return rooms.map(room=>({...structuredClone(room),sources:areas.filter(area=>area.spaceId===room.id||(!this.managedAreas&&!area.spaceId&&area.id===room.id))}));
  }
  syncHaRegistry(input={}) {
    const {areas,devices,entities}=input||{};
    this.registrySynced=false;this.haRooms=[];this.haBindings=new Map();
    if(!Array.isArray(areas)||!Array.isArray(devices)||!Array.isArray(entities))throw problem('HA空间目录不可用',503);
    const areaMap=new Map();
    for(const area of areas){
      if(!identifier(area?.area_id)||typeof area.name!=='string'||!area.name.trim()||areaMap.has(area.area_id))throw problem('HA空间目录无效',503);
      areaMap.set(area.area_id,{id:area.area_id,name:area.name,source:'home-assistant'});
    }
    const deviceMap=new Map(devices.filter(device=>typeof device?.id==='string').map(device=>[device.id,device]));
    const haBindings=new Map();
    for(const entity of entities){
      if(typeof entity?.entity_id!=='string')continue;
      const areaId=entity.area_id||deviceMap.get(entity.device_id)?.area_id;
      if(typeof areaId==='string'&&areaId)haBindings.set(entity.entity_id,areaId);
    }
    this.haRooms=[...areaMap.values()];this.haBindings=haBindings;
    for(const [entityId,areaId] of haBindings)this.lastKnownHaBindings.set(entityId,areaId);
    for(const [id,area] of areaMap)this.knownAreas.set(id,area);
    this.registrySynced=true;
  }
  descriptor(room,sourceArea){
    return {id:room.id,name:room.name,registryId:room.id,...(sourceArea?{sourceArea:{id:sourceArea.id,name:sourceArea.name,available:sourceArea.available}}:{})};
  }
  resolveSpace(ref){
    if(typeof ref!=='string'||!ref)return null;
    sourceConfig(this);
    const local=this.rooms.find(room=>room.id===ref),areas=this.sourceAreas(),direct=areas.find(area=>area.id===ref);
    if(local){if((direct?.spaceId&&direct.spaceId!==local.id)||(this.managedAreas&&direct&&!direct.spaceId))return null;return this.descriptor(local,direct?.spaceId===local.id?direct:null)}
    if(direct?.spaceId){const room=this.rooms.find(room=>room.id===direct.spaceId);return room?this.descriptor(room,direct):null}
    if(direct?.available&&!this.managedAreas)return this.descriptor({id:direct.id,name:direct.name},direct);
    if(this.managedAreas&&areas.some(area=>area.name===ref&&area.available&&!area.spaceId))return null;
    const matches=[];
    for(const room of this.rooms)if(room.name===ref)matches.push(this.descriptor(room));
    for(const area of areas)if(area.name===ref){
      const room=area.spaceId?this.rooms.find(room=>room.id===area.spaceId):!this.managedAreas&&area.available?{id:area.id,name:area.name}:null;
      if(room)matches.push(this.descriptor(room,area));
    }
    const ids=new Set(matches.map(room=>room.id));
    if(ids.size!==1)return null;
    return matches.length===1?matches[0]:this.descriptor(matches[0]);
  }
  areaSpace(areaId){
    const area=this.sourceAreas().find(area=>area.id===areaId);
    if(!area?.available)return null;
    if(area.spaceId){const room=this.rooms.find(room=>room.id===area.spaceId);return room?this.descriptor(room,area):null}
    return this.managedAreas?null:this.descriptor({id:area.id,name:area.name},area);
  }
  entityDescriptor(room,provenance){
    return {id:room.name,name:room.name,registryId:room.id,provenance,sourceAreaIds:room.sourceArea?.available?[room.sourceArea.id]:[],...(room.sourceArea?{sourceArea:{...room.sourceArea}}:{})};
  }
  resolve(entity) {
    const entityId=entity?.entity_id;
    if(!entityId)return null;
    sourceConfig(this);
    const boundId=this.bindings[entityId];
    if(boundId){
      const local=uniqueRoom(this.rooms,boundId),room=local?this.descriptor(local):this.resolveSpace(boundId);
      if(room)return this.entityDescriptor(room,'user-binding');
      if(!this.managedAreas)return {id:boundId,name:boundId,registryId:boundId,provenance:'user-binding'};
      return null;
    }
    const areaId=this.haBindings.get(entityId);
    if(areaId){const room=this.areaSpace(areaId);return room?this.entityDescriptor(room,'ha-registry'):null}
    // Historical evidence only blocks a name-based downgrade. It never makes
    // a stale or missing registry source executable. Explicit local bindings
    // above remain authoritative even while the HA directory is unavailable.
    if(!this.registrySynced&&this.lastKnownHaBindings.has(entityId))return null;
    const explicitId=entity.attributes?.area_id,explicitName=entity.attributes?.area_name;
    if(explicitId||explicitName){
      const named=this.haRooms.filter(area=>area.name===explicitName);
      const id=explicitId||(named.length===1?named[0].id:null),room=id?this.areaSpace(id):null;
      if(room)return this.entityDescriptor(room,'ha-area');
      if(this.managedAreas)return null;
      return {id:String(explicitId||explicitName),name:String(explicitName||explicitId),provenance:'ha-area'};
    }
    if(this.lastKnownHaBindings.has(entityId))return null;
    const searchable=`${entity.attributes?.friendly_name||''} ${entityId}`;
    const matches=this.allRooms().filter(room=>searchable.includes(room.name));
    if(matches.length===1)return this.entityDescriptor(this.descriptor(matches[0]),'name-inference');
    this.unassigned.set(entityId,{entityId,name:entity.attributes?.friendly_name||entityId,lastSeenAt:Date.now()});
    return null;
  }
  promoteExplicitTargets(rooms,managedAreas){
    const nextRooms=sourceConfig({rooms}).rooms;
    if(managedAreas)for(const ref of new Set([...Object.values(this.bindings),...Object.keys(this.environmentSources)])){
      if(uniqueRoom(nextRooms,ref))continue;
      const previous=this.resolveSpace(ref);
      if(!previous)throw problem('旧显式空间关联无法安全保留，请先核对',503);
      if(!nextRooms.some(room=>room.id===previous.id))nextRooms.push({id:previous.id,name:previous.name});
    }
    return sourceConfig({rooms:nextRooms}).rooms;
  }
  prepareFamilyScope({managedAreas}={}){
    sourceConfig(this);
    if(typeof managedAreas!=='boolean')throw problem('请选择明确的家庭范围模式');
    if(managedAreas!==this.managedAreas&&!this.registrySynced)throw problem('请先同步HA空间目录',503);
    return sourceConfig({rooms:this.promoteExplicitTargets(this.rooms,managedAreas),areaBindings:this.areaBindings,managedAreas});
  }
  prepareAreaBindings({spaceId,areaIds,managedAreas=this.managedAreas,rooms=this.rooms}={}){
    sourceConfig(this);
    if(!this.registrySynced)throw problem('请先同步HA空间目录',503);
    if(!identifier(spaceId)||!Array.isArray(areaIds)||areaIds.length>1000||new Set(areaIds).size!==areaIds.length||areaIds.some(id=>!identifier(id))||typeof managedAreas!=='boolean')throw problem('请选择家庭空间及有效HA区域');
    if(managedAreas!==this.managedAreas)throw problem('家庭范围需通过独立全局操作修改，请重新核对',409);
    let nextRooms=sourceConfig({rooms}).rooms;
    let target=uniqueRoom(nextRooms,spaceId);
    if(!target){
      const legacy=this.resolveSpace(spaceId);
      if(!legacy)throw problem('目标家庭空间不存在');
      target={id:legacy.id,name:legacy.name};nextRooms.push(target);
    }
    nextRooms=this.promoteExplicitTargets(nextRooms,managedAreas);
    const current=new Set(this.haRooms.map(area=>area.id)),next=Object.assign(Object.create(null),this.areaBindings);
    for(const areaId of areaIds){
      if(!current.has(areaId)&&this.areaOwner(areaId)!==target.id)throw problem('所选HA区域已消失，请重新同步');
      if(next[areaId]&&next[areaId]!==target.id)throw problem('HA区域已属于另一家庭空间，请先解除原关联',409);
    }
    for(const [areaId,owner] of Object.entries(next))if(owner===target.id&&!areaIds.includes(areaId))delete next[areaId];
    for(const areaId of areaIds)next[areaId]=target.id;
    return sourceConfig({rooms:nextRooms,areaBindings:next,managedAreas});
  }
  applySources(validated){
    sourceConfig(this);
    const next=sourceConfig(validated);
    for(const [areaId,spaceId] of Object.entries(next.areaBindings)){
      const owner=this.areaOwner(areaId);
      if(owner&&owner!==spaceId)throw problem('HA区域已属于另一家庭空间，请先解除原关联',409);
      if(!this.knownAreas.has(areaId)&&!Object.hasOwn(this.areaBindings,areaId))throw problem('空间来源尚未经过目录核对');
    }
    Object.assign(this,next);
    return this.snapshot();
  }
  bind(entityId,spaceId){
    const local=uniqueRoom(this.rooms,spaceId),room=local?this.descriptor(local):this.resolveSpace(spaceId);if(!room)throw Error('目标空间不存在');
    this.bindings[entityId]=room.id;this.unassigned.delete(entityId);
    return {entityId,spaceId:room.id,spaceName:room.name};
  }
  bindEnvironmentSource(spaceId,metric,entityId){
    const local=uniqueRoom(this.rooms,spaceId),room=local?this.descriptor(local):this.resolveSpace(spaceId);if(!room)throw Error('目标空间不存在');
    if(!['temperature','humidity','illuminance'].includes(metric))throw Error('不支持的环境指标');
    this.environmentSources[room.id]={...(this.environmentSources[room.id]||{}),[metric]:entityId};
    return {spaceId:room.id,spaceName:room.name,metric,entityId};
  }
  environmentSource(spaceId,metric){const room=uniqueRoom(this.rooms,spaceId)||this.resolveSpace(spaceId);return this.environmentSources[room?.id||spaceId]?.[metric]||null}
  snapshot(){
    const sourceAreas=this.sourceAreas();
    return {rooms:this.allRooms().map(room=>({...room,entityIds:Object.entries(this.bindings).filter(([,spaceId])=>spaceId===room.id).map(([entityId])=>entityId)})),
      managedAreas:this.managedAreas,areaBindings:{...this.areaBindings},sourceAreas,availableAreas:sourceAreas.filter(area=>area.available&&!area.spaceId),
      bindings:{...this.bindings},environmentSources:structuredClone(this.environmentSources),unassigned:[...this.unassigned.values()].slice(-100)};
  }
}

function activityContext(state, spaceId) {
  const activities = Object.values(state.activities || {}).filter(item => item.spaceId === spaceId && item.label?.value !== 'unknown');
  const text = activities.map(item => `${item.label?.value || ''} ${item.scene || ''}`).join(' ');
  if (/电脑|办公|工作|computer|working/i.test(text)) return 'working';
  if (/吃饭|用餐|dining|eating/i.test(text)) return 'dining';
  if (/电视|观影|watching/i.test(text)) return 'watching';
  return null;
}

function absenceGraceMs(spaceName) {
  if (/卫|卫生间/.test(spaceName)) return 3 * 60 * 1000;
  if (/厨房/.test(spaceName)) return 5 * 60 * 1000;
  if (/书房/.test(spaceName)) return 15 * 60 * 1000;
  if (/卧/.test(spaceName)) return 20 * 60 * 1000;
  return 10 * 60 * 1000;
}

/** Only genuine perception observations participate in source-health scoring. */
function isPerceptionEvent(event) {
  return new Set([
    'environment.observed',
    'space.occupancy.observed',
    'activity.observed',
    'person.identity.observed'
  ]).has(event?.type);
}

/**
 * Filters HA helper/configuration entities out of household interventions.
 * A switch is retained unless HA marks it as diagnostic/configuration or its
 * name clearly describes an implementation helper rather than an appliance.
 */
function isPrimaryRunningDevice(device) {
  if (!device || !['on', 'cool', 'heat', 'playing'].includes(device.state?.value)) return false;
  if (!['light', 'switch', 'climate', 'fan', 'media_player', 'humidifier'].includes(device.domain)) return false;
  const category = String(device.attributes?.entity_category || '').toLowerCase();
  if (category === 'diagnostic' || category === 'config') return false;
  const label = `${device.name || ''} ${device.entityId || ''}`;
  return !/指示灯|防闪烁|状态灯|indicator|anti.?flicker|led.?mode|child.?lock|童锁/i.test(label);
}

class SpatialIntelligence {
  constructor(options = {}) {
    this.sourceHealth = new Map();
    this.contexts = new Map();
    this.lastVerifiedCommands = new Map();
    this.corrections = [];
    this.contextEvents = [];
    this.onCorrection = options.onCorrection || (() => {});
  }

  observe(event, state) {
    if (event.type === 'command.verified' && event.payload?.entityId) {
      this.lastVerifiedCommands.set(event.payload.entityId, {
        entityId: event.payload.entityId,
        expectedState: event.payload.resultingState,
        action: `${event.payload.service || ''} ${event.payload.name || event.payload.entityId}`.trim(),
        verifiedAt: event.receivedAt || Date.now(),
        correlationId: event.correlationId || null
      });
    }
    if (event.type === 'device.state.changed' && event.payload?.entity_id) {
      const command = this.lastVerifiedCommands.get(event.payload.entity_id);
      const now = event.receivedAt || Date.now();
      if (command && now - command.verifiedAt <= 120000 && String(event.payload.state) !== String(command.expectedState)) {
        this.corrections.unshift({
          id: `correction-${now}-${event.payload.entity_id}`,
          entityId: event.payload.entity_id,
          name: event.payload.attributes?.friendly_name || event.payload.entity_id,
          expectedState: command.expectedState,
          correctedState: event.payload.state,
          correctedAt: now,
          correlationId: command.correlationId,
          meaning: '自动操作后短时间内状态被改变，可能是用户纠正'
        });
        this.corrections = this.corrections.slice(0, 100);
        this.lastVerifiedCommands.delete(event.payload.entity_id);
        try { this.onCorrection(this.corrections[0]); } catch {}
      }
    }
    if (!isPerceptionEvent(event)) return;
    const sourceKey = `${event.source?.adapter || 'system'}:${event.source?.sourceId || 'nova'}`;
    const health = this.sourceHealth.get(sourceKey) || { sourceKey, eventCount: 0, conflictCount: 0 };
    health.eventCount += 1;
    health.lastSeenAt = event.receivedAt || Date.now();
    health.adapter = event.source?.adapter;
    health.sourceId = event.source?.sourceId;
    health.spaceId = event.spaceId || health.spaceId || null;
    health.expectedIntervalMs = event.source?.adapter === 'camera' ? 120000 : 90000;
    this.sourceHealth.set(sourceKey, health);

    if (!event.spaceId) return;
    const space = state.spaces?.[event.spaceId];
    if (!space) return;
    if (space.occupancy?.decision?.status === 'conflict') health.conflictCount += 1;
    this.updateContext(space, state, event.receivedAt || Date.now());
  }

  updateContext(space, state, now) {
    const previous = this.contexts.get(space.id) || { state: 'unknown', since: now, updatedAt: now };
    const occupancy = space.occupancy?.value || 'unknown';
    const activity = activityContext(state, space.id);
    let nextState = previous.state;
    if (space.occupancy?.decision?.status === 'conflict') nextState = 'uncertain';
    else if (occupancy === 'occupied') nextState = activity || (previous.state === 'entering' && now - previous.since >= 15000 ? 'active' : previous.occupancy !== 'occupied' || ['away','unknown','uncertain','temporarily_away'].includes(previous.state) ? 'entering' : previous.state);
    else if (occupancy === 'vacant') nextState = ['active', 'working', 'dining', 'watching', 'entering'].includes(previous.state) ? 'temporarily_away' : 'away';
    else nextState = 'uncertain';
    const next = {
      spaceId: space.id,
      spaceName: space.name || space.id,
      state: nextState,
      since: nextState === previous.state ? previous.since : now,
      updatedAt: now,
      occupancy,
      occupancyPhase: space.occupancy?.phase || null,
      confidence: space.occupancy?.confidence || 0,
      reason: space.occupancy?.decision?.reason || '等待空间证据',
      absenceGraceMs: absenceGraceMs(space.name || space.id)
    };
    this.contexts.set(space.id, next);
    if (nextState !== previous.state) {
      const continuing = !['away', 'unknown'].includes(previous.state) && !['away', 'unknown'].includes(nextState);
      this.contextEvents.unshift({
        id: `context-${space.id}-${now}`,
        spaceId: space.id,
        spaceName: next.spaceName,
        type: ['away', 'unknown'].includes(nextState) ? 'scene.ended' : (continuing ? 'scene.changed' : 'scene.started'),
        from: previous.state,
        to: nextState,
        occurredAt: now,
        reason: next.reason
      });
      this.contextEvents = this.contextEvents.slice(0, 100);
    }
    return next;
  }

  healthSnapshot(now = Date.now()) {
    return [...this.sourceHealth.values()].map(item => {
      const ageMs = now - item.lastSeenAt;
      const stale = ageMs > item.expectedIntervalMs * 2;
      const conflictRate = item.eventCount ? item.conflictCount / item.eventCount : 0;
      return {
        ...item,
        ageMs,
        status: stale ? 'stale' : conflictRate > 0.3 ? 'unstable' : 'healthy',
        reliability: stale ? 0.2 : Math.max(0.4, 1 - conflictRate)
      };
    });
  }

  /** Reliability multiplier used by subsequent observations from a source. */
  reliabilityFor(adapter, sourceId) {
    const item = this.sourceHealth.get(`${adapter}:${sourceId}`);
    if (!item?.eventCount) return 1;
    const conflictRate = item.conflictCount / item.eventCount;
    return Math.max(0.5, 1 - conflictRate);
  }

  snapshot(state, now = Date.now()) {
    for (const space of Object.values(state.spaces || {})) this.updateContext(space, state, now);
    const contexts = [...this.contexts.values()].map(context => {
      const activityAnchors = Object.values(state.devices || {}).filter(device => device.name?.includes(context.spaceName) && isPrimaryRunningDevice(device));
      if (context.state === 'temporarily_away' && now - context.since >= context.absenceGraceMs && activityAnchors.length === 0) return { ...context, state: 'away', since: context.since };
      return context;
    });
    const decisions = this.candidates(state, contexts, now);
    return { observedAt: now, contexts, sensorHealth: this.healthSnapshot(now), decisions, contextEvents: this.contextEvents.slice(0, 20), corrections: this.corrections.slice(0, 20) };
  }

  candidates(state, contexts, now) {
    const candidates = [];
    for (const context of contexts) {
      const space = state.spaces?.[context.spaceId];
      if (!space) continue;
      if (space.occupancy?.decision?.status === 'conflict') {
        candidates.push({ id: `conflict:${context.spaceId}`, spaceId: context.spaceId, level: 'observe', risk: 'none', title: `${context.spaceName}感知证据冲突`, reason: space.occupancy.decision.reason, executable: false });
        continue;
      }
      const lux = Number(space.environment?.illuminance?.value);
      if (context.occupancyPhase !== 'motion-held' && ['entering', 'active', 'working'].includes(context.state) && Number.isFinite(lux) && lux < 80) {
        candidates.push({ id: `dark:${context.spaceId}`, spaceId: context.spaceId, level: 'suggest', risk: 'low', title: `${context.spaceName}有人且光线较暗`, reason: `空间状态为${context.state}，光照 ${lux} lx`, proposedAction: `打开${context.spaceName}灯`, executable: false });
      }
      if (context.state === 'away' && now - context.since >= 180000) {
        const running = Object.values(state.devices || {}).filter(device => device.name?.includes(context.spaceName) && isPrimaryRunningDevice(device));
        if (running.length) candidates.push({ id: `running-away:${context.spaceId}`, spaceId: context.spaceId, level: 'ask', risk: 'medium', title: `${context.spaceName}无人但仍有设备运行`, reason: running.slice(0, 3).map(item => item.name).join('、'), proposedAction: `关闭${context.spaceName}非必要设备`, executable: false });
      }
    }
    return candidates;
  }
}

module.exports = { SpaceRegistry, SpatialIntelligence, activityContext, absenceGraceMs, isPerceptionEvent, isPrimaryRunningDevice };
