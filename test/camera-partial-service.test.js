const test=require('node:test'),assert=require('node:assert/strict');
const {createCameraSpatial}=require('../lib/services/camera-spatial');
function fixture(){
 let now=100000,source='one',bbox=[.65,.72,.15,.28],confidence=.76,view='same',present=true;
 const room={id:'room',spaceId:'area',x:0,z:0,rotation:0,height:2.7,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}]};
 const camera={id:'synthetic-camera',name:'Synthetic',spaceId:'area',enabled:true,spatialPose:{version:1,roomId:'room',x:0,y:1.8,z:0,yaw:0,pitch:15,hfov:90}};
 const service=createCameraSpatial({getCameras:()=>[camera],getLayout:()=>({revision:1,rooms:[room]}),getSourceRevision:()=>source,getCameraSignature:()=>source,
  now:()=>now,setTimer:()=>({unref(){}}),clearTimer(){},readFrame:()=>({jpeg:Buffer.from('synthetic'),healthy:true,at:now,signature:String(now)}),
  detector:{ready:async()=>true,status:{state:'ready'},detect:async()=>({width:1280,height:720,viewSignature:view,objects:present?[{kind:'person',confidence,bbox}]:[]})},
  compareViews:(a,b)=>({reliable:true,changed:a!==b})});
 service.acquireViewer();service.start();
 return{service,camera,advance(ms=1000){now+=ms;},set box(v){bbox=v;},set confidence(v){confidence=v;},set source(v){source=v;},set view(v){view=v;},set present(v){present=v;}};
}
test('fresh clipped seated/partial person appears as an explicit uncertain body estimate at service boundary',async()=>{
 const f=fixture();try{await f.service.update();const s=f.service.snapshot();assert.equal(s.cameras[0].counts.person,1);assert.equal(s.tracks.length,1);assert.equal(s.tracks[0].positionEvidence.method,'body_estimate');assert.ok(s.tracks[0].positionEvidence.radiusMeters>=.8);assert.equal(s.observations.length,1);}finally{f.service.stop();}
});
test('matched recent location has a fixed anchor deadline and is cleared immediately by source or view fences',async()=>{
 const f=fixture();try{
  f.box=[.65,.62,.15,.28];await f.service.update();let t=f.service.snapshot().tracks[0];assert.equal(t.positionEvidence.method,'ground');const anchor=t.positionEvidence.observedAt,id=t.id;
  f.box=[.65,.72,.15,.28];f.confidence=.65;
  for(let i=0;i<9;i++){f.advance();await f.service.update();t=f.service.snapshot().tracks[0];assert.equal(t.id,id);assert.equal(t.positionEvidence.method,'recent');assert.equal(t.positionEvidence.observedAt,anchor);}
  f.advance();await f.service.update();t=f.service.snapshot().tracks[0];assert.equal(t.positionEvidence.method,'body_estimate');assert.notEqual(t.positionEvidence.observedAt,anchor);
  f.confidence=.76;f.advance();await f.service.update();assert.equal(f.service.snapshot().tracks.length,1);
  f.source='two';assert.equal(f.service.snapshot().tracks.length,0);
  f.advance();await f.service.update();assert.equal(f.service.snapshot().tracks.length,1);
  f.view='changed';f.advance();await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);
 }finally{f.service.stop();}
});
test('three coherent independent low-score frames support uncertainty; repeated polls, gaps and source changes cannot accumulate',async()=>{
 const f=fixture();try{
  f.confidence=.54;await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);
  await f.service.update();await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);
  f.advance();await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);
  f.present=false;f.advance();await f.service.update();f.present=true;
  for(let i=0;i<2;i++){f.advance();await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);}
  f.advance();await f.service.update();let t=f.service.snapshot().tracks[0];assert.equal(t.positionEvidence.method,'body_estimate');assert.ok(t.positionEvidence.radiusMeters>=1);assert.ok(!('_partialSupport' in t));
  f.source='new';assert.equal(f.service.snapshot().tracks.length,0);f.advance();await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);
  f.advance(5000);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);
 }finally{f.service.stop();}
});
