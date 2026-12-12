/**
 * NOVA household event and state core.
 *
 * Device platforms provide raw facts; this module turns them into a durable,
 * inspectable household state without granting any execution authority. It is
 * intentionally dependency-free so reducers can be tested offline and reused
 * by future HA, MQTT, Matter, camera, and voice adapters.
 */

const fs = require('fs');
const path = require('path');
const { createHash } = require('node:crypto');
const { updateOccupancyEvidence, fuseSpaceOccupancy } = require('./space-occupancy');

const DEFAULT_EVENT_LIMIT = 2000;
const KNOWN_SPACE_NAMES = ['客厅', '餐厅', '书房', '主卧', '次卧', '北卧', '厨房', '阳台', '公卫', '主卫', '走廊'];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function atomicWrite(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const nextPath = `${filePath}.next`;
  fs.writeFileSync(nextPath, JSON.stringify(value, null, 2));
  fs.renameSync(nextPath, filePath);
}

function stateValue(value, options = {}) {
  const now = options.updatedAt || Date.now();
  return {
    value,
    kind: options.kind || 'fact',
    confidence: Math.max(0, Math.min(1, Number(options.confidence ?? 1))),
    since: options.since || now,
    updatedAt: now,
    ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
    sources: Array.isArray(options.sources) ? options.sources : [],
    ...(options.conflicts?.length ? { conflicts: options.conflicts } : {})
  };
}

function freshInitialState(homeId) {
  return {
    schemaVersion: 1,
    homeId,
    revision: 0,
    observedAt: 0,
    people: {},
    spaces: {},
    activities: {},
    environment: {},
    devices: {},
    alerts: []
  };
}

function normalizeEvent(input, homeId, nextSequence) {
  const now = Date.now();
  if (!input || typeof input.type !== 'string' || !input.type.trim()) {
    throw new Error('home event type is required');
  }
  return {
    schemaVersion: 1,
    id: input.id || `evt-${now}-${nextSequence}`,
    type: input.type.trim(),
    homeId: input.homeId || homeId,
    ...(input.spaceId ? { spaceId: input.spaceId } : {}),
    ...(input.personId ? { personId: input.personId } : {}),
    source: {
      adapter: input.source?.adapter || 'system',
      sourceId: input.source?.sourceId || 'nova'
    },
    occurredAt: Number(input.occurredAt) || now,
    receivedAt: Number(input.receivedAt) || now,
    ...(typeof input.sourceScope === 'string' && input.sourceScope.length > 0 && input.sourceScope.length <= 160 ? { sourceScope: input.sourceScope } : {}),
    ...(Number.isSafeInteger(input.modelRevision)&&input.modelRevision>=0?{modelRevision:input.modelRevision}:{}),
    ...(input.observationKind ? {observationKind: input.observationKind} : {}),
    ...(input.changes ? {changes: input.changes} : {}),
    ...(input.haContext ? {haContext: input.haContext} : {}),
    ...(typeof input.haTimeFired==='string'&&input.haTimeFired.length<=64?{haTimeFired:input.haTimeFired}:{}),
    ...(input.removed === true ? {removed:true} : {}),
    confidence: Math.max(0, Math.min(1, Number(input.confidence ?? 1))),
    ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    ...(input.causationId ? { causationId: input.causationId } : {}),
    payload: input.payload ?? {}
  };
}

const CHANGE_ATTRIBUTES = ['brightness','rgb_color','hs_color','xy_color','color_temp_kelvin','color_temp','current_position','current_tilt_position','temperature','current_temperature','target_temp_high','target_temp_low','hvac_action','fan_mode','preset_mode','percentage','volume_level','is_volume_muted','source','media_title','effect','battery_level'];
function operationalChanges(before, after) {
  const result = {};
  if (before?.state !== after?.state) result.state = {before:before?.state ?? null,after:after?.state ?? null};
  const attributes = {};
  for (const key of CHANGE_ATTRIBUTES) {
    const a=before?.attributes?.[key] ?? null,b=after?.attributes?.[key] ?? null;
    if(JSON.stringify(a)!==JSON.stringify(b))attributes[key]={before:a,after:b};
  }
  if(Object.keys(attributes).length)result.attributes=attributes;
  return result;
}
function cleanHaContext(value) {
  const result={};
  for(const key of ['id','parent_id','user_id'])if(typeof value?.[key]==='string'&&value[key].length<=256)result[key]=value[key];
  return result;
}
function sourceOrder(entity, fallback=0) {
  const raw=entity.last_updated||entity.last_changed||'',ms=entitySourceTime(entity)||fallback;
  if(!Number.isFinite(ms)||!Number.isInteger(ms)||ms<=0)return null;
  const fraction=typeof raw==='string'?(raw.match(/\.(\d+)(?:Z|[+-]\d{2}:?\d{2})$/)?.[1]||''):'';
  if(fraction.length>9)return null;
  return (BigInt(ms)*1000000n+BigInt(fraction.slice(3).padEnd(6,'0')||'0')).toString();
}
function haReceiptKey(entity, metadata, occurredAt) {
  return createHash('sha256').update(JSON.stringify([entity.entity_id,sourceOrder(entity,occurredAt),cleanHaContext(metadata.context),metadata.removed===true,entity.state,entity.attributes||{}])).digest('hex');
}

