// Derived local context shares the runtime ledger connection and observation IDs.
// Construction is explicit; importing this module performs no IO or background work.
const TYPES = new Set(['hypothesis', 'task']);
const TERMINAL = new Set(['retracted', 'completed', 'cancelled']);
const FORBIDDEN = /^(?:password|token|apiKey|authorization|cookie|url|rtspUrl|jpeg|audio|embedding|faceEmbedding)$/i;
function problem(message, status = 400) { return Object.assign(Error(message), { status }); }
function label(value, name, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw problem(`${name}无效`);
  return value;
}
function time(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) throw problem(`${name}无效`);
  return value;
}
function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw problem(`${name}无效`);
  return value;
}
function boundedJSON(value, max = 8192) {
  const visit = (item, depth = 0) => {
    if (depth > 8) throw problem('结构层级超限');
    if (typeof item === 'number' && !Number.isFinite(item)) throw problem('数值无效');
    if (typeof item === 'string' && item.length > 4096) throw problem('文本过长');
    if (item && typeof item === 'object') for (const [key, child] of Object.entries(item)) {
      if (FORBIDDEN.test(key)) throw problem('上下文不能保存连接凭据或媒体');
      visit(child, depth + 1);
    }
    if (typeof item === 'function' || typeof item === 'symbol' || typeof item === 'bigint' || item === undefined) throw problem('结构数据无效');
  };
  visit(value);
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > max) throw problem('结构数据超限', 413);
  return body;
}
function scope(input = {}) {
  const sourceKey = label(input.sourceKey, '来源');
  if (!Array.isArray(input.spaceIds) || !input.spaceIds.length || input.spaceIds.length > 16) throw problem('空间范围无效');
  const spaceIds = [...new Set(input.spaceIds.map(id => label(id, '空间')))];
  const limit = input.limit === undefined ? 100 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw problem('查询数量无效');
  return { sourceKey, spaceIds, limit };
}
const places = values => values.map(() => '?').join(',');
function decodeRows(statement, parameters) {
  const result = []; let bytes = 0;
  for (const row of statement.iterate(...parameters)) {
    bytes += Buffer.byteLength(row.body);
    if (bytes > 262144) throw problem('查询结果超限，请缩小空间、时间或数量范围', 413);
    result.push(JSON.parse(row.body));
  }
  return result;
}

