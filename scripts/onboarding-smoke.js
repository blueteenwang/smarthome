// CLI-only isolated first-run smoke; never points at an existing service or real HA.
const fs=require('fs'),os=require('os'),path=require('path'),http=require('http'),cp=require('child_process'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..');
const {blankConfig}=require(path.join(root,'scripts/container-entrypoint.js'));
(async()=>{
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-homesense-onboard-')),configFile=path.join(dir,'config.json'),data=path.join(dir,'runtime');fs.mkdirSync(data,{mode:0o700});
const ha=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url==='/api/states'?[{entity_id:'light.synthetic_bootstrap',state:'off',attributes:{friendly_name:'Synthetic light'}}]:{message:'API running.'}));});await new Promise(r=>ha.listen(0,'127.0.0.1',r));
const reservation=http.createServer();await new Promise(r=>reservation.listen(0,'127.0.0.1',r));const port=reservation.address().port;await new Promise(r=>reservation.close(r));
const config=blankConfig(root);config.server.port=port;config.ai.baseUrl='http://127.0.0.1:9/v1/chat/completions';fs.writeFileSync(configFile,JSON.stringify(config),{mode:0o600});let child,logs='';
const env={...process.env,HOMESENSE_HOST:'127.0.0.1',HOMESENSE_DATA_DIR:data,HOMESENSE_CONFIG_PATH:configFile,HOMESENSE_GA_MEASUREMENT_ID:'',HOMESENSE_ACCESS_TOKEN:'synthetic-access-boundary-credential',HOMESENSE_SETUP_TOKEN:'synthetic-separate-setup-code-credential',NODE_ENV:'test'};
const start=()=>{child=cp.spawn(process.execPath,['scripts/container-entrypoint.js'],{cwd:root,env,stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);};
const stop=async()=>{if(child&&child.exitCode===null){child.kill('SIGTERM');let timer;try{await Promise.race([new Promise(r=>child.once('exit',r)),new Promise((_,rej)=>{timer=setTimeout(()=>rej(Error('Stop timeout')),10000);})]);}finally{clearTimeout(timer);}}};
const base='http://127.0.0.1:'+port;let cookie='';
const request=async(p,method='GET',body)=>{const r=await fetch(base+p,{method,headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});const type=r.headers.get('content-type')||'';return{r,value:type.includes('json')?await r.json():await r.text()};};
async function ready(){for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error('Synthetic service failed to start');try{const x=await request('/healthz');if(x.r.status===200)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Synthetic service not ready');}
try{
 start();await ready();let x=await request('/api/auth/setup-status');assert.equal(x.value.needsSetup,true);x=await request('/setup');assert.equal(x.r.status,200);assert.ok(x.value.includes('setup-onboarding.mjs'));
 x=await request('/api/auth/setup','POST',{username:'synthetic_admin',password:'synthetic-password-123',setupToken:env.HOMESENSE_SETUP_TOKEN});assert.equal(x.r.status,201);cookie=x.r.headers.get('set-cookie').split(';')[0];
 x=await request('/api/settings');assert.equal(x.r.status,200);assert.equal(x.value.homeAssistant.hasToken,false);
 const haUrl='http://127.0.0.1:'+ha.address().port,token='synthetic-ha-test-token';x=await request('/api/settings/test/ha','POST',{url:haUrl,token});assert.equal(x.value.ok,true);
 x=await request('/api/settings','PUT',{homeAssistant:{url:haUrl,token}});assert.equal(x.r.status,200);
 x=await request('/api/settings');assert.equal(x.value.homeAssistant.url,haUrl);assert.equal(x.value.homeAssistant.hasToken,true);assert.equal(JSON.stringify(x.value).includes(token),false);
 await stop();start();await ready();x=await request('/api/auth/setup-status');assert.equal(x.value.needsSetup,false);x=await request('/api/settings');if(x.r.status===401){x=await request('/api/auth/login','POST',{username:'synthetic_admin',password:'synthetic-password-123'});assert.equal(x.r.status,200);cookie=x.r.headers.get('set-cookie').split(';')[0];x=await request('/api/settings');}assert.equal(x.value.homeAssistant.url,haUrl);assert.equal(x.value.homeAssistant.hasToken,true);
 console.log('PASS isolated full server: setup page → create/admin/session → test synthetic HA → save → masked readback → restart → preserved account and HA connection.');
}finally{await stop();ha.closeAllConnections();await new Promise(r=>ha.close(r));fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error('Synthetic onboarding smoke failed:',e.message);process.exitCode=1;});
