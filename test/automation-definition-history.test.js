const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createAutomationRunStore}=require('../lib/automation-run-store');
const {createAutomationHistoryReader}=require('../lib/automation-history');
const {createAutomationRoutes}=require('../lib/routes/automation');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
function setup(t){const db=new DatabaseSync(':memory:');let at=1000;const records=createAutomationRunStore({db,now:()=>at});t.after(()=>db.close());const read=createAutomationHistoryReader();function add(id,definitionId,time){at=time;records.begin({id,episode:id,definitionId,kind:'structured',mode:'suggest'});records.finish(id,'suggested',{observedProposal:true});}return {db,records,add,query:input=>read({records,...input})};}
test('definition scope reaches old runs beyond global first page using bounded indexed pages',t=>{
 const f=setup(t);for(let i=0;i<53;i++)f.add('old-'+String(i).padStart(3,'0'),A,1000+i);for(let i=0;i<150;i++)f.add('new-'+i,B,10000+i);
 assert.equal(f.query({limit:50}).timeline.some(r=>r.definitionId===A),false);
 const page=f.query({definitionId:A,limit:20});assert.equal(page.definitionId,A);assert.equal(page.timeline.length,20);assert.equal(page.nextCursor.length,36);
 f.add('backdated-insert',A,1001);let rows=[...page.timeline],cursor=page.nextCursor;
 while(cursor){const next=f.query({definitionId:A,limit:20,before:cursor});rows.push(...next.timeline);cursor=next.nextCursor;}
 assert.equal(rows.length,53);assert.equal(new Set(rows.map(r=>r.id)).size,53);assert.ok(rows.every(r=>r.definitionId===A));assert.equal(rows.some(r=>r.id==='backdated-insert'),false);
 const detail=f.db.prepare("EXPLAIN QUERY PLAN SELECT body FROM automation_runs WHERE rowid<=? AND json_extract(body,'$.definitionId')=? ORDER BY started DESC,id DESC LIMIT ?").all(f.records.historyWatermark(),A,21).map(r=>r.detail).join(' ');
 assert.match(detail,/automation_runs_definition_history/);assert.doesNotMatch(detail,/TEMP B-TREE/);
});
test('definition scope binds cursors and refuses malformed input without changing global history',t=>{
 const f=setup(t);for(let i=0;i<3;i++)f.add('a-'+i,A,1000+i);const scoped=f.query({definitionId:A,limit:1}),global=f.query({limit:1});
 for(const input of [{before:scoped.nextCursor},{definitionId:B,before:scoped.nextCursor},{definitionId:A,before:global.nextCursor},...['',null,[],{},1,'../private',A.toUpperCase()===A?'BAD':A.toUpperCase()].map(definitionId=>({definitionId}))])assert.throws(()=>f.query(input),{statusCode:400});
 assert.equal(f.query({}).definitionId,null);assert.equal(f.query({}).timeline.length,3);
});
test('scoped route returns only canonical runs and rejects repeated query values',async t=>{
 const f=setup(t);f.add('canonical',A,1000);
 const route=createAutomationRoutes({AutomationEngine:{history:[{id:'legacy',ts:2000}]},HomeState:{events:[{id:'event',correlationId:'unscoped',occurredAt:2000,type:'command.verified',payload:{}}]},AutomationRuntime:{records:()=>f.records}}).find(r=>r.name==='GET /api/automation/timeline');
 async function call(query){let status,body;await route.handle({}, {writeHead(s){status=s},end(s){body=JSON.parse(s)}},{query});return {status,body};}
 const result=await call({definitionId:A});assert.equal(result.status,200);assert.deepEqual(result.body.timeline.map(r=>r.id),['canonical']);
 assert.equal((await call({definitionId:[A,A]})).status,400);assert.equal((await call({definitionId:'private-detail'})).status,400);
});
