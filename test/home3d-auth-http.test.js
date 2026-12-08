const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {Accounts}=require('../lib/accounts');
const {createAdminRecheck}=require('../lib/admin-recheck');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const {createHttpServer}=require('../lib/http/server');
const {createRouter}=require('../lib/http/router');
const {createHomeLayoutStore}=require('../lib/services/home-layout-store');
const {createRoomPhotos}=require('../lib/services/room-photos');
const Layout=require('../home-layout-model');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('actual HTTP authentication is rechecked after body, directory and photo normalization waits',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-3d-authority-'));
 const accounts=new Accounts(path.join(dir,'accounts.json'));
 const actor=await accounts.add({username:'synthetic_actor',password:'synthetic-password',role:'admin'});
 const operator=await accounts.add({username:'synthetic_operator',password:'synthetic-password',role:'admin'});
 const store=createHomeLayoutStore({dataDir:dir});store.load();
 const room={id:'demo',name:'虚构空间',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#456789',points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}],openings:[]};
 store.save({...store.get(),rooms:[room]},store.get().revision);
 let entered=null,normalization=null,directory=null,applyCalls=0,saveCalls=0;
 const originalSave=store.save;store.save=(...args)=>{saveCalls++;return originalSave(...args);};
 const photos=createRoomPhotos({dataDir:dir,store,normalize:async()=>{normalization.enter.resolve();await normalization.release.promise;return Buffer.from('synthetic-normalized-image');}});
 const security={localOnly:true,accessToken:''};
 const route=createHome3dRoutes({store,RoomPhotos:photos,RoomGeneration:{apply(){applyCalls++;return {}; }},SpatialRegistry:{allRooms:()=>[],resolve:()=>null,haBindings:new Map()},HomeState:{snapshot:()=>({})},getHaRealtime:()=>null,haRequest:async()=>{if(directory){directory.enter.resolve();await directory.release.promise;}return [];},authorizeAdmin:createAdminRecheck({accounts,security})})[0];
 const server=createHttpServer({root:path.resolve(__dirname,'..'),version:'synthetic',accounts,security,dispatchRoutes:createRouter([{...route,handle(...args){entered?.resolve();return route.handle(...args);}}])});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 const login=async()=>{const token=await accounts.login('synthetic_actor','synthetic-password','synthetic-local');return {token,cookie:'homesense_session='+token};};
 function streamed(routeName,payload,cookie){
  let request;
  const response=new Promise((resolve,reject)=>{request=http.request(base+routeName,{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'}},res=>{const bytes=[];res.on('data',b=>bytes.push(b));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(bytes).toString()}));});request.on('error',reject);});
  request.write(payload.slice(0,1));return {response,finish(){request.end(payload.slice(1));}};
 }
 for(const mode of ['logout','disable','demote','expire']){
  const {token,cookie}=await login();entered=deferred();const before=store.get();
  const payload=JSON.stringify({revision:before.revision,layout:{...before,name:'不应保存的虚构布局'}});
  const pending=streamed('/api/home3d/layout',payload,cookie);await entered.promise;
  if(mode==='logout')accounts.sessions.delete(token);
  if(mode==='disable')accounts.disable(actor.id,true,operator.id);
  if(mode==='demote')accounts.users.find(u=>u.id===actor.id).role='member';
  if(mode==='expire')accounts.sessions.get(token).expires=Date.now()-1;
  pending.finish();const response=await pending.response;
  assert.equal(response.status,403,mode);assert.deepEqual(store.get(),before);assert.equal(saveCalls,0);
  if(mode==='disable')accounts.disable(actor.id,false,operator.id);
  if(mode==='demote')accounts.users.find(u=>u.id===actor.id).role='admin';
 }
 entered=null;
 const user=await login();directory={enter:deferred(),release:deferred()};
 const applying=fetch(base+'/api/home3d/rooms/demo/generation/apply',{method:'POST',headers:{Cookie:user.cookie,'Content-Type':'application/json'},body:JSON.stringify({jobId:'synthetic-job',deviceIds:[]})});
 await directory.enter.promise;accounts.sessions.delete(user.token);directory.release.resolve();
 assert.equal((await applying).status,403);assert.equal(applyCalls,0);directory=null;
 const uploader=await login();normalization={enter:deferred(),release:deferred()};
 const upload=fetch(base+'/api/home3d/rooms/demo/photos',{method:'POST',headers:{Cookie:uploader.cookie,'Content-Type':'image/png'},body:Buffer.from('synthetic-input-image')});
 await normalization.enter.promise;accounts.sessions.delete(uploader.token);normalization.release.resolve();
 assert.equal((await upload).status,403);assert.deepEqual(photos.list('demo'),[]);assert.equal(fs.existsSync(path.join(dir,'home3d-data','room-photos','index.json')),false);
 const normal=await login(),before=store.get();
 const success=await fetch(base+'/api/home3d/layout',{method:'PUT',headers:{Cookie:normal.cookie,'Content-Type':'application/json'},body:JSON.stringify({revision:before.revision,layout:{...before,name:'正常保存的虚构布局'}})});
 assert.equal(success.status,200);assert.equal(saveCalls,1);assert.equal(store.get().name,'正常保存的虚构布局');
});
