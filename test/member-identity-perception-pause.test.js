const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createMemberIdentity}=require('../lib/services/member-identity');
const {createHouseholdCare}=require('../lib/services/household-care');
const {createAutomationRuntime}=require('../lib/lifecycle/automation-runtime');

function fixture(){
  const at=new Date(2026,0,1,20).getTime(),user={id:'synthetic-member',memberId:'synthetic-member',role:'admin'};
  const occupancy={value:'occupied',updatedAt:at,since:at-10000,confidence:1};
  const state={spaces:{'synthetic-room':{id:'synthetic-room',occupancy}},devices:{}};
  let enabled=true,calls=0,resolve;
  const args={dataDir:'/synthetic-unread-directory',getUsers:()=>[user],snapshot:()=>structuredClone(state),getFrame:()=>null,
    profiles:()=>({[user.id]:{face:{enabled:true}}}),saveProfiles(){throw Error('No profile writes expected');},storageHealthy:()=>true,now:()=>at,
    isPerceptionEnabled:()=>enabled,biometrics:{recognize:()=>{calls++;return new Promise(r=>{resolve=r;});},count:()=>1,status:()=>({face:true})}};
  const result={memberIds:[user.id],verified:true};
  return {args,at,user,state,occupancy,result,enable:value=>{enabled=value;},calls:()=>calls,finish:()=>resolve(result)};
}
test('paused member recognition does not start a biometric request',async()=>{
  const f=fixture(),identity=createMemberIdentity(f.args);identity.start();f.enable(false);
  await identity.recognize('face',Buffer.from('synthetic'),'synthetic-room',f.at);
  assert.equal(f.calls(),0);assert.equal(identity.identity.resolve('synthetic-room',f.occupancy).status,'unknown');identity.stop();
});
test('off then on cannot revive an in-flight recognition from the previous generation',async()=>{
  const f=fixture(),identity=createMemberIdentity(f.args);identity.start();
  const pending=identity.recognize('face',Buffer.from('synthetic'),'synthetic-room',f.at);
  assert.equal(f.calls(),1);f.enable(false);identity.invalidatePending();f.enable(true);f.finish();await pending;
  assert.equal(identity.identity.resolve('synthetic-room',f.occupancy).status,'unknown');
  const current=identity.recognize('face',Buffer.from('synthetic new frame'),'synthetic-room',f.at);f.finish();await current;
  assert.equal(identity.identity.resolve('synthetic-room',f.occupancy).status,'confirmed');identity.stop();
});
test('a result arriving while disabled is ignored even without a generation invalidation',async()=>{
  const f=fixture(),identity=createMemberIdentity(f.args);identity.start();
  const pending=identity.recognize('face',Buffer.from('synthetic'),'synthetic-room',f.at);f.enable(false);f.finish();await pending;
  assert.equal(identity.identity.resolve('synthetic-room',f.occupancy).status,'unknown');identity.stop();
});
test('invalidating pending work preserves explicit manual identity and confirmation remains available while paused',async()=>{
  const f=fixture(),identity=createMemberIdentity(f.args);identity.start();identity.confirm(f.user,'synthetic-room');
  const pending=identity.recognize('face',Buffer.from('synthetic'),'synthetic-room',f.at);f.enable(false);identity.invalidatePending();f.finish();await pending;
  const confirmed=identity.confirm(f.user,'synthetic-room');assert.equal(confirmed.memberId,f.user.memberId);assert.deepEqual(confirmed.sources,['manual']);identity.stop();
});
test('care pause wires the same guard, fences old recognition and cancels pending event work without clearing manual identity',async t=>{
  const f=fixture(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-care-perception-pause-'));
  fs.writeFileSync(path.join(dir,'household-care.json'),JSON.stringify({version:1,profiles:f.args.profiles(),plans:[],sessions:[]}));
  const runtime=createAutomationRuntime(),cancel=runtime.cancel,cancelled=[];runtime.cancel=key=>{cancelled.push(key);return cancel(key);};
  const care=createHouseholdCare({...f.args,dataDir:dir,runtime,readMemories:async()=>[],resolveSpace:()=>null,getEntity:async()=>null,executeServiceSafe:async()=>{throw Error('No action authorized');}});
  t.after(()=>{care.stop();runtime.stop();fs.rmSync(dir,{recursive:true,force:true});});care.start();
  f.enable(false);await care.recognize('face',Buffer.from('synthetic'),'synthetic-room',f.at);assert.equal(f.calls(),0);
  f.enable(true);const pending=care.recognize('face',Buffer.from('synthetic'),'synthetic-room',f.at);care.confirm(f.user,'synthetic-room');
  f.enable(false);care.pausePerception();f.enable(true);f.finish();await pending;
  assert.ok(cancelled.includes('lighting:events'));assert.deepEqual(care.identity.resolve('synthetic-room',f.occupancy).sources,['manual']);
});
