// Independent synthetic HTTP checks; never connects to a household or HA service.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Accounts}=require('../lib/accounts');
const {handleSetupOnboarding}=require('../lib/routes/setup-onboarding');
const SETUP='synthetic-bootstrap-code-not-a-real-secret-0000',ACCESS='synthetic-shared-access-token-not-the-setup-code';
async function fixture(t,{localOnly=false,setupToken=SETUP}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-docker-onboarding-review-')),accounts=new Accounts(path.join(dir,'accounts.json'));
 const server=http.createServer(async(req,res)=>{try{const matched=await handleSetupOnboarding(req,res,{accounts,security:{localOnly,accessToken:ACCESS},pathname:new URL(req.url,'http://localhost').pathname,root:path.resolve(__dirname,'..'),env:{HOMESENSE_SETUP_TOKEN:setupToken}});if(!matched){res.writeHead(404);res.end();}}catch{res.writeHead(500);res.end('synthetic-fixture-error');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const request=(payload,{origin=base,method='POST',url='/api/auth/setup',headers={}}={})=>fetch(base+url,{method,headers:{'Content-Type':'application/json',...(origin===null?{}:{Origin:origin}),...headers},...(payload===undefined?{}:{body:JSON.stringify(payload)})});
 return {accounts,request,base};
}
const credentials={username:'synthetic-admin',password:'synthetic-password-123'};
test('LAN bootstrap code is separate from access credentials and rejects cross-origin setup',async t=>{
 const f=await fixture(t);
 for(const [payload,opts]of [[{...credentials},{}],[{...credentials,setupToken:ACCESS},{}],[{...credentials,setupToken:'synthetic-wrong-code'},{}],[{...credentials,setupToken:SETUP},{origin:'https://synthetic-attacker.invalid'}],[{...credentials,setupToken:SETUP},{origin:null}]]){
  const r=await f.request(payload,opts);assert.equal(r.status,403);assert.equal(f.accounts.enabled,false);assert.doesNotMatch(await r.text(),new RegExp(SETUP+'|'+ACCESS+'|synthetic-password'));
 }
 const r=await f.request({...credentials,setupToken:SETUP});assert.equal(r.status,201);assert.equal(f.accounts.users.length,1);assert.equal(f.accounts.users[0].role,'admin');const cookie=r.headers.get('set-cookie');assert.match(cookie,/homesense_session=[a-f0-9]{64}/);assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Strict/);const output=await r.text();assert.doesNotMatch(output,/synthetic-password|synthetic-bootstrap|"hash"|"salt"/);
 const again=await f.request({...credentials,username:'synthetic-other',setupToken:SETUP});assert.equal(again.status,409);assert.equal(f.accounts.users.length,1);
});
test('simultaneous bootstrap requests cannot create two administrators',async t=>{
 const f=await fixture(t);const results=await Promise.all(['synthetic-one','synthetic-two'].map(username=>f.request({...credentials,username,setupToken:SETUP})));
 assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);assert.equal(f.accounts.users.length,1);
});
test('weak or missing configured setup code cannot enable LAN bootstrap',async t=>{
 for(const setupToken of ['', 'short']){const f=await fixture(t,{setupToken});const r=await f.request({...credentials,setupToken});assert.equal(r.status,403);assert.equal(f.accounts.enabled,false);}
});
test('bootstrap status returns only non-sensitive booleans before and after initialization',async t=>{
 const f=await fixture(t);const before=await f.request(undefined,{method:'GET',url:'/api/auth/setup-status'});assert.equal(before.status,200);assert.equal(before.headers.get('cache-control'),'no-store');const status=await before.json();assert.ok(Object.values(status).every(value=>typeof value==='boolean'));assert.doesNotMatch(JSON.stringify(status),/synthetic|password|address/i);
 await f.request({...credentials,setupToken:SETUP});const after=await f.request(undefined,{method:'GET',url:'/api/auth/setup-status'});assert.equal(after.status,200);assert.ok(Object.values(await after.json()).every(value=>typeof value==='boolean'));
});
test('malformed or rejected setup never consumes the valid first-run path',async t=>{
 const f=await fixture(t);const bad=await f.request({username:'bad name',password:'tiny',setupToken:SETUP});assert.equal(bad.status,400);assert.equal(f.accounts.enabled,false);const good=await f.request({...credentials,setupToken:SETUP});assert.equal(good.status,201);assert.equal(f.accounts.users.length,1);
});
test('cross-site fetch metadata and non-JSON or oversized setup bodies are rejected',async t=>{
 const f=await fixture(t);const cross=await f.request({...credentials,setupToken:SETUP},{headers:{'Sec-Fetch-Site':'cross-site'}});assert.equal(cross.status,403);
 const plain=await f.request({...credentials,setupToken:SETUP},{headers:{'Content-Type':'text/plain'}});assert.equal(plain.status,400);
 const huge=await f.request({...credentials,password:'s'.repeat(5000),setupToken:SETUP});assert.equal(huge.status,400);assert.equal(f.accounts.enabled,false);
 const good=await f.request({...credentials,setupToken:SETUP});assert.equal(good.status,201);
});
test('repeated wrong bootstrap codes are rate limited before expensive password work',async t=>{
 const f=await fixture(t);for(let i=0;i<10;i++)assert.equal((await f.request({...credentials,setupToken:'synthetic-wrong-code'})).status,403);
 const r=await f.request({...credentials,setupToken:SETUP});assert.equal(r.status,429);assert.equal(f.accounts.enabled,false);
});
const {prepareContainer}=require('../scripts/container-entrypoint');
function containerFixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-container-review-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));fs.copyFileSync(path.resolve(__dirname,'../config.json.example'),path.join(root,'config.json.example'));
 return {root,env:{HOMESENSE_DATA_DIR:path.join(root,'runtime'),HOMESENSE_CONFIG_PATH:path.join(root,'config','config.json'),HOMESENSE_HOST:'0.0.0.0'}};
}
test('first container preparation creates safe empty configuration and distinct private startup codes',t=>{
 const f=containerFixture(t),logs=[],result=prepareContainer({sourceDir:f.root,env:f.env,log:text=>logs.push(text)}),config=JSON.parse(fs.readFileSync(result.configPath));
 assert.equal(result.createdConfig,true);assert.deepEqual(config.homeAssistant,{url:'',token:''});assert.deepEqual(config.rooms,[]);assert.equal(config.camera.rtspUrl,'');assert.equal(config.ai.apiKey,'');for(const field of ['audio','voiceControl','perception','automation','xiaoai'])assert.equal(config[field].enabled,false,field);
 assert.match(result.env.HOMESENSE_ACCESS_TOKEN,/^[A-Za-z0-9_-]{43}$/);assert.match(result.env.HOMESENSE_SETUP_TOKEN,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(result.env.HOMESENSE_ACCESS_TOKEN,result.env.HOMESENSE_SETUP_TOKEN);
 for(const file of [result.configPath,path.join(result.dataDir,'.access-token'),path.join(result.dataDir,'.setup-token')])assert.equal(fs.statSync(file).mode&0o777,0o600);
 assert.ok(logs.some(text=>text.includes(result.env.HOMESENSE_SETUP_TOKEN)));assert.ok(logs.every(text=>!text.includes(result.env.HOMESENSE_ACCESS_TOKEN)));
});
test('container reentry preserves user configuration, runtime bytes and startup credentials',t=>{
 const f=containerFixture(t),one=prepareContainer({sourceDir:f.root,env:f.env});const configured={...JSON.parse(fs.readFileSync(one.configPath)),homeAssistant:{url:'http://synthetic-ha.invalid:8123',token:'synthetic-private-ha-token'}};fs.writeFileSync(one.configPath,JSON.stringify(configured));const sentinel=path.join(one.dataDir,'synthetic-preserved-data');fs.writeFileSync(sentinel,'unchanged');const bytes=fs.readFileSync(one.configPath);
 const two=prepareContainer({sourceDir:f.root,env:f.env});assert.equal(two.createdConfig,false);assert.deepEqual(fs.readFileSync(one.configPath),bytes);assert.equal(fs.readFileSync(sentinel,'utf8'),'unchanged');assert.equal(two.env.HOMESENSE_ACCESS_TOKEN,one.env.HOMESENSE_ACCESS_TOKEN);assert.equal(two.env.HOMESENSE_SETUP_TOKEN,one.env.HOMESENSE_SETUP_TOKEN);
 fs.writeFileSync(path.join(one.dataDir,'accounts.json'),JSON.stringify({users:[{id:'synthetic-admin',role:'admin'}]}));const logs=[],three=prepareContainer({sourceDir:f.root,env:{...f.env,HOMESENSE_SETUP_TOKEN:SETUP},log:text=>logs.push(text)});assert.equal(three.env.HOMESENSE_SETUP_TOKEN,undefined);assert.equal(logs.length,0);assert.deepEqual(fs.readFileSync(one.configPath),bytes);
});
test('container refuses symlinked or publicly readable startup tokens without revealing values',t=>{
 for(const variant of ['symlink','permissions']){const f=containerFixture(t);fs.mkdirSync(f.env.HOMESENSE_DATA_DIR,{recursive:true});const file=path.join(f.env.HOMESENSE_DATA_DIR,'.access-token'),target=path.join(f.root,'synthetic-target');fs.writeFileSync(target,ACCESS,{mode:0o600});if(variant==='symlink')fs.symlinkSync(target,file);else{fs.writeFileSync(file,ACCESS);fs.chmodSync(file,0o644);}const logs=[];assert.throws(()=>prepareContainer({sourceDir:f.root,env:f.env,log:text=>logs.push(text)}));assert.ok(logs.every(text=>!text.includes(ACCESS)));assert.equal(fs.readFileSync(target,'utf8'),ACCESS);}
});
test('container refuses existing invalid configuration rather than replacing it',t=>{
 const f=containerFixture(t);fs.mkdirSync(path.dirname(f.env.HOMESENSE_CONFIG_PATH),{recursive:true});fs.writeFileSync(f.env.HOMESENSE_CONFIG_PATH,'synthetic-invalid-json');assert.throws(()=>prepareContainer({sourceDir:f.root,env:f.env}));assert.equal(fs.readFileSync(f.env.HOMESENSE_CONFIG_PATH,'utf8'),'synthetic-invalid-json');
});
test('container never prints shared access credentials as an explicitly reused initialization code',t=>{
 const f=containerFixture(t),logs=[];assert.throws(()=>prepareContainer({sourceDir:f.root,env:{...f.env,HOMESENSE_ACCESS_TOKEN:SETUP,HOMESENSE_SETUP_TOKEN:SETUP},log:text=>logs.push(text)}));assert.equal(logs.length,0);
});
test('malformed account storage blocks startup rather than reopening first-run setup',t=>{
 for(const value of [{},{users:'synthetic-corrupt-shape'},'synthetic-invalid']){const f=containerFixture(t);fs.mkdirSync(f.env.HOMESENSE_DATA_DIR,{recursive:true});const file=path.join(f.env.HOMESENSE_DATA_DIR,'accounts.json'),bytes=typeof value==='string'?value:JSON.stringify(value);fs.writeFileSync(file,bytes);const logs=[];assert.throws(()=>prepareContainer({sourceDir:f.root,env:f.env,log:text=>logs.push(text)}));assert.equal(logs.length,0);assert.equal(fs.readFileSync(file,'utf8'),bytes);}
});
const {execFileSync}=require('node:child_process');
const {buildDockerStarter}=require('../scripts/build-docker-starter');
test('starter builder packages only controlled Docker inputs and launchers, not private or unrelated files',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-starter-builder-review-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const source=path.join(root,'source');fs.mkdirSync(source);fs.mkdirSync(path.join(source,'distribution/docker-starter'),{recursive:true});
 const write=(name,text)=>fs.writeFileSync(path.join(source,name),text);
 write('Dockerfile','FROM synthetic:fixture\nCOPY server.js /app/\n');write('.dockerignore','config.json\n');write('server.js','// synthetic application');write('distribution/docker-starter/start.sh','#!/bin/sh\necho synthetic\n');write('config.json','synthetic-private-config');write('unrelated.txt','synthetic-private-unrelated');
 execFileSync('git',['init','--quiet'],{cwd:source});execFileSync('git',['add','Dockerfile','.dockerignore','server.js','distribution'],{cwd:source});const output=path.join(root,'bundle');buildDockerStarter({sourceDir:source,outputDir:output});
 assert.equal(fs.readFileSync(path.join(output,'app/server.js'),'utf8'),'// synthetic application');assert.equal(fs.existsSync(path.join(output,'app/config.json')),false);assert.equal(fs.existsSync(path.join(output,'app/unrelated.txt')),false);assert.equal(fs.existsSync(path.join(output,'app/.git')),false);const manifest=JSON.parse(fs.readFileSync(path.join(output,'FILES.json')));assert.equal(manifest.files.length,4);assert.ok(manifest.files.every(row=>/^[a-f0-9]{64}$/.test(row.sha256)));assert.throws(()=>buildDockerStarter({sourceDir:source,outputDir:output}));
});
test('starter stop and compose preserve named configuration and data volumes',()=>{
 const root=path.resolve(__dirname,'../distribution/docker-starter'),compose=fs.readFileSync(path.join(root,'compose.yaml'),'utf8');assert.match(compose,/homesense-config:\/app\/config/);assert.match(compose,/homesense-runtime:\/app\/runtime/);assert.doesNotMatch(compose,/HOMESENSE_ACCESS_TOKEN|HOMESENSE_SETUP_TOKEN|privileged:\s*true/);
 for(const name of ['stop.sh','stop.ps1']){const script=fs.readFileSync(path.join(root,name),'utf8');assert.match(script,/docker compose stop/);assert.doesNotMatch(script,/down\s+(?:--volumes|-v)|volume\s+(?:rm|prune)|rm\s+-rf/);}
});