function isPresenceEntity(entity) {
  const entityId = entity.entity_id || '';
  const deviceClass = entity.attributes?.device_class;
  return (entityId.startsWith('binary_sensor.') && ['occupancy', 'motion', 'presence'].includes(deviceClass)) ||
    (entityId.startsWith('sensor.') && /(occupancy_status|no_one_duration|has_someone_duration)/i.test(entityId));
}

/** Returns true/false only for explicit presence values; unknown is not vacancy. */
function presenceIsActive(entity) {
  const raw = String(entity.state || '').toLowerCase();
  if (['unknown', 'unavailable', 'none', 'null', ''].includes(raw)) return null;
  const entityId = entity.entity_id || '';
  if (/no_one_duration/i.test(entityId)) return /无人|no one/i.test(raw) ? false : null;
  if (/has_someone_duration/i.test(entityId)) return /有人|has (?:one|someone)/i.test(raw) ? true : null;
  if (['on', '有人', 'has one', 'true', '1', 'detected', 'moveless', 'in movement'].includes(raw)) return true;
  if (['off', '无人', 'no one', 'false', '0', 'clear', 'not detected'].includes(raw)) return false;
  return null;
}

function presenceSourceKey(entity) {
  const entityId = entity.entity_id || '';
  return entityId.replace(/_(?:occupancy_status|no_one_duration|has_someone_duration)_p_.+$/i, '');
}

function entitySourceTime(entity) {
  return Date.parse(entity.last_updated || entity.last_changed || '') || 0;
}

/**
 * Xiaomi presence integrations expose one physical sensor as several HA
 * entities. Pick the newest explicit semantic state from each physical sensor
 * so an old “有人” value cannot override a newer “持续无人” observation.
 */
function selectPresenceObservations(states) {
  const selected = new Map();
  for (const entity of states || []) {
    if (!isPresenceEntity(entity)) continue;
    const active = presenceIsActive(entity);
    if (active === null) continue;
    const sourceKey = presenceSourceKey(entity);
    const timestamp = entitySourceTime(entity),order=sourceOrder(entity)||'0';
    const current = selected.get(sourceKey);
    const durationPriority = /(?:no_one|has_someone)_duration/i.test(entity.entity_id || '') ? 1 : 0;
    if (!current || BigInt(order)>BigInt(current.order) || (order===current.order && durationPriority > current.durationPriority)) {
      selected.set(sourceKey, { entity, active, timestamp, order, durationPriority });
    }
  }
  return new Map([...selected.values()].map(observation => [observation.entity.entity_id, observation]));
}

function environmentKind(entity) {
  const deviceClass = entity.attributes?.device_class;
  if (['temperature', 'humidity', 'illuminance'].includes(deviceClass)) return deviceClass;
  return null;
}

function environmentSourceRank(evidence, preferredEntityId) {
  if (preferredEntityId && evidence.entityId === preferredEntityId) return 100;
  if (evidence.provenance === 'user-binding') return 30;
  if (evidence.provenance === 'ha-area') return 20;
  if (evidence.provenance === 'name-inference') return 10;
  return 1;
}

function selectEnvironmentEvidence(evidenceBySource, preferredEntityId) {
  const evidence = Object.values(evidenceBySource || {}).filter(item => Number.isFinite(Number(item.value)));
  return evidence.sort((a, b) => {
    const rankDelta = environmentSourceRank(b, preferredEntityId) - environmentSourceRank(a, preferredEntityId);
    return rankDelta || (b.observedAt || 0) - (a.observedAt || 0);
  })[0] || null;
}

