const test=require('node:test'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {createAutomationLearningRoutes}=require('../lib/routes/automation-learning');
const principal={id:'fixture-account',memberId:'fixture-member',role:'admin'};
async function request({method='POST',input={action:'analyze'},account=principal,session=()=>principal,service={list:()=>[],analyze:async()=>[]}}={}){const req=Readable.from([Buffer.from(typeof input==='string'?input:JSON.stringify(input))]);req.method=method;req.account=account;let status,body;const res={writeHead:s=>{status=s;},end:b=>{body=JSON.parse(b);}};const [route]=createAutomationLearningRoutes({service,accounts:{session}});assert.equal(route.matches(req,'/api/automation-learning'),true);await route.handle(req,res,{pathname:'/api/automation-learning'});return {status,body};}
test('learning routes require current administrator member and return actionable failures',async()=>{assert.equal((await request({account:{...principal,role:'member'}})).status,403);assert.equal((await request({session:()=>null})).status,403);assert.equal((await request({input:'{broken'})).status,400);assert.equal((await request({input:{action:'unknown'}})).status,400);});
test('learning routes read existing candidates and only explicitly analyze on POST',async()=>{let calls=0;const service={list:()=>[{id:'fixture'}],analyze:async()=>{calls++;return [];}};const result=await request({method:'GET',service});assert.equal(result.body.candidates[0].id,'fixture');assert.equal(calls,0);assert.equal((await request({service})).status,200);assert.equal(calls,1);});
test('learning route checks revoked session after asynchronous service work',async()=>{let active=true;const result=await request({session:()=>active?principal:null,service:{analyze:async()=>{active=false;return [];}}});assert.equal(result.status,403);assert.equal(result.body.candidates,undefined);});
test('remote analysis requires consent UUID and rejects unbounded payload fields',async()=>{
 let options;const service={analyze:async(_user,_assert,value)=>{options=value;return {candidates:[],model:{status:'completed'}};}};
 const base={action:'analyze',provider:'model',consent:true,requestId:'12345678-1234-4234-8234-123456789012'};
 for(const input of [{...base,consent:false},{...base,requestId:'invalid'},{...base,rawSamples:[]}])assert.equal((await request({input,service})).status,400);
 const result=await request({input:base,service});assert.equal(result.status,200);assert.equal(result.body.model.status,'completed');assert.equal(options.consent,true);assert.ok(options.signal instanceof AbortSignal);assert.equal(result.body.deviceAction,false);
});
test('disconnected response aborts model request and principal is checked after completion',async()=>{
 const {EventEmitter}=require('node:events');const req=Readable.from([Buffer.from(JSON.stringify({action:'analyze',provider:'model',consent:true,requestId:'12345678-1234-4234-8234-123456789012'}))]);req.method='POST';req.account=principal;
 const res=new EventEmitter();res.writeHead=()=>{};res.end=()=>{};let signal;
 const [route]=createAutomationLearningRoutes({accounts:{session:()=>principal},service:{analyze:async(_u,_a,options)=>{signal=options.signal;res.emit('close');return {candidates:[]};}}});
 await route.handle(req,res);assert.equal(signal.aborted,true);assert.equal(res.listenerCount('close'),0);assert.equal(req.listenerCount('aborted'),0);
});
