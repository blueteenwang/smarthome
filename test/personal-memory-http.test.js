const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Accounts}=require('../lib/accounts');const {handleAccountRequest}=require('../lib/account-routes');
test('zero-configuration personal memory works through authenticated HTTP and rejects cross-member approval',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'personal-http-test-'));const env={...process.env};process.env.HOMESENSE_DATA_DIR=dir;delete process.env.HOMESENSE_MEMORY_URL;delete process.env.HOMESENSE_MEMORY_APP_TOKEN;
 const accounts=new Accounts(path.join(dir,'accounts.json'));await accounts.add({username:'fixture-one',password:'synthetic-password-one',role:'admin'});await accounts.add({username:'fixture-two',password:'synthetic-password-two',role:'member'});
 const continuity=require('../lib/services/preference-continuity').createPreferenceContinuity();
 const care=require('../lib/services/household-care').createHouseholdCare({dataDir:dir,getUsers:()=>accounts.users,snapshot:()=>({spaces:{}}),resolveSpace:()=>null,getEntity:()=>null,executeServiceSafe:()=>{throw Error('synthetic device execution forbidden')},isPerceptionEnabled:()=>false});
 const server=http.createServer(async(req,res)=>{try{if(!await handleAccountRequest(req,res,{accounts,security:{localOnly:true,accessToken:''},pathname:new URL(req.url,'http://localhost').pathname,root:path.resolve('.'),reviewPreference:care.reviewPreference,requestMemory:continuity.requestMemory})){res.writeHead(404);res.end()}}catch{res.writeHead(500);res.end()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{care.stop();await new Promise(r=>server.close(r));require('../lib/embedded-memory').embeddedMemory().store.close();for(const key of ['HOMESENSE_DATA_DIR','HOMESENSE_MEMORY_URL','HOMESENSE_MEMORY_APP_TOKEN'])if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];fs.rmSync(dir,{recursive:true,force:true})});
 const base='http://127.0.0.1:'+server.address().port;
 const call=(route,cookie,input)=>fetch(base+route,{method:input?'POST':'GET',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:input?JSON.stringify(input):undefined});
 async function login(username,password){return (await call('/api/auth/login',null,{username,password})).headers.get('set-cookie').split(';')[0]}
 const one=await login('fixture-one','synthetic-password-one'),two=await login('fixture-two','synthetic-password-two');
 const status=await (await call('/api/memory/connection',one)).json();assert.equal(status.mode,'embedded');assert.equal(status.status,'connected');
 const proposed=await (await call('/api/personal-memory/propose',one,{spaceId:'fixture-space',scene:'evening-lighting',attribute:'brightness',value:40,memberId:accounts.users[1].id})).json();const id=proposed.result.id;
 assert.equal((await call('/api/personal-memory/approve',two,{candidateId:id})).status,404);
 assert.equal((await call('/api/personal-memory/approve',one,{candidateId:id})).status,200);
 assert.equal((await (await call('/api/personal-memory/list',two)).json()).memories.length,0);
 const personal=await (await call('/api/personal-memory/list',one)).json();assert.equal(personal.memories[0].value,40);assert.equal(personal.memories[0].kind,'preference');
 const approvedId=personal.memories[0].id,owner=accounts.public(accounts.users[0]),other=accounts.public(accounts.users[1]),beforeWithdraw=continuity.getPreferenceRevision(owner),otherRevision=continuity.getPreferenceRevision(other);
 assert.equal((await call('/api/personal-memory/withdraw',one,{memoryId:approvedId})).status,200);
 assert.notEqual(continuity.getPreferenceRevision(owner),beforeWithdraw);
 assert.equal(continuity.getPreferenceRevision(other),otherRevision);
 assert.equal(continuity.readCurrentPreference(owner,approvedId).status,'forgotten');
 assert.equal((await (await call('/api/personal-memory/list',one)).json()).memories.length,0);
 assert.equal((await call('/api/personal-memory/list')).status,401);
 assert.equal(fs.readFileSync(path.join(dir,'accounts.json'),'utf8').includes('synthetic-password-one'),false);
});