function inferEntitySpace(entity) {
  const explicit = entity.attributes?.area_name || entity.attributes?.area_id;
  if (explicit) return { id: String(entity.attributes?.area_id || explicit), name: String(entity.attributes?.area_name || explicit), explicit: true };
  const name = `${entity.attributes?.friendly_name || ''} ${entity.entity_id || ''}`;
  const matched = KNOWN_SPACE_NAMES.find(space => name.includes(space));
  return matched ? { id: matched, name: matched, explicit: false } : null;
}

class HomeStateEngine {
  /**
   * @param {{homeId?: string, statePath?: string, eventsPath?: string,
   * eventLimit?: number, persist?: boolean}} options
   */
  constructor(options = {}) {
    this.homeId = options.homeId || 'home';
    this.statePath = options.statePath;
    this.eventsPath = options.eventsPath;
    this.eventLimit = options.eventLimit || DEFAULT_EVENT_LIMIT;
    this.persistEnabled = options.persist !== false;
    this.spaceResolver = typeof options.spaceResolver === 'function' ? options.spaceResolver : inferEntitySpace;
    this.strictSpaceResolution = options.strictSpaceResolution || (() => false);
    this.spaceReference = options.spaceReference || (ref => ref);
    this.sourceReliability = typeof options.sourceReliability === 'function' ? options.sourceReliability : (() => 1);
    this.spatialScopeResolver = typeof options.spatialScopeResolver === 'function' ? options.spatialScopeResolver : null;
    this.modelRevisionResolver = typeof options.modelRevisionResolver === 'function' ? options.modelRevisionResolver : null;
    this.environmentSource = typeof options.environmentSource === 'function' ? options.environmentSource : (() => null);
    this.ledger = options.ledger || null;
    this.pendingEvents = [];
    this.haIngressFault = false;
    this.sequence = 0;
    this.listeners = new Set();
    this.events = [];
    this.state = freshInitialState(this.homeId);
    this.load();
    // Installation-aware observations must be re-established by fresh receipts.
    // Keep historical events and device facts; never retrofit current poses onto old evidence.
    if (this.spatialScopeResolver) {
      let cleared=false;
      for (const space of Object.values(this.state.spaces || {})) {
        for (const [key,item] of Object.entries(space.occupancyEvidence || {})) if (['ha','camera'].includes(item.adapter)) { delete space.occupancyEvidence[key]; cleared=true; }
        if (space.occupancyEvidence) fuseSpaceOccupancy(space,Date.now());
      }
      if(cleared)this.state.revision++;
    }
    // Older builds let any room sensor overwrite the home-wide temperature.
    // Remove those ambiguous aggregates; room cards retain their own values.
    for (const [metric, value] of Object.entries(this.state.environment || {})) {
      const entity = this.state.devices?.[value?.entityId];
      if (entity && this.spaceResolver({ entity_id: entity.entityId, attributes: entity.attributes })) delete this.state.environment[metric];
    }
  }

  load() {
    if (!this.persistEnabled) return;
    try {
      if (this.statePath && fs.existsSync(this.statePath)) {
        this.state = { ...freshInitialState(this.homeId), ...JSON.parse(fs.readFileSync(this.statePath, 'utf8')) };
        if(this.state.haIngressFault === true)this.haIngressFault=true;
      }
      if (this.eventsPath && fs.existsSync(this.eventsPath)) {
        const stored = JSON.parse(fs.readFileSync(this.eventsPath, 'utf8'));
        this.events = Array.isArray(stored.events) ? stored.events.slice(-this.eventLimit) : [];
      }
      if (this.ledger) {
        if (this.ledger.eventCount() === 0 && this.events.length) this.ledger.appendEvents(this.events);
        const ledgerEvents = this.ledger.recentEvents({ limit: this.eventLimit });
        if (ledgerEvents.length) this.events = ledgerEvents.reverse();
      }
      this.sequence = this.events.length;
    } catch (error) {
      console.warn('[HomeState] stored household state is unavailable');
      this.haIngressFault=true;
      this.events = [];
      this.state = freshInitialState(this.homeId);
      this.state.haIngressFault=true;
    }
  }

