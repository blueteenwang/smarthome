const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Accounts}=require('../lib/accounts'),{handleAccountRequest}=require('../lib/account-routes');
test('retired analytics test pages and module are unavailable for every role and method',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-analytics-access-')),accounts=new Accounts(path.join(dir,'accounts.json'));
 for(const role of['admin','member','guest'])await accounts.add({username:'synthetic-'+role,password:'synthetic-password-123',role});
 const server=http.createServer(async(req,res)=>{try{if(!await handleAccountRequest(req,res,{accounts,security:{localOnly:true,accessToken:''},pathname:new URL(req.url,'http://localhost').pathname,root:path.resolve(__dirname,'..')})){res.writeHead(404);res.end('not-found')}}catch{res.writeHead(500);res.end('fixture failure')}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true})});const base='http://127.0.0.1:'+server.address().port,request=(p,{cookie,method='GET',body}={})=>fetch(base+p,{method,redirect:'manual',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 for(const p of ['/analytics-test','/analytics-test.html','/analytics-test.mjs']){
  for(const method of ['GET','POST','HEAD'])assert.equal((await request(p,{method})).status,404);
 }
 for(const role of ['admin','member','guest']){
  const login=await request('/api/auth/login',{method:'POST',body:{username:'synthetic-'+role,password:'synthetic-password-123'}});assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  for(const p of ['/analytics-test','/analytics-test.html','/analytics-test.mjs'])for(const method of ['GET','POST','HEAD'])assert.equal((await request(p,{cookie,method})).status,404);
 }

});

test('product destination config is authenticated GET-only and contains only validated destination',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-product-access-')),accounts=new Accounts(path.join(dir,'accounts.json'));await accounts.add({username:'synthetic-admin',password:'synthetic-password-123',role:'admin'});
 const before=process.env.HOMESENSE_GA_MEASUREMENT_ID;t.after(()=>{if(before===undefined)delete process.env.HOMESENSE_GA_MEASUREMENT_ID;else process.env.HOMESENSE_GA_MEASUREMENT_ID=before;});
 const server=http.createServer(async(req,res)=>{if(!await handleAccountRequest(req,res,{accounts,security:{localOnly:true},pathname:new URL(req.url,'http://localhost').pathname,root:path.resolve(__dirname,'..')})){res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});});const base='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch(base+'/api/product-analytics/config')).status,401);
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'synthetic-admin',password:'synthetic-password-123'})});const headers={Cookie:login.headers.get('set-cookie').split(';')[0]};
 for(const [raw,expected] of [['G-SYNTHETIC123','G-SYNTHETIC123'],['private.invalid/token',''],['','']]){process.env.HOMESENSE_GA_MEASUREMENT_ID=raw;const r=await fetch(base+'/api/product-analytics/config',{headers});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(await r.json(),{measurementId:expected});}
 assert.notEqual((await fetch(base+'/api/product-analytics/config',{method:'POST',headers})).status,200);
});

test('account administrators still load member management without the removed statistics card',async()=>{
 const vm=require('node:vm'),html=fs.readFileSync(path.resolve(__dirname,'../account.html'),'utf8');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);const elements=new Map(ids.map(id=>[id,{hidden:true,textContent:'',replaceChildren(){}}]));
 const requests=[];const errors=[];
 const code=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).join('\n');
 vm.runInNewContext(code,{HomeUI:{find:id=>elements.get(id),error(){},show(){},toast:message=>errors.push(message)},window:{addEventListener(){}},document:{},location:{},fetch:async url=>{requests.push(url);return{ok:true,json:async()=>url==='/api/auth/me'?{id:'synthetic-admin',username:'synthetic-admin',role:'admin'}:url==='/api/auth/users'?{users:[]}:{members:[]}};}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.ok(requests.includes('/api/auth/users'));assert.equal(elements.get('members').hidden,false);assert.equal(elements.get('dashboard').hidden,false);
 assert.equal(elements.has('analyticsEntry'),false);assert.doesNotMatch(html,/analytics-test|产品统计测试/);assert.match(html,/product-analytics\.mjs/);
});
