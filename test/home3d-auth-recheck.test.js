const test=require('node:test'),assert=require('node:assert/strict');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const UUID='11111111-1111-4111-8111-111111111111';
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function fixture(extra={}){
 let active=true;const calls=[],callbacks=[];
 const record=(name,value)=>{calls.push(name);return value};
 const dependencies={
  store:{get:()=>({layout:'synthetic-private'}),save:()=>record('layout-save',{}),upload:()=>record('plan-upload',{}),image:()=>Buffer.from('synthetic-private')},
  SpatialRegistry:{rooms:[],allRooms:()=>[],resolve:()=>null},HomeState:{snapshot:()=>({})},haRequest:async()=>[],getHaRealtime:()=>null,
  RoomPhotos:{list:()=>[],image:()=>Buffer.from('synthetic-private'),upload:async(room,bytes,options)=>{callbacks.push(options.assertAuthorized);return record('photo-upload',[])},remove:()=>record('photo-remove',[]),restore:()=>record('photo-restore',[])},
  RoomExperience:{get:()=>({camera:{id:'synthetic-camera'}}),preferences:()=>record('preferences',{}),anchor:()=>record('photo-anchor',{}),bind:()=>record('photo-bind',{}),cancel:()=>record('photo-cancel',{}),start:(room,options)=>{callbacks.push(options.assertAuthorized);return record('photo-analyze',{})}},
  RoomVideo:{get:async(room,camera,catalog,options)=>{callbacks.push(options.assertAuthorized);return record('video-get',{})},anchor:async(room,input,options)=>{callbacks.push(options.assertAuthorized);return record('video-anchor',{})},start:async(room,options)=>{callbacks.push(options.assertAuthorized);return record('video-calibrate',{})},cancel:()=>record('video-cancel',{})},
  RoomGeneration:{get:()=>({}),apply:()=>record('generation-apply',{}),undo:()=>record('generation-undo',{}),cancel:()=>record('generation-cancel',{}),start:(room,options)=>{callbacks.push(options.assertAuthorized);return record('generation-start',{})}},
  HomePlanUnderstanding:{startJob:options=>{callbacks.push(options.assertAuthorized);return record('recognition-start',{})},analyze:async options=>{callbacks.push(options.assertAuthorized);return record('recognition-analyze',{private:'synthetic'})},cancelJob:()=>record('recognition-cancel',{id:UUID}),get:()=>({job:{id:UUID}}),evaluationReport:()=>'<p>Synthetic private report</p>'},
  authorizeAdmin:(req,principal)=>active&&principal.id==='synthetic-admin'&&principal.role==='admin'&&req.account?.id===principal.id&&req.account?.role==='admin',...extra,
 };
 const route=createHome3dRoutes(dependencies)[0];
 async function run(path,method='POST',{onBody=()=>{},input={jobId:UUID},account={id:'synthetic-admin',role:'admin'}}={}){
  let status,result;const req={method,account,headers:{'content-type':'image/png'},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(input));await onBody(req)}};
  const res={writeHead(code){status=code},end(body){result=body},on(){}};
  await route.handle(req,res,new URL(path,'http://synthetic.invalid'));
  let body;try{body=JSON.parse(result)}catch{body=result}
  return {status,body,req};
 }
 return {run,calls,callbacks,dependencies,revoke:()=>{active=false}};
}
const writes=[['/api/home3d/layout','PUT'],['/api/home3d/image','POST'],['/api/home3d/rooms/synthetic/photos','POST'],['/api/home3d/rooms/synthetic/experience/preferences','POST'],['/api/home3d/rooms/synthetic/experience/anchor','POST'],['/api/home3d/rooms/synthetic/experience/bind','POST'],['/api/home3d/rooms/synthetic/experience/analyze','POST'],['/api/home3d/rooms/synthetic/experience/cancel','POST'],['/api/home3d/rooms/synthetic/experience/video/anchor','POST'],['/api/home3d/rooms/synthetic/experience/video/calibrate','POST'],['/api/home3d/rooms/synthetic/experience/video/cancel','POST'],['/api/home3d/rooms/synthetic/generation','POST'],['/api/home3d/rooms/synthetic/generation/apply','POST'],['/api/home3d/rooms/synthetic/generation/undo','POST'],['/api/home3d/rooms/synthetic/generation/cancel','POST'],['/api/home3d/recognition/jobs','POST'],['/api/home3d/recognition','POST']];
for(const [path,method] of writes)test(`revocation during request body blocks ${method} ${path}`,async()=>{
 const f=fixture(),result=await f.run(path,method,{onBody:()=>f.revoke()});assert.equal(result.status,403);assert.deepEqual(f.calls,[]);assert.equal(result.body.error,'当前管理员会话已失效，请重新登录后重试');
});
for(const path of ['/api/home3d/catalog','/api/home3d/rooms/synthetic/experience','/api/home3d/rooms/synthetic/generation','/api/home3d/rooms/synthetic/experience/video?prepare=1'])test(`revocation during catalog cannot return private GET ${path}`,async()=>{
 const wait=deferred();let started;const began=new Promise(resolve=>started=resolve);const f=fixture({haRequest:()=>{started();return wait.promise}}),pending=f.run(path,'GET');await began;f.revoke();wait.resolve([]);const result=await pending;assert.equal(result.status,403);assert.deepEqual(f.calls,[]);assert.equal(JSON.stringify(result.body).includes('synthetic-private'),false);
});
for(const path of ['/api/home3d/rooms/synthetic/experience/anchor','/api/home3d/rooms/synthetic/experience/bind','/api/home3d/rooms/synthetic/experience/analyze','/api/home3d/rooms/synthetic/generation','/api/home3d/rooms/synthetic/generation/apply','/api/home3d/rooms/synthetic/generation/undo'])test(`revocation during catalog blocks downstream write ${path}`,async()=>{
 const wait=deferred();let started;const began=new Promise(resolve=>started=resolve);const f=fixture({haRequest:()=>{started();return wait.promise}}),pending=f.run(path);await began;f.revoke();wait.resolve([]);const result=await pending;assert.equal(result.status,403);assert.deepEqual(f.calls,[]);
});
test('principal snapshot stays fixed when a different administrator replaces req.account during upload',async()=>{
 let captured;const f=fixture({authorizeAdmin:(req,principal)=>{captured=principal;return principal.id===req.account?.id&&principal.role===req.account?.role}});
 const result=await f.run('/api/home3d/layout','PUT',{onBody:req=>{req.account={id:'different-synthetic-admin',role:'admin'}}});assert.equal(result.status,403);assert.equal(captured.id,'synthetic-admin');assert.equal(Object.isFrozen(captured),true);assert.deepEqual(f.calls,[]);
});
test('all async service entry points receive the same live synchronous authorization callback',async()=>{
 const f=fixture();for(const path of ['/api/home3d/rooms/synthetic/photos','/api/home3d/rooms/synthetic/experience/analyze','/api/home3d/rooms/synthetic/experience/video/anchor','/api/home3d/rooms/synthetic/experience/video/calibrate','/api/home3d/rooms/synthetic/generation','/api/home3d/recognition/jobs','/api/home3d/recognition'])assert.ok((await f.run(path)).status<300);
 assert.ok((await f.run('/api/home3d/rooms/synthetic/experience/video?prepare=1','GET')).status<300);assert.equal(f.callbacks.length,8);for(const callback of f.callbacks){assert.equal(typeof callback,'function');assert.doesNotThrow(callback)}
 f.revoke();for(const callback of f.callbacks)assert.throws(callback,error=>error.status===403);
});
test('late async service data and rejected promises cannot hide revocation or leak private errors',async()=>{
 for(const reject of [false,true]){const wait=deferred();let started;const began=new Promise(resolve=>started=resolve);const f=fixture({HomePlanUnderstanding:{analyze:()=>{started();return wait.promise}}});const pending=f.run('/api/home3d/recognition');await began;f.revoke();if(reject)wait.reject(Error('synthetic-private-error'));else wait.resolve({private:'synthetic-private-result'});const result=await pending;assert.equal(result.status,403);assert.equal(JSON.stringify(result.body).includes('synthetic-private'),false)}
});
test('failed or asynchronous authorizer fails closed before any service is reached',async()=>{
 for(const authorizeAdmin of [()=>{throw Error('synthetic-private-error')},async()=>true,async()=>{throw Error('Synthetic rejected authorizer')},()=>false]){const f=fixture({authorizeAdmin}),result=await f.run('/api/home3d/layout','PUT');assert.equal(result.status,403);assert.deepEqual(f.calls,[]);assert.equal(JSON.stringify(result.body).includes('synthetic-private-error'),false)}
});

test('synchronous restore, remove and cancel writers still recheck immediately before invocation',async()=>{
 for(const [path,method] of [['/api/home3d/rooms/synthetic/photos/'+UUID,'POST'],['/api/home3d/rooms/synthetic/photos/'+UUID,'DELETE'],['/api/home3d/recognition/jobs/'+UUID,'DELETE']]){let checks=0;const f=fixture({authorizeAdmin:()=>++checks===1});const result=await f.run(path,method);assert.equal(result.status,403);assert.deepEqual(f.calls,[])}
});