function createHouseholdKnowledgeStore({ db, now = Date.now } = {}) {
  if (!db?.prepare || !db?.exec || typeof now !== 'function') throw Error('家庭上下文数据库依赖无效');
  let sequence = 0;
  const transaction = operation => {
    const name = `household_knowledge_${++sequence}`;
    db.exec(`SAVEPOINT ${name}`);
    try { const result = operation(); db.exec(`RELEASE ${name}`); return result; }
    catch (error) { db.exec(`ROLLBACK TO ${name}`); db.exec(`RELEASE ${name}`); throw error; }
  };
  transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS household_knowledge_meta (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL)');
    const version = db.prepare('SELECT version FROM household_knowledge_meta WHERE id=1').get()?.version;
    if (version !== undefined && version !== 1) throw problem('家庭上下文数据库版本不受支持', 503);
    db.exec(`
      INSERT OR IGNORE INTO household_knowledge_meta(id,version) VALUES(1,1);
      CREATE TABLE IF NOT EXISTS household_model_versions (
        source_key TEXT PRIMARY KEY, revision TEXT NOT NULL, observed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS household_model_records (
        source_key TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
        space_id TEXT NOT NULL, body TEXT NOT NULL, model_revision TEXT,
        PRIMARY KEY(source_key,kind,id)
      );
      CREATE INDEX IF NOT EXISTS idx_household_model_scope ON household_model_records(source_key,space_id,kind,id);
      CREATE TABLE IF NOT EXISTS household_knowledge_records (
        source_key TEXT NOT NULL, record_type TEXT NOT NULL, id TEXT NOT NULL,
        revision INTEGER NOT NULL, space_id TEXT NOT NULL, status TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
        body TEXT NOT NULL, PRIMARY KEY(source_key,record_type,id,revision)
      );
      CREATE INDEX IF NOT EXISTS idx_household_knowledge_scope ON household_knowledge_records(source_key,record_type,space_id,updated_at DESC,id,revision DESC);
      CREATE TABLE IF NOT EXISTS household_knowledge_evidence (
        source_key TEXT NOT NULL, record_type TEXT NOT NULL, record_id TEXT NOT NULL,
        revision INTEGER NOT NULL, event_id TEXT NOT NULL, relation TEXT NOT NULL,
        PRIMARY KEY(source_key,record_type,record_id,revision,event_id,relation)
      );
      CREATE INDEX IF NOT EXISTS idx_household_evidence_event ON household_knowledge_evidence(event_id);
      CREATE INDEX IF NOT EXISTS idx_household_events_context ON household_events(
        CASE WHEN json_valid(body) THEN json_extract(body,'$.sourceScope') END,
        CASE WHEN json_valid(body) THEN json_extract(body,'$.spaceId') END,
        occurred_at,id
      );
    `);
  });

  if(!db.prepare('PRAGMA table_info(household_model_records)').all().some(row=>row.name==='model_revision')) db.exec('ALTER TABLE household_model_records ADD COLUMN model_revision TEXT');

  function replaceProjection({ sourceKey, revision, records, observedAt, spaceIds } = {}) {
    label(sourceKey, '来源'); time(observedAt, '观察时间');
    const spaces = spaceIds === undefined ? null : scope({sourceKey,spaceIds}).spaceIds;
    if (!(Number.isSafeInteger(revision) && revision >= 0) && !(typeof revision === 'string' && revision.length <= 160 && revision.length > 0)) throw problem('模型版本无效');
    if (!Array.isArray(records) || records.length > 5000) throw problem('模型记录超限');
    const keys = new Set();
    const clean = records.map(record => {
      object(record, '模型记录');
      if (!['space', 'device', 'relation'].includes(record.kind)) throw problem('模型类型无效');
      const id = label(record.id, '模型标识'), spaceId = label(record.spaceId, '空间');
      if (spaces && !spaces.includes(spaceId)) throw problem('模型记录超出替换空间');
      const key = JSON.stringify([record.kind, id]);
      if (keys.has(key)) throw problem('模型标识重复'); keys.add(key);
      object(record.data, '模型内容');
      return { kind: record.kind, id, spaceId, data: JSON.parse(boundedJSON(record.data)) };
    });
    return transaction(() => {
      db.prepare(`DELETE FROM household_model_records WHERE source_key=?${spaces ? ` AND space_id IN (${places(spaces)})` : ''}`).run(sourceKey, ...(spaces || []));
      const insert = db.prepare('INSERT INTO household_model_records(source_key,kind,id,space_id,body,model_revision) VALUES(?,?,?,?,?,?)');
      for (const record of clean) insert.run(sourceKey, record.kind, record.id, record.spaceId, JSON.stringify(record), String(revision));
      db.prepare('INSERT INTO household_model_versions(source_key,revision,observed_at) VALUES(?,?,?) ON CONFLICT(source_key) DO UPDATE SET revision=excluded.revision,observed_at=excluded.observed_at').run(sourceKey, String(revision), observedAt);
      return { revision, count: clean.length, observedAt };
    });
  }
  // Register the authoritative saved-layout revision without manufacturing or
  // replacing device facts. Background reasoning need not wait for a UI read.
  function ensureModelRevision({sourceKey,revision,observedAt}={}) {
    label(sourceKey,'来源');time(observedAt,'观察时间');
    if (!(Number.isSafeInteger(revision) && revision >= 0) && !(typeof revision === 'string' && revision.length <= 160 && revision.length > 0)) throw problem('模型版本无效');
    db.prepare('INSERT INTO household_model_versions(source_key,revision,observed_at) VALUES(?,?,?) ON CONFLICT(source_key) DO UPDATE SET revision=excluded.revision,observed_at=excluded.observed_at').run(sourceKey,String(revision),observedAt);
    return {revision,observedAt};
  }
  function readProjection(input) {
    const { sourceKey, spaceIds, limit } = scope(input);
    if(input.modelRevision!==undefined&&!(Number.isSafeInteger(input.modelRevision)&&input.modelRevision>=0))throw problem('模型版本范围无效');
    if(input.entityId!==undefined&&(typeof input.entityId!=='string'||!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(input.entityId)))throw problem('设备标识无效');
    const revisionFilter=input.modelRevision===undefined?'':' AND model_revision=?', entityFilter=input.entityId===undefined?'':" AND kind='device' AND id=?";
    return decodeRows(db.prepare(`SELECT body FROM household_model_records WHERE source_key=? AND space_id IN (${places(spaceIds)})${revisionFilter}${entityFilter} ORDER BY kind,id LIMIT ?`),[sourceKey, ...spaceIds,...(input.modelRevision===undefined?[]:[String(input.modelRevision)]),...(input.entityId===undefined?[]:[input.entityId]), limit]);
  }
  function queryEvents(input = {}) {
    const { sourceKey, spaceIds, limit } = scope(input);
    const since = input.since === undefined ? Math.max(0, now() - 900000) : input.since === 0 ? 0 : time(input.since, '开始时间');
    const until = input.until === undefined ? now() : time(input.until, '结束时间');
    if (since > until || until - since > 31 * 86400000) throw problem('查询时间范围无效');
    if (input.types !== undefined && (!Array.isArray(input.types) || !input.types.length || input.types.length > 12 || input.types.some(type => typeof type !== 'string' || !/^[a-z][a-z0-9.-]{1,79}$/.test(type)))) throw problem('事件类型范围无效');
    const types = input.types ? [...new Set(input.types)] : [];
    if(input.entityId!==undefined&&(typeof input.entityId!=='string'||!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(input.entityId)))throw problem('设备标识范围无效');
    if(input.eventId!==undefined&&(typeof input.eventId!=='string'||!input.eventId||input.eventId.length>160))throw problem('证据标识范围无效');
    if(input.before!==undefined&&(!input.before||!Number.isSafeInteger(input.before.at)||typeof input.before.id!=='string'||!input.before.id||input.before.id.length>160))throw problem('分页边界无效');
    if(input.changesOnly!==undefined&&typeof input.changesOnly!=='boolean')throw problem('事件观察范围无效');
    const changeFilter=input.changesOnly?" AND coalesce(CASE WHEN json_valid(body) THEN json_extract(body,'$.observationKind') END,'')<>'snapshot'":'';
    const entityFilter=input.entityId?" AND (CASE WHEN json_valid(body) THEN coalesce(json_extract(body,'$.payload.entity_id'),json_extract(body,'$.payload.entityId')) END)=?":'';
    const idFilter=input.eventId?' AND id=?':'';
    const beforeFilter=input.before?' AND (occurred_at<? OR (occurred_at=? AND id<?))':'';
    return decodeRows(db.prepare(`SELECT body FROM household_events
      WHERE CASE WHEN json_valid(body) THEN json_extract(body,'$.sourceScope') END=?
      AND CASE WHEN json_valid(body) THEN json_extract(body,'$.spaceId') END IN (${places(spaceIds)})
      AND occurred_at BETWEEN ? AND ?${types.length ? ` AND type IN (${places(types)})` : ''}${changeFilter}${entityFilter}${idFilter}${beforeFilter} ORDER BY occurred_at DESC,id DESC LIMIT ?`),[sourceKey, ...spaceIds, since, until, ...types,...(input.entityId?[input.entityId]:[]),...(input.eventId?[input.eventId]:[]),...(input.before?[input.before.at,input.before.at,input.before.id]:[]), limit]);
  }
  function getEvidenceEvents(input={}) {
    const {sourceKey,spaceIds}=scope(input);
    if(!Array.isArray(input.eventIds)||input.eventIds.length>100||input.eventIds.some(id=>typeof id!=='string'||!id||id.length>160))throw problem('证据标识范围无效');
    const ids=[...new Set(input.eventIds)];
    if(!ids.length)return [];
    return decodeRows(db.prepare(`SELECT body FROM household_events WHERE id IN (${places(ids)})
      AND CASE WHEN json_valid(body) THEN json_extract(body,'$.sourceScope') END=?
      AND CASE WHEN json_valid(body) THEN json_extract(body,'$.spaceId') END IN (${places(spaceIds)}) ORDER BY occurred_at,id`),[...ids,sourceKey,...spaceIds]);
  }
  function eventExists(eventId, sourceKey) {
    return Boolean(db.prepare(`SELECT 1 FROM household_events WHERE id=? AND
      CASE WHEN json_valid(body) THEN json_extract(body,'$.sourceScope') END=?`).get(eventId, sourceKey));
  }
  function validateRecord(type, input) {
    object(input, '情境记录');
    const common = ['id','sourceKey','spaceId','status','evidence','expiresAt','createdAt','expectedRevision','modelRevision'];
    const allowed = new Set([...common, ...(type === 'hypothesis' ? ['kind','summary','confidence'] : ['goal','steps'])]);
    if (Object.keys(input).some(key => !allowed.has(key))) throw problem('情境记录包含不支持的字段');
    const record = { id: label(input.id, '记录标识'), sourceKey: label(input.sourceKey, '来源'), spaceId: label(input.spaceId, '空间'),
      status: input.status, createdAt: time(input.createdAt, '创建时间'), expiresAt: time(input.expiresAt, '有效期'), executable: false };
    if (input.modelRevision !== undefined) {
      if (!(Number.isSafeInteger(input.modelRevision) && input.modelRevision >= 0) && !(typeof input.modelRevision === 'string' && input.modelRevision.length > 0 && input.modelRevision.length <= 160)) throw problem('模型版本无效');
      record.modelRevision = input.modelRevision;
    }
    if (record.createdAt > now() + 5000 || record.expiresAt <= record.createdAt || record.expiresAt > now() + 7 * 86400000) throw problem('记录时间范围无效');
    const statuses = type === 'hypothesis' ? ['proposed','supported','contested','retracted'] : ['observing','waiting','suggested','completed','cancelled','blocked'];
    if (!statuses.includes(record.status)) throw problem('记录状态无效');
    if (!Array.isArray(input.evidence) || input.evidence.length > 32 || !TERMINAL.has(record.status) && !input.evidence.length) throw problem('证据引用无效');
    const seen = new Set();
    record.evidence = input.evidence.map(item => {
      object(item, '证据');
      if (Object.keys(item).some(key => !['eventId','relation'].includes(key)) || !['supports','contradicts'].includes(item.relation)) throw problem('证据关系无效');
      const eventId = label(item.eventId, '事件标识'), key = JSON.stringify([eventId,item.relation]);
      if (seen.has(key)) throw problem('证据引用重复'); seen.add(key);
      return { eventId, relation: item.relation };
    });
    if (type === 'hypothesis') {
      record.kind = label(input.kind, '判断类型', 80); record.summary = label(input.summary, '判断摘要', 600);
      if (!['unknown','low','medium','high'].includes(input.confidence)) throw problem('证据等级无效');
      record.confidence = input.confidence;
    } else {
      record.goal = label(input.goal, '任务目标', 600);
      if (!Array.isArray(input.steps) || input.steps.length > 8) throw problem('任务步骤无效');
      record.steps = input.steps.map(step => {
        object(step, '任务步骤');
        if (Object.keys(step).some(key => !['kind','summary'].includes(key)) || !['observe','wait','suggest'].includes(step.kind)) throw problem('任务步骤只允许观察、等待或建议');
        return { kind: step.kind, summary: label(step.summary, '步骤摘要', 400) };
      });
    }
    boundedJSON(record, 16384);
    return record;
  }
  function save(type, input) {
    if (!TYPES.has(type)) throw problem('记录类型无效');
    const record = validateRecord(type, input);
    return transaction(() => {
      const previous = db.prepare('SELECT revision,body FROM household_knowledge_records WHERE source_key=? AND record_type=? AND id=? ORDER BY revision DESC LIMIT 1').get(record.sourceKey, type, record.id);
      if (previous && input.expectedRevision !== previous.revision || !previous && input.expectedRevision !== undefined && input.expectedRevision !== 0) throw problem('情境记录已变化，请重新读取', 409);
      const prior = previous ? JSON.parse(previous.body) : null;
      if (prior && prior.spaceId !== record.spaceId) throw problem('记录空间不能改变', 409);
      if (prior && prior.createdAt !== record.createdAt) throw problem('记录创建时间不能改变', 409);
      for (const evidence of record.evidence) if (!eventExists(evidence.eventId, record.sourceKey)) throw problem('引用的观察不存在或来源不匹配', 409);
      const saved = { ...record, revision: (previous?.revision || 0) + 1, updatedAt: now() };
      const body = boundedJSON(saved, 16384);
      db.prepare('INSERT INTO household_knowledge_records(source_key,record_type,id,revision,space_id,status,created_at,updated_at,expires_at,body) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(saved.sourceKey, type, saved.id, saved.revision, saved.spaceId, saved.status, saved.createdAt, saved.updatedAt, saved.expiresAt, body);
      const insert = db.prepare('INSERT INTO household_knowledge_evidence(source_key,record_type,record_id,revision,event_id,relation) VALUES(?,?,?,?,?,?)');
      for (const evidence of saved.evidence) insert.run(saved.sourceKey, type, saved.id, saved.revision, evidence.eventId, evidence.relation);
      return saved;
    });
  }
  function list(type, input = {}) {
    const { sourceKey, spaceIds, limit } = scope(input), at = input.now === undefined ? now() : time(input.now, '查询时间');
    if (input.includeHistory !== undefined && typeof input.includeHistory !== 'boolean') throw problem('历史查询标记无效');
    const prefix=input.idPrefix===undefined?null:label(input.idPrefix,'记录前缀');
    if(input.statuses!==undefined&&(!Array.isArray(input.statuses)||!input.statuses.length||input.statuses.length>8||input.statuses.some(value=>typeof value!=='string'||!/^[a-z-]{1,24}$/.test(value))))throw problem('状态范围无效');
    const statuses=input.statuses?[...new Set(input.statuses)]:[];
    const filter=`${prefix===null?'':' AND substr(r.id,1,?)=?'}${statuses.length?` AND r.status IN (${places(statuses)})`:''}`;
    const latest = input.includeHistory ? '' : ` AND r.revision=(SELECT MAX(n.revision) FROM household_knowledge_records n WHERE n.source_key=r.source_key AND n.record_type=r.record_type AND n.id=r.id)`;
    const modelRevision = db.prepare('SELECT revision FROM household_model_versions WHERE source_key=?').get(sourceKey)?.revision;
    return decodeRows(db.prepare(`SELECT r.body FROM household_knowledge_records r WHERE r.source_key=? AND r.record_type=? AND r.space_id IN (${places(spaceIds)})${latest}${filter} ORDER BY r.updated_at DESC,r.id,r.revision DESC LIMIT ?`),[sourceKey, type, ...spaceIds,...(prefix===null?[]:[prefix.length,prefix]),...statuses,limit]).map(record => {
        const missingEvidence = record.evidence.filter(item => !eventExists(item.eventId, sourceKey)).map(item => item.eventId);
        const latestRevision = db.prepare('SELECT MAX(revision) AS revision FROM household_knowledge_records WHERE source_key=? AND record_type=? AND id=?').get(sourceKey,type,record.id).revision;
        const changedModel = record.modelRevision !== undefined && String(record.modelRevision) !== modelRevision;
        const validity = record.revision !== latestRevision ? 'superseded' : TERMINAL.has(record.status) ? 'terminal' : missingEvidence.length ? 'missing-evidence' : changedModel ? 'model-changed' : record.expiresAt <= at ? 'expired' : 'current';
        return { ...record, validity, current: validity === 'current', missingEvidence };
      });
  }
  function prune(at = now(), retentionDays = 30) {
    time(at, '清理时间');
    if (!Number.isFinite(retentionDays) || retentionDays < 1 || retentionDays > 3650) throw problem('保留期限无效');
    const cutoff = at - retentionDays * 86400000;
    return transaction(() => {
      db.prepare('DELETE FROM household_knowledge_records WHERE updated_at<?').run(cutoff);
      db.prepare(`DELETE FROM household_knowledge_evidence WHERE NOT EXISTS (SELECT 1 FROM household_knowledge_records r
        WHERE r.source_key=household_knowledge_evidence.source_key AND r.record_type=household_knowledge_evidence.record_type
        AND r.id=household_knowledge_evidence.record_id AND r.revision=household_knowledge_evidence.revision)`).run();
      db.prepare('DELETE FROM household_model_records WHERE source_key IN (SELECT source_key FROM household_model_versions WHERE observed_at<?)').run(cutoff);
      db.prepare('DELETE FROM household_model_versions WHERE observed_at<?').run(cutoff);
    });
  }
  return { replaceProjection, ensureModelRevision, readProjection, queryEvents, getEvidenceEvents, saveHypothesis: record => save('hypothesis',record), listHypotheses: input => list('hypothesis',input),
    saveTask: record => save('task',record), listTasks: input => list('task',input), prune };
}
module.exports = { createHouseholdKnowledgeStore };
