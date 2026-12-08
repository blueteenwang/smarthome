const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createAutomationRunStore}=require('../lib/automation-run-store');
const {assertPreferenceEvidence}=require('../lib/preference-review');
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());let at=10000000;
 const records=createAutomationRunStore({db,now:()=>at}),sessions=[],evidence=[];
 for(let i=0;i<3;i++){
  at+=1000;const id='synthetic-review-'+i,context={spaceId:'synthetic-room',entityId:'light.synthetic',memoryId:'synthetic-memory',occupancySince:at-100,planVersion:1};
  records.begin({id,episode:id,kind:'lighting',memberId:'synthetic-member',definitionId:'synthetic-plan',mode:'suggest',context});
  at+=100;records.finish(id,'suggested',{result:{observedProposal:true},actions:[]});
  const feedback=records.recordFeedback(id,'synthetic-member',{verdict:'adjust',value:55,basis:'observation'});
  sessions.push({id,runId:id,automationId:'synthetic-plan',memberId:'synthetic-member',...context,mode:'observe',startedAt:at-100,endedAt:at+1});
  evidence.push({runId:id,feedbackId:feedback.id});
 }
 const candidate={predicate:'preference.candidate',scopeId:'synthetic-member',value:55,metadata:{baseMemoryId:'synthetic-memory',context:{spaceId:'synthetic-room'},evidence}};
 const args={candidate,user:{memberId:'synthetic-member'},sessions,records,now:at+10};return {args,records};
}
test('review accepts current three independent canonical feedbacks and explicit personal proposals',t=>{
 const {args}=fixture(t);assert.doesNotThrow(()=>assertPreferenceEvidence(args));
 args.candidate.metadata.evidence=[];assert.doesNotThrow(()=>assertPreferenceEvidence({...args,records:null}));
});
test('review rejects withdrawn, altered and restored old feedback revisions',t=>{
 for(const verdict of ['temporary','adjust']){
  const {args,records}=fixture(t),id=args.candidate.metadata.evidence[0].runId;
  records.recordFeedback(id,'synthetic-member',{verdict,basis:'observation',...(verdict==='adjust'?{value:70}:{})});
  assert.throws(()=>assertPreferenceEvidence(args),{statusCode:409});
  records.recordFeedback(id,'synthetic-member',{verdict:'adjust',value:55,basis:'observation'});
  assert.throws(()=>assertPreferenceEvidence(args),{statusCode:409});
 }
});
test('review fails closed for foreign owner, wrong base/space, expired evidence, repeated runs and legacy references',t=>{
 for(const mutate of [a=>a.user.memberId='other',a=>a.candidate.metadata.baseMemoryId='other',a=>a.candidate.metadata.context.spaceId='other',a=>a.now+=31*86400000,a=>a.candidate.metadata.evidence[1]=a.candidate.metadata.evidence[0],a=>a.candidate.metadata.evidence[0]='legacy',a=>a.sessions[0].manual=true,a=>a.records=null]){
  const {args}=fixture(t);mutate(args);assert.throws(()=>assertPreferenceEvidence(args),{statusCode:409});
 }
});

test('production HTTP approval cannot bypass the injected evidence guard or its fail-closed default',async t=>{
 const http=require('node:http'),{handleAccountRequest}=require('../lib/account-routes');
 const user={id:'synthetic-account',role:'member',memberId:'synthetic-member'},accounts={enabled:true,session:()=>user};let reviews=0,guard;
 const server=http.createServer((req,res)=>handleAccountRequest(req,res,{accounts,security:{localOnly:true},pathname:'/api/personal-memory/approve',root:process.cwd(),reviewPreference:guard}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const send=()=>fetch('http://127.0.0.1:'+server.address().port+'/api/personal-memory/approve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({candidateId:'synthetic-candidate'})});
 assert.equal((await send()).status,409);
 guard=async(actual,input)=>{reviews++;assert.equal(actual.memberId,user.memberId);assert.equal(input.candidateId,'synthetic-candidate');throw Object.assign(Error('stale'),{statusCode:409});};
 assert.equal((await send()).status,409);assert.equal(reviews,1);
 guard=async()=>{throw Object.assign(Error('synthetic private detail'),{statusCode:409,code:'preference_evidence_conflict'})};
 const stale=await send();assert.equal(stale.status,409);const result=await stale.json();assert.equal(result.code,'preference_evidence_conflict');assert.doesNotMatch(JSON.stringify(result),/synthetic private detail/);
 guard=async()=>{throw Object.assign(Error('synthetic private detail'),{statusCode:409,code:'synthetic_private_code'})};
 const generic=await (await send()).json();assert.equal(generic.code,undefined);assert.doesNotMatch(JSON.stringify(generic),/synthetic_private/);
});