  persist() {
    if (!this.persistEnabled) return;
    if (this.statePath) atomicWrite(this.statePath, this.state);
    if (this.ledger) {
      if (typeof this.ledger.commitHouseholdState === 'function') this.ledger.commitHouseholdState({state: this.state, events: this.pendingEvents});
      else if (this.pendingEvents.length) this.ledger.appendEvents(this.pendingEvents);
      this.pendingEvents = [];
    } else if (this.eventsPath) atomicWrite(this.eventsPath, {
      schemaVersion: 1,
      updatedAt: Date.now(),
      events: this.events
    });
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(input, options = {}) {
    let modelRevision;
    try { modelRevision = this.modelRevisionResolver?.(); } catch {}
    const event = normalizeEvent({ ...input, ...(Number.isSafeInteger(modelRevision)&&modelRevision>=0?{modelRevision}:{}), sourceScope: this.state.haSourceScope }, this.homeId, ++this.sequence);
    if (options.dedupeKey) {
      const duplicate = this.events.slice(-100).find(item => item.dedupeKey === options.dedupeKey && item.occurredAt === event.occurredAt);
      if (duplicate) return duplicate;
      event.dedupeKey = options.dedupeKey;
    }
    this.events.push(event);
    if (this.ledger) this.pendingEvents.push(event);
    if (this.events.length > this.eventLimit) this.events.splice(0, this.events.length - this.eventLimit);
    this.reduce(event);
    if (options.persist !== false&&!this.deferringFacts) this.persist();
    if(!options.deferNotify&&!this.deferringFacts)this.notify(event);
    return event;
  }

  notify(event) { for (const listener of this.listeners) { try { listener(event, this.state); } catch {} } }

  reduce(event) {
    const state = this.state;
    state.revision += 1;
    state.observedAt = Math.max(state.observedAt || 0, event.occurredAt);
    const source = [{ eventId: event.id, adapter: event.source.adapter, sourceId: event.source.sourceId, weight: event.confidence }];

    if (['device.state.changed','device.state.observed'].includes(event.type)) {
      const entity = event.payload;
      const existing = state.devices[entity.entity_id];
      state.devices[entity.entity_id] = {
        entityId: entity.entity_id,
        ...(event.spaceId ? { spaceId: event.spaceId } : {}),
        domain: entity.entity_id.split('.')[0],
        name: entity.attributes?.friendly_name || entity.entity_id,
        state: stateValue(entity.state, {
          since: existing?.state?.value === entity.state ? existing.state.since : event.occurredAt,
          updatedAt: event.receivedAt,
          sources: source
        }),
        attributes: entity.attributes || {},
        available: !['unknown', 'unavailable'].includes(entity.state),
        updatedAt: event.receivedAt,
        observedAt:event.receivedAt,
        ...(event.removed ? {removed:true} : {})
      };
      if(event.removed||['unknown','unavailable'].includes(String(entity.state))){
        for(const space of Object.values(state.spaces)){
          delete space.occupancyEvidence?.['ha:'+entity.entity_id];
          if(space.occupancyEvidence)fuseSpaceOccupancy(space,event.receivedAt);
          for(const [metric,evidence] of Object.entries(space.environmentEvidence||{})){delete evidence[entity.entity_id];if(space.environment?.[metric]?.entityId===entity.entity_id){const chosen=selectEnvironmentEvidence(evidence,this.environmentSource(space.id,metric));if(chosen){space.environment[metric]=stateValue(chosen.value,{updatedAt:chosen.observedAt,sources:[chosen.source]});Object.assign(space.environment[metric],{entityId:chosen.entityId,unit:chosen.unit});}else delete space.environment[metric];}}
        }
        for(const [metric,value] of Object.entries(state.environment))if(value.entityId===entity.entity_id)delete state.environment[metric];
      }
    }

    if (event.type === 'environment.observed') {
      const { metric, value, unit, entityId } = event.payload;
      if (event.spaceId) {
        const space = state.spaces[event.spaceId] || { id: event.spaceId, name: event.payload.spaceName || event.spaceId };
        space.environment = space.environment || {};
        space.environmentEvidence = space.environmentEvidence || {};
        space.environmentEvidence[metric] = space.environmentEvidence[metric] || {};
        space.environmentEvidence[metric][entityId] = {
          entityId, value, unit: unit || '', observedAt: event.occurredAt,
          provenance: event.payload.provenance || 'unknown', source: source[0]
        };
        const selected = selectEnvironmentEvidence(space.environmentEvidence[metric], this.environmentSource(event.spaceId, metric));
        space.environment[metric] = stateValue(selected.value, { updatedAt: selected.observedAt, sources: [selected.source] });
        space.environment[metric].unit = selected.unit;
        space.environment[metric].entityId = selected.entityId;
        space.environment[metric].provenance = selected.provenance;
        space.environment[metric].candidateCount = Object.keys(space.environmentEvidence[metric]).length;
        state.spaces[event.spaceId] = space;
      } else {
        // Only genuinely home-wide or unassigned sensors populate the global
        // environment. Room sensors must not overwrite one another globally.
        state.environment[metric] = stateValue(value, { updatedAt: event.occurredAt, sources: source });
        state.environment[metric].unit = unit || '';
        state.environment[metric].entityId = entityId;
      }
    }

    if (event.type === 'space.occupancy.observed') {
      const spaceId = event.spaceId || 'home';
      const space = state.spaces[spaceId] || { id: spaceId, name: event.payload.spaceName || spaceId };
      updateOccupancyEvidence(space, event);
      fuseSpaceOccupancy(space, event.receivedAt);
      state.spaces[spaceId] = space;
    }

    if (event.type === 'activity.observed') {
      const activityId = event.payload.activityId || `${event.spaceId || 'home'}:${event.payload.label || 'activity'}`;
      state.activities[activityId] = {
        id: activityId,
        label: stateValue(event.payload.label || 'unknown', {
          kind: 'inference',
          confidence: event.confidence,
          updatedAt: event.occurredAt,
          expiresAt: event.occurredAt + (event.payload.ttlMs || 120000),
          sources: source
        }),
        scene: event.payload.scene || '',
        spaceId: event.spaceId || null,
        personId: event.personId || null
      };
    }

    if (event.type === 'person.identity.observed') {
      const personId = event.personId || event.payload.personId;
      if (personId) {
        const person = state.people[personId] || { id: personId };
        person.name = event.payload.name || person.name || personId;
        person.identity = stateValue(event.payload.name || personId, {
          kind: 'inference', confidence: event.confidence,
          updatedAt: event.occurredAt,
          expiresAt: event.occurredAt + (event.payload.ttlMs || 120000),
          sources: source
        });
        state.people[personId] = person;
      }
    }

    if (event.type.startsWith('command.')) {
      state.lastCommand = {
        type: event.type,
        correlationId: event.correlationId || null,
        payload: event.payload,
        updatedAt: event.occurredAt
      };
    }

    this.expire(event.receivedAt);
  }

  expire(now = Date.now()) {
    const expireValue = value => {
      if (value?.expiresAt && value.expiresAt <= now) {
        return { ...value, value: 'unknown', confidence: 0, expiredAt: now };
      }
      return value;
    };
    for (const space of Object.values(this.state.spaces)) {
      if (space.occupancyEvidence) {
        for (const [key, evidence] of Object.entries(space.occupancyEvidence)) {
          if (evidence.signalKind !== 'motion' && evidence.expiresAt && evidence.expiresAt <= now) delete space.occupancyEvidence[key];
        }
        fuseSpaceOccupancy(space, now);
      } else {
        space.occupancy = expireValue(space.occupancy);
      }
    }
    for (const activity of Object.values(this.state.activities)) activity.label = expireValue(activity.label);
    for (const person of Object.values(this.state.people)) person.identity = expireValue(person.identity);
  }

  setHaSource(scope) {
    if(this.haIngressFault)throw Object.assign(Error('家庭状态存储异常，请恢复存储后再接入状态'),{status:503});
    if(typeof scope!=='string'||!scope||this.state.haSourceScope===scope)return;
    this.state.haSourceScope=scope;
    // Source changes do not relabel old observations or make them fresh.
    // Spatial invalidation remains owned by the existing reconciliation path.
    for(const device of Object.values(this.state.devices)){
      device.state={...device.state,value:'unknown',confidence:0,updatedAt:0};
      device.updatedAt=0;device.observedAt=0;device.available=false;
      delete device.haSourceUpdatedAt;delete device.haSourceOrder;delete device.lastHaEventKey;delete device.motionSignalAt;
    }
    for (const space of Object.values(this.state.spaces)) {
      for (const [key, evidence] of Object.entries(space.occupancyEvidence || {}))
        if (evidence.adapter === 'ha') delete space.occupancyEvidence[key];
      fuseSpaceOccupancy(space, Date.now());
    }
    this.state.revision++;
    try{this.persist();}catch(error){this.haIngressFault=true;this.state.haIngressFault=true;if(this.persistEnabled&&this.statePath)try{atomicWrite(this.statePath,{...this.state,haIngressFault:true});}catch{}throw error;}
  }

  commitFactBatch(collect) {
    if(this.haIngressFault)throw Object.assign(Error('家庭状态存储异常，请恢复存储后再接入状态'),{status:503});
    if(this.deferringFacts)throw Error('家庭状态批次不能嵌套');
    const previous={state:clone(this.state),events:this.events.slice(),pending:this.pendingEvents.slice(),sequence:this.sequence};
    let batch;this.deferringFacts=true;
    try{batch=collect();if(batch.dirty)this.persist();}
    catch(error){
      this.state=previous.state;this.events=previous.events;this.pendingEvents=previous.pending;this.sequence=previous.sequence;
      this.haIngressFault=true;this.state.haIngressFault=true;
      // Best effort only: state JSON and the event ledger are not one transaction.
      if(this.persistEnabled&&this.statePath)try{atomicWrite(this.statePath,{...this.state,haIngressFault:true});}catch{}
      throw error;
    }finally{this.deferringFacts=false;}
    for(const event of batch.events)this.notify(event);
    return batch.events;
  }

  occupancySpatialScope(entity, entities, space, receivedAt) {
    if (!this.spatialScopeResolver) return undefined;
    try {
      const scope=this.spatialScopeResolver(entity,{entities,space,receivedAt});
      if(scope && typeof scope==='object' && scope.version===1)return scope;
    } catch {}
    return {version:1,kind:'unknown',sensorClass:'unknown',placementProvenance:'unplaced',canSupportRoomPositive:true,canLocatePerson:false,canInferCount:false,wholeRoomNegative:false,coverageVerified:false,reason:'spatial-context-unavailable'};
  }

  ingestHaStates(states, occurredAt = Date.now(), metadata = {}) {
    if (!Array.isArray(states)) return [];
    const emitted = [],change=metadata.kind==='event',receivedAt=Number(metadata.receivedAt)||occurredAt;
    const presenceObservations = selectPresenceObservations(states);
    const spatialEntities = this.spatialScopeResolver && presenceObservations.size ? (()=>{
      const all=new Map(Object.values(this.state.devices || {}).filter(d=>d.available!==false&&receivedAt-(d.observedAt||0)<=90000).map(d=>[d.entityId,{entity_id:d.entityId,state:d.state?.value,attributes:d.attributes||{}}]));
      for(const entity of states)if(entity?.entity_id)all.set(entity.entity_id,entity);
      return [...all.values()];
    })() : [];
    let touched=false;
    const emit = input => {const event=this.emit({...input,receivedAt,observationKind:input.observationKind||(change?'change':'snapshot')}, {persist:false,deferNotify:true});emitted.push(event);return event;};
    return this.commitFactBatch(()=>{
      for (const entity of states) {
        if (!entity?.entity_id) continue;
        const prior=this.state.devices[entity.entity_id],sourceTime=entitySourceTime(entity)||(change?occurredAt:0);
        const order=sourceOrder(entity,change?occurredAt:0);
        if(sourceTime>0&&!order)continue;
        // An upstream future clock cannot poison the ordering watermark forever.
        if(sourceTime>receivedAt+300000||(change&&occurredAt>receivedAt+300000))continue;
        const priorTime=Number(prior?.haSourceUpdatedAt)||0;
        const priorOrder=priorTime&&priorTime<=receivedAt+300000?(prior.haSourceOrder|| (BigInt(Math.trunc(priorTime))*1000000n+999999n).toString()):null;
        if(order&&priorOrder&&BigInt(order)<BigInt(priorOrder))continue;
        const key=change?haReceiptKey(entity,metadata,occurredAt):null;
        if(change&&prior?.lastHaEventKey===key)continue;
        const stateChanged=!prior||prior.state?.value!==entity.state||JSON.stringify(prior.attributes)!==JSON.stringify(entity.attributes||{})||Boolean(prior.removed)!==Boolean(metadata.removed);
        if(change&&!stateChanged)continue;
        // Equal source timestamps cannot order conflicting states. Keep the
        // accepted fact rather than let a replay change it or refresh evidence.
        if(order&&priorOrder&&BigInt(order)===BigInt(priorOrder)&&stateChanged)continue;
        const entitySpace=this.spaceResolver(entity)||(this.strictSpaceResolution()?null:inferEntitySpace(entity));
        const old=metadata.oldState|| (prior?{state:prior.state.value,attributes:prior.attributes}:null);
        const changes=change?operationalChanges(old,entity):{};
        if(metadata.removed===true)changes.removed={before:false,after:true};
        const observationKind=change&&Object.keys(changes).length?'change':'snapshot';
        if(stateChanged){
          emit({...(change?{id:'ha-'+key}:{}),type:change&&Object.keys(changes).length?'device.state.changed':'device.state.observed',observationKind,
            ...(entitySpace?{spaceId:entitySpace.id}:{}),source:{adapter:'ha',sourceId:entity.entity_id},occurredAt:change?occurredAt:receivedAt,
            ...(change?{changes,haContext:cleanHaContext(metadata.context),haTimeFired:metadata.timeFired}:{}),...(metadata.removed?{removed:true}:{}),payload:entity});
        }else if(prior){prior.state.updatedAt=receivedAt;prior.updatedAt=receivedAt;prior.observedAt=receivedAt;}
        const current=this.state.devices[entity.entity_id];
        if(current){if(sourceTime)current.haSourceUpdatedAt=sourceTime;if(order)current.haSourceOrder=order;if(key)current.lastHaEventKey=key;current.observedAt=receivedAt;}
        touched=true;
        if(metadata.removed)continue;
        if(this.strictSpaceResolution()&&(!entitySpace||entitySpace.provenance==='name-inference'||(entitySpace.provenance!=='user-binding'&&entitySpace.sourceArea?.available!==true)))continue;
        const metric=environmentKind(entity),numericValue=Number(entity.state);
        if(metric&&Number.isFinite(numericValue))emit({type:'environment.observed',observationKind,...(entitySpace?{spaceId:entitySpace.id}:{}),source:{adapter:'ha',sourceId:entity.entity_id},occurredAt:change?occurredAt:receivedAt,
          payload:{metric,value:numericValue,unit:entity.attributes?.unit_of_measurement,entityId:entity.entity_id,spaceName:entitySpace?.name,provenance:entitySpace?.provenance||(entitySpace?.explicit?'ha-area':'name-inference')}});
        const presenceObservation = presenceObservations.get(entity.entity_id);
        if (presenceObservation) {
          const signalKind = entity.attributes?.device_class === 'motion' ? 'motion' : 'presence';
          const signalAt = signalKind === 'motion'
            ? Date.parse(entity.last_changed || '') ||
              (change && presenceObservation.active && presenceIsActive(old || {}) === false
                ? receivedAt : prior?.motionSignalAt) || 0
            : receivedAt;
          emit({ type: 'space.occupancy.observed', observationKind, spaceId: entitySpace?.id || 'home',
            source: { adapter: 'ha', sourceId: entity.entity_id },
            occurredAt: change ? occurredAt : receivedAt,
            confidence: 0.8 * this.sourceReliability('ha', entity.entity_id),
            payload: { active: presenceObservation.active, spaceName: entitySpace?.name, ttlMs: 90000,
              physicalSource: presenceSourceKey(entity), signalKind, signalAt,
              ...(this.spatialScopeResolver?{spatialScope:this.occupancySpatialScope(entity,spatialEntities,entitySpace,receivedAt)}:{}) } });
          if (current && signalKind === 'motion') current.motionSignalAt = signalAt;
        }
      }
      return {events:emitted,dirty:touched};
    });
  }

  ingestVision(parsed, identity, occurredAt = Date.now()) {
    if (!parsed) return [];
    return this.commitFactBatch(()=>{
    const emitted = [];
    const inferredSpaceName = parsed.spaceId || KNOWN_SPACE_NAMES.find(space => String(parsed.scene || '').includes(space));
    const visionSpaceId = this.strictSpaceResolution() ? this.spaceReference(inferredSpaceName) : inferredSpaceName || 'home';
    if (!visionSpaceId) return {events:[],dirty:false};
    const cameraReliability = this.sourceReliability('camera', 'primary-camera');
    if (identity?.matched) {
      emitted.push(this.emit({
        type: 'person.identity.observed',
        personId: identity.id,
        spaceId:visionSpaceId,
        source: { adapter: 'camera', sourceId: 'primary-camera' },
        occurredAt,
        confidence: Math.max(0.5, Number(identity.confidence) || 0.5) * cameraReliability,
        payload: { personId: identity.id, name: identity.name, ttlMs: 120000 }
      }, { persist: false }));
    }
    if (parsed.scene) {
      emitted.push(this.emit({
        type: 'activity.observed',
        spaceId: visionSpaceId,
        personId: identity?.matched ? identity.id : undefined,
        source: { adapter: 'camera', sourceId: 'primary-camera' },
        occurredAt,
        confidence: (parsed.confidence ? Number(parsed.confidence) : 0.65) * cameraReliability,
        payload: { label: parsed.activity || parsed.scene, scene: parsed.scene, ttlMs: 120000 }
      }, { persist: false }));
    }
    if (typeof parsed.occupied === 'boolean') {
      emitted.push(this.emit({
        type: 'space.occupancy.observed',
        spaceId: visionSpaceId,
        source: { adapter: 'camera', sourceId: 'primary-camera' },
        occurredAt,
        confidence: 0.7 * cameraReliability,
        payload: { active: parsed.occupied, spaceName: inferredSpaceName, ttlMs: 120000,
          ...(this.spatialScopeResolver?{spatialScope:{version:1,kind:'local',sensorClass:'camera',placementProvenance:'unplaced',canSupportRoomPositive:true,canLocatePerson:false,canInferCount:false,wholeRoomNegative:false,coverageVerified:false,reason:'partial-camera-view'}}:{}) }
      }, { persist: false }));
    }
    return {events:emitted,dirty:emitted.length>0};
    });
  }

  snapshot() {
    if(this.haIngressFault)throw Object.assign(Error('家庭状态存储异常，请恢复存储后再读取状态'),{status:503});
    this.expire();
    return clone(this.state);
  }

  refreshEnvironmentSelections() {
    for (const space of Object.values(this.state.spaces || {})) {
      for (const [metric, evidence] of Object.entries(space.environmentEvidence || {})) {
        const selected = selectEnvironmentEvidence(evidence, this.environmentSource(space.id, metric));
        if (!selected) continue;
        space.environment = space.environment || {};
        space.environment[metric] = stateValue(selected.value, { updatedAt: selected.observedAt, sources: [selected.source] });
        Object.assign(space.environment[metric], {
          unit: selected.unit, entityId: selected.entityId, provenance: selected.provenance,
          candidateCount: Object.keys(evidence).length
        });
      }
    }
    this.persist();
    return this.snapshot();
  }

  invalidateModelPerception() {
    for(const space of Object.values(this.state.spaces||{})){
      for(const [key,item] of Object.entries(space.occupancyEvidence||{}))if(['camera','audio'].includes(item.adapter))delete space.occupancyEvidence[key];
      fuseSpaceOccupancy(space,Date.now());
    }
    for(const [id,item] of Object.entries(this.state.activities||{}))if(item.label?.sources?.some(source=>['camera','audio'].includes(source.adapter)))delete this.state.activities[id];
    this.state.revision++;this.persist();
  }
  invalidateSpatialProjection() {
    // Keep device observations and the immutable event ledger. Old room
    // evidence cannot be relabelled or refreshed by a configuration change;
    // the next genuine observations rebuild spatial facts with their own time.
    this.state.spaces = {};
    this.state.environment = {};
    this.state.activities = {};
    this.state.people = {};
    this.state.revision += 1;
    this.persist();
  }

  recentEvents(options = {}) {
    const limit = Math.max(1, Math.min(Number(options.limit) || 100, 500));
    const type = options.type;
    if (this.ledger) return clone(this.ledger.recentEvents({ limit, type }));
    const items = type ? this.events.filter(event => event.type === type) : this.events;
    return clone(items.slice(-limit).reverse());
  }
}

module.exports = {
  HomeStateEngine,
  stateValue,
  freshInitialState,
  isPresenceEntity,
  presenceIsActive,
  presenceSourceKey,
  selectPresenceObservations,
  inferEntitySpace,
  fuseSpaceOccupancy,
  selectEnvironmentEvidence
};
