// CI-only inside a disposable --network none container. Uses a synthetic loopback HA.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
async function main(){
 const base='http://127.0.0.1:8090',phase=process.argv[2],configFile=process.env.HOMESENSE_CONFIG_PATH,data=process.env.HOMESENSE_DATA_DIR;
 assert.ok(configFile&&data);let cookie='';
 const request=async(route,method='GET',body)=>{const res=await fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});return{res,body:await res.json()};};
 const login=async()=>{const r=await request('/api/auth/login','POST',{username:'synthetic_container_admin',password:'synthetic-container-password'});assert.equal(r.res.status,200);cookie=r.res.headers.get('set-cookie').split(';')[0];};
 if(phase==='--create'){
  const mock=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url==='/api/states'?[{entity_id:'light.synthetic_container',state:'off',attributes:{friendly_name:'Synthetic container light'}}]:{message:'API running.'}));});await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  try{
   let r=await request('/api/auth/setup-status');assert.equal(r.body.needsSetup,true);assert.equal(r.body.requiresSetupToken,true);
   const setupToken=fs.readFileSync(path.join(data,'.setup-token'),'utf8').trim();r=await request('/api/auth/setup','POST',{username:'synthetic_container_admin',password:'synthetic-container-password',setupToken});assert.equal(r.res.status,201);cookie=r.res.headers.get('set-cookie').split(';')[0];
   const url='http://127.0.0.1:'+mock.address().port,token='synthetic-container-ha-token';r=await request('/api/settings/test/ha','POST',{url,token});assert.equal(r.body.ok,true);r=await request('/api/settings','PUT',{homeAssistant:{url,token}});assert.equal(r.res.status,200);r=await request('/api/settings');assert.equal(r.body.homeAssistant.url,url);assert.equal(r.body.homeAssistant.hasToken,true);assert.ok(!JSON.stringify(r.body).includes(token));
  }finally{mock.closeAllConnections();await new Promise(r=>mock.close(r));}
 }else if(phase==='--verify'){
  let r=await request('/api/auth/setup-status');assert.equal(r.body.needsSetup,false);await login();r=await request('/api/settings');const saved=JSON.parse(fs.readFileSync(configFile,'utf8'));assert.equal(r.body.homeAssistant.url,saved.homeAssistant.url);assert.equal(r.body.homeAssistant.hasToken,true);assert.equal(saved.homeAssistant.token,'synthetic-container-ha-token');
 }else throw Error('Use --create or --verify');
 console.log('PASS disposable container onboarding '+phase);
}
main().catch(()=>{console.error('Disposable container onboarding failed; no credentials printed');process.exitCode=1;});
