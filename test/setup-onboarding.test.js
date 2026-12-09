const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {Accounts} = require('../lib/accounts');
const {handleSetupOnboarding, sameOrigin} = require('../lib/routes/setup-onboarding');
const CODE = 'synthetic_bootstrap_code_0123456789abcdef';
async function fixture(t, {localOnly=false, code=CODE}={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-setup-')),accounts=new Accounts(path.join(root,'accounts.json'));
  fs.writeFileSync(path.join(root,'setup.html'),'<h1>Synthetic setup</h1>');
  const server=http.createServer(async(req,res)=>{try{const handled=await handleSetupOnboarding(req,res,{accounts,security:{localOnly},pathname:new URL(req.url,'http://localhost').pathname,root,env:{HOMESENSE_SETUP_TOKEN:code}});if(!handled){res.writeHead(404);res.end();}}catch{res.writeHead(500);res.end('fixture error');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const request=(pathname,{input,origin=base,method=input?'POST':'GET'}={})=>fetch(base+pathname,{method,redirect:'manual',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},...(input?{body:JSON.stringify(input)}:{})});
  return {accounts,base,request};
}
const credentials=()=>({username:'synthetic-admin',password:'synthetic-password-123',setupToken:CODE});
test('LAN bootstrap exposes only booleans, redirects to setup and needs its separate code',async t=>{
 const f=await fixture(t);assert.equal((await f.request('/')).status,302);const status=await f.request('/api/auth/setup-status');assert.deepEqual(await status.json(),{needsSetup:true,requiresSetupToken:true});assert.doesNotMatch(await (await f.request('/setup')).text(),new RegExp(CODE));
 assert.equal((await f.request('/api/auth/setup',{input:{...credentials(),setupToken:'wrong'}})).status,403);assert.equal(f.accounts.enabled,false);
 const r=await f.request('/api/auth/setup',{input:credentials()});assert.equal(r.status,201);assert.deepEqual(await r.json(),{ok:true});assert.match(r.headers.get('set-cookie'),/^homesense_session=[a-f0-9]{64}; HttpOnly; SameSite=Strict/);assert.equal(f.accounts.users.length,1);assert.equal(f.accounts.users[0].role,'admin');
 assert.equal((await f.request('/api/auth/setup',{input:credentials()})).status,409);assert.deepEqual(await (await f.request('/api/auth/setup-status')).json(),{needsSetup:false,requiresSetupToken:false});
});
test('LAN creation rejects absent/cross origin and invalid codes without disclosing secrets',async t=>{
 const f=await fixture(t);for(const origin of [null,'https://synthetic-attacker.invalid','null']){const r=await f.request('/api/auth/setup',{input:credentials(),origin});assert.equal(r.status,403);assert.doesNotMatch(await r.text(),new RegExp(CODE));}assert.equal(f.accounts.enabled,false);
});
test('LAN startup without a strong setup code cannot be claimed, while local-only setup stays compatible',async t=>{
 const remote=await fixture(t,{code:'short'});assert.equal((await remote.request('/api/auth/setup',{input:credentials()})).status,403);
 const local=await fixture(t,{localOnly:true,code:''});assert.deepEqual(await (await local.request('/api/auth/setup-status')).json(),{needsSetup:true,requiresSetupToken:false});assert.equal((await local.request('/api/auth/setup',{input:{username:'synthetic-admin',password:'synthetic-password-123'},origin:null})).status,201);
});
test('one-time initialization serializes concurrent claims and invalid attempts are bounded',async t=>{
 const f=await fixture(t);const results=await Promise.all([f.request('/api/auth/setup',{input:credentials()}),f.request('/api/auth/setup',{input:{...credentials(),username:'synthetic-second'}})]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);assert.equal(f.accounts.users.length,1);
 const limited=await fixture(t);for(let i=0;i<10;i++)assert.equal((await limited.request('/api/auth/setup',{input:{...credentials(),setupToken:'wrong'}})).status,403);assert.equal((await limited.request('/api/auth/setup',{input:credentials()})).status,429);
});
test('origin validation rejects malformed host and cross-site metadata',()=>{
 const req=(host,origin,site)=>({headers:{host,origin,'sec-fetch-site':site}});
 assert.equal(sameOrigin(req('synthetic.invalid:8090','http://synthetic.invalid:8090'),true),true);
 for(const [host,origin,site] of [['synthetic.invalid/escape','http://synthetic.invalid'],['user@synthetic.invalid','http://synthetic.invalid'],['synthetic.invalid','http://synthetic.invalid','cross-site'],['synthetic.invalid','http://synthetic.invalid/path']])assert.equal(sameOrigin(req(host,origin,site),true),false);
});
