const test=require('node:test'),assert=require('node:assert/strict');
const {createCameraHouseholdObservations}=require('../lib/adapters/camera-household-observations');
function fixture(){
  let at=100000,source='synthetic-source',consent=true,available=true;
  const events=[];
  const bridge=createCameraHouseholdObservations({now:()=>at,getSourceScope:()=>source,
    resolveSpace:id=>id==='synthetic-area'?{registryId:id,name:'synthetic-canonical',sourceArea:{available}}:null,
    canRecordIdentity:(id,{method})=>consent&&id==='synthetic-member'&&method==='face',emit:e=>events.push(e)});
  const snapshot=()=>({enabled:true,detector:{state:'ready'},generatedAt:at,sourceRevision:'synthetic-camera-source',
    cameras:[{id:'synthetic-camera',spaceId:'synthetic-area',roomIds:['synthetic-room'],sourceRevision:'synthetic-camera-source',status:'ready',frameAt:at-100,counts:{person:1,cat:0,dog:0}}],
    observations:[{id:'synthetic-target',cameraId:'synthetic-camera',roomId:'synthetic-room',sourceRevision:'synthetic-camera-source',kind:'person',frameAt:at-100,expiresAt:at+1000,identity:{status:'confirmed',memberId:'synthetic-member',displayName:'private-name',expiresAt:at+1000},bbox:{x:1,y:1},embedding:'private-feature',jpeg:'private-frame'}]});
  return{bridge,events,snapshot,identities:()=>events.filter(e=>e.type==='person.identity.observed'),revoke:()=>consent=false,unavailable:()=>available=false,advance:ms=>at+=ms,source:value=>source=value};
}
test('single fresh consented identity produces minimum local observation and deduplicates',()=>{
  const f=fixture();f.bridge.accept(f.snapshot());assert.equal(f.identities().length,1);
  assert.equal(f.identities()[0].payload.method,'face');assert.equal(f.identities()[0].spaceId,'synthetic-canonical');
  assert.doesNotMatch(JSON.stringify(f.events),/private-name|private-feature|private-frame|bbox|embedding|jpeg/);
  f.bridge.accept(f.snapshot());assert.equal(f.identities().length,1);
  f.advance(11000);f.revoke();f.bridge.accept(f.snapshot());assert.equal(f.identities().length,1);
});
test('camera movement, multiple rooms and mismatched room or source never archive an identity',()=>{
  for(const mutate of [s=>s.cameras[0].status='view_changed',s=>s.cameras[0].status='view_verifying',
    s=>s.cameras[0].roomIds.push('another-room'),s=>s.observations[0].roomId='another-room',
    s=>s.cameras[0].sourceRevision='old-camera-source',s=>s.observations[0].sourceRevision='old-camera-source']){
    const f=fixture(),s=f.snapshot();mutate(s);f.bridge.accept(s);assert.equal(f.identities().length,0);
  }
});
test('invalid expiry, empty member and multiple target observations cannot masquerade as unique identification',()=>{
  for(const mutate of [s=>delete s.observations[0].identity.expiresAt,s=>s.observations[0].identity.expiresAt=NaN,
    s=>delete s.observations[0].expiresAt,s=>s.observations[0].identity.memberId='',
    s=>s.observations.push({...s.observations[0],id:'another-target'}),s=>s.cameras[0].counts.person=2]){
    const f=fixture(),s=f.snapshot();mutate(s);f.bridge.accept(s);assert.equal(f.identities().length,0);
  }
});
test('HA source absent or consent revoked blocks all new identity observations',()=>{
  const f=fixture();f.source(null);f.bridge.accept(f.snapshot());assert.equal(f.identities().length,0);
  const g=fixture();g.revoke();g.bridge.accept(g.snapshot());assert.equal(g.identities().length,0);
  const h=fixture();h.unavailable();h.bridge.accept(h.snapshot());assert.equal(h.identities().length,0);
});
