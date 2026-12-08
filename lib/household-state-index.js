// Transactional, disposable read model. HomeState and its events remain owners.
const finite = value => typeof value === 'number' && Number.isFinite(value);
function text(value, max = 160) {
  return typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
}
function scalar(value) {
  if (finite(value) || typeof value === 'boolean' || value === null) return value;
  const clean = text(value);
  return clean && !/:\/\/|^Bearer\s|^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./i.test(clean) ? clean : null;
}
function stamp(value) { return Number.isSafeInteger(value) && value > 0 ? value : null; }
function fact(value, observedAt) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {value};
  const at = stamp(observedAt) || stamp(source.updatedAt) || stamp(source.observedAt);
  const result = {
    value: scalar(source.value), certainty: source.kind === 'inference' ? 'inferred' : 'observed',
    observedAt: at, expiresAt: stamp(source.expiresAt),
    sources: (Array.isArray(source.sources) ? source.sources : []).slice(0, 32).flatMap(item => {
      const eventId = text(item?.eventId), adapter = text(item?.adapter, 40);
      return eventId ? [{eventId,...(adapter ? {adapter} : {})}] : [];
    }),
  };
  if (finite(source.confidence) && source.confidence >= 0 && source.confidence <= 1) result.confidence = source.confidence;
  if (stamp(source.since)) result.since = source.since;
  return result;
}
function entries(value) { return value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : []; }
function project(snapshot) {
  const records = [], keys = new Set();
  const add = (kind, id, spaceId, data, observedAt) => {
    if (!text(id, 512) || !id) return;
    const key = JSON.stringify([kind,id]);
    if (keys.has(key)) throw Object.assign(Error('家庭状态索引标识重复'), {status:409});
    keys.add(key);
    if (records.length >= 10000) throw Object.assign(Error('家庭状态索引数量超限'), {status:413});
    const row = {kind,id,spaceId:text(spaceId),data};
    const body = JSON.stringify(row);
    if (Buffer.byteLength(body) > 16384) throw Object.assign(Error('家庭状态记录超限'), {status:413});
    records.push({...row,body,observedAt:stamp(observedAt) || 0});
  };
  for (const [key, device] of entries(snapshot.devices)) {
    if (!device || typeof device !== 'object') continue;
    const id = text(device.entityId) || text(key), state = fact(device.state, device.observedAt || device.updatedAt);
    const data = {name:text(device.name),domain:text(device.domain,40),state,available:device.available !== false && !device.removed,removed:device.removed === true};
    add('device',id,device.spaceId,data,state.observedAt);
  }
  const addEnvironment = (values, spaceId) => {
    for (const [metric, value] of entries(values)) {
      if (!text(metric,80)) continue;
      const evidence = fact(value);
      add('environment',JSON.stringify([spaceId || null,metric]),spaceId,{metric,state:evidence,unit:text(value?.unit,40),entityId:text(value?.entityId)},evidence.observedAt);
    }
  };
  for (const [key, space] of entries(snapshot.spaces)) {
    if (!space || typeof space !== 'object') continue;
    const id = text(space.id) || text(key), occupancy = fact(space.occupancy);
    occupancy.certainty = 'inferred';
    if (text(space.occupancy?.phase,40)) occupancy.phase = space.occupancy.phase;
    if (text(space.occupancy?.decision?.status,40)) occupancy.evidenceStatus = space.occupancy.decision.status;
    add('space',id,id,{name:text(space.name),occupancy},occupancy.observedAt);
    addEnvironment(space.environment,id);
  }
  addEnvironment(snapshot.environment,null);
  for (const [key, activity] of entries(snapshot.activities)) {
    if (!activity || typeof activity !== 'object') continue;
    const state = fact(activity.label); state.certainty = 'inferred';
    add('activity',text(activity.id) || text(key),activity.spaceId,{state},state.observedAt);
  }
  return records;
}

