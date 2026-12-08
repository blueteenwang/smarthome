const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createHouseholdKnowledgeStore } = require('../lib/household-knowledge-store');

const AT = 1750000000000;
function fixture(t, file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS household_events(id TEXT PRIMARY KEY,occurred_at INTEGER NOT NULL,type TEXT NOT NULL,body TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO household_events(id,occurred_at,type,body) VALUES(?,?,?,?)');
  const append = (id, spaceId = 'synthetic-study', sourceScope = 'synthetic-source', occurredAt = AT) => {
    const event = {id,type:'occupancy.observed',spaceId,sourceScope,occurredAt,receivedAt:occurredAt,payload:{active:true}};
    insert.run(id,occurredAt,event.type,JSON.stringify(event)); return event;
  };
  let at = AT;
  const store = createHouseholdKnowledgeStore({db,now:()=>at});
  t.after(()=>{try{db.close();}catch{}});
  return {db,store,append,clock:value=>{at=value;}};
}
const scope = {sourceKey:'synthetic-source',spaceIds:['synthetic-study']};
const hypothesis = (overrides = {}) => ({
  id:'synthetic-location',sourceKey:scope.sourceKey,spaceId:'synthetic-study',kind:'occupancy',
  summary:'存在活动，但身份未知',status:'proposed',confidence:'low',evidence:[{eventId:'synthetic-event',relation:'supports'}],
  createdAt:AT,expiresAt:AT+60000,...overrides,
});
const task = (overrides = {}) => ({
  id:'synthetic-observe',sourceKey:scope.sourceKey,spaceId:'synthetic-study',goal:'等待新鲜观察',status:'waiting',
  evidence:[{eventId:'synthetic-event',relation:'supports'}],steps:[{kind:'wait',summary:'等待下一次传感器观察'}],
  createdAt:AT,expiresAt:AT+60000,...overrides,
});

test('additive schema keeps legacy ledger and projection scopes remain independent', t=>{
  const {store,db} = fixture(t);
  const old=db.prepare('INSERT INTO household_events(id,occurred_at,type,body) VALUES(?,?,?,?)');
  old.run('synthetic-legacy',AT,'legacy',JSON.stringify({id:'synthetic-legacy',spaceId:'synthetic-study'}));
  const records=[{kind:'space',id:'synthetic-study',spaceId:'synthetic-study',data:{name:'演示书房'}}];
  store.replaceProjection({sourceKey:scope.sourceKey,revision:1,records,observedAt:AT});
  store.replaceProjection({sourceKey:scope.sourceKey,revision:1,spaceIds:['synthetic-hall'],records:[{kind:'space',id:'synthetic-hall',spaceId:'synthetic-hall',data:{name:'演示走廊'}}],observedAt:AT});
  assert.equal(store.readProjection(scope)[0].data.name,'演示书房');
  store.replaceProjection({sourceKey:scope.sourceKey,revision:1,spaceIds:scope.spaceIds,records:[{...records[0],data:{name:'已核对的演示书房'}}],observedAt:AT+1});
  assert.equal(store.readProjection(scope)[0].data.name,'已核对的演示书房');
  assert.equal(store.readProjection({...scope,spaceIds:['synthetic-hall']}).length,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM household_events').get().n,1);
  assert.deepEqual(store.queryEvents({...scope,since:AT-1,until:AT+1}),[]);
  assert.deepEqual(store.readProjection({...scope,sourceKey:'synthetic-other-source'}),[]);
});

test('event scope and source filtering precede limit with stable equal-time ordering',t=>{
  const {store,append,db}=fixture(t);
  append('synthetic-a');append('synthetic-z');
  for(let n=0;n<200;n++) append('synthetic-busy-'+n,'synthetic-other-space','synthetic-source',AT+1+n);
  append('synthetic-wrong-source','synthetic-study','synthetic-other-source',AT+999);
  db.prepare('INSERT INTO household_events VALUES(?,?,?,?)').run('synthetic-invalid',AT,'bad','not-json');
  assert.deepEqual(store.queryEvents({...scope,since:AT-1,until:AT+1000,limit:1}).map(e=>e.id),['synthetic-z']);
  assert.deepEqual(store.queryEvents({...scope,since:AT-1,until:AT+1000,limit:2}).map(e=>e.id),['synthetic-z','synthetic-a']);
  assert.throws(()=>store.queryEvents({...scope,limit:10000}),/数量/);
  assert.throws(()=>store.queryEvents({...scope,spaceIds:[]}),/范围/);
});

test('hypotheses retain immutable revisions and require optimistic update checks', t=>{
  const {store,append}=fixture(t);append('synthetic-event');append('synthetic-counter');
  const first=store.saveHypothesis(hypothesis());assert.equal(first.revision,1);assert.equal(first.executable,false);
  assert.throws(()=>store.saveHypothesis(hypothesis({summary:'没有版本检查'})),{status:409});
  assert.throws(()=>store.saveHypothesis(hypothesis({expectedRevision:9})),{status:409});
  const second=store.saveHypothesis(hypothesis({status:'contested',summary:'新观察与原判断冲突',expectedRevision:1,evidence:[{eventId:'synthetic-event',relation:'supports'},{eventId:'synthetic-counter',relation:'contradicts'}]}));
  assert.equal(second.revision,2);
  const third=store.saveHypothesis(hypothesis({status:'retracted',summary:'用户纠正后撤回',expectedRevision:2}));assert.equal(third.revision,3);
  const latest=store.listHypotheses(scope);assert.equal(latest.length,1);assert.equal(latest[0].status,'retracted');assert.equal(latest[0].current,false);
  const history=store.listHypotheses({...scope,includeHistory:true});assert.equal(history.length,3);
  assert.equal(history.find(r=>r.revision===1).summary,'存在活动，但身份未知');
  assert.equal(history.find(r=>r.revision===1).validity,'superseded');
});

test('missing or foreign-source evidence cannot commit a record or partial revision',t=>{
  const {store,append,db}=fixture(t);append('synthetic-event');append('synthetic-foreign','synthetic-study','synthetic-foreign-source');
  store.saveHypothesis(hypothesis());
  for(const eventId of ['synthetic-missing','synthetic-foreign']){
    assert.throws(()=>store.saveHypothesis(hypothesis({expectedRevision:1,evidence:[{eventId:'synthetic-event',relation:'supports'},{eventId,relation:'contradicts'}]})),{status:409});
  }
  assert.equal(store.listHypotheses({...scope,includeHistory:true}).length,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM household_knowledge_evidence').get().n,1);
});

test('cross-space evidence remains linked within same source without leaking query scope',t=>{
  const {store,append}=fixture(t);append('synthetic-event','synthetic-living');
  store.saveHypothesis(hypothesis());
  assert.equal(store.listHypotheses(scope)[0].validity,'current');
  assert.deepEqual(store.queryEvents({...scope,since:AT-1,until:AT+1}),[]);
  assert.deepEqual(store.listHypotheses({...scope,spaceIds:['synthetic-living']}),[]);
});

test('expiry and pruned evidence invalidate current inference without erasing history',t=>{
  const {store,append,db,clock}=fixture(t);append('synthetic-event');
  store.saveHypothesis(hypothesis());store.saveTask(task());
  assert.equal(store.listHypotheses(scope)[0].current,true);
  clock(AT+60001);assert.equal(store.listHypotheses(scope)[0].validity,'expired');
  db.prepare('DELETE FROM household_events WHERE id=?').run('synthetic-event');
  const saved=store.listHypotheses(scope)[0];assert.equal(saved.validity,'missing-evidence');assert.deepEqual(saved.missingEvidence,['synthetic-event']);
  assert.equal(store.listTasks(scope)[0].current,false);
  store.prune(AT+32*86400000,30);
  assert.equal(store.listHypotheses({...scope,includeHistory:true}).length,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM household_knowledge_evidence').get().n,0);
});

test('tasks only store bounded observation planning and never executable commands', t=>{
  const {store,append}=fixture(t);append('synthetic-event');
  assert.equal(store.saveTask(task()).revision,1);
  for(const steps of [[{kind:'execute',summary:'禁止执行'}],[{kind:'observe',summary:'禁止参数',service:'turn_on'}]])
    assert.throws(()=>store.saveTask(task({id:'synthetic-invalid',steps})),/步骤/);
  assert.throws(()=>store.saveTask(task({id:'synthetic-invalid',executable:true})),/字段/);
  assert.throws(()=>store.saveHypothesis(hypothesis({status:'confirmed'})),/状态/);
  assert.throws(()=>store.replaceProjection({sourceKey:scope.sourceKey,revision:1,observedAt:AT,records:[{kind:'device',id:'synthetic-light',spaceId:'synthetic-study',data:{url:'synthetic-private'}}]}),/凭据/);
});

test('projection replacement validates all records before changing existing data',t=>{
  const {store}=fixture(t),record={kind:'space',id:'synthetic-study',spaceId:'synthetic-study',data:{name:'演示书房'}};
  store.replaceProjection({sourceKey:scope.sourceKey,revision:1,observedAt:AT,records:[record]});
  assert.throws(()=>store.replaceProjection({sourceKey:scope.sourceKey,revision:2,observedAt:AT,records:[record,record]}),/重复/);
  assert.equal(store.readProjection(scope).length,1);
  assert.throws(()=>store.replaceProjection({sourceKey:scope.sourceKey,revision:2,observedAt:AT,spaceIds:['synthetic-other'],records:[record]}),/空间/);
  assert.equal(store.readProjection(scope)[0].data.name,'演示书房');
});

test('reopening existing SQLite preserves evidence-linked records and rejects future schema',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-household-knowledge-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'synthetic.sqlite'),{store,append,db}=fixture(t,file);append('synthetic-event');
  store.saveTask(task());store.saveHypothesis(hypothesis());
  db.close();
  const reopened=new DatabaseSync(file);t.after(()=>reopened.close());
  const second=createHouseholdKnowledgeStore({db:reopened,now:()=>AT});
  assert.equal(second.listTasks(scope)[0].goal,'等待新鲜观察');assert.equal(second.listHypotheses(scope)[0].current,true);
  reopened.exec('UPDATE household_knowledge_meta SET version=99');
  assert.throws(()=>createHouseholdKnowledgeStore({db:reopened}),{status:503});
  assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM household_knowledge_records').get().n,2);
});

test('layout model revision changes invalidate derived judgments and task plans',t=>{
  const {store,append}=fixture(t);append('synthetic-event');
  store.saveHypothesis(hypothesis({modelRevision:7}));
  assert.equal(store.listHypotheses(scope)[0].validity,'model-changed');
  store.replaceProjection({sourceKey:scope.sourceKey,revision:7,records:[],observedAt:AT});
  store.saveTask(task({modelRevision:7}));
  assert.equal(store.listHypotheses(scope)[0].current,true);assert.equal(store.listTasks(scope)[0].current,true);
  store.replaceProjection({sourceKey:scope.sourceKey,revision:8,records:[],observedAt:AT+1});
  assert.equal(store.listHypotheses(scope)[0].validity,'model-changed');assert.equal(store.listTasks(scope)[0].current,false);
});

test('oversized observation queries fail explicitly without partial results',t=>{
  const {db,store}=fixture(t);
  const event={id:'synthetic-big-event',spaceId:'synthetic-study',sourceScope:scope.sourceKey,payload:{synthetic:'x'.repeat(270000)}};
  db.prepare('INSERT INTO household_events VALUES(?,?,?,?)').run(event.id,AT,'synthetic.observed',JSON.stringify(event));
  assert.throws(()=>store.queryEvents({...scope,since:AT-1,until:AT+1}),{status:413});
});

test('stable task records can be revised after weeks without changing their creation time',t=>{
  const {store,append,clock}=fixture(t);append('synthetic-event');store.saveTask(task());
  clock(AT+14*86400000);
  const updated=store.saveTask(task({expectedRevision:1,expiresAt:AT+14*86400000+60000}));
  assert.equal(updated.revision,2);assert.equal(updated.createdAt,AT);
  assert.throws(()=>store.saveTask(task({expectedRevision:2,createdAt:AT+1,expiresAt:AT+14*86400000+60000})),{status:409});
  assert.throws(()=>store.saveTask(task({expectedRevision:2,expiresAt:AT+22*86400000})),/时间/);
});
