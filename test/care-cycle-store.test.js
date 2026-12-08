const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createCareCycleStore}=require('../lib/care-cycle-store');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-care-cycles-')),file=path.join(dir,'cycles.sqlite');let at=Date.now();
  const db=new DatabaseSync(file);t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const make=()=>createCareCycleStore({db,now:()=>at}),store=make(),actor={id:'synthetic-admin',memberId:'synthetic-member'};
  const input=(extra={})=>({actor,sourceKey:'synthetic-source',layoutRevision:1,roomId:'synthetic-room',spaceId:'synthetic-space',planId:'synthetic-plan',contextId:'synthetic-context',expiresAt:at+15000,
    description:{judgment:{status:'supported',summary:'Synthetic supported evidence',evidenceRefs:['fact:occupancy'],missing:[]},goal:{kind:'lighting-comfort',summary:'Synthetic care goal',scope:{roomId:'synthetic-room',spaceId:'synthetic-space'},successCriteria:['Device readback'],stopConditions:['Manual takeover']},steps:[{id:'delegate',kind:'delegate-authorized',title:'Recheck existing grant',expectedResult:'Existing executor owns action'}],expiresAt:at+15000,executable:false},
    binding:{definitionId:'synthetic-definition',targetEntityId:'light.synthetic',generation:1,definitionRevision:2,authorizationRevision:3,brightness:45},...extra});
  const move=(row,state,extra={})=>store.transition({id:row.id,actor,expectedRevision:row.revision,state,reason:'Synthetic transition',...extra});
  return {db,store,make,actor,input,move,advance:ms=>at+=ms,get now(){return at;}};
}
test('create is semantic-idempotent, records history and rejects altered request reuse',t=>{
  const f=fixture(t),a=f.store.create(f.input({idempotencyKey:'synthetic-request'})),b=f.store.create(f.input({idempotencyKey:'synthetic-request'}));
  assert.equal(a.id,b.id);assert.equal(a.state,'proposed');assert.equal(a.executable,false);
  assert.throws(()=>f.store.create(f.input({contextId:'different-context',idempotencyKey:'synthetic-request'})),e=>e.status===409);
  const waiting=f.move(a,'waiting');assert.equal(waiting.revision,2);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM household_care_cycle_revisions').get().n,2);
  assert.throws(()=>f.move(a,'submitted'),e=>e.status===409);
});
test('actor and source filters apply before limit and cannot expose another member record',t=>{
  const f=fixture(t),own=f.store.create(f.input());
  for(let i=0;i<5;i++)f.store.create(f.input({actor:{id:'synthetic-other',memberId:'synthetic-other-member'},contextId:'other-'+i}));
  assert.deepEqual(f.store.list({actor:f.actor,sourceKey:'synthetic-source',roomId:'synthetic-room',limit:1}).map(r=>r.id),[own.id]);
  assert.equal(f.store.get({id:own.id,actor:{id:'synthetic-other',memberId:'synthetic-other-member'}}),null);
  assert.equal(f.store.get({id:own.id,actor:f.actor,sourceKey:'foreign'}),null);
  assert.throws(()=>f.store.transition({id:own.id,actor:{id:'synthetic-other',memberId:'synthetic-other-member'},expectedRevision:1,state:'cancelled',reason:'not mine'}),e=>e.status===404);
});
test('submitted and uncertain records cannot return to an executable proposal or replace their run',t=>{
  const f=fixture(t),created=f.store.create(f.input()),submitted=f.move(created,'submitted',{runId:'synthetic-run'}),unknown=f.move(submitted,'uncertain',{result:{verified:false,status:'uncertain'}});
  assert.throws(()=>f.move(unknown,'submitted'),e=>e.status===409);
  assert.throws(()=>f.move(unknown,'verifying',{runId:'different-run'}),e=>e.status===409);
  assert.throws(()=>f.move(unknown,'verified',{result:{verified:false}}),e=>e.status===409);
  const verified=f.move(unknown,'verified',{runId:'synthetic-run',result:{verified:true,status:'verified',deviceAction:true}});
  assert.equal(verified.state,'verified');assert.equal(verified.runId,'synthetic-run');assert.equal(verified.current,false);
  assert.throws(()=>f.move(verified,'proposed'),e=>e.status===409);
});
test('old evidence and missing binding cannot be submitted; unknown side effects cannot be called blocked',t=>{
  const f=fixture(t),noBinding=f.store.create(f.input({binding:undefined}));assert.throws(()=>f.move(noBinding,'submitted'),e=>e.status===409);
  const valid=f.store.create(f.input({contextId:'second'}));f.advance(16000);assert.equal(f.store.get({id:valid.id,actor:f.actor}).validity,'expired');assert.throws(()=>f.move(valid,'submitted'),e=>e.status===409);
  const fresh=f.store.create(f.input({contextId:'third'})),submitted=f.move(fresh,'submitted');
  assert.throws(()=>f.move(submitted,'blocked'),e=>e.status===409);
  assert.equal(f.move(submitted,'blocked',{result:{verified:false,deviceAction:false,status:'blocked'}}).state,'blocked');
});
test('explicit restart recovery preserves uncertain side effects and forces fresh plans for other pending work',t=>{
  const f=fixture(t),proposed=f.store.create(f.input()),sent=f.move(f.store.create(f.input({contextId:'sent'})),'submitted',{runId:'synthetic-run'}),done=f.move(f.move(f.store.create(f.input({contextId:'done'})),'submitted',{runId:'synthetic-done'}),'verified',{result:{verified:true,status:'verified'}});
  const reopened=f.make();assert.equal(reopened.get({id:sent.id,actor:f.actor}).state,'submitted');assert.equal(reopened.recover().recovered,2);
  assert.equal(reopened.get({id:proposed.id,actor:f.actor}).state,'replan-required');assert.equal(reopened.get({id:sent.id,actor:f.actor}).state,'uncertain');assert.equal(reopened.get({id:done.id,actor:f.actor}).state,'verified');assert.equal(reopened.recover().recovered,0);
});
test('invalid descriptions cannot smuggle action JSON, execute flags or credentials into the journal',t=>{
  const f=fixture(t);
  for(const mutate of [i=>i.description.executable=true,i=>i.description.action={service:'turn_on'},i=>i.description.goal.summary='https://synthetic.invalid/private',i=>i.binding.token='private']){
    const i=f.input();mutate(i);assert.throws(()=>f.store.create(i));
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM household_care_cycles').get().n,0);
});
test('outer transaction rollback removes cycle and revision together; pruning follows retention',t=>{
  const f=fixture(t);f.db.exec('SAVEPOINT synthetic_outer');f.store.create(f.input());f.db.exec('ROLLBACK TO synthetic_outer');f.db.exec('RELEASE synthetic_outer');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM household_care_cycles').get().n,0);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM household_care_cycle_revisions').get().n,0);
  f.store.create(f.input());f.advance(31*86400000);f.store.prune(f.now,30);assert.equal(f.store.list({actor:f.actor,sourceKey:'synthetic-source',roomId:'synthetic-room'}).length,0);
});
test('retention never forgets unresolved side effects and fresh-expiry plan renewal is distinct',t=>{
  const f=fixture(t),initial=f.store.create(f.input());f.advance(1000);
  const renewed=f.store.create(f.input());assert.notEqual(renewed.id,initial.id);
  const unknown=f.move(f.move(renewed,'submitted',{runId:'synthetic-run'}),'uncertain',{result:{verified:false,status:'uncertain'}});
  f.advance(31*86400000);f.store.prune(f.now,30);
  assert.equal(f.store.get({id:initial.id,actor:f.actor}),null);assert.equal(f.store.get({id:unknown.id,actor:f.actor}).state,'uncertain');
  assert.equal(f.store.pending().length,1);assert.throws(()=>f.move(unknown,'submitted'),e=>e.status===409);
});
test('expired idle previews do not exhaust pending capacity, while unresolved execution remains counted',t=>{
  const f=fixture(t);
  for(let i=0;i<100;i++)f.store.create(f.input({contextId:'synthetic-context-'+i}));
  assert.throws(()=>f.store.create(f.input({contextId:'synthetic-overflow'})),e=>e.status===503);
  f.advance(16000);const next=f.store.create(f.input({contextId:'synthetic-fresh'}));
  assert.equal(next.state,'proposed');assert.equal(f.store.pending().length,1);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM household_care_cycles WHERE state='expired'").get().n,100);
});
test('trusted authorization binding changes create a new lineage instead of reviving stale bindings',t=>{
  const f=fixture(t),old=f.store.create(f.input({idempotencyKey:'synthetic-request'}));
  const next=f.input();next.binding.authorizationRevision=4;next.binding.canonicalSpaceId='演示空间';
  const changed=f.store.create(next);assert.notEqual(changed.id,old.id);assert.equal(changed.binding.authorizationRevision,4);assert.equal(changed.binding.canonicalSpaceId,'演示空间');
  assert.throws(()=>f.store.create({...next,idempotencyKey:'synthetic-request'}),e=>e.status===409);
});