function createHouseholdStateIndex({db} = {}) {
  if (!db?.prepare || !db?.exec) throw Error('家庭状态索引数据库依赖无效');
  let sequence = 0;
  const transaction = operation => {
    const key = `household_state_index_${++sequence}`; db.exec(`SAVEPOINT ${key}`);
    try { const result = operation(); db.exec(`RELEASE ${key}`); return result; }
    catch(error) { db.exec(`ROLLBACK TO ${key}`); db.exec(`RELEASE ${key}`); throw error; }
  };
  transaction(()=>db.exec(`
    CREATE TABLE IF NOT EXISTS household_current_meta (
      home_id TEXT PRIMARY KEY, source_key TEXT, revision INTEGER NOT NULL, observed_at INTEGER NOT NULL, available INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS household_current_records (
      home_id TEXT NOT NULL, source_key TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
      space_id TEXT, revision INTEGER NOT NULL, observed_at INTEGER NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY(home_id,source_key,kind,id)
    );
    CREATE INDEX IF NOT EXISTS idx_household_current_scope ON household_current_records(home_id,source_key,space_id,kind,id);
  `));
  const metadata = db.prepare(`INSERT INTO household_current_meta(home_id,source_key,revision,observed_at,available) VALUES(?,?,?,?,?)
    ON CONFLICT(home_id) DO UPDATE SET source_key=excluded.source_key,revision=excluded.revision,observed_at=excluded.observed_at,available=excluded.available
    WHERE source_key IS NOT excluded.source_key OR revision<>excluded.revision OR observed_at<>excluded.observed_at OR available<>excluded.available`);
  const upsert = db.prepare(`INSERT INTO household_current_records(home_id,source_key,kind,id,space_id,revision,observed_at,body) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(home_id,source_key,kind,id) DO UPDATE SET space_id=excluded.space_id,revision=excluded.revision,observed_at=excluded.observed_at,body=excluded.body
    WHERE body<>excluded.body OR observed_at<>excluded.observed_at`);
  function replace(snapshot = {}) {
    const homeId = text(snapshot.homeId) || 'home', sourceKey = text(snapshot.haSourceScope);
    const revision = Number.isSafeInteger(snapshot.revision) && snapshot.revision >= 0 ? snapshot.revision : 0;
    const observedAt = stamp(snapshot.observedAt) || 0;
    const records = sourceKey ? project(snapshot) : [];
    return transaction(()=>{
      const prior = db.prepare('SELECT revision,source_key FROM household_current_meta WHERE home_id=?').get(homeId);
      if (sourceKey && prior?.source_key === sourceKey && prior.revision > revision) throw Object.assign(Error('家庭状态索引拒绝旧版本'),{status:409});
      if (!sourceKey) {
        const changed = Number(db.prepare('DELETE FROM household_current_records WHERE home_id=?').run(homeId).changes);
        metadata.run(homeId,null,revision,observedAt,0);
        return {available:false,revision,count:0,changed};
      }
      let changed = Number(db.prepare('DELETE FROM household_current_records WHERE home_id=? AND source_key<>?').run(homeId,sourceKey).changes);
      const present = new Set(records.map(record=>JSON.stringify([record.kind,record.id])));
      for (const row of db.prepare('SELECT kind,id FROM household_current_records WHERE home_id=? AND source_key=?').iterate(homeId,sourceKey)) {
        if (!present.has(JSON.stringify([row.kind,row.id]))) changed += Number(db.prepare('DELETE FROM household_current_records WHERE home_id=? AND source_key=? AND kind=? AND id=?').run(homeId,sourceKey,row.kind,row.id).changes);
      }
      for (const record of records) changed += Number(upsert.run(homeId,sourceKey,record.kind,record.id,record.spaceId,revision,record.observedAt,record.body).changes);
      metadata.run(homeId,sourceKey,revision,observedAt,1);
      return {available:true,revision,count:records.length,changed};
    });
  }
  function meta({homeId,sourceKey} = {}) {
    if (!text(homeId) || !text(sourceKey)) return null;
    const row = db.prepare('SELECT revision,observed_at AS observedAt,available FROM household_current_meta WHERE home_id=? AND source_key=?').get(homeId,sourceKey);
    return row ? {...row,available:row.available === 1} : null;
  }
  function read({homeId,sourceKey,spaceIds,limit = 100,now = Date.now()} = {}) {
    if (!text(homeId) || !text(sourceKey)) return [];
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !stamp(now)) throw Object.assign(Error('家庭状态查询范围无效'),{status:400});
    if (spaceIds !== undefined && (!Array.isArray(spaceIds) || !spaceIds.length || spaceIds.length > 16 || spaceIds.some(id=>!text(id) || !id))) throw Object.assign(Error('家庭状态空间范围无效'),{status:400});
    if (!meta({homeId,sourceKey})?.available) return [];
    const rows = [], parameters = [homeId,sourceKey,...(spaceIds || []),limit]; let bytes = 0;
    const filter = spaceIds ? ` AND space_id IN (${spaceIds.map(()=>'?').join(',')})` : '';
    for (const row of db.prepare(`SELECT body,revision,observed_at AS observedAt FROM household_current_records WHERE home_id=? AND source_key=?${filter} ORDER BY kind,id LIMIT ?`).iterate(...parameters)) {
      bytes += Buffer.byteLength(row.body);
      if (bytes > 262144) throw Object.assign(Error('家庭状态查询结果超限，请缩小范围'),{status:413});
      const record = JSON.parse(row.body), evidence = record.data.state || record.data.occupancy;
      const at = evidence?.observedAt, expiry = evidence?.expiresAt;
      const freshness = record.data.available === false ? 'unavailable' : evidence?.value === null || evidence?.value === undefined || !stamp(at) || at > now ? 'unknown' : now - at > 60000 || stamp(expiry) && expiry <= now ? 'stale' : 'fresh';
      rows.push({...record,revision:row.revision,observedAt:row.observedAt,freshness});
    }
    return rows;
  }
  return {replace,read,meta};
}
module.exports = {createHouseholdStateIndex};
