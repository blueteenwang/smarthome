const test = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {createAutomationRunStore} = require('../lib/automation-run-store');
const {createAutomationHistoryReader} = require('../lib/automation-history');
const TARGET='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';
function fixture(t){
 const db=new DatabaseSync(':memory:');let at=1000;
 const records=createAutomationRunStore({db,now:()=>at});t.after(()=>db.close());
 const reader=createAutomationHistoryReader();
 function add(id,definitionId,time){at=time;records.begin({id,episode:id,kind:'lighting',definitionId,mode:'suggest'});records.finish(id,'suggested',{observedProposal:true});}
 const query=options=>reader({records,events:[{id:'synthetic-unbound-event',type:'command.accepted_unverified',occurredAt:999999,correlationId:'synthetic-unbound-command',payload:{}}],activities:[{id:'synthetic-unbound-activity',source:'manual',ts:999998}],...options});
 return {records,add,query};
}
test('definition paging finds old canonical results beyond 170 newer unrelated runs without misassigning legacy sources',t=>{
 const f=fixture(t);for(let i=0;i<7;i++)f.add('target-'+i,TARGET,1000);for(let i=0;i<170;i++)f.add('other-'+i,OTHER,2000+i);
 const global=f.query({limit:50});assert.equal(global.timeline.some(row=>row.definitionId===TARGET),false);
 const first=f.query({definitionId:TARGET,limit:2});assert.deepEqual(first.timeline.map(row=>row.id),['target-6','target-5']);assert.ok(first.nextCursor);assert.equal(first.nextCursor.length,36);
 f.add('target-new-backdated',TARGET,900);f.add('target-new-latest',TARGET,999999);
 const rows=[...first.timeline];let cursor=first.nextCursor;
 while(cursor){const page=f.query({definitionId:TARGET,limit:2,before:cursor});rows.push(...page.timeline);cursor=page.nextCursor;assert.ok(rows.length<=7);}
 assert.deepEqual(rows.map(row=>row.id),['target-6','target-5','target-4','target-3','target-2','target-1','target-0']);assert.ok(rows.every(row=>row.definitionId===TARGET));
 assert.equal(f.query({definitionId:TARGET,limit:50}).timeline.length,9);
});
test('definition cursor cannot be rebound or replayed as global history, and global cursor cannot become scoped',t=>{
 const f=fixture(t);for(let i=0;i<4;i++){f.add('target-'+i,TARGET,1000+i);f.add('other-'+i,OTHER,2000+i);}
 const scoped=f.query({definitionId:TARGET,limit:1}),global=f.query({limit:1});
 for(const options of [{before:scoped.nextCursor},{before:scoped.nextCursor,definitionId:OTHER},{before:global.nextCursor,definitionId:TARGET}])assert.throws(()=>f.query(options),error=>error.statusCode===400);
 assert.equal(f.query({definitionId:TARGET,limit:1,before:scoped.nextCursor}).timeline[0].id,'target-2');
});
test('scope validation fails closed while omitted scope preserves legacy history',t=>{
 const f=fixture(t);f.add('target',TARGET,1000);
 for(const definitionId of ['',null,[],[TARGET],{},1,'../synthetic','x'.repeat(161)])assert.throws(()=>f.query({definitionId}),error=>error.statusCode===400);
 assert.ok(f.query({}).timeline.some(row=>row.id==='synthetic-unbound-command'));
 assert.ok(f.query({}).timeline.some(row=>row.id==='synthetic-unbound-activity'));
 assert.equal(f.query({definitionId:OTHER}).timeline.length,0);
});
