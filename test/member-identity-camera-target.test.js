const test=require('node:test'),assert=require('node:assert/strict');
const {createMemberIdentity}=require('../lib/services/member-identity');
function fixture(){
 let at=100000,current=true,count=1,result={memberIds:['member'],verified:true},pending=null;
 const user={id:'account',memberId:'member',role:'member',username:'Synthetic'},profiles={member:{displayName:'家人',face:{enabled:true,consentedAt:90000}}};let calls=0;
 const service=createMemberIdentity({dataDir:'/synthetic-unused',getUsers:()=>[user],snapshot:()=>({spaces:{}}),profiles:()=>profiles,saveProfiles(){throw Error('Display recognition must never write profiles');},storageHealthy:()=>true,isPerceptionEnabled:()=>false,now:()=>at,biometrics:{count:()=>count,status:()=>({face:true}),recognize:async()=>{calls++;return pending?pending:result;}}});service.start();
 const recognize=(extra={})=>service.recognizeCameraTarget(Buffer.alloc(1000),{scopeKey:'camera:target',frameAt:at,assertCurrent:()=>current,...extra});
 return {service,user,profiles,recognize,advance:n=>at+=n,get at(){return at;},get calls(){return calls;},set current(v){current=v;},set count(v){count=v;},set result(v){result=v;},set pending(v){pending=v;}};
}
test('camera names require two distinct stable frames, work while cloud perception paused, and never populate identity context',async()=>{
 const f=fixture();assert.equal(await f.recognize(),null);assert.equal(await f.recognize(),null);f.advance(1500);assert.deepEqual(await f.recognize(),{memberId:'member',displayName:'家人',expiresAt:f.at+5000,identityRevision:1,status:'confirmed'});assert.equal(f.service.identity.resolve('room',{value:'occupied',since:1,updatedAt:f.at}).status,'unknown');f.service.stop();assert.equal(await f.recognize(),null);
});
test('no consent, no enrollment, inactive member or stale frame cannot start recognition',async()=>{
 const f=fixture();f.profiles.member.face.consentedAt=null;assert.equal(await f.recognize(),null);f.profiles.member.face.consentedAt=90000;f.count=0;assert.equal(await f.recognize(),null);f.count=1;f.user.disabled=true;assert.equal(await f.recognize(),null);f.user.disabled=false;assert.equal(await f.recognize({frameAt:f.at-5000}),null);assert.equal(f.calls,0);f.service.stop();
});
test('withdrawal, disabling account, cancellation and generation changes during local recognition suppress names',async()=>{
 for(const revoke of [f=>{f.profiles.member.face.enabled=false;},f=>{f.profiles.member.face.consentedAt=null;},f=>{f.user.disabled=true;},f=>{f.current=false;},f=>f.service.invalidatePending()]){
  const f=fixture();await f.recognize();f.advance(1500);let finish;f.pending=new Promise(resolve=>finish=resolve);const task=f.recognize();revoke(f);finish({memberIds:['member'],verified:true});assert.equal(await task,null);f.service.stop();
 }
 const f=fixture();await f.recognize();f.advance(1500);let finish;f.pending=new Promise(resolve=>finish=resolve);const controller=new AbortController(),task=f.recognize({signal:controller.signal});controller.abort();finish({memberIds:['member'],verified:true});assert.equal(await task,null);f.service.stop();
});
test('multiple faces, ambiguous/conflicting members and expired await never return a name or preserve stability',async()=>{
 for(const result of [{memberIds:['member'],verified:true,ambiguous:true},{memberIds:['member','other'],verified:true},{memberIds:[],verified:false},null]){
  const f=fixture();await f.recognize();f.advance(1500);f.result=result;assert.equal(await f.recognize(),null);f.result={memberIds:['member'],verified:true};f.advance(1500);assert.equal(await f.recognize(),null);f.service.stop();
 }
 const f=fixture();await f.recognize();f.advance(1500);let finish;f.pending=new Promise(resolve=>finish=resolve);const task=f.recognize();f.advance(5000);finish({memberIds:['member'],verified:true});assert.equal(await task,null);f.service.stop();
});
test('published camera names are immediately invalid after revoke, expiry or service stop',async()=>{
 for(const revoke of [f=>{f.profiles.member.face.enabled=false;},f=>{f.profiles.member.face.consentedAt=null;},f=>{f.user.disabled=true;},f=>{f.count=0;},f=>f.service.invalidatePending(),f=>f.advance(5000),f=>f.service.stop()]){
  const f=fixture();await f.recognize();f.advance(1500);const label=await f.recognize();assert.equal(f.service.isCameraIdentityCurrent(label),true);revoke(f);assert.equal(f.service.isCameraIdentityCurrent(label),false);f.service.stop();
 }
});
test('availability requires live consented enrolled member and stops with service',()=>{const f=fixture();assert.equal(f.service.cameraIdentityAvailable(),true);f.count=0;assert.equal(f.service.cameraIdentityAvailable(),false);f.count=1;f.profiles.member.face.enabled=false;assert.equal(f.service.cameraIdentityAvailable(),false);f.profiles.member.face.enabled=true;f.user.disabled=true;assert.equal(f.service.cameraIdentityAvailable(),false);f.user.disabled=false;f.service.stop();assert.equal(f.service.cameraIdentityAvailable(),false);});
test('round-robin six-second face samples can confirm but each sample and returned label remain fresh for five seconds',async()=>{const f=fixture();assert.equal(await f.recognize(),null);f.advance(6000);const name=await f.recognize();assert.equal(name.status,'confirmed');assert.equal(name.expiresAt,f.at+5000);assert.equal(f.service.isCameraIdentityCurrent(name),true);f.advance(5000);assert.equal(f.service.isCameraIdentityCurrent(name),false);assert.equal(await f.recognize({frameAt:f.at-5000}),null);f.service.stop();const expired=fixture();await expired.recognize();expired.advance(20000);assert.equal(await expired.recognize(),null);expired.service.stop();});
