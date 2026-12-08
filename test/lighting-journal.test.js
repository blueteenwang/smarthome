const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {RuntimeLedger}=require('../lib/runtime-ledger');const {LightingJournal}=require('../lib/lighting-journal');
test('observations persist and feedback cannot cross members or mutate preference',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lighting-record-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'ledger.sqlite');
 let ledger=new RuntimeLedger(file),journal=new LightingJournal(ledger);
 const id=journal.record({memberId:'member-one',spaceId:'space-fixture',entityId:'light.fixture',observation:{mode:'observe',deviceAction:false,evidence:{memoryId:'memory-fixture'}}});ledger.close();
 ledger=new RuntimeLedger(file);t.after(()=>ledger.close());journal=new LightingJournal(ledger);
 assert.equal(journal.history('member-one')[0].id,id);assert.equal(journal.history('member-two').length,0);
 assert.throws(()=>journal.feedback({memberId:'member-two',observationId:id,verdict:'correct'}));
 assert.throws(()=>journal.feedback({memberId:'member-one',observationId:id,verdict:'approve-device'}));
 journal.feedback({memberId:'member-one',observationId:id,verdict:'incorrect'});
 const feedback=ledger.recentEvents({type:'lighting.feedback'})[0];assert.equal(feedback.correlationId,id);assert.equal(feedback.payload.memoryId,'memory-fixture');assert.equal(feedback.payload.deviceAction,false);
 const report=journal.review('member-one');assert.equal(report.sampleSize,1);assert.equal(report.incorrect,1);assert.equal(report.suggestions.length,0);
 assert.equal(journal.review('member-two').sampleSize,0);
});

function fixture(t) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lighting-review-'));
 const ledger=new RuntimeLedger(path.join(dir,'ledger.sqlite'));
 t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true})});
 let now=Date.now();
 const journal=new LightingJournal(ledger,{now:()=>now});
 const record=(observation={},memberId='fixture-a',spaceId='fixture-room')=>journal.record({memberId,spaceId,entityId:'light.fixture',observation});
 return {ledger,journal,record,setNow:value=>now=value,now};
}

test('review covers the retained period beyond 500 rows without mixing members or rooms',t=>{
 const {journal,record,now,setNow}=fixture(t);
 setNow(now-2*86400000);
 record({reason:'no-action-needed'});
 setNow(now);
 for(let i=0;i<650;i++)record({reason:'duplicate-event'});
 record({reason:'ready',effects:[{type:'propose-on',brightness:40}]});
 record({reason:'unknown-evidence',readiness:{checks:[{key:'occupancy',label:'空间占用',status:'stale'},{key:'occupancy',label:'空间占用',status:'stale'}]}});
 record({reason:'no-action-needed'},'fixture-a','fixture-other');
 for(let i=0;i<650;i++)record({reason:'ready'},'fixture-b');
 const report=journal.review('fixture-a',{days:7,spaceId:'fixture-room'});
 assert.equal(report.sampleSize,653);assert.equal(report.unchanged,650);
 assert.equal(report.noAction,1);assert.equal(report.proposed,1);assert.equal(report.blocked,1);
 assert.equal(report.blockers[0].count,1);assert.equal(report.unreviewed,653);
 assert.equal(journal.review('fixture-a',{days:1,spaceId:'fixture-room'}).sampleSize,652);
 assert.equal(journal.history('fixture-a').length,50);
 assert.equal(journal.history('fixture-a')[0].payload.spaceId,'fixture-other');
 assert.equal(report.deviceAction,false);assert.equal(report.preferenceChanged,false);
});

test('feedback is idempotent, editable with same-millisecond ordering, and not limited to latest 50',t=>{
 const {journal,ledger,record}=fixture(t);
 const id=record({reason:'ready',evidence:{memoryId:'fixture-memory'}});
 for(let i=0;i<70;i++)record({reason:'duplicate-event'});
 journal.feedback({memberId:'fixture-a',observationId:id,verdict:'incorrect'});
 const count=ledger.eventCount();
 const again=journal.feedback({memberId:'fixture-a',observationId:id,verdict:'incorrect'});
 assert.equal(again.unchanged,true);assert.equal(ledger.eventCount(),count);
 journal.feedback({memberId:'fixture-a',observationId:id,verdict:'correct'});
 const review=journal.review('fixture-a');
 assert.equal(review.feedbackCount,1);assert.equal(review.correct,1);assert.equal(review.incorrect,0);
 assert.equal(review.unreviewed,70);
 assert.throws(()=>journal.feedback({memberId:'fixture-b',observationId:id,verdict:'correct'}));
});

test('report never infers satisfaction or new preference from polling or missing feedback',t=>{
 const {journal,record}=fixture(t);
 assert.match(journal.review('fixture-a').summary,/还没有/);
 for(let i=0;i<3;i++){
  const id=record({reason:'ready',evidence:{memoryId:'fixture-memory'}});
  journal.feedback({memberId:'fixture-a',observationId:id,verdict:'incorrect'});
 }
 let report=journal.review('fixture-a');
 assert.equal(report.suggestions.length,1);assert.equal(report.suggestions[0].count,3);
 assert.match(report.suggestions[0].message,/同一会话/);
 assert.equal(report.suggestions[0].preferenceChanged,false);
 const other=record({reason:'no-action-needed'},'fixture-b');
 assert.ok(other);assert.equal(journal.review('fixture-b').feedbackCount,0);
 assert.match(journal.review('fixture-b').summary,/尚缺你的反馈/);
 assert.throws(()=>journal.review('fixture-a',{days:365}));
 assert.throws(()=>journal.review('fixture-a',{spaceId:[]}));
});

test('history restores the latest feedback after reopening the persistent ledger',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lighting-feedback-reopen-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'ledger.sqlite');let ledger=new RuntimeLedger(file);
 let journal=new LightingJournal(ledger);
 const id=journal.record({memberId:'fixture-a',spaceId:'fixture-room',entityId:'light.fixture',observation:{reason:'no-action-needed'}});
 journal.feedback({memberId:'fixture-a',observationId:id,verdict:'unsure'});ledger.close();
 ledger=new RuntimeLedger(file);t.after(()=>ledger.close());journal=new LightingJournal(ledger);
 assert.equal(journal.history('fixture-a')[0].feedback,'unsure');
 assert.equal(journal.review('fixture-a').unsure,1);
});
