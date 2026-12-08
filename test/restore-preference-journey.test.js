const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {MemoryStore}=require('../vendor/memory-core/lib/memory-store'),{Preferences}=require('../vendor/memory-core/lib/preferences');
const {openAutomationDefinitionStore,createAutomationDefinitionStore}=require('../lib/automation-definition-store');
const {createAutomationDefinitionService}=require('../lib/automation-definition-service');
const {createAutomationRuntime}=require('../lib/lifecycle/automation-runtime');
const {createHouseholdCare}=require('../lib/services/household-care');
const user={id:'synthetic-owner',memberId:'synthetic-owner',role:'admin',username:'synthetic_owner'};
const {createRestorePreferenceFixture}=require('./helpers/restore-preference-seed');
const open=(dir,restored=false)=>createRestorePreferenceFixture({dir,user,restored});

const draft={name:'Synthetic restore lighting',scope:{spaceIds:['room'],memberIds:[user.memberId]},policy:{type:'lighting',config:{}},actions:[{entityId:'light.synthetic_restore',domain:'light',service:'turn_on',params:{},parameterConstraints:{brightness:{min:20,max:60}}}],preferenceUse:{scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'},constraints:{cooldownSec:300,reserved:false}};
function cli(action,source,target){const r=spawnSync(process.execPath,['scripts/data-admin.js',action,source,target,'--service-stopped'],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
function current(f){return f.prefs.resolve({homeId:'home',memberId:user.memberId,spaceId:'room',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'}).memory;}
// Service integration uses a synthetic clock; this is not real-time HTTP or a household field test.
test('actual offline backup/restore keeps preference evidence while revoking grants before restored review',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-restore-preference-'));const opened=[];t.after(()=>{for(const f of opened)f.close();fs.rmSync(root,{recursive:true,force:true});});
 const source=path.join(root,'source');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'config.json'),JSON.stringify({automation:{enabled:false,rules:[]},perception:{enabled:false}}));
 let f=open(source);opened.push(f);
 f.prefs.set({homeId:'home',memberId:user.memberId,spaceId:'room',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening',value:40,expectedMemoryId:null,requestId:'synthetic-initial'});
 f.service.create(user,{requestId:'synthetic-observe',draft});
 const runs=[];
 for(let i=0;i<3;i++){
  f.advance(100000);f.state.spaces.room.occupancy.value='occupied';f.state.spaces.room.occupancy.since=f.state.spaces.room.occupancy.updatedAt-20000;
  f.care.confirm(user,'room');await f.care.tick();const session=f.care.list(user).sessions[0];assert.equal(session.observedProposal,true);runs.push(session.runId);for(let repeat=0;repeat<5;repeat++){f.advance(1000);await f.care.tick();}
  f.advance(80000);f.state.spaces.room.occupancy.value='vacant';f.state.spaces.room.occupancy.since=f.state.spaces.room.occupancy.updatedAt-70000;await f.care.tick();await f.care.feedback(user,{runId:session.runId,verdict:'adjust',value:55});
 }
 const candidate=(await f.care.candidate(user,{spaceId:'room'})).result;assert.equal(candidate.metadata.evidence.length,3);
 const grant=f.service.create(user,{requestId:'synthetic-granted',draft:{...draft,name:'Synthetic grant'},mode:'auto',authorization:{confirmed:true}});
 const journal=f.definitions.executionStore();journal.setPaused(true,journal.control().revision);
 f.close();opened.pop();
 const backup=path.join(root,'backup');cli('backup',source,backup);
 for(const kind of ['intact','changed','missing']){
  const dir=path.join(root,kind);cli('restore',backup,dir);
  if(kind==='missing'){
   assert.equal(fs.existsSync(path.join(dir,'automation-store.sqlite-wal')),false);
   fs.unlinkSync(path.join(dir,'automation-store.sqlite'));
   assert.throws(()=>openAutomationDefinitionStore({dataDir:dir,configPath:path.join(dir,'config.json'),config:JSON.parse(fs.readFileSync(path.join(dir,'config.json')))}),{code:'AUTOMATION_STORE_MISSING_OR_ROLLED_BACK'});
   const memory=new MemoryStore(path.join(dir,'personal-memory.sqlite'));try{const prefs=new Preferences(memory);assert.equal(prefs.resolve({homeId:'home',memberId:user.memberId,spaceId:'room',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'}).memory.value,40);}finally{memory.close();}
   continue;
  }
  f=open(dir,true);opened.push(f);f.advance(600000);
  if(kind!=='missing'){
   const restored=f.service.get(grant.id);assert.equal(restored.mode,'suggest');assert.equal(restored.authorization.status,'revoked');assert.equal(f.definitions.executionStore().control().paused,true);
  }
  assert.equal(current(f).value,40);let approvals=0;
  if(kind==='changed')await f.care.feedback(user,{runId:runs[0],verdict:'temporary'});
  const approve=()=>{approvals++;return f.prefs.approve(candidate.id,user.memberId,'home')};
  if(kind==='intact'){await f.care.reviewPreference(user,{candidateId:candidate.id},approve);assert.equal(current(f).value,55);assert.equal(approvals,1);}
  else{await assert.rejects(f.care.reviewPreference(user,{candidateId:candidate.id},approve),{statusCode:409});assert.equal(current(f).value,40);assert.equal(approvals,0);}
  f.close();opened.pop();
 }
});
