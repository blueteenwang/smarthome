const test=require('node:test'),assert=require('node:assert/strict');
const {createHome3dRoutes}=require('../lib/routes/home3d');
function fixture(){
 const calls=[];const deps={SpatialRegistry:{allRooms:()=>[],resolve:()=>null},HomeState:{snapshot:()=>({})},haRequest:async()=>[],getHaRealtime:()=>null,RoomExperience:{get:()=>({camera:{id:'synthetic-camera'}})},RoomVideo:{get:async(...args)=>{calls.push(args);return {consentRequired:true,contextToken:args[3]?.prepare?'synthetic-prepared-token':null}}}};
 const route=createHome3dRoutes(deps)[0];
 async function get(query='',role='admin') {let status,data;const req={method:'GET',account:{role}};const res={writeHead:code=>status=code,end:value=>data=JSON.parse(value)};await route.handle(req,res,new URL('http://synthetic.invalid/api/home3d/rooms/synthetic-room/experience/video'+query));return {status,data}}
 return {get,calls};
}
test('video prepare is explicit, exactly once and admin protected',async()=>{
 const f=fixture();assert.equal((await f.get()).data.contextToken,null);assert.equal(f.calls[0][3].prepare,false);
 assert.equal((await f.get('?prepare=1')).data.contextToken,'synthetic-prepared-token');assert.equal(f.calls[1][3].prepare,true);
 for(const query of ['?prepare=0','?prepare=true','?prepare=','?prepare=1&prepare=1'])assert.equal((await f.get(query)).status,400);
 assert.equal(f.calls.length,2);assert.equal((await f.get('?prepare=1','member')).status,403);assert.equal(f.calls.length,2);
});
test('real room storage write failures return safe HTTP 503 while preserving the existing record',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const {createRoomExperience}=require('../lib/services/room-experience');
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-room-write-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const service=createRoomExperience({dataDir,store:{get:()=>({rooms:[{id:'synthetic-room',points:[]}],devices:[]})},photos:{list:()=>[]},config:{}});
 service.preferences('synthetic-room',{mode:'3d'});
 const file=path.join(dataDir,'home3d-data',fs.readdirSync(path.join(dataDir,'home3d-data')).find(name=>name.startsWith('room-view-'))),before=fs.readFileSync(file,'utf8');
 const rename=fs.renameSync;t.mock.method(fs,'renameSync',(from,to)=>{if(String(to)===file)throw Object.assign(Error('Synthetic private disk diagnostic '+dataDir),{code:'EIO'});return rename(from,to)});
 const route=createHome3dRoutes({RoomExperience:service})[0];let status,response;
 const req={method:'POST',account:{role:'admin'},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify({mode:'photo'}))}};
 await route.handle(req,{writeHead:code=>status=code,end:value=>response=JSON.parse(value)},new URL('http://synthetic.invalid/api/home3d/rooms/synthetic-room/experience/preferences'));
 assert.equal(status,503);assert.match(response.error,/暂时无法保存/);assert.equal(response.error.includes(dataDir),false);assert.equal(response.error.includes('Synthetic private'),false);assert.equal(fs.readFileSync(file,'utf8'),before);
});
