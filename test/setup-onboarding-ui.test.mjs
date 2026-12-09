import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createSetupController,createSetupTelemetry,requestSetupJson,connectionTestMessage} from '../setup-onboarding.mjs';
const config={homeAssistant:{url:'https://synthetic-ha.invalid',hasToken:true,tokenMasked:'********'}};
function fixture({setup={needsSetup:true,requiresSetupToken:true},actor={role:'admin'},settings=config,testResult={ok:true,entityCount:8},save={ok:true,saved:true},hook,track}={}){
 const calls=[],states=[],events=[];const request=async(path,options={})=>{calls.push({path,...options});if(hook){const value=await hook(path,options);if(value!==undefined)return value;}if(path==='/api/auth/setup-status')return setup;if(path==='/api/auth/me')return actor;if(path==='/api/auth/setup')return{ok:true};if(path==='/api/settings/test/ha')return testResult;if(path==='/api/settings'&&options.method==='PUT')return save;if(path==='/api/settings')return settings;throw Error('Unexpected fixture path');};
 const c=createSetupController({request,onState:s=>states.push(s),track:(...args)=>{events.push(args);return track?.(...args);}});return{c,calls,states,events};
}
const admin={username:'synthetic-admin',password:'synthetic-password',confirmation:'synthetic-password',setupToken:'synthetic-initialization-code'};
test('first use creates admin with setup token then resumes authenticated connection without storing secrets in state',async()=>{
 const f=fixture();await f.c.initialize();assert.equal(f.c.getState().step,'admin');assert.equal(f.c.getState().requiresSetupToken,true);assert.equal(await f.c.createAdmin(admin),true);assert.equal(f.c.getState().step,'connect');const body=f.calls.find(c=>c.path==='/api/auth/setup').body;assert.deepEqual(body,{username:admin.username,password:admin.password,setupToken:admin.setupToken});assert.doesNotMatch(JSON.stringify(f.states),/synthetic-password|synthetic-initialization-code|\*{4}/);
});
test('missing code and password mismatch never submit credentials',async()=>{
 const f=fixture();await f.c.initialize();assert.equal(await f.c.createAdmin({...admin,setupToken:''}),false);assert.equal(await f.c.createAdmin({...admin,confirmation:'different'}),false);assert.equal(f.calls.filter(c=>c.path==='/api/auth/setup').length,0);
});
test('refresh after account creation uses session and existing connection, never recreates admin',async()=>{
 const f=fixture({setup:{needsSetup:false,requiresSetupToken:false}});await f.c.initialize();assert.equal(f.c.getState().step,'connect');assert.equal(f.c.getState().haUrl,config.homeAssistant.url);assert.equal(f.c.getState().hasToken,true);assert.equal(f.calls.some(c=>c.path==='/api/auth/setup'),false);
});
test('expired session or nonadmin gets a recoverable route and cannot configure HA',async()=>{
 const expired=fixture({setup:{needsSetup:false,requiresSetupToken:false},hook:async path=>{if(path==='/api/auth/me')throw Object.assign(Error('Synthetic expired'),{status:401});}});await expired.c.initialize();assert.equal(expired.c.getState().step,'signin');assert.equal(await expired.c.connectHa({url:config.homeAssistant.url}),false);
 const member=fixture({setup:{needsSetup:false,requiresSetupToken:false},actor:{role:'member'}});await member.c.initialize();assert.equal(member.c.getState().step,'forbidden');assert.equal(member.calls.some(c=>c.path==='/api/settings'),false);
});
test('HA test, save and reread are sequential; saved credentials never go into public controller state',async()=>{
 const f=fixture({setup:{needsSetup:false,requiresSetupToken:false}});await f.c.initialize();const start=f.calls.length;assert.equal(await f.c.connectHa({url:config.homeAssistant.url+'/',token:'synthetic-ha-secret'}),true);assert.equal(f.c.getState().step,'done');assert.equal(f.c.getState().entityCount,8);assert.deepEqual(f.calls.slice(start).map(c=>[c.path,c.method||'GET']),[['/api/settings/test/ha','POST'],['/api/settings','PUT'],['/api/settings','GET']]);assert.deepEqual(f.calls[start+1].body,{homeAssistant:{url:config.homeAssistant.url,token:'synthetic-ha-secret'}});assert.doesNotMatch(JSON.stringify(f.states),/synthetic-ha-secret|tokenMasked/);
});
test('blank existing token is omitted and failed connection never saves',async()=>{
 const f=fixture({setup:{needsSetup:false,requiresSetupToken:false},testResult:{ok:false,code:'HA_AUTH_FAILED'}});await f.c.initialize();assert.equal(await f.c.connectHa({url:config.homeAssistant.url,token:''}),false);assert.match(f.c.getState().error,/令牌验证/);assert.equal(f.calls.some(c=>c.method==='PUT'),false);assert.deepEqual(f.calls.find(c=>c.path==='/api/settings/test/ha').body,{url:config.homeAssistant.url});
});
test('invalid URLs, credential URLs and masked tokens never leave the browser',async()=>{
 const f=fixture({setup:{needsSetup:false,requiresSetupToken:false}});await f.c.initialize();const count=f.calls.length;for(const url of ['file:///tmp/synthetic','https://USER:PASSWORD@synthetic.invalid','https://synthetic.invalid/?token=synthetic'])assert.equal(await f.c.connectHa({url}),false);assert.equal(await f.c.connectHa({url:config.homeAssistant.url,token:'********'}),false);assert.equal(f.calls.length,count);
});
test('cancelled or disposed test cannot persist a late success and does not duplicate submissions',async()=>{
 let release;const delayed=new Promise(r=>release=r);const f=fixture({setup:{needsSetup:false,requiresSetupToken:false},hook:async path=>path==='/api/settings/test/ha'?delayed:undefined});await f.c.initialize();const pending=f.c.connectHa({url:config.homeAssistant.url});assert.equal(await f.c.connectHa({url:config.homeAssistant.url}),false);assert.equal(f.c.cancelTest(),true);release({ok:true,entityCount:2});assert.equal(await pending,false);assert.equal(f.calls.some(c=>c.method==='PUT'),false);assert.equal(f.c.getState().pending,false);
 const g=fixture({setup:{needsSetup:false,requiresSetupToken:false},hook:async path=>path==='/api/settings/test/ha'?delayed:undefined});await g.c.initialize();const late=g.c.connectHa({url:config.homeAssistant.url});g.c.dispose();assert.equal(await late,false);assert.equal(g.calls.some(c=>c.method==='PUT'),false);
});
test('unconfirmed save and mismatched readback never announce completion',async()=>{
 const f=fixture({setup:{needsSetup:false,requiresSetupToken:false},save:{ok:false,saved:false}});await f.c.initialize();await f.c.connectHa({url:config.homeAssistant.url});assert.equal(f.c.getState().step,'connect');assert.match(f.c.getState().error,/尚未确认/);
 const g=fixture({setup:{needsSetup:false,requiresSetupToken:false},settings:{homeAssistant:{url:'https://synthetic-other.invalid',hasToken:true}}});await g.c.initialize();await g.c.connectHa({url:config.homeAssistant.url});assert.equal(g.c.getState().step,'connect');assert.match(g.c.getState().error,/已保存/);
});
test('concurrent creation or session expiry yields a usable login path instead of a blocked form',async()=>{
 const created=fixture({hook:async path=>{if(path==='/api/auth/setup')throw Object.assign(Error('Synthetic already initialized'),{status:409});}});await created.c.initialize();await created.c.createAdmin(admin);assert.equal(created.c.getState().step,'signin');assert.equal(created.c.getState().pending,false);
 const expired=fixture({setup:{needsSetup:false,requiresSetupToken:false},hook:async path=>{if(path==='/api/settings/test/ha')throw Object.assign(Error('Synthetic expired'),{status:401});}});await expired.c.initialize();await expired.c.connectHa({url:config.homeAssistant.url});assert.equal(expired.c.getState().step,'signin');assert.equal(expired.calls.some(c=>c.method==='PUT'),false);
});
test('request helper uses same-origin and body credentials; raw server errors are not displayed',async()=>{
 let call;const fake=async(path,options)=>{call={path,...options};return{ok:false,status:503,json:async()=>({error:'synthetic-private-token-url'})};};await assert.rejects(requestSetupJson('/api/settings',{method:'PUT',body:{homeAssistant:{token:'synthetic-private-token'} }},fake),error=>!error.message.includes('synthetic-private-token'));assert.equal(call.credentials,'same-origin');assert.equal(call.cache,'no-store');assert.equal(call.path,'/api/settings');assert.equal(call.body.includes('synthetic-private-token'),true);
});
test('responsive page uses a single flow with no embedded credentials or browser storage',()=>{
 const html=fs.readFileSync('setup.html','utf8'),script=fs.readFileSync('setup-onboarding.mjs','utf8'),css=fs.readFileSync('setup-onboarding.css','utf8');assert.match(html,/data-setup-view="admin"/);assert.match(html,/data-setup-view="connect"/);assert.match(html,/data-setup-view="done"/);assert.match(html,/referrer.*no-referrer/);assert.match(css,/min-height:46px/);assert.match(css,/@media\(max-width:640px\)/);assert.doesNotMatch(script,/localStorage|sessionStorage|console\.|location\.search|innerHTML/);assert.match(html,/\/interaction.css/);assert.match(script,/\/api\/settings\/test\/ha/);
});

