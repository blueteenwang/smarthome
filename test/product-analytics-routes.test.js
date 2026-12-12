const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Readable}=require('node:stream');
const {createProductAnalyticsRoutes}=require('../lib/routes/product-analytics');
const {createProductAnalyticsService}=require('../lib/services/product-analytics');
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-metrics-routes-'));const service=createProductAnalyticsService({dataDir:dir});service.load();
  const sessions=new Map(['a','b'].map(token=>[token,{id:'synthetic-admin',role:'admin',token}]));
  const accounts={session:req=>sessions.get(req.headers.cookie)||null};
  const [route]=createProductAnalyticsRoutes({service,accounts,security:{}});
  const server=http.createServer((req,res)=>{req.account=accounts.session(req);route.handle(req,res,{pathname:new URL(req.url,'http://synthetic.invalid').pathname}).catch(()=>{res.writeHead(500);res.end('{}')});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});});
  return{service,sessions,accounts,route,async request(endpoint,body,token='a',headers={}){const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/product-analytics/'+endpoint,{method:body===undefined?'GET':'POST',headers:{cookie:token,'content-type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:r.status,data:await r.json()}}};
}
test('real HTTP context is authenticated, private values absent, receipt endpoints cannot submit business results',async t=>{
  const f=await fixture(t);const denied=await f.request('context',undefined,'missing');assert.equal(denied.status,401);assert.equal(denied.data.installId,undefined);
  const context=await f.request('context');assert.equal(context.status,200);assert.ok(context.data.installId);assert.doesNotMatch(JSON.stringify(context.data),/synthetic-admin|cookie|token/);
  assert.equal((await f.request('receipts/claim',{confirmed:true})).status,400);
  assert.equal((await f.request('receipts/claim',{},'a',{origin:'https://synthetic-cross.invalid'})).status,403);
  const claim=await f.request('receipts/claim',{});assert.equal(claim.status,200);assert.equal(claim.data.receipts.length,1);assert.equal(claim.data.receipts[0].event.name,'install_seen');
});
test('same account in another session cannot acknowledge the first session lease',async t=>{
  const f=await fixture(t);const {data:{receipts:[receipt]}}=await f.request('receipts/claim',{});
  const body={leaseId:receipt.leaseId,eventId:receipt.event.params.event_id};
  assert.equal((await f.request('receipts/ack',body,'b')).status,409);
  const success=await f.request('receipts/ack',body,'a');assert.equal(success.status,200);assert.equal(success.data.ok,true);
  assert.equal((await f.request('receipts/ack',body,'a')).status,409);
});
test('revocation while request body is pending prevents any receipt claim',async t=>{
  const f=await fixture(t);let release,reading;const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>reading=resolve);
  const req=Readable.from((async function*(){reading();await gate;yield Buffer.from('{}')})());req.method='POST';req.headers={cookie:'a',host:'synthetic.invalid'};req.account=f.accounts.session(req);
  let status,data;const running=f.route.handle(req,{writeHead:s=>status=s,end:s=>data=JSON.parse(s)},{pathname:'/api/product-analytics/receipts/claim'});await started;f.sessions.delete('a');release();await running;
  assert.equal(status,401);assert.equal(data.receipts,undefined);assert.equal(f.service.claim('independent-test').length,1);
});
test('oversized or malformed receipt body is rejected without leaking raw input',async t=>{
  const f=await fixture(t);const large=await f.request('receipts/claim',{private:'synthetic-private'.repeat(200)});assert.equal(large.status,413);assert.doesNotMatch(JSON.stringify(large.data),/synthetic-private/);
  assert.equal((await f.request('receipts/ack',{leaseId:'x',eventId:'y',secret:'synthetic-private'})).status,400);
});
test('reset is an administrator-only strict operation and invalidates all old leases',async t=>{
  const f=await fixture(t);f.sessions.set('member',{id:'synthetic-member',role:'member',token:'member'});
  const before=await f.request('context');const {data:{receipts:[receipt]}}=await f.request('receipts/claim',{});
  assert.equal((await f.request('reset',{},'member')).status,403);assert.equal((await f.request('reset',{installId:'synthetic'})).status,400);
  const reset=await f.request('reset',{});assert.deepEqual(reset,{status:200,data:{ok:true}});
  assert.notEqual((await f.request('context')).data.installId,before.data.installId);
  assert.equal((await f.request('receipts/ack',{leaseId:receipt.leaseId,eventId:receipt.event.params.event_id})).status,409);
});
test('admin session revoked while reset body arrives cannot change installation identity',async t=>{
  const f=await fixture(t),before=f.service.context().installId;let release,reading;const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>reading=resolve);
  const req=Readable.from((async function*(){reading();await gate;yield Buffer.from('{}')})());req.method='POST';req.headers={cookie:'a',host:'synthetic.invalid'};req.account=f.accounts.session(req);let status;
  const running=f.route.handle(req,{writeHead:s=>status=s,end(){}},{pathname:'/api/product-analytics/reset'});await started;f.sessions.delete('a');release();await running;
  assert.equal(status,401);assert.equal(f.service.context().installId,before);
});
