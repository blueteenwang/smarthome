const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Accounts}=require('../lib/accounts'),{createHttpServer}=require('../lib/http/server'),{createRouter}=require('../lib/http/router');
const {createProductAnalyticsService}=require('../lib/services/product-analytics'),{createProductAnalyticsRoutes}=require('../lib/routes/product-analytics');
test('shipping authentication boundary serves anonymous bootstrap but fences install context and receipts',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-analytics-http-')),accounts=new Accounts(path.join(dir,'accounts.json'));await accounts.add({username:'synthetic-admin',password:'synthetic-password-123',role:'admin'});
 const service=createProductAnalyticsService({dataDir:dir,metadata:{appVersion:'0.3.1',environment:'test',releaseChannel:'test'}});service.load();
 const security={localOnly:true,accessToken:'',allowedOrigins:[]},server=createHttpServer({root:path.resolve(__dirname,'..'),version:'synthetic',accounts,security,dispatchRoutes:createRouter(createProductAnalyticsRoutes({service,accounts,security}))});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true})});const base='http://127.0.0.1:'+server.address().port;
 const bootstrap=await(await fetch(base+'/api/product-analytics/bootstrap')).json();assert.equal(bootstrap.installId,undefined);assert.deepEqual(Object.keys(bootstrap).sort(),['appVersion','environment','measurementId','releaseChannel']);
 assert.equal((await fetch(base+'/api/product-analytics/context')).status,401);
 for(const name of ['product-analytics.mjs','product-analytics-schema.mjs','product-analytics-flow.mjs','product-analytics-receipts.mjs'])assert.equal((await fetch(base+'/'+name)).status,200);
 async function login(){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'synthetic-admin',password:'synthetic-password-123'})});return r.headers.get('set-cookie').split(';')[0]}
 const cookie=await login(),headers={Cookie:cookie,'Content-Type':'application/json'};const context=await(await fetch(base+'/api/product-analytics/context',{headers})).json();assert.match(context.installId,/^[a-f0-9-]{36}$/);assert.equal(context.environment,'test');
 const data=await(await fetch(base+'/api/product-analytics/receipts/claim',{method:'POST',headers,body:'{}'})).json();assert.equal(data.receipts.length,1);assert.equal(data.receipts[0].event.name,'install_seen');
 const row=data.receipts[0],body=JSON.stringify({leaseId:row.leaseId,eventId:row.event.params.event_id});const second=await login();assert.equal((await fetch(base+'/api/product-analytics/receipts/ack',{method:'POST',headers:{...headers,Cookie:second},body})).status,409);assert.equal((await fetch(base+'/api/product-analytics/receipts/ack',{method:'POST',headers,body})).status,200);
 assert.equal((await fetch(base+'/api/product-analytics/receipts/claim',{method:'POST',headers:{...headers,Origin:'https://unrelated.invalid'},body:'{}'})).status,403);
});
