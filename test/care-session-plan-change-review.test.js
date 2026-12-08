const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createRestorePreferenceFixture}=require('./helpers/restore-preference-seed');
const user={id:'synthetic-cleanup-owner',memberId:'synthetic-cleanup-owner',role:'admin',username:'synthetic_cleanup_owner'};
async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-session-review-'));fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({automation:{enabled:false,rules:[]},perception:{enabled:false}}));
 const f=createRestorePreferenceFixture({dir,user});t.after(()=>{f.close();fs.rmSync(dir,{recursive:true,force:true});});
 f.prefs.set({homeId:'home',memberId:user.memberId,spaceId:'room',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening',value:45,expectedMemoryId:null,requestId:'synthetic-review-memory'});
 const definition=f.service.create(user,{requestId:'synthetic-review-create',draft:{name:'Synthetic lifecycle review',scope:{spaceIds:['room'],memberIds:[user.memberId]},policy:{type:'lighting',config:{}},actions:[{entityId:'light.synthetic_restore',domain:'light',service:'turn_on',params:{},parameterConstraints:{brightness:{min:30,max:60}}}],preferenceUse:{scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'},constraints:{cooldownSec:300,reserved:false}}});
 f.care.confirm(user,'room');await f.care.tick();const original=f.care.list(user).sessions[0];assert.equal(original.observedProposal,true);assert.equal(original.mode,'observe');
 let request=0;return Object.assign(f,{definition,original,session:()=>f.care.list(user).sessions.find(s=>s.id===original.id),change(mode='auto'){const current=f.service.get(definition.id);return f.service.update(user,definition.id,{requestId:'synthetic-review-change-'+(++request),expectedRevision:current.revision,...(mode==='off'?{mode}:{patch:{},mode,authorization:{confirmed:true}})});},vacant(overrides={}){f.advance(80000);const o=f.state.spaces.room.occupancy;Object.assign(o,{value:'vacant',since:o.updatedAt-70000,confidence:.8,expiresAt:o.updatedAt+90000,decision:{status:'confirmed'}},overrides);return o;}});
}
test('a changed plan naturally closes its old observation during reconcile without upgrading the old run',async t=>{
 const f=await fixture(t);const grant=f.change();const before=f.runtime.records().get(f.original.runId);assert.equal(grant.mode,'auto');await f.care.tick({source:'reconcile'});assert.equal(f.session().endedAt,undefined,'occupied old observation must not become an auto execution');
 const vacant=f.vacant();await f.care.tick({source:'reconcile'});const ended=f.session();assert.ok(ended.endedAt>=vacant.since+60000);assert.equal(ended.mode,'observe');assert.equal(ended.planVersion,1);assert.equal(ended.runId,f.original.runId);assert.equal(ended.startedAt,f.original.startedAt);assert.equal(ended.verified,false);assert.deepEqual(f.runtime.records().get(f.original.runId),before);assert.deepEqual(before.actions,[]);assert.equal(f.state.devices['light.synthetic_restore'].state.value,'off');
});
test('cleanup-only reconcile rejects unknown, conflicting, expired, weak and premature vacancy',async t=>{
 const f=await fixture(t);f.change();
 for(const scenario of ['unknown','conflict','expired','weak','premature','future']){const o=f.vacant();if(scenario==='unknown')o.value='unknown';if(scenario==='conflict')o.decision={status:'conflict'};if(scenario==='expired')o.expiresAt=o.updatedAt-1;if(scenario==='weak')o.confidence=.6;if(scenario==='premature')o.since=o.updatedAt-59999;if(scenario==='future')o.updatedAt+=1;await f.care.tick({source:'reconcile'});assert.equal(f.session().endedAt,undefined,scenario);assert.equal(f.state.devices['light.synthetic_restore'].state.value,'off',scenario);}
 f.vacant();await f.care.tick({source:'reconcile'});assert.ok(f.session().endedAt);assert.equal(f.runtime.records().get(f.original.runId).mode,'suggest');
});
test('changed room cannot close an old session based on the new room being vacant',async t=>{
 const f=await fixture(t),current=f.service.get(f.definition.id);f.state.spaces.other={id:'other',occupancy:{...f.state.spaces.room.occupancy,value:'vacant',since:f.state.spaces.room.occupancy.updatedAt-70000}};
 f.service.update(user,current.id,{requestId:'synthetic-review-new-room',expectedRevision:current.revision,patch:{scope:{spaceIds:['other'],memberIds:[user.memberId]}}});await f.care.tick({source:'reconcile'});assert.equal(f.session().endedAt,undefined);f.vacant();await f.care.tick({source:'reconcile'});assert.ok(f.session().endedAt);assert.equal(f.session().spaceId,'room');
});
test('off and archived definitions retain their existing excluded lifecycle semantics',async t=>{
 for(const mode of ['off','archived']){const f=await fixture(t);if(mode==='off')f.change('off');else f.service.archive(user,f.definition.id,{requestId:'synthetic-review-archive',expectedRevision:f.definition.revision});f.vacant();await f.care.tick({source:'reconcile'});assert.equal(f.session().endedAt,undefined,mode);assert.deepEqual(f.runtime.records().get(f.original.runId).actions,[]);assert.equal(f.state.devices['light.synthetic_restore'].state.value,'off');}
});
