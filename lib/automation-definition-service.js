const { hash, fault } = require('./automation-aggregate-store');
const copy = value => structuredClone(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const word = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= 240;
const modes = ['off', 'suggest', 'auto'];
function jsonValue(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(jsonValue);
  return object(value) && Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(jsonValue);
}
function reject(code, status = 400) { throw fault(code, status); }
function binding(def) { return hash({ scope: def.scope, policy: def.policy, actions: def.actions, preferenceUse: def.preferenceUse || null, constraints: def.constraints }); }
function normalize(draft) {
  if (!jsonValue(draft) || !object(draft) || !word(draft.name) || !object(draft.scope) || !object(draft.policy) || !Array.isArray(draft.actions)) reject('AUTOMATION_DRAFT_INVALID');
  for (const key of Object.keys(draft)) if (!['name', 'scope', 'policy', 'actions', 'preferenceUse', 'constraints'].includes(key)) reject('AUTOMATION_DRAFT_FIELD_INVALID');
  const scope = {};
  for (const key of ['spaceIds', 'memberIds']) {
    if (!Array.isArray(draft.scope[key]) || draft.scope[key].some(item => !word(item))) reject('AUTOMATION_SCOPE_INVALID');
    scope[key] = [...new Set(draft.scope[key])].sort();
  }
  if (!['structured', 'lighting', 'legacy-text'].includes(draft.policy.type) || !object(draft.policy.config)) reject('AUTOMATION_POLICY_INVALID');
  const policy = copy(draft.policy);
  if (Object.hasOwn(policy.config, 'actionTarget')) reject('AUTOMATION_DUPLICATE_ACTION_TARGET');
  const actions = draft.actions.map(item => {
    if (!object(item) || !word(item.entityId) || !/^[a-z][a-z0-9_]*$/.test(item.domain) || !/^[a-z][a-z0-9_]*$/.test(item.service) || !item.entityId.startsWith(item.domain + '.') || !object(item.params || {})) reject('AUTOMATION_ACTION_INVALID');
    for (const key of Object.keys(item)) if (!['entityId', 'domain', 'service', 'params', 'parameterConstraints'].includes(key)) reject('AUTOMATION_ACTION_FIELD_INVALID');
    if (Object.keys(item.params || {}).some(key => ['entity_id', 'device_id', 'area_id', 'floor_id', 'label_id', 'target', 'entityId', 'domain', 'service'].includes(key))) reject('AUTOMATION_ACTION_TARGET_OVERRIDE');
    const action = { entityId: item.entityId, domain: item.domain, service: item.service, params: copy(item.params || {}) };
    if (item.parameterConstraints) {
      const constraint = item.parameterConstraints.brightness;
      if (Object.keys(item.parameterConstraints).length !== 1 || !object(constraint) || !Number.isFinite(constraint.min) || !Number.isFinite(constraint.max) || constraint.min < 1 || constraint.max > 100 || constraint.min > constraint.max || item.domain !== 'light' || item.service !== 'turn_on' || Object.hasOwn(action.params, 'brightness_pct')) reject('AUTOMATION_PARAMETER_CONSTRAINT_INVALID');
      action.parameterConstraints = { brightness: { min: constraint.min, max: constraint.max } };
    }
    return action;
  });
  const constraints = { cooldownSec: 300, reserved: false, ...copy(draft.constraints || {}) };
  if (Object.keys(constraints).some(key => !['cooldownSec', 'reserved'].includes(key)) || !Number.isFinite(constraints.cooldownSec) || constraints.cooldownSec < 1 || constraints.cooldownSec > 86400 || typeof constraints.reserved !== 'boolean') reject('AUTOMATION_CONSTRAINT_INVALID');
  if (policy.type === 'lighting' && (scope.spaceIds.length !== 1 || !scope.memberIds.length || actions.length !== 1 || actions.some(item => item.domain !== 'light' || item.entityId !== actions[0].entityId || item.service !== 'turn_on') || Object.keys(policy.config).length)) reject('AUTOMATION_LIGHTING_INVALID');
  if (policy.type !== 'lighting' && (scope.memberIds.length || draft.preferenceUse !== undefined)) reject('AUTOMATION_HOUSEHOLD_RULE_SCOPE_INVALID');
  const result = { name: draft.name.trim(), scope, policy, actions, constraints };
  if (draft.preferenceUse !== undefined) {
    const pref = draft.preferenceUse;
    if (!object(pref) || !word(pref.scene) || !word(pref.attribute) || (pref.timeWindow !== undefined && !word(pref.timeWindow))) reject('AUTOMATION_PREFERENCE_CONTEXT_INVALID');
    result.preferenceUse = { scene: pref.scene, attribute: pref.attribute, ...(pref.timeWindow ? { timeWindow: pref.timeWindow } : {}) };
  }
  return result;
}
function executablePolicy(def) {
  if (!def.actions.length || def.actions.some(action => !['light', 'switch', 'fan'].includes(action.domain) || !['turn_on', 'turn_off'].includes(action.service))) return false;
  if (def.policy.type === 'lighting') return def.scope.memberIds.length > 0 && def.actions.length === 1 && def.actions[0].service === 'turn_on' && Boolean(def.actions[0].parameterConstraints?.brightness);
  if (def.policy.type !== 'structured' || def.actions.length !== 1) return false;
  const p = def.policy.config;
  return p.schemaVersion === 1 && ['all', 'any'].includes(p.logic) && Number.isFinite(p.durationSec) && p.durationSec >= 0 && p.durationSec <= 86400 && Number.isFinite(p.confidenceThreshold) && p.confidenceThreshold >= 0 && p.confidenceThreshold <= 1 && Array.isArray(p.conditions) && p.conditions.length > 0 && p.conditions.every(c => {
    if (!object(c) || !['occupancy', 'activity', 'environment', 'device'].includes(c.kind)) return false;
    if (c.kind === 'occupancy') return word(c.space) && def.scope.spaceIds.includes(c.space) && c.operator === 'eq' && ['occupied', 'vacant'].includes(c.value);
    if (c.kind === 'activity') return word(c.space) && def.scope.spaceIds.includes(c.space) && ['eq', 'contains'].includes(c.operator) && word(c.value);
    if (c.kind === 'device') return word(c.entityId) && c.operator === 'eq' && word(c.value);
    return word(c.space) && def.scope.spaceIds.includes(c.space) && ['temperature', 'humidity', 'illuminance'].includes(c.metric) && ['eq', 'lt', 'lte', 'gt', 'gte'].includes(c.operator) && Number.isFinite(c.value);
  });
}
/** Only this service writes V2 business definitions. Evaluators consume projections. */
function createAutomationDefinitionService({ store, validateScope = () => { throw fault('AUTOMATION_SCOPE_VALIDATOR_REQUIRED', 403); }, validateAuthority = () => { throw fault('AUTOMATION_AUTHORITY_VALIDATOR_REQUIRED', 403); }, executionSourceReady = () => true, now = Date.now }) {
  const listeners = new Set();
  function actor(user) { if (user?.role !== 'admin' || !word(user.memberId)) reject('AUTOMATION_ADMIN_REQUIRED', 403); authority(user.memberId); }
  function validate(def, user) {
    let result;
    try { result = validateScope(copy(def), user); } catch { reject('AUTOMATION_SCOPE_INVALID'); }
    if (result === false || result?.then) reject('AUTOMATION_SCOPE_INVALID');
  }
  function authority(memberId) { let result; try { result = validateAuthority(memberId); } catch { reject('AUTOMATION_AUTHORITY_REVOKED', 403); } if (result === false || result?.then) reject('AUTOMATION_AUTHORITY_REVOKED', 403); }
  function sourceReady() {
    let ready; try { ready = executionSourceReady(); } catch { reject('AUTOMATION_SOURCE_UNVERIFIED', 409); }
    if (ready !== true) reject('AUTOMATION_SOURCE_UNVERIFIED', 409);
  }
  function notify(definitions) { for (const listener of listeners) { try { listener(copy(definitions)); } catch {} } }
  function save(user, id, input, archive = false) {
    actor(user);
    if (!object(input) || (id && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1))) reject('AUTOMATION_VERSION_REQUIRED');
    if (input.authorization !== undefined && (!object(input.authorization) || Object.keys(input.authorization).some(key => key !== 'confirmed') || typeof input.authorization.confirmed !== 'boolean')) reject('AUTOMATION_AUTHORIZATION_INVALID');
    const payload = { operation: archive ? 'archive' : id ? 'update' : 'create', id: id || null, ...copy(input) };
    const saved = store.mutate({ actorId: user.memberId, requestId: input.requestId, payload, id, expectedRevision: input.expectedRevision }, current => {
      if (current?.archivedAt) reject('AUTOMATION_ARCHIVED', 409);
      if (!archive && current && input.mode === 'off' && input.patch === undefined && input.draft === undefined) return { ...current, mode: 'off', authorization: { ...current.authorization, revision: current.authorization.revision + 1, status: 'revoked', reason: 'disabled' } };
      if (archive) return { ...current, mode: 'off', archivedAt: now(), constraints: { ...current.constraints }, authorization: { ...current.authorization, revision: current.authorization.revision + 1, status: 'revoked', reason: 'archived' } };
      const base = current ? Object.fromEntries(['name', 'scope', 'policy', 'actions', 'preferenceUse', 'constraints'].filter(key => current[key] !== undefined).map(key => [key, current[key]])) : {};
      const next = normalize({ ...base, ...(id ? input.patch : input.draft) });
      if (current?.constraints.reserved === true && next.constraints.reserved === false) reject('AUTOMATION_RESERVATION_RELEASE_REQUIRES_REVIEW');
      if (next.policy.type === 'lighting' && (input.mode || current?.mode) === 'auto') next.constraints.reserved = true;
      validate(next, user);
      const signature = binding(next), changed = current && signature !== binding(current);
      const mode = input.mode === undefined ? current?.mode || 'suggest' : input.mode;
      if (!modes.includes(mode)) reject('AUTOMATION_MODE_INVALID');
      let authorization = copy(current?.authorization || { revision: 0, status: 'none' }), chosen = mode;
      if (mode === 'auto' && input.authorization?.confirmed === true) {
        sourceReady();
        if (!executablePolicy(next)) reject('AUTOMATION_POLICY_NOT_EXECUTABLE');
        authority(user.memberId);
        authorization = { revision: authorization.revision + 1, status: 'valid', approvedBy: user.memberId, approvedAt: now(), bindingHash: signature };
      } else if (mode === 'auto') {
        if (changed) chosen = 'suggest';
        else if (current?.mode !== 'auto' || authorization.status !== 'valid') reject('AUTOMATION_AUTHORIZATION_REQUIRED');
      }
      if (chosen !== 'auto' && (authorization.status === 'valid' || changed)) authorization = { ...authorization, revision: authorization.revision + 1, status: 'revoked', reason: changed ? 'definition-changed' : 'mode-changed' };
      return { ...current, ...next, mode: chosen, ownerMemberId: current?.ownerMemberId || user.memberId, authorization };
    });
    if (!saved.replayed) notify([saved.result]);
    if (saved.replayed) {
      const current = store.get(saved.result.id);
      if (!current) reject('AUTOMATION_GRANT_STALE', 409);
      return current;
    }
    return saved.result;
  }
  function project(kind) {
    const items = store.list({ includeArchived: true }).filter(def => (def.policy.type === 'lighting' ? 'lighting' : 'rule') === kind).map(def => {
      const fence = { automationId: def.id, aggregateRevision: def.revision, authorizationRevision: def.authorization.revision, generation: store.meta().generation };
      const id = def.origin?.id || def.id, config = def.policy.config, first = def.actions.find(action => action.service === 'turn_on') || def.actions[0];
      if (kind === 'lighting') return { id, spaceId: def.scope.spaceIds[0], entityId: first?.entityId, ownerId: def.ownerMemberId, allowedMemberIds: copy(def.scope.memberIds), mode: def.mode === 'auto' ? 'execute' : 'observe', archived: def.mode === 'off' || Boolean(def.archivedAt), reserved: def.constraints.reserved === true, minBrightness: first?.parameterConstraints?.brightness?.min, maxBrightness: first?.parameterConstraints?.brightness?.max, version: def.revision, authorizedAt: def.mode === 'auto' ? def.authorization.approvedAt : null, ...fence };
      return { id, name: def.name, trigger: config.trigger || 'vision', condition: config.condition || def.name, action: config.action || def.name, cooldownSec: def.constraints.cooldownSec, enabled: def.mode !== 'off' && !def.archivedAt, dryRun: def.mode !== 'auto', ...(def.policy.type === 'structured' ? { policy: { ...copy(config), actionTarget: first && { ...copy(first) } } } : {}), ...fence };
    });
    return { items, version: store.meta().revision, settings: { enabled: true } };
  }
  function assertExecutable(id, versions, action) {
    sourceReady();
    const def = store.get(id), meta = store.meta();
    if (!def || def.archivedAt || def.mode !== 'auto' || def.authorization.status !== 'valid' || def.authorization.bindingHash !== binding(def) || def.authorization.boundDefinitionRevision !== def.revision || !versions || versions.generation !== meta.generation || versions.revision !== def.revision || versions.authorizationRevision !== def.authorization.revision || !executablePolicy(def)) reject('AUTOMATION_GRANT_STALE', 409);
    authority(def.authorization.approvedBy); validate(def, { role: 'admin', memberId: def.authorization.approvedBy });
    if (action) {
      if (!jsonValue(action.params || {})) reject('AUTOMATION_ACTION_OUTSIDE_GRANT', 409);
      const params = action.params || {};
      const allowed = def.actions.some(bound => {
        if (bound.entityId !== action.entityId || bound.domain !== action.domain || bound.service !== action.service || !object(params)) return false;
        const extra = { ...params }, constraint = bound.parameterConstraints?.brightness;
        if (constraint) { if (!Number.isFinite(extra.brightness_pct) || extra.brightness_pct < constraint.min || extra.brightness_pct > constraint.max) return false; delete extra.brightness_pct; }
        return hash(extra) === hash(bound.params);
      });
      if (!allowed) reject('AUTOMATION_ACTION_OUTSIDE_GRANT', 409);
    }
    return true;
  }
  function downgradeForCorrections({definitionId,expectedRevision,expectedAuthorizationRevision,runIds}={}) {
    if(!word(definitionId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1||
      !Number.isSafeInteger(expectedAuthorizationRevision)||expectedAuthorizationRevision<1||
      !Array.isArray(runIds)||runIds.length<3||runIds.length>1000||new Set(runIds).size!==runIds.length||runIds.some(id=>!word(id)))reject('AUTOMATION_CORRECTION_EVIDENCE_INVALID');
    // A system safety reduction has no user actor and cannot grant, rename or
    // replace behavior. Old-run evidence never revokes a later user approval.
    const changed=store.changeMany(def=>def.id===definitionId&&!def.archivedAt&&def.policy.type==='structured'&&
      def.mode==='auto'&&def.authorization.status==='valid'&&def.revision===expectedRevision&&
      def.authorization.revision===expectedAuthorizationRevision&&def.authorization.boundDefinitionRevision===def.revision&&
      def.authorization.bindingHash===binding(def),def=>({...def,mode:'suggest',authorization:{...def.authorization,
        revision:def.authorization.revision+1,status:'revoked',reason:'user-corrections'}}));
    if(changed.length)notify(changed);
    return {changed:changed.length>0,definition:changed[0]||null};
  }
  function invalidateLightingGrants(reason) {
    const changed = store.changeMany(def => def.policy.type === 'lighting' && def.mode === 'auto', def => ({ ...def, mode: 'suggest', authorization: { ...def.authorization, revision: def.authorization.revision + 1, status: 'revoked', reason: String(reason || 'authorization-invalidated').slice(0, 160) } }));
    if (changed.length) notify(changed); return changed;
  }
  function invalidateSpaceGrants(spaceIds, reason = 'space-sources-changed') {
    if (!Array.isArray(spaceIds) || spaceIds.some(id => !word(id))) reject('AUTOMATION_SCOPE_INVALID');
    const affected = new Set(spaceIds);
    const changed = store.changeMany(def => def.mode === 'auto' && def.scope.spaceIds.some(id => affected.has(id)), def => ({ ...def, mode: 'suggest', authorization: { ...def.authorization, revision: def.authorization.revision + 1, status: 'revoked', reason: String(reason).slice(0, 160) } }));
    if (changed.length) notify(changed);
    return changed;
  }
  return { downgradeForCorrections, create: (user, input) => save(user, null, input), update: (user, id, input) => save(user, id, input), archive: (user, id, input) => save(user, id, input, true), list: options => store.list(options), get: id => store.get(id), findOrigin: (kind, id) => store.findOrigin(kind, id), meta: () => store.meta(), project, assertExecutable, invalidateLightingGrants, invalidateSpaceGrants, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }, exportLegacy() { return { rules: project('rule').items.map(r => ({ ...r, dryRun: true })), plans: project('lighting').items.map(p => ({ ...p, mode: 'observe' })), settings: { enabled: false }, archive: store.exportSnapshot() }; } };
}
module.exports = { createAutomationDefinitionService, normalize, executablePolicy };
