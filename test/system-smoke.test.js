const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
test('full application boots with isolated configuration and supports accounts and embedded memory', {timeout:20000},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'homesense-system-test-'));
 const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 for(const name of ['space-management.js','automation-workspace.js','automation-workspace.css','appearance.js','design-system.css','camera-preview.js','home3d','home-layout-model.js','home-appearance-model.js','home-device-identity.js','server.js','package.json','lib','vendor','index-world.html','index.html','login.html','account.html','preferences.html','lighting.html','spaces.html','cameras.html','feature-theme.css','usage.html','usage-charts.js','workspace.css','device-model.js','device-controls.js','device-controls.css','interaction.js','interaction.css','ui-integration.js'])fs.cpSync(path.resolve(name),path.join(dir,name),{recursive:true});
 const config=JSON.parse(fs.readFileSync('config.json.example'));
 config.server={port,host:'127.0.0.1'};config.homeAssistant={url:'http://127.0.0.1:9',token:'synthetic-test'};config.camera.rtspUrl='';config.camera.captureIntervalSec=0.05;config.audio.enabled=false;config.ai.baseUrl='http://127.0.0.1:9/v1/chat/completions';if(config.voiceControl)config.voiceControl.enabled=false;
 const fakeHa=require('node:http').createServer((req,res)=>{
   if(req.url==='/api/states/light.fixture'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({entity_id:'light.fixture',state:'off',attributes:{}}));return}
   if(req.url.startsWith('/api/camera_proxy/')){res.writeHead(200,{'Content-Type':'image/jpeg'});res.end(Buffer.from([255,216,255,217]));return}
   res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(req.url==='/api/states'?[{entity_id:'camera.fixture',state:'idle',attributes:{friendly_name:'虚构HA摄像头'}}]:[]));
 });
 await new Promise(r=>fakeHa.listen(0,'127.0.0.1',r));t.after(async()=>{fakeHa.closeAllConnections();await new Promise(r=>fakeHa.close(r))});config.homeAssistant.url='http://127.0.0.1:'+fakeHa.address().port;
 fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify(config));
 const env={...process.env,HOMESENSE_CONFIG_PATH:path.join(dir,'config.json'),HOMESENSE_DATA_DIR:path.join(dir,'runtime'),HOMESENSE_HOST:'127.0.0.1'};delete env.HOMESENSE_MEMORY_URL;delete env.HOMESENSE_MEMORY_APP_TOKEN;
 let child=spawn(process.execPath,['server.js'],{cwd:dir,env,stdio:'ignore'});
 t.after(async()=>{if(child.exitCode===null){const exit=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await exit;}fs.rmSync(dir,{recursive:true,force:true})});
 const base='http://127.0.0.1:'+port;let ready=false;
 for(let i=0;i<80;i++){if(child.exitCode!==null)throw Error('isolated service exited');try{const r=await fetch(base+'/healthz');if(r.ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}assert.equal(ready,true);
 const call=(route,cookie,input)=>fetch(base+route,{redirect:'manual',method:input?'POST':'GET',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:input?JSON.stringify(input):undefined});
 assert.equal((await call('/')).headers.get('location'),'/setup');const setupHtml=await(await call('/setup')).text();assert.ok(setupHtml.includes("fetch('/api/auth/setup'"));assert.ok(setupHtml.includes('<button>创建管理员</button>'));
 assert.equal((await call('/api/auth/setup',null,{username:'fixture-admin',password:'synthetic-test-password'})).status,201);
 const login=await call('/api/auth/login',null,{username:'fixture-admin',password:'synthetic-test-password'});const cookie=login.headers.get('set-cookie').split(';')[0];
 for (const file of fs.readdirSync('home3d').filter(name => name.endsWith('.mjs'))) assert.equal((await call('/home3d/'+file)).status,200,'public 3D module: '+file);
 assert.equal((await call('/',cookie)).status,200);assert.equal((await call('/ui-integration.js',cookie)).status,200);for(const file of ['/space-management.js','/camera-preview.js','/usage-charts.js','/home3d/plan-recognition.mjs','/home3d/display-policy.mjs','/home3d/entry.mjs','/home3d/scene.mjs','/home3d/lighting.mjs','/home-layout-model.js','/vendor/three/three.core.min.js','/interaction.js','/interaction.css','/workspace.css','/device-model.js','/device-controls.js','/device-controls.css'])assert.equal((await call(file,cookie)).status,200);assert.equal((await call('/config.json',cookie)).status,404);
 for(const route of ['/account','/preferences','/spaces','/usage'])assert.equal((await call(route,cookie)).status,200);
 assert.equal((await call('/lighting',cookie)).status,302);assert.equal((await call('/lighting',cookie)).headers.get('location'),'/#automations');
 assert.equal((await call('/cameras',cookie)).status,200);
 assert.equal((await call('/api/ha/states/light.fixture',cookie)).status,200);
 assert.equal((await call('/api/ha/states/not-an-entity',cookie)).status,400);
 assert.equal((await call('/api/ha/states/%ZZ',cookie)).status,400);
 assert.equal((await call('/api/spaces',cookie,{name:'虚构测试空间'})).status,201);
 const configuredSpaces=await(await call('/api/spaces',cookie)).json();assert.ok(configuredSpaces.spaces.some(s=>s.name==='虚构测试空间'));
 for(const name of ['camera-one','camera-two'])assert.equal((await call('/api/cameras',cookie,{name,spaceId:'unbound',url:'rtsp://camera.invalid/stream',enabled:false})).status,200);
 const matrix=await(await call('/api/cameras',cookie)).json();assert.equal(matrix.cameras.length,2);assert.equal(JSON.stringify(matrix).includes('rtsp://'),false);
 assert.equal((await call('/api/rtsp/config',cookie,{rtspUrl:'rtsp://camera.invalid/new'})).status,410);
 const saved=JSON.parse(fs.readFileSync(path.join(dir,'config.json')));assert.equal(saved.cameras.length,2);
 const discovery=await(await call('/api/cameras/discover',cookie)).json();assert.equal(discovery.cameras[0].entityId,'camera.fixture');
 const imported=await(await call('/api/cameras',cookie,{source:'ha',haEntityId:'camera.fixture',name:'虚构HA摄像头',spaceId:'unbound',primary:true,enabled:true})).json();assert.ok(imported.id);const haMedia=await(await call('/api/media/status',cookie)).json();assert.equal(haMedia.source,'ha');assert.equal(haMedia.configured,true);
 const haFrame=await call('/api/cameras/'+imported.id+'/snapshot',cookie);assert.equal(haFrame.status,200);assert.equal(haFrame.headers.get('content-type'),'image/jpeg');await haFrame.arrayBuffer();
 const primaryFrame=await call('/api/snapshot',cookie);assert.equal(primaryFrame.status,200);await primaryFrame.arrayBuffer();
 assert.equal((await call('/api/cameras/'+imported.id+'/pause',cookie,{})).status,200);
 assert.equal((await call('/api/snapshot',cookie)).status,503);
 await new Promise(resolve=>setTimeout(resolve,150));assert.equal((await fetch(base+'/healthz')).status,200,'periodic capture must survive a paused primary camera');
 const connection=await(await call('/api/memory/connection',cookie)).json();assert.equal(connection.mode,'embedded');assert.equal(connection.status,'connected');
 const candidate=await(await call('/api/personal-memory/propose',cookie,{spaceId:'fixture-space',scene:'evening-lighting',attribute:'brightness',value:40})).json();
 assert.equal((await call('/api/personal-memory/approve',cookie,{candidateId:candidate.result.id})).status,200);
 const list=await(await call('/api/personal-memory/list',cookie)).json();assert.equal(list.memories[0].value,40);
 assert.equal((await call('/api/lighting/options',cookie)).status,200);const readiness=await(await call('/api/lighting/readiness',cookie)).json();assert.equal(readiness.executionEnabled,false);assert.equal(readiness.ready,false);assert.ok(readiness.checks.some(check=>check.key==='space'&&check.status==='missing'));
 // Exercise each extracted route family through the real authentication boundary.
 for(const route of ['/api/config','/api/settings','/api/prompts','/api/usage','/api/analysis','/api/memory','/api/memory/shared','/api/home/state','/api/home/events','/api/spatial/intelligence','/api/spatial/registry','/api/decision-quality','/api/quality/baseline?days=2','/api/automation/timeline','/api/faces','/api/media/status','/api/rules','/api/rules/history','/api/ha/states','/api/env/snapshot','/api/xiaoai/config','/api/audio/transcripts','/api/voice/status','/api/voice/config','/api/voice/source','/api/voice/qa/config']){
   const response=await call(route,cookie);assert.equal(response.status,200,route);await response.json();
 }
 assert.equal((await call('/api/stream/profile',cookie)).status,503,'paused primary retains media guard');
 assert.equal((await call('/home3d/room-live.mjs')).status,200);assert.equal((await call('/home3d/space-navigation.mjs')).status,200);assert.equal((await call('/api/home3d/rooms/fixture/experience/video')).status,401);assert.equal((await call('/home3d/room-experience.mjs')).status,200);assert.equal((await call('/api/home3d/rooms/fixture/experience')).status,401);assert.equal((await call('/home3d/room-photos.mjs')).status,200);assert.equal((await call('/api/home3d/rooms/fixture/photos')).status,401);assert.equal((await call('/api/home3d/photos/11111111-1111-4111-8111-111111111111')).status,401);
 for(const asset of ['/home3d/room-scan.mjs','/home3d/scan-scene.mjs','/vendor/three/GLTFLoader.js','/vendor/three/BufferGeometryUtils.js'])assert.equal((await call(asset)).status,200,asset);
 for(const asset of ['/api/home3d/rooms/fixture/scan','/api/home3d/scans/11111111-1111-4111-8111-111111111111.glb'])assert.equal((await call(asset)).status,401,asset);
 assert.equal((await call('/api/home3d/layout',cookie)).status,200);assert.equal((await call('/api/home3d/layout')).status,401);
 assert.equal((await call('/api/home3d/recognition/jobs',cookie,{})).status,400);assert.equal((await call('/api/home3d/recognition/jobs','',{})).status,401);assert.equal((await call('/api/home3d/recognition/jobs/11111111-1111-4111-8111-111111111111',cookie)).status,404);
 assert.equal((await call('/api/home3d/recognition',cookie)).status,200);assert.equal((await call('/api/home3d/evaluation-report',cookie)).status,404);assert.equal((await call('/api/home3d/recognition',cookie,{})).status,400);
 const initialLayout=await(await call('/api/home3d/layout',cookie)).json();const save3d=revision=>fetch(base+'/api/home3d/layout',{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({layout:initialLayout,revision})});assert.equal((await save3d(0)).status,200);assert.equal((await save3d(0)).status,409);assert.equal((await call('/api/home3d/catalog',cookie)).status,200);
 const image3d=await fetch(base+'/api/home3d/image',{method:'POST',headers:{Cookie:cookie,'Content-Type':'image/png'},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64')});assert.equal(image3d.status,201);const imageId=(await image3d.json()).id;assert.equal((await call('/api/home3d/image/'+imageId)).status,401);const imageRead=await call('/api/home3d/image/'+imageId,cookie);assert.equal(imageRead.status,200);assert.equal(imageRead.headers.get('cache-control'),'private, no-store');assert.equal((await call('/home3d-data/layout.json',cookie)).status,404);
 
 assert.equal((await call('/api/usage?page=0',cookie)).status,400);const page2=await(await call('/api/usage?page=2&pageSize=25',cookie)).json();assert.ok(page2.pagination);assert.ok(Array.isArray(page2.trend));
 const settings=await(await call('/api/settings',cookie)).json();assert.equal(settings.homeAssistant.token,undefined);assert.equal(settings.llm.apiKey,undefined);
 const patch=await fetch(base+'/api/settings',{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({llm:{analysisIntervalSec:42}})});assert.equal(patch.status,200);
 assert.equal((await(await call('/api/settings',cookie)).json()).llm.analysisIntervalSec,42);
 const me=await(await call('/api/auth/me',cookie)).json();assert.equal(me.role,'admin');
 await call('/api/auth/users',cookie,{username:'fixture-guest',password:'synthetic-guest-password',role:'guest'});
 const guestLogin=await call('/api/auth/login',null,{username:'fixture-guest',password:'synthetic-guest-password'});const guestCookie=guestLogin.headers.get('set-cookie').split(';')[0];
 for(const route of ['/api/home3d/rooms/fixture/experience/video','/api/home3d/rooms/fixture/experience','/api/home3d/layout','/api/home3d/catalog','/api/home3d/recognition','/api/home3d/recognition/jobs/11111111-1111-4111-8111-111111111111','/api/home3d/evaluation-report','/api/home3d/events','/api/settings','/api/cameras','/api/ha/states','/api/lighting/readiness','/api/usage','/api/usage/pricing','/usage','/api/ha/states/light.fixture'])assert.equal((await call(route,guestCookie)).status,403,route);
 const scopeSpace=configuredSpaces.spaces.find(s=>s.name==='虚构测试空间').id;
 const draft={name:'演示统一运行',scope:{spaceIds:[scopeSpace],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',durationSec:1,confidenceThreshold:0.65,conditions:[]}},actions:[]};
 const createdResponse=await call('/api/automations',cookie,{requestId:'synthetic-create',draft,mode:'suggest'});assert.equal(createdResponse.status,200);
 const observed=(await createdResponse.json()).definition;
 assert.equal((await call('/api/rules',cookie,draft)).status,410);
 assert.equal((await call('/api/rules/'+observed.id+'/trigger',cookie,{})).status,200);
 let observedRuns=[];for(let i=0;i<20;i++){observedRuns=(await(await call('/api/automation/runs',cookie)).json()).runs;if(observedRuns.some(r=>r.definitionId===observed.id&&r.status==='suggested'))break;await new Promise(r=>setTimeout(r,10))}
 assert.ok(observedRuns.some(r=>r.definitionId===observed.id&&r.status==='suggested'));
 const explained=(await(await call('/api/automations/'+observed.id,cookie)).json()).definition;assert.ok(explained.status.reason);assert.equal(explained.status.latestRun.mode,'suggest');assert.equal(explained.status.latestRun.verified,false);
 const control=await(await call('/api/automation/control',cookie)).json();
 assert.equal((await call('/api/automation/control',guestCookie,{paused:false,revision:control.revision})).status,403);
 assert.equal((await call('/api/automation/control',cookie,{paused:true,revision:control.revision})).status,200);
 assert.equal((await call('/api/rules/'+observed.id+'/trigger',cookie,{})).status,409);
 assert.equal((await call('/api/automation/runs?limit=101',cookie)).status,400);
 const persisted=await call('/api/automations',cookie,{requestId:'synthetic-persistence',draft:{...draft,name:'演示持久化自动化'},mode:'off'});
 assert.equal(persisted.status,200);const definition=(await persisted.json()).definition;
 const edited=await fetch(base+'/api/automations/'+definition.id,{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({requestId:'synthetic-edit',expectedRevision:definition.revision,draft:{...draft,name:'演示已更新自动化'},mode:'off'})});assert.equal(edited.status,200);
 assert.equal((await call('/api/automation/toggle',cookie,{enabled:false})).status,410);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'config.json'))).automation.rules,[]);
 assert.ok(fs.existsSync(path.join(dir,'runtime','automation-store.sqlite')));
 assert.equal((await call('/automation-store.sqlite',cookie)).status,404);
 assert.equal((await call('/api/care/plans',cookie)).status,200);
 assert.equal((await call('/api/auth/logout',cookie,{})).status,200);assert.equal((await call('/api/auth/me',cookie)).status,401);
 const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');await exited;
 child=spawn(process.execPath,['server.js'],{cwd:dir,env,stdio:'ignore'});
 ready=false;for(let i=0;i<80;i++){if(child.exitCode!==null)throw Error('isolated restarted service exited');try{if((await fetch(base+'/healthz')).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}assert.equal(ready,true);
 const relogin=await call('/api/auth/login',null,{username:'fixture-admin',password:'synthetic-test-password'}),nextCookie=relogin.headers.get('set-cookie').split(';')[0];
 const definitions=await(await call('/api/automations',nextCookie)).json();const restored=definitions.definitions.find(r=>r.id===definition.id);assert.equal(restored.mode,'off');assert.equal(restored.name,'演示已更新自动化');
 assert.equal((await(await call('/api/automation/control',nextCookie)).json()).paused,true);
 assert.ok((await(await call('/api/automation/runs',nextCookie)).json()).runs.some(r=>r.definitionId===observed.id&&r.status==='suggested'));
 const pausedControl=await(await call('/api/automation/control',nextCookie)).json();
 assert.equal((await call('/api/automation/control',nextCookie,{paused:false,revision:pausedControl.revision})).status,200);
 assert.equal((await(await call('/api/automations/'+definition.id,nextCookie)).json()).definition.mode,'off');
 assert.equal((await fetch(base+'/api/automations/'+definition.id,{method:'DELETE',headers:{Cookie:nextCookie,'Content-Type':'application/json'},body:JSON.stringify({requestId:'synthetic-archive',expectedRevision:restored.revision})})).status,200);
 assert.ok(!(await(await call('/api/automations',nextCookie)).json()).definitions.some(r=>r.id===definition.id));

});
