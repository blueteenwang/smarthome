const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const G=require('../home-layout-model');
const {createHomePlanUnderstanding}=require('../lib/services/home-plan-understanding');
const {createTokenUsage}=require('../lib/services/token-usage');
const {encodeReviewPng}=require('../lib/adapters/plan-review-png');
const plan={imageId:'00000000-0000-4000-8000-000000000000',x:0,z:0,width:20,depth:16,rotation:0,opacity:.7};
const response=()=>new Response(JSON.stringify({usage:{prompt_tokens:12,completion_tokens:8},choices:[{message:{content:JSON.stringify({rooms:[{name:'Synthetic room',kind:'living',polygon:[[100,100],[900,100],[900,900],[100,900]]}],uncertainties:[]})}}]}),{status:200});
function fixture(t,{provider,timeoutMs=1000,realLedger=false,failLedger=false}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-plan-transport-'));
 const config={ai:{model:'synthetic-vision',baseUrl:'https://synthetic-provider.invalid/chat',apiKey:'synthetic-key'},llmPricing:{'synthetic-vision':{in:1,out:2}}};
 const layout=G.validate({...G.empty(),plan,revision:1}),bytes=encodeReviewPng({width:800,height:640,rgba:Buffer.alloc(800*640*4,255)});
 const calls=[],records=[];const ledger=realLedger?createTokenUsage({config,filePath:path.join(dir,'usage.sqlite')}):null;ledger?.load();
 t.after(()=>{ledger?.close();fs.rmSync(dir,{recursive:true,force:true});});
 const service=createHomePlanUnderstanding({config,store:{get:()=>structuredClone(layout),image:()=>bytes},dataDir:dir,timeoutMs,request:async(url,options)=>{calls.push({url,options});return provider?provider(calls.length,options):response();},TokenUsage:{recordFromResponse(...args){records.push(args);if(failLedger)throw Error('synthetic ledger unavailable');ledger?.recordFromResponse(...args);}}});
 return {service,calls,records,ledger,layout,input:{plan,revision:1,consent:true},source:()=>fs.existsSync(path.join(dir,'home3d-data/semantic-source.json'))};
}
test('a first-pass connection failure remains one visible unknown-cost ledger attempt without retry or draft publication',async t=>{
 const f=fixture(t,{realLedger:true,provider:()=>{throw Object.assign(new TypeError('synthetic connection failure'),{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});}}),before=JSON.stringify(f.layout);
 await assert.rejects(f.service.analyze(f.input),{status:502});
 assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.records[0][1],'floorplan_understanding');assert.equal(f.records[0][2],null);assert.equal(f.records[0][3].statusCode,499);
 const bill=f.ledger.summary();assert.equal(bill.totalCalls,1);assert.equal(bill.errorResponses,1);assert.equal(bill.missingUsageCalls,1);assert.equal(bill.unpricedCalls,1);assert.equal(bill.recent[0].prompt,null);assert.equal(bill.recent[0].completion,null);assert.equal(bill.recent[0].cost,null);
 assert.equal(f.service.get().proposal,null);assert.equal(f.source(),false);assert.equal(JSON.stringify(f.layout),before);
});
test('a first-pass response-body disconnect records unknown usage once and never retries a partial response',async t=>{
 const f=fixture(t,{provider:()=>({ok:true,status:200,body:{async *[Symbol.asyncIterator](){yield Buffer.from('{"choices":');throw Error('synthetic body interrupted');}}})});
 await assert.rejects(f.service.analyze(f.input),{status:502});assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.records[0][2],null);assert.equal(f.service.get().proposal,null);assert.equal(f.source(),false);
});
test('a first-pass deadline records the dispatched attempt even when the provider never returns headers',async t=>{
 const f=fixture(t,{timeoutMs:5,provider:()=>new Promise(()=>{})});
 await assert.rejects(f.service.analyze(f.input),{status:408});assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.records[0][2],null);assert.equal(f.records[0][3].statusCode,499);assert.equal(f.service.get().proposal,null);
});
test('a first-pass explicit cancellation records one unknown attempt and cannot publish a late provider response',async t=>{
 let entered,finish;const started=new Promise(resolve=>entered=resolve),late=new Promise(resolve=>finish=resolve);const controller=new AbortController();
 const f=fixture(t,{provider:()=>{entered();return late;}});const pending=f.service.analyze({...f.input,signal:controller.signal});await started;controller.abort();await assert.rejects(pending,{status:408});finish(response());await Promise.resolve();
 assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.records[0][2],null);assert.equal(f.service.get().proposal,null);assert.equal(f.source(),false);
});
test('a review transport failure retains the first valid draft with two distinct records and no third request',async t=>{
 const f=fixture(t,{provider:n=>{if(n===2)throw Error('synthetic review transport failure');return response();}});const proposal=await f.service.analyze(f.input);
 assert.equal(f.calls.length,2);assert.equal(f.records.length,2);assert.deepEqual(f.records.map(row=>row[1]),['floorplan_understanding','floorplan_verification']);assert.equal(f.records[0][2].usage.prompt_tokens,12);assert.equal(f.records[1][2],null);assert.equal(proposal.verification.status,'unavailable');assert.equal(proposal.rooms.length,1);assert.match(proposal.warnings.join(' '),/复核未完成/);
});
test('a completed provider error response is recorded once with its response status, without an unknown duplicate',async t=>{
 const f=fixture(t,{provider:()=>new Response(JSON.stringify({error:{message:'synthetic unavailable'}}),{status:503})});await assert.rejects(f.service.analyze(f.input),{status:502});
 assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.records[0][3].statusCode,503);assert.notEqual(f.records[0][2],null);
});
test('an accounting failure is not retried as another accounting event or treated as a completed model draft',async t=>{
 const f=fixture(t,{failLedger:true});await assert.rejects(f.service.analyze(f.input),{status:502});assert.equal(f.calls.length,1);assert.equal(f.records.length,1);assert.equal(f.service.get().proposal,null);assert.equal(f.source(),false);
});
test('authorization rejected before dispatch does not create either provider calls or billed attempts',async t=>{
 const f=fixture(t);await assert.rejects(f.service.analyze({...f.input,assertAuthorized:()=>{throw Object.assign(Error('synthetic revoked'),{status:403});}}),{status:403});assert.equal(f.calls.length,0);assert.equal(f.records.length,0);
});
