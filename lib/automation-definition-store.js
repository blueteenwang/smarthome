const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const M = require('./automation-storage-migration');
const { createAutomationRunStore } = require('./automation-run-store');

/** One private, process-exclusive authority for all automation definitions.
 * Construction/import is inert. open() is an explicit, offline startup step.
 * Legacy payloads remain lossless in P1; running engines and permission semantics
 * are deliberately unchanged. No HA, model, scheduler or identity dependencies.
 */
function createAutomationDefinitionStore({dataDir,configPath,checkpoint=()=>{},now=Date.now}) {
  const file=path.join(dataDir,'automation-store.sqlite'),carePath=path.join(dataDir,'household-care.json');
  let db=null,failed=false,fenceSignature,execution,aggregate;
  function checkFence(state){
    const signature=()=>[configPath,carePath].map(file=>{const s=fs.statSync(file,{bigint:true});return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join("/")}).join("|");
    const before=signature();
    if(before===fenceSignature)return;
    M.assertFenced(configPath,carePath,state);
    if(signature()!==before)throw M.fault("AUTOMATION_LEGACY_WRITE_CONFLICT");
    fenceSignature=before;
  }
  function readState() {
    const row=db.prepare('SELECT payload FROM automation_state WHERE id=1').get();
    if(!row)return null;
    const state=JSON.parse(row.payload);
    if(state.schemaVersion!==1 || !Number.isSafeInteger(state.revision) || state.revision<1 || !state.migration || !Array.isArray(state.records) || !state.versions || !['rule','lighting'].every(k=>Number.isSafeInteger(state.versions[k])&&state.versions[k]>0) || state.records.some(r=>!r||!Number.isSafeInteger(r.revision)||r.revision<1))throw M.fault('AUTOMATION_STORE_INVALID');
    for(const kind of ['rule','lighting']) M.validateItems(kind,state.records.filter(r=>r.kind===kind).map(r=>r.payload));
    if(state.records.some(r=>!['rule','lighting'].includes(r.kind)))throw M.fault('AUTOMATION_STORE_INVALID');
    M.validateSettings(state.settings);
    return state;
  }
  function persist(state, previous) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if(previous)db.prepare('INSERT INTO automation_checkpoints(payload) VALUES(?)').run(JSON.stringify(previous));
      db.prepare('INSERT INTO automation_state(id,payload) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(JSON.stringify(state));
      checkpoint('before-commit'); db.exec('COMMIT');
    }catch(e){try{db.exec('ROLLBACK')}catch{} throw e;}
  }
  function requireOpen(){if(!db||failed)throw M.fault('AUTOMATION_STORAGE_UNAVAILABLE');}
  function assertHealthy(){
    requireOpen();
    try {const s=readState();if(s?.migration.phase!=='active')throw M.fault('AUTOMATION_STORAGE_INACTIVE');checkFence(s);}
    catch(e){failed=true;throw M.fault(e.code?.startsWith("AUTOMATION_")?e.code:"AUTOMATION_STORAGE_UNAVAILABLE");}
  }
  function open({migrate=true}={}) {
    if(db)throw M.fault('AUTOMATION_STORE_ALREADY_OPEN');
    fs.mkdirSync(dataDir,{recursive:true});
    if(!fs.existsSync(file)){const fd=fs.openSync(file,'wx',0o600);fs.closeSync(fd);}
    try {
      db=new DatabaseSync(file);fs.chmodSync(file,0o600);
      db.exec('PRAGMA busy_timeout=0; PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS automation_state(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS automation_checkpoints(id INTEGER PRIMARY KEY,payload TEXT NOT NULL); COMMIT;');
      if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw M.fault('AUTOMATION_STORE_INVALID');
      let state=readState();
      if(!state){
        if(!migrate)throw M.fault('AUTOMATION_NOT_MIGRATED');
        state=M.prepare(configPath,carePath);persist(state);checkpoint('import-committed');
      }
      if(migrate){
        if(state.migration.phase==='imported'){
          M.finishImport(configPath,carePath,state,checkpoint);
          state.migration.phase='active';persist(state);checkpoint('migration-active');
        }
        if(state.migration.phase!=='active')throw M.fault('AUTOMATION_ROLLBACK_REQUIRES_OLD_VERSION');
        M.assertFenced(configPath,carePath,state);
      }
      failed=false;fenceSignature=undefined;execution=undefined;return summary();
    }catch(e){try{db?.close()}catch{} db=null;failed=true;throw M.fault(e.code?.startsWith('AUTOMATION_')?e.code:'AUTOMATION_STORAGE_OPEN_FAILED');}
  }
  function aggregateMeta(){if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='automation_aggregate_meta'").get())return null;const row=db.prepare('SELECT body FROM automation_aggregate_meta WHERE id=1').get();return row?JSON.parse(row.body):null;}
  function aggregateActive(){const meta=aggregateMeta();return Boolean(meta&&meta.status!=='inactive');}
  function read(kind){
    assertHealthy();if(aggregateActive())throw M.fault('AUTOMATION_LEGACY_WRITER_RETIRED');if(!['rule','lighting'].includes(kind))throw M.fault('AUTOMATION_KIND_INVALID');
    const state=readState();
    return {items:M.clone(state.records.filter(r=>r.kind===kind).map(r=>r.payload)),settings:M.clone(state.settings),version:state.versions[kind]};
  }
  function replace(kind,{items,settings},expectedVersion){
    assertHealthy();if(aggregateActive())throw M.fault('AUTOMATION_LEGACY_WRITER_RETIRED');
    if(!['rule','lighting'].includes(kind))throw M.fault('AUTOMATION_KIND_INVALID');
    M.validateItems(kind,items);if(kind==='rule')M.validateSettings(settings);
    const state=readState();
    if(state.versions[kind]!==expectedVersion)throw M.fault('AUTOMATION_VERSION_CONFLICT');
    const old=state.records.filter(r=>r.kind===kind);
    const records=items.map(payload=>{
      const prior=old.find(r=>r.payload.id===payload.id);
      return {kind,payload:M.clone(payload),revision:prior?prior.revision+(M.same(prior.payload,payload)?0:1):1};
    });
    state.records=state.records.filter(r=>r.kind!==kind).concat(records);
    if(kind==='rule')state.settings=M.clone(settings);
    state.revision++;state.versions[kind]++;
    try{persist(state)}catch{failed=true;throw M.fault('AUTOMATION_STORAGE_WRITE_FAILED');}
    return {version:state.versions[kind]};
  }
  function summary(){
    requireOpen();const s=readState();
    const meta=aggregateMeta();
    if(meta&&(meta.status!=='inactive'||s.migration.phase!=='rolled-back'))return {schemaVersion:2,phase:s.migration.phase,revision:meta.revision,generation:meta.generation,aggregateStatus:meta.status,sourceRevision:s.revision,migration:meta.migration};
    return {schemaVersion:s.schemaVersion,phase:s.migration.phase,revision:s.revision,rules:s.records.filter(r=>r.kind==='rule').length,lighting:s.records.filter(r=>r.kind==='lighting').length};
  }
  function rollback(expectedRevision){
    requireOpen();if(aggregateActive())throw M.fault('AUTOMATION_AGGREGATE_ROLLBACK_REQUIRES_EXPORT');let state=readState();
    if(!Number.isSafeInteger(expectedRevision)||state.revision!==expectedRevision)throw M.fault('AUTOMATION_VERSION_CONFLICT');
    if(state.migration.phase==='rolled-back')return summary();
    if(state.migration.phase==='imported'){M.finishImport(configPath,carePath,state,checkpoint);state.migration.phase='active';persist(state);}
    if(state.migration.phase==='active'){
      M.assertFenced(configPath,carePath,state);
      state.migration.rollback={rules:state.records.filter(r=>r.kind==='rule').map(r=>r.payload),plans:state.records.filter(r=>r.kind==='lighting').map(r=>r.payload),settings:M.clone(state.settings)};
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='automation_control'").get();
      if (tables) {
        const paused = db.prepare('SELECT paused FROM automation_control WHERE id=1').get()?.paused;
        const held = db.prepare('SELECT 1 FROM automation_targets LIMIT 1').get();
        if (paused || held) {
          state.migration.rollback.settings = { ...state.migration.rollback.settings, enabled: false };
          state.migration.rollback.plans = state.migration.rollback.plans.map(p => ({ ...p, mode: 'observe' }));
        }
      }
      state.migration.phase='rolling-back';persist(state);checkpoint('rollback-started');
    }
    if(state.migration.phase==='rolling-back'){
      M.exportLatest(configPath,carePath,state,checkpoint, session => {
        if (!session.runId) return session;
        const row = db.prepare('SELECT body FROM automation_runs WHERE id=?').get(session.runId);
        const run = row && JSON.parse(row.body);
        const feedbackTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='automation_feedback'").get();
        if (run && feedbackTable) {
          const feedback = db.prepare('SELECT * FROM automation_feedback WHERE run_id=? AND member_id=? ORDER BY rowid DESC LIMIT 1').get(run.id, run.memberId);
          if (feedback) run.feedback = { id: feedback.id, runId: feedback.run_id, memberId: feedback.member_id,
            verdict: feedback.verdict, basis: feedback.basis, at: feedback.at,
            ...(feedback.verdict === 'adjust' ? { value: feedback.value } : {}) };
        }
        const { runId, feedbackId, ...legacy } = require('./automation-session-result').projectSession(session, run);
        return legacy;
      });
      state.migration.phase='rollback-finalizing';persist(state);checkpoint('rollback-finalizing');
    }
    if(state.migration.phase==='rollback-finalizing'){
      M.finishRollback(configPath,carePath,state,checkpoint);
      state.migration.phase='rolled-back';persist(state);
    }
    if(state.migration.phase!=='rolled-back')throw M.fault('AUTOMATION_ROLLBACK_INVALID_PHASE');
    return summary();
  }
  function rollbackAggregate(expectedRevision) {
    requireOpen();
    let meta=aggregateMeta();
    if(!meta || meta.revision!==expectedRevision)throw M.fault('AUTOMATION_VERSION_CONFLICT');
    if(meta.status!=='inactive') {
      assertHealthy();
      const service=require('./automation-definition-service').createAutomationDefinitionService({store:aggregateStore()});
      const exported=service.exportLegacy(), source=readState();
      const checkpointId='v2-rollback:'+meta.generation;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('INSERT INTO automation_aggregate_checkpoints VALUES(?,?)').run(checkpointId,JSON.stringify(exported.archive));
        const strip=payload=>{const {automationId,aggregateRevision,authorizationRevision,generation,...old}=payload;return old;};
        source.records=[...exported.rules.map(payload=>({kind:'rule',payload:strip(payload),revision:payload.aggregateRevision})),...exported.plans.map(payload=>({kind:'lighting',payload:strip(payload),revision:payload.aggregateRevision}))];
        source.settings={...source.settings,enabled:false};source.revision++;source.versions.rule++;source.versions.lighting++;
        source.migration.aggregateRollback={checkpointId,revision:meta.revision};
        for(const kind of ['rule','lighting'])for(const payload of kind==='rule'?exported.rules:exported.plans)db.prepare('INSERT INTO automation_aggregate_aliases VALUES(?,?,?) ON CONFLICT(kind,old_id) DO UPDATE SET automation_id=excluded.automation_id').run(kind,payload.id,payload.automationId);
        meta={...meta,status:'inactive',generation:meta.generation+1,rollbackSourceRevision:source.revision};
        db.prepare('UPDATE automation_state SET payload=? WHERE id=1').run(JSON.stringify(source));
        db.prepare('UPDATE automation_aggregate_meta SET body=? WHERE id=1').run(JSON.stringify(meta));
        checkpoint('aggregate-rollback-before-commit');db.exec('COMMIT');
      } catch(error) {try{db.exec('ROLLBACK')}catch{}throw M.fault('AUTOMATION_AGGREGATE_ROLLBACK_FAILED');}
      aggregate=undefined;checkpoint('aggregate-rollback-prepared');
    }
    return rollback(meta.rollbackSourceRevision);
  }
  function remigrate(expectedRevision){
    requireOpen();const previous=readState();
    if(previous.migration.phase!=='rolled-back'||previous.revision!==expectedRevision)throw M.fault('AUTOMATION_VERSION_CONFLICT');
    const state=M.prepare(configPath,carePath);
    state.revision=previous.revision+1;
    state.versions={rule:previous.versions.rule+1,lighting:previous.versions.lighting+1};
    persist(state,previous);checkpoint('import-committed');
    M.finishImport(configPath,carePath,state,checkpoint);
    state.migration.phase='active';persist(state);return summary();
  }
  function aggregateStore() {
    assertHealthy();
    aggregate ||= require('./automation-aggregate-store').createAutomationAggregateStore({ db, readLegacy: readState, assertHealthy, checkpoint, now });
    return aggregate;
  }
  function executionStore() {
    assertHealthy();
    execution ||= createAutomationRunStore({ db, assertHealthy, now });
    return execution;
  }
  function reviewRestore() {
    assertHealthy();
    return require('./automation-restore-review').reviewRestoredAutomations({
      dataDir, configPath, getAggregate: aggregateStore, now,
      readReceipt(id) {
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='automation_restore_reviews'").get()) return null;
        const row = db.prepare('SELECT body FROM automation_restore_reviews WHERE id=?').get(id);
        return row ? JSON.parse(row.body) : null;
      },
      writeReceipt(receipt) {
        checkpoint('restore-before-receipt');
        db.exec('CREATE TABLE IF NOT EXISTS automation_restore_reviews(id TEXT PRIMARY KEY,body TEXT NOT NULL)');
        db.prepare('INSERT INTO automation_restore_reviews(id,body) VALUES(?,?)').run(receipt.restoreId, JSON.stringify(receipt));
        checkpoint('restore-receipt-saved');
      },
    });
  }
  function close(){try{db?.close()}finally{db=null;failed=true;}}
  return {aggregateStore,executionStore,reviewRestore,open,read,replace,assertHealthy,summary,rollback,rollbackAggregate,remigrate,close,file};
}
function openAutomationDefinitionStore({dataDir,configPath,config}) {
  const store=createAutomationDefinitionStore({dataDir,configPath});
  try {store.open();store.reviewRestore();}
  catch(error){store.close();throw error;}
  // Settings saves retain only the fenced compatibility document, never a stale
  // in-memory copy of the original definitions.
  config.automation=M.readJson(configPath).automation;
  return store;
}
module.exports={createAutomationDefinitionStore,openAutomationDefinitionStore};
