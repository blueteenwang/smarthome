const { randomUUID, createHash } = require('node:crypto');
const clone = value => structuredClone(value);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function fault(code, statusCode = 409) { return Object.assign(new Error(code), { code, statusCode }); }
/** V2 authority in the existing private database. It never loads household files. */
function createAutomationAggregateStore({ db, readLegacy, assertHealthy = () => {}, checkpoint = () => {}, now = Date.now }) {
  let failed = false, initializing = true;
  function validMeta(meta) { return meta?.schemaVersion === 2 && ['active', 'inactive'].includes(meta.status) && Number.isSafeInteger(meta.generation) && meta.generation > 0 && Number.isSafeInteger(meta.revision) && meta.revision > 0; }
  function invalid() { failed = true; throw fault('AUTOMATION_AGGREGATE_INVALID', 503); }
  function decode(body) { try { return JSON.parse(body); } catch { invalid(); } }
  function validDefinition(def) {
    return def && typeof def.id === 'string' && def.id && Number.isSafeInteger(def.revision) && def.revision > 0 && typeof def.name === 'string' && ['off', 'suggest', 'auto'].includes(def.mode) &&
      def.scope && ['spaceIds', 'memberIds'].every(key => Array.isArray(def.scope[key]) && def.scope[key].every(item => typeof item === 'string' && item)) &&
      ['lighting', 'structured', 'legacy-text'].includes(def.policy?.type) && def.policy.config && typeof def.policy.config === 'object' && !Array.isArray(def.policy.config) &&
      Array.isArray(def.actions) && def.actions.every(action => typeof action.entityId === 'string' && typeof action.domain === 'string' && typeof action.service === 'string' && action.params && typeof action.params === 'object' && !Array.isArray(action.params)) &&
      def.constraints && typeof def.constraints.reserved === 'boolean' && Number.isFinite(def.constraints.cooldownSec) &&
      Number.isSafeInteger(def.authorization?.revision) && def.authorization.revision >= 0 && ['none', 'valid', 'revoked'].includes(def.authorization.status) &&
      (def.authorization.status !== 'valid' || (/^[a-f0-9]{64}$/.test(def.authorization.bindingHash) && typeof def.authorization.approvedBy === 'string' && Number.isFinite(def.authorization.approvedAt) && def.authorization.boundDefinitionRevision === def.revision));
  }
  function check() {
    if (failed) throw fault('AUTOMATION_AGGREGATE_UNAVAILABLE', 503);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='automation_aggregate_meta'").get()) {
      const row = db.prepare('SELECT body FROM automation_aggregate_meta WHERE id=1').get();
      if (row) { const meta = decode(row.body); if (!validMeta(meta)) invalid(); if (meta.status === 'inactive' && !initializing) throw fault('AUTOMATION_AGGREGATE_INACTIVE', 409); }
    }
    assertHealthy();
  }
  function transaction(operation) {
    check(); let begun = false;
    try { db.exec('BEGIN IMMEDIATE'); begun = true; const result = operation(); db.exec('COMMIT'); return result; }
    catch (error) {
      let rolledBack = false;
      if (begun) { try { db.exec('ROLLBACK'); rolledBack = true; } catch {} }
      if (error.statusCode && rolledBack) throw error;
      failed = true; throw fault('AUTOMATION_AGGREGATE_WRITE_FAILED', 503);
    }
  }
  transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS automation_aggregate_meta(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS automation_aggregates(id TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS automation_aggregate_aliases(kind TEXT NOT NULL,old_id TEXT NOT NULL,automation_id TEXT NOT NULL,PRIMARY KEY(kind,old_id));
      CREATE TABLE IF NOT EXISTS automation_aggregate_checkpoints(id TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS automation_aggregate_requests(actor_id TEXT NOT NULL,request_id TEXT NOT NULL,payload_hash TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor_id,request_id));`);
    const existing = db.prepare('SELECT body FROM automation_aggregate_meta WHERE id=1').get();
    const previous = existing && decode(existing.body), source = readLegacy();
    if (previous && previous.status !== 'inactive') return;
    if (previous && (previous.sourceMigrationId === source.migration.id || source.migration.phase !== 'active')) throw fault('AUTOMATION_AGGREGATE_INACTIVE');
    const aliases = new Map(db.prepare('SELECT * FROM automation_aggregate_aliases').all().map(row => [row.kind + ':' + row.old_id, row.automation_id]));
    if (previous) {
      const archive = { meta: previous, definitions: db.prepare('SELECT body FROM automation_aggregates').all().map(row => JSON.parse(row.body)), aliases: [...aliases], sourceCheckpoint: JSON.parse(db.prepare('SELECT body FROM automation_aggregate_checkpoints WHERE id=?').get('v1-source').body) };
      db.prepare('INSERT INTO automation_aggregate_checkpoints VALUES(?,?)').run('retired-generation:' + previous.generation, JSON.stringify(archive));
      db.exec('DELETE FROM automation_aggregates; DELETE FROM automation_aggregate_aliases; DELETE FROM automation_aggregate_requests; DELETE FROM automation_aggregate_meta;');
    }
    if (source.schemaVersion !== 1 || source.migration.phase !== 'active') throw fault('AUTOMATION_AGGREGATE_SOURCE_INVALID');
    const report = { imported: source.records.length, demoted: 0, reasons: {} };
    for (const record of source.records) {
      const old = record.payload, lighting = record.kind === 'lighting', target = old.policy?.actionTarget;
      const type = lighting ? 'lighting' : target && ['entityId', 'domain', 'service'].every(key => typeof target[key] === 'string' && target[key]) ? 'structured' : 'legacy-text';
      const originallyAuto = lighting ? old.mode === 'execute' : source.settings.enabled !== false && old.enabled !== false && old.dryRun === false;
      const mode = (lighting ? old.archived : source.settings.enabled === false || old.enabled === false) ? 'off' : 'suggest';
      if (originallyAuto && mode !== 'off') { report.demoted++; report.reasons['migration-needs-authorization'] = (report.reasons['migration-needs-authorization'] || 0) + 1; }
      const id = aliases.get(record.kind + ':' + old.id) || randomUUID(), config = lighting ? {} : type === 'structured' ? clone(old.policy) : { trigger: old.trigger || 'vision', condition: old.condition || '', action: old.action || '' };
      if (type === 'structured') { delete config.actionTarget; config.trigger = old.trigger || 'vision'; config.condition = old.condition || ''; config.action = old.action || ''; }
      const actions = lighting ? (typeof old.entityId === 'string' && old.entityId ? [
        { entityId: old.entityId, domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: old.minBrightness, max: old.maxBrightness } } },
      ] : []) : type === 'structured' ? [{ entityId: target.entityId, domain: target.domain, service: target.service, params: {} }] : [];
      const definition = { id, revision: 1, name: old.name || (lighting ? '照明自动化' : '未命名自动化'), mode,
        ownerMemberId: lighting && typeof old.ownerId === 'string' ? old.ownerId : null,
        scope: { spaceIds: lighting ? [old.spaceId].filter(item => typeof item === 'string' && item) : [...new Set((Array.isArray(old.policy?.conditions) ? old.policy.conditions : []).map(item => item?.space).filter(item => typeof item === 'string' && item))], memberIds: lighting ? [...new Set(old.allowedMemberIds || [old.ownerId])].filter(item => typeof item === 'string' && item) : [] },
        policy: { type, config }, actions,
        constraints: { cooldownSec: Number(old.cooldownSec || source.settings.defaultCooldownSec) > 0 && Number.isFinite(Number(old.cooldownSec || source.settings.defaultCooldownSec)) ? Number(old.cooldownSec || source.settings.defaultCooldownSec) : 300, reserved: lighting && (old.reserved === true || old.mode === 'execute') },
        ...(lighting ? { preferenceUse: { scene: 'evening-lighting', attribute: 'brightness' } } : {}),
        authorization: { revision: 1, status: 'none', reason: 'migration-needs-authorization' },
        origin: { kind: record.kind, id: old.id }, ...(old.archived ? { archivedAt: now() } : {}), createdAt: now(), updatedAt: now() };
      db.prepare('INSERT INTO automation_aggregates VALUES(?,?)').run(id, JSON.stringify(definition));
      db.prepare('INSERT INTO automation_aggregate_aliases VALUES(?,?,?)').run(record.kind, old.id, id);
    }
    const meta = { schemaVersion: 2, status: 'active', sourceMigrationId: source.migration.id, generation: previous ? previous.generation + 1 : 1, revision: 1, migration: report };
    db.prepare('INSERT INTO automation_aggregate_checkpoints VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run('v1-source', JSON.stringify(source));
    db.prepare('INSERT INTO automation_aggregate_meta VALUES(1,?)').run(JSON.stringify(meta));
    checkpoint('aggregate-before-commit');
  });
  initializing = false;
  function meta() { check(); return decode(db.prepare('SELECT body FROM automation_aggregate_meta WHERE id=1').get().body); }
  function get(id) { check(); const row = db.prepare('SELECT body FROM automation_aggregates WHERE id=?').get(id); const result = row ? decode(row.body) : null; if (result && !validDefinition(result)) invalid(); return result; }
  function list({ includeArchived = false } = {}) {
    check(); return db.prepare('SELECT body FROM automation_aggregates ORDER BY rowid').all().map(row => { const def=decode(row.body); if(!validDefinition(def))invalid(); return def; }).filter(item => includeArchived || !item.archivedAt);
  }
  function findOrigin(kind, oldId) { check(); const row = db.prepare('SELECT automation_id FROM automation_aggregate_aliases WHERE kind=? AND old_id=?').get(kind, oldId); return row ? get(row.automation_id) : null; }
  // Internal mutation primitive: the sole business writer is DefinitionService.
  function mutate({ actorId, requestId, payload, id, expectedRevision }, build) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/.test(requestId)) throw fault('AUTOMATION_REQUEST_ID_REQUIRED', 400);
    const payloadHash = hash(payload);
    return transaction(() => {
      const receipt = db.prepare('SELECT payload_hash,result FROM automation_aggregate_requests WHERE actor_id=? AND request_id=?').get(actorId, requestId);
      if (receipt) { if (receipt.payload_hash !== payloadHash) throw fault('AUTOMATION_REQUEST_CONFLICT'); return { result: JSON.parse(receipt.result), replayed: true }; }
      const current = id ? get(id) : null;
      if (id && !current) throw fault('AUTOMATION_NOT_FOUND', 404);
      if (id && current.revision !== expectedRevision) throw fault('AUTOMATION_VERSION_CONFLICT');
      const next = build(current), state = meta();
      next.id = current?.id || randomUUID(); next.revision = (current?.revision || 0) + 1;
      next.createdAt = current?.createdAt || now(); next.updatedAt = now();
      if (next.authorization.status === 'valid') next.authorization.boundDefinitionRevision = next.revision;
      if (!validDefinition(next)) throw fault('AUTOMATION_DEFINITION_INVALID', 400);
      db.prepare('INSERT INTO automation_aggregates VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(next.id, JSON.stringify(next));
      state.revision++;
      db.prepare('UPDATE automation_aggregate_meta SET body=? WHERE id=1').run(JSON.stringify(state));
      db.prepare('INSERT INTO automation_aggregate_requests VALUES(?,?,?,?)').run(actorId, requestId, payloadHash, JSON.stringify(next));
      checkpoint('aggregate-before-write-commit');
      return { result: next, replayed: false };
    });
  }
  function changeMany(select, build) {
    return transaction(() => {
      const changed = [];
      for (const current of list({ includeArchived: true }).filter(select)) {
        const next = build(clone(current)); next.revision = current.revision + 1; next.updatedAt = now();
        db.prepare('UPDATE automation_aggregates SET body=? WHERE id=?').run(JSON.stringify(next), next.id); changed.push(next);
      }
      if (changed.length) {
        const state = meta(); state.revision++;
        db.prepare('UPDATE automation_aggregate_meta SET body=? WHERE id=1').run(JSON.stringify(state));
        checkpoint('aggregate-before-write-commit');
      }
      return changed;
    });
  }
  function exportSnapshot() { check(); return { ...meta(), definitions: list({ includeArchived: true }), sourceCheckpoint: JSON.parse(db.prepare('SELECT body FROM automation_aggregate_checkpoints WHERE id=?').get('v1-source').body) }; }
  return { meta, get, list, findOrigin, mutate, changeMany, exportSnapshot };
}
module.exports = { createAutomationAggregateStore, hash, fault };
