const test=require('node:test'),assert=require('node:assert/strict');
const {updateOccupancyEvidence:update,fuseSpaceOccupancy:fuse,PRESENCE_POLICY:P}=require('../lib/space-occupancy');
const at=100000;
const scope=(patch={})=>({version:1,kind:'room',roomId:'synthetic-room',spaceId:'synthetic-space',sensorClass:'motion',placementProvenance:'explicit',canSupportRoomPositive:true,canLocatePerson:false,canInferCount:false,wholeRoomNegative:false,coverageVerified:false,geometrySignature:'synthetic-geometry-a',position:{x:1,y:2.5,z:1,rotation:0,frame:'room-local'},...patch});
function add(space,{adapter='ha',kind='motion',active=true,time=at,received=time,signal=time,spatialScope=scope(),ttl=90000,targetKind}={}){
 update(space,{id:'synthetic-'+time+'-'+received,source:{adapter,sourceId:'synthetic-source'},occurredAt:time,receivedAt:received,confidence:.8,payload:{active,ttlMs:ttl,...(kind?{signalKind:kind,signalAt:signal}:{}),...(spatialScope?{spatialScope}:{}),...(targetKind?{targetKind}:{})}});
 return fuse(space,received);
}
test('future timestamps never vote or become a scheduled positive for any source kind',()=>{
 for(const [adapter,kind]of [['camera',null],['manual',null],['ha','presence'],['ha','motion']]){
  const space={};let value=add(space,{adapter,kind,time:at+10000,received:at,spatialScope:null,targetKind:'person'});
  assert.equal(value.value,'unknown',adapter+':'+kind);assert.equal(value.peopleConfirmed,false);
  value=fuse(space,at+10001);assert.equal(value.value,'unknown');assert.equal(value.peopleConfirmed,false);
 }
});
test('a future replacement cannot extend the previous camera observation or its expiry',()=>{
 const space={};add(space,{adapter:'camera',kind:null,spatialScope:null,targetKind:'person',ttl:3000});
 const before=structuredClone(space.occupancyEvidence);add(space,{adapter:'camera',kind:null,spatialScope:null,targetKind:'person',time:at+10000,received:at+1000,ttl:90000});
 assert.deepEqual(space.occupancyEvidence,before);assert.equal(fuse(space,at+2999).peopleConfirmed,true);assert.equal(fuse(space,at+3000).value,'unknown');
});
test('clock rollback does not make previously captured camera evidence current before its timestamp',()=>{
 const space={};add(space,{adapter:'camera',kind:null,spatialScope:null,targetKind:'person'});
 assert.equal(fuse(space,at-1).value,'unknown');assert.equal(fuse(space,at-1).peopleConfirmed,false);
 assert.equal(fuse(space,at+1).peopleConfirmed,true);assert.equal(fuse(space,NaN).value,'unknown');
});
test('geometry changes drop held motion while retaining the watermark against repeated old ON',()=>{
 const space={};assert.equal(add(space).value,'occupied');const changed=scope({geometrySignature:'synthetic-geometry-b'});
 for(const received of [at+1000,at+2000,at+40000]){
  const o=add(space,{time:received,received,signal:at,spatialScope:changed});assert.equal(o.value,'unknown');assert.equal(o.peopleConfirmed,false);
 }
 assert.equal(add(space,{time:at+41000,signal:at+41000,spatialScope:changed}).phase,'motion-active');
});
test('OFF after moving and a delayed old ON cannot fabricate a motion edge',()=>{
 const space={};add(space);const changed=scope({position:{x:3,y:2.5,z:1,rotation:0,frame:'room-local'}});
 assert.equal(add(space,{time:at+1000,active:false,spatialScope:changed}).value,'unknown');
 assert.equal(add(space,{time:at+2000,signal:at,spatialScope:changed}).value,'unknown');
 assert.equal(add(space,{time:at+3000,signal:at+500,spatialScope:changed}).value,'unknown');
 assert.equal(add(space,{time:at+4000,signal:at+4000,spatialScope:changed}).value,'occupied');
});
test('same-scope motion OFF keeps its bounded hold and a real new ON starts fresh evidence',()=>{
 const space={};add(space);let o=add(space,{time:at+1000,active:false});assert.equal(o.value,'occupied');assert.equal(o.phase,'motion-held');assert.equal(o.updatedAt,at);
 o=add(space,{time:at+2000});assert.equal(o.phase,'motion-active');assert.equal(o.updatedAt,at+2000);
 assert.equal(fuse(space,at+2000+P.motionHoldMs).value,'unknown');
 o=add(space,{time:at+2000+P.motionHoldMs+1000,signal:at+2000});assert.equal(o.value,'unknown');
});
test('changed positive binding permission cannot borrow an old motion hold on restoration',()=>{
 const space={};add(space);assert.equal(add(space,{time:at+1000,signal:at,spatialScope:scope({canSupportRoomPositive:false})}).value,'unknown');
 assert.equal(add(space,{time:at+2000,signal:at,spatialScope:scope()}).value,'unknown');
 assert.equal(add(space,{time:at+3000,signal:at+3000,spatialScope:scope()}).value,'occupied');
});

test('a repeated originally future motion signal is not a fresh impulse after its timestamp passes',()=>{
 const space={};assert.equal(add(space,{signal:at+10000}).value,'unknown');
 assert.equal(add(space,{time:at+10001,signal:at+10000}).value,'unknown');
 const fresh={};assert.equal(add(fresh,{signal:at+10000}).value,'unknown');
 assert.equal(add(fresh,{time:at+1000,signal:at+1000}).phase,'motion-active');
});
