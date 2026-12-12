const test=require('node:test'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
const {createAutomationLearningRoutes}=require('../lib/routes/automation-learning');
const user={id:'synthetic-admin',memberId:'synthetic-member',role:'admin'};
async function request(input,background,session=()=>user,extra={}){const req=Readable.from(input?[Buffer.from(JSON.stringify(input))]:[]);req.account=user;req.method=input?'POST':'GET';let status,body;const res={writeHead:v=>status=v,end:v=>body=JSON.parse(v)};await createAutomationLearningRoutes({service:{list:()=>[]},accounts:{session},background,...extra})[0].handle(req,res);return {status,body};}
test('read does not configure and rejects client-selected owner/model or nonnumeric limits',async()=>{let calls=0;const background={status:()=>({revision:0,enabled:false}),configure:async()=>{calls++;return {revision:1};}};assert.equal((await request(null,background)).body.background.enabled,false);assert.equal(calls,0);for(const extra of [{actor:user},{model:'synthetic'},{limits:{maxCostPerDay:'1'}},{source:'synthetic'}])assert.equal((await request({action:'background-config',enabled:true,consent:true,expectedRevision:0,...extra},background)).status,400);assert.equal(calls,0);});
test('standing consent required; owner supplied from server and role rechecked after await',async()=>{let active=true,seen;const background={configure:async(principal,input,assertCurrent)=>{seen=principal;assertCurrent();active=false;return {revision:1,enabled:true};}};const input={action:'background-config',enabled:true,expectedRevision:0};assert.equal((await request(input,background)).status,400);const result=await request({...input,consent:true},background,()=>active?user:null);assert.equal(seen,user);assert.equal(result.status,403);assert.equal(result.body.background,undefined);});

test('source unavailable still exposes safe background status and permits pause; storage errors remain errors',async()=>{
 let enabled=true;const background={status:()=>({enabled,revision:3}),configure:async(_user,input)=>({enabled:enabled=input.enabled,revision:4})};
 const offline=()=>{throw Object.assign(Error('synthetic source unavailable'),{statusCode:409});};
 const result=await request(null,background,()=>user,{service:{list:offline},knowledge:{getKnowledge:async()=>[{id:'synthetic-private'}]}});
 assert.equal(result.status,200);assert.deepEqual(result.body.candidates,[]);assert.deepEqual(result.body.knowledge,[]);assert.equal(result.body.background.enabled,true);assert.equal(result.body.model.available,false);assert.match(result.body.message,/仍可暂停/);
 const paused=await request({action:'background-config',enabled:false,expectedRevision:3},background);assert.equal(paused.status,200);assert.equal(paused.body.background.enabled,false);
 const failed=await request(null,background,()=>user,{service:{list:()=>{throw Error('synthetic storage failure');}}});assert.equal(failed.status,503);assert.equal(failed.body.background,undefined);
});
test('revocation after awaited offline read never discloses background status',async()=>{
 let active=true;const result=await request(null,{status:()=>({revision:7,enabled:true})},()=>active?user:null,{knowledge:{getKnowledge:async()=>{active=false;throw Object.assign(Error('synthetic source unavailable'),{statusCode:409});}},service:{list:()=>[]}});
 assert.equal(result.status,403);assert.equal(result.body.background,undefined);assert.equal(result.body.candidates,undefined);assert.equal(result.body.knowledge,undefined);
});