test('setup and connection each produce one bounded terminal task event with no credential parameters',async()=>{
 const f=fixture();await f.c.initialize();assert.equal(f.events.length,0);await f.c.createAdmin(admin);await f.c.connectHa({url:config.homeAssistant.url,token:'synthetic-analytics-secret'});
 assert.deepEqual(f.events.map(([event,p])=>[event,p.task,p.outcome]),[['task_start','account_setup',undefined],['task_result','account_setup','success'],['task_start','connection',undefined],['task_result','connection','success']]);
 for(const [name,params] of f.events){assert.deepEqual(Object.keys(params).sort(),name==='task_start'?['task']:['duration_ms','outcome','task']);if(name==='task_result')assert.ok(params.duration_ms>=0&&params.duration_ms<=300000);}
 assert.doesNotMatch(JSON.stringify(f.events),/synthetic|token|username|url|password|entity/);
 const resumed=fixture({setup:{needsSetup:false,requiresSetupToken:false}});await resumed.c.initialize();await resumed.c.initialize();assert.equal(resumed.events.length,0);
});
test('HA task reports definitive test rejection, uncertain save, cancellation and interrupted persistence accurately',async()=>{
 const failed=fixture({setup:{needsSetup:false,requiresSetupToken:false},testResult:{ok:false,code:'HA_AUTH_FAILED'}});await failed.c.initialize();await failed.c.connectHa({url:config.homeAssistant.url});assert.equal(failed.events.at(-1)[1].outcome,'failure');
 const refresh=fixture({setup:{needsSetup:false,requiresSetupToken:false},save:{ok:true,saved:true,connectionRefreshFailed:true}});await refresh.c.initialize();await refresh.c.connectHa({url:config.homeAssistant.url});assert.equal(refresh.events.at(-1)[1].outcome,'uncertain');
 const uncertain=fixture({setup:{needsSetup:false,requiresSetupToken:false},hook:async(path,opts)=>{if(path==='/api/settings'&&opts.method==='PUT')throw Error('synthetic response lost');}});await uncertain.c.initialize();await uncertain.c.connectHa({url:config.homeAssistant.url});assert.equal(uncertain.events.at(-1)[1].outcome,'uncertain');
 let release;const delay=new Promise(r=>release=r),cancelled=fixture({setup:{needsSetup:false,requiresSetupToken:false},hook:async path=>path==='/api/settings/test/ha'?delay:undefined});await cancelled.c.initialize();const flight=cancelled.c.connectHa({url:config.homeAssistant.url});cancelled.c.cancelTest();release({ok:true});await flight;assert.deepEqual(cancelled.events.map(e=>e[0]),['task_start','task_result']);assert.equal(cancelled.events.at(-1)[1].outcome,'cancelled');
 let save;const saving=new Promise(r=>save=r),disposed=fixture({setup:{needsSetup:false,requiresSetupToken:false},hook:async(path,opts)=>path==='/api/settings'&&opts.method==='PUT'?saving:undefined});await disposed.c.initialize();const pending=disposed.c.connectHa({url:config.homeAssistant.url});await new Promise(r=>setImmediate(r));disposed.c.dispose();save({ok:true,saved:true});await pending;assert.equal(disposed.events.at(-1)[1].outcome,'uncertain');assert.equal(disposed.events.filter(e=>e[0]==='task_result').length,1);
});
test('analytics errors cannot change administrator or HA flow success',async()=>{
 const f=fixture({track:()=>{throw Error('Synthetic analytics unavailable');}});await f.c.initialize();assert.equal(await f.c.createAdmin(admin),true);assert.equal(await f.c.connectHa({url:config.homeAssistant.url}),true);assert.equal(f.c.getState().step,'done');
});
test('telemetry uses bounded fixed memory before login and loads production module only after authentication',async()=>{
 let loads=0;const sent=[],telemetry=createSetupTelemetry({limit:2,load:async()=>{loads++;return{initializeProductAnalytics:async()=>true,trackProductEvent:(...args)=>{sent.push(args);return true;}};}});
 telemetry.track('task_start',{task:'account_setup',username:'synthetic-private'});telemetry.track('task_result',{task:'account_setup',outcome:'success',duration_ms:12,url:'https://synthetic-private.invalid'});telemetry.track('task_result',{task:'connection',outcome:'success',duration_ms:4});assert.equal(loads,0);assert.equal(sent.length,0);
 await telemetry.enableAfterLogin();await telemetry.enableAfterLogin();assert.equal(loads,1);assert.equal(sent.length,2);assert.doesNotMatch(JSON.stringify(sent),/synthetic|url|username/);assert.equal(telemetry.track('arbitrary',{task:'account_setup'}),false);assert.equal(telemetry.track('task_start',{task:'synthetic-private'}),false);
});
test('leaving setup during lazy analytics load discards buffered events and loader failure stays nonfatal',async()=>{
 let release;const module=new Promise(r=>release=r),sent=[];const telemetry=createSetupTelemetry({load:()=>module});telemetry.track('task_start',{task:'account_setup'});const flight=telemetry.enableAfterLogin();telemetry.dispose();release({initializeProductAnalytics:async()=>true,trackProductEvent:(...args)=>sent.push(args)});await flight;assert.equal(sent.length,0);assert.equal(telemetry.track('task_start',{task:'connection'}),false);
 const failed=createSetupTelemetry({load:async()=>{throw Error('Synthetic loading failed');}});assert.equal(await failed.enableAfterLogin(),false);assert.equal(failed.track('task_start',{task:'connection'}),true);
});
