const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createCameraSpatial}=require('../lib/services/camera-spatial');
function fixture(overrides={}){
 let frameToken=null;let clock=100000,enabled=true,source='one',result={width:640,height:480,viewSignature:{view:'same'},objects:[{kind:'person',confidence:.9,bbox:[.4,.2,.15,.3]}]},captures=0;
 const room={id:'room',spaceId:'area',x:0,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]};
 const layout={revision:1,rooms:[room]},camera={id:'cam',name:'Synthetic camera',spaceId:'area',spaceReferences:[],enabled:true};
 const options={getCameras:()=>[camera],getLayout:()=>layout,getSourceRevision:()=>source,getCameraSignature:()=> 'fixed-source',isEnabled:()=>enabled,now:()=>clock,
 readFrame:()=>({jpeg:Buffer.from('synthetic'),at:clock,healthy:true,signature:'frame-source'}),capture:async()=>captures++,
 detector:{ready:async()=>true,detect:async()=>result,status:{state:'ready'}},compareViews:(a,b)=>({reliable:Boolean(a&&b),changed:a?.view!==b?.view,reason:a?.view===b?.view?'distributed_background_match':'structural_view_changed'}),setTimer:()=>({unref(){}}),clearTimer(){},...overrides};
 const service=createCameraSpatial(options);let release=service.acquireViewer();
 const calibration=()=>({sourceRevision:service.snapshot().sourceRevision,layoutRevision:layout.revision,frameToken,imageSize:{width:640,height:480},roomIds:['room'],points:[{image:{x:.1,y:.1},floor:{x:0,z:0}},{image:{x:.9,y:.1},floor:{x:4,z:0}},{image:{x:.9,y:.9},floor:{x:4,z:4}},{image:{x:.1,y:.9},floor:{x:0,z:4}}]});
 return {service,layout,camera,calibration,options,async prepare(){frameToken=(await service.issueCalibrationFrame(camera.id,{assertAuthorized:()=>true})).frameToken;return calibration();},get captures(){return captures;},advance:ms=>clock+=ms,set result(x){result=x;},get result(){return result;},set enabled(x){enabled=x;if(x&&!release)release=service.acquireViewer();if(!x&&release){release();release=null;}},set source(x){source=x;}};
}
test('uncalibrated detections report room counts, never invented positions; disabled/missing detector never captures',async()=>{
 const f=fixture();f.service.start();await f.service.update();let s=f.service.snapshot();assert.equal(s.cameras[0].counts.person,1);assert.equal(s.tracks.length,0);assert.deepEqual(s.cameras[0].roomIds,['room']);f.enabled=false;assert.equal(f.service.snapshot().enabled,false);assert.equal(f.service.snapshot().tracks.length,0);f.service.stop();
 const missing=fixture({detector:{ready:async()=>false,status:{state:'setup_required'}},readFrame:()=>null});missing.service.start();await missing.service.update();assert.equal(missing.captures,0);missing.service.stop();
});
test('calibration survives restart and retains independent short-lived anonymous tracks without private descriptors',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-calibration-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const storagePath=path.join(dir,'calibration.json');
 const f=fixture({storagePath});f.service.start();await f.service.update();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});f.advance(1000);await f.service.update();let s=f.service.snapshot();assert.equal(s.tracks.length,1);const id=s.tracks[0].id;assert.equal(s.tracks[0].kind,'person');assert.equal(s.tracks[0].roomId,'room');assert.ok(!JSON.stringify(s).includes('viewReference'));assert.ok(fs.readFileSync(storagePath,'utf8').includes('viewReference'));
 f.result={...f.result,objects:[]};f.advance(1000);await f.service.update();assert.equal(f.service.snapshot().tracks[0].id,id);f.advance(4001);assert.equal(f.service.snapshot().tracks.length,0);f.service.stop();
 const restarted=fixture({storagePath});restarted.source='new-process-source';restarted.service.start();assert.equal(restarted.service.snapshot().cameras[0].calibrationState,'ready');restarted.service.stop();
});
test('view drift hides old coordinates immediately and latches after three frames; new calibration restores',async()=>{
 const f=fixture();f.service.start();await f.service.update();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});f.advance(1000);await f.service.update();assert.equal(f.service.snapshot().tracks.length,1);
 f.result={...f.result,viewSignature:{view:'moved'},objects:[]};for(let i=0;i<3;i++){f.advance(500);await f.service.update();const s=f.service.snapshot();assert.equal(s.tracks.length,0);assert.equal(s.cameras[0].status,i<2?'view_verifying':'view_changed');}
 assert.equal(f.service.snapshot().cameras[0].calibrationState,'invalidated');await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});assert.equal(f.service.snapshot().cameras[0].calibrationState,'ready');f.service.stop();
});
test('revoked and stale calibration writes/deletes never persist; source changes immediately clear projections',async()=>{
 const f=fixture();f.service.start();await f.service.update();await assert.rejects(()=>f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>false}),e=>e.status===403);
 const before=f.calibration();f.source='changed';await assert.rejects(()=>f.service.saveCalibration('cam',before,{assertAuthorized:()=>true}),e=>e.status===409);assert.throws(()=>f.service.removeCalibration('cam',before,{assertAuthorized:()=>true}),e=>e.status===409);assert.equal(f.service.snapshot().tracks.length,0);f.service.stop();
});
test('two sources run in one batch and slow cancelled inference retains the global concurrency bound',async()=>{
 let finish;const waiting=new Promise(resolve=>finish=resolve),calls=[];
 const f=fixture();const cameras=[{...f.camera,id:'a'},{...f.camera,id:'b'},{...f.camera,id:'c'}];
 const service=createCameraSpatial({...f.options,getCameras:()=>cameras,detector:{ready:async()=>true,status:{state:'ready'},detect:async()=>{calls.push('detect');await waiting;return f.result;}}});
 service.acquireViewer();service.start();const first=service.update();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,2);service.invalidate();const second=service.update();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,2);finish();await Promise.all([first,second]);service.stop();
});

test('calibration requires current layout revision and rechecks it immediately before persistence',async()=>{
 const f=fixture();f.service.start();await f.service.update();const stale=f.calibration();f.layout.revision++;await assert.rejects(()=>f.service.saveCalibration('cam',stale,{assertAuthorized:()=>true}),e=>e.status===409);
 await f.prepare();let checks=0;await assert.rejects(()=>f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>{checks++;if(checks===2)f.layout.revision++;return true;}}),e=>e.status===409);assert.equal(f.service.snapshot().cameras[0].calibration,null);f.service.stop();
});
test('initial calibration token binds exact frame view; first-editor PTZ drift is rejected before any calibration exists',async()=>{
 const f=fixture();f.service.start();await f.service.update();const input=await f.prepare();assert.ok(/^[a-f0-9]{48}$/.test(input.frameToken));f.result={...f.result,viewSignature:{view:'different'}};
 await assert.rejects(()=>f.service.saveCalibration('cam',input,{assertAuthorized:()=>true}),e=>e.status===409);assert.equal(f.service.snapshot().cameras[0].calibration,null);assert.ok(!JSON.stringify(f.service.snapshot()).includes(input.frameToken));f.service.stop();
});
test('manual calibration while automatic perception is paused keeps background paused and projects no actors',async()=>{
 const f=fixture();f.service.start();f.enabled=false;const input=await f.prepare();await f.service.saveCalibration('cam',input,{assertAuthorized:()=>true});assert.equal(f.service.snapshot().enabled,false);assert.equal(f.service.snapshot().tracks.length,0);assert.equal(f.service.snapshot().cameras[0].calibrationState,'ready');f.service.stop();
});
test('calibration tokens cannot cross cameras, expire after five minutes, and recheck revocation after awaits',async()=>{
 const f=fixture();const cameras=[f.camera,{...f.camera,id:'other'}];const service=createCameraSpatial({...f.options,getCameras:()=>cameras});service.acquireViewer();service.start();await service.update();
 const frame=await service.issueCalibrationFrame('cam',{assertAuthorized:()=>true});let input={...f.calibration(),sourceRevision:service.snapshot().sourceRevision,frameToken:frame.frameToken};
 await assert.rejects(()=>service.saveCalibration('other',input,{assertAuthorized:()=>true}),e=>e.status===409);f.advance(300001);await assert.rejects(()=>service.saveCalibration('cam',input,{assertAuthorized:()=>true}),e=>e.status===409);
 let allowed=true;const pending=service.issueCalibrationFrame('cam',{assertAuthorized:()=>allowed});allowed=false;await assert.rejects(pending,e=>e.status===403);service.stop();
});
test('manual calibration capture and native detector failures become precise safe errors without leaking credentials',async()=>{
 const errors=[];const capture=fixture({readFrame:()=>null,capture:async()=>{throw Error('capture_timeout');},reportError:code=>errors.push(code)});capture.service.start();capture.enabled=false;
 await assert.rejects(()=>capture.service.issueCalibrationFrame('cam',{assertAuthorized:()=>true}),e=>e.status===503&&/取帧超时/.test(e.message)&&e.code==='calibration_frame_capture_capture_timeout');assert.deepEqual(errors,['calibration_frame_capture_capture_timeout']);capture.service.stop();
 const native=fixture({detector:{ready:async()=>true,status:{state:'ready'},detect:async()=>{throw Error('synthetic-secret-token @ private-url');}},reportError:code=>errors.push(code)});native.service.start();native.enabled=false;
 await assert.rejects(()=>native.service.issueCalibrationFrame('cam',{assertAuthorized:()=>true}),e=>e.status===503&&/本地目标检测/.test(e.message)&&!e.message.includes('synthetic-secret')&&e.code==='calibration_local_detection_operation_failed');native.service.stop();
});
test('explicit camera pose projects without four points, keeps view guards, and manual calibration takes precedence',async()=>{
 const f=fixture({getCameraSignature:(_id,c)=>JSON.stringify([c.spatialPose,c.spatialPoseRevision])});f.camera.spatialPose={version:1,roomId:'room',x:2,y:2,z:3,yaw:0,pitch:45,hfov:90,imageModel:'rectilinear'};f.camera.spatialPoseRevision='confirmed-one';f.result={...f.result,objects:[{kind:'person',confidence:.9,bbox:[.45,.2,.1,.3]}]};
 f.service.start();await f.service.update();let s=f.service.snapshot();assert.equal(s.cameras[0].calibrationState,'pose_ready');assert.equal(s.cameras[0].projectionMethod,'pose');assert.equal(s.tracks.length,1);assert.ok(Math.abs(s.tracks[0].position.x-2)<.0001);assert.ok(Math.abs(s.tracks[0].position.z-1)<.0001);
 f.result={...f.result,viewSignature:{view:'shifted'}};for(let i=0;i<3;i++){f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);}assert.equal(f.service.snapshot().cameras[0].status,'view_changed');
 f.camera.spatialPoseRevision='confirmed-two';f.advance(500);await f.service.update();assert.equal(f.service.snapshot().cameras[0].calibrationState,'pose_ready');assert.equal(f.service.snapshot().tracks.length,1);
 await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});assert.equal(f.service.snapshot().cameras[0].projectionMethod,'calibration');f.service.stop();
});
test('on-demand viewers scope local inference without resuming global perception and expose unmapped boxes',async()=>{
 let at=100000,allowed=true;const calls=[];const cameras=[{id:'a',spaceId:'area',enabled:true},{id:'b',spaceId:'area',enabled:true}];
 const service=createCameraSpatial({getCameras:()=>cameras,getLayout:()=>({revision:1,rooms:[]}),getSourceRevision:()=>1,isEnabled:()=>false,now:()=>at,readFrame:id=>({jpeg:Buffer.from('synthetic'),at,healthy:true,signature:id}),detector:{ready:async()=>true,status:{state:'ready'},detect:async()=>{calls.push('detect');return {width:640,height:480,objects:[{kind:'person',confidence:.9,bbox:[.2,.2,.2,.3]}]};}},setTimer:()=>({unref(){}}),clearTimer(){}});
 service.start();await service.update();assert.equal(calls.length,0);assert.equal(service.snapshot().localDetection.state,'idle');
 const release=service.acquireViewer('a',{assertAuthorized:()=>allowed});await service.update();let s=service.snapshot();assert.equal(calls.length,1);assert.equal(s.enabled,true);assert.equal(s.observations.length,1);assert.equal(s.observations[0].cameraId,'a');assert.equal(s.tracks.length,0);assert.equal(s.cameras.find(c=>c.id==='b').status,'idle');
 allowed=false;at+=1000;await service.update();s=service.snapshot();assert.equal(calls.length,1);assert.equal(s.enabled,false);assert.deepEqual(s.observations,[]);release();service.stop();
});
test('person and pet tracks keep anonymous IDs while moving; detection outage hides all coordinates then safely recovers',async()=>{
 for(const kind of ['person','cat','dog']){
  const f=fixture();let unavailable=false;f.options.detector.detect=async()=>{if(unavailable)throw Error('synthetic-local-detector-offline');return f.result;};
  f.result={...f.result,objects:[{kind,confidence:.9,bbox:[.4,.2,.15,.3]}]};f.service.start();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});f.advance(500);await f.service.update();const original=f.service.snapshot().tracks[0];assert.equal(original.kind,kind);
  f.result={...f.result,objects:[{kind,confidence:.9,bbox:[.42,.2,.15,.3]}]};f.advance(500);await f.service.update();const moved=f.service.snapshot().tracks[0];assert.equal(moved.id,original.id);assert.notEqual(moved.position.x,original.position.x);
  unavailable=true;f.advance(500);await f.service.update();let state=f.service.snapshot();assert.equal(state.cameras[0].status,'unavailable');assert.deepEqual(state.tracks,[]);assert.deepEqual(state.observations,[]);
  unavailable=false;f.advance(500);await f.service.update();state=f.service.snapshot();assert.equal(state.tracks[0].id,original.id);assert.equal(state.tracks[0].kind,kind);
  // A matched image detection outside the calibrated image hull may not inherit
  // the previous floor coordinate, even though its anonymous ID remains stable.
  f.result={...f.result,objects:[{kind,confidence:.9,bbox:[.02,.02,.08,.05]}]};f.advance(500);await f.service.update();state=f.service.snapshot();assert.equal(state.observations.length,1);assert.ok(state.tracks.every(t=>t.frameAt<state.observations[0].frameAt));f.service.stop();
 }
});

test('person posture is frame-bound, expires before track fade, and fresh unknown replaces prior known pose',async()=>{
 const f=fixture();f.result={...f.result,objects:[{kind:'person',confidence:.9,bbox:[.4,.2,.15,.3],posture:{state:'sitting',confidence:.9,source:'local_body_keypoints'}}]};
 f.service.start();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});f.advance(500);await f.service.update();let s=f.service.snapshot();assert.equal(s.tracks[0].posture.state,'sitting');assert.equal(s.observations[0].posture.state,'sitting');assert.equal(s.tracks[0].posture.observedAt,s.tracks[0].frameAt);assert.equal(s.tracks[0].posture.expiresAt-s.tracks[0].frameAt,3000);
 f.advance(3001);s=f.service.snapshot();assert.equal(s.tracks.length,1);assert.equal(s.tracks[0].posture.state,'unknown');assert.equal(s.observations.length,0);
 f.result={...f.result,objects:[{kind:'person',confidence:.9,bbox:[.4,.2,.15,.3]}]};f.advance(500);await f.service.update();s=f.service.snapshot();assert.equal(s.tracks[0].posture.state,'unknown');assert.equal(s.observations[0].posture.state,'unknown');f.service.stop();
});

test('latched view change recovers only after three distinct original-view frames without replacing reference',async()=>{
 const f=fixture();f.service.start();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});f.advance(500);await f.service.update();const original=f.service.snapshot().tracks[0];
 f.result={...f.result,viewSignature:{view:'moved'}};for(let i=0;i<3;i++){f.advance(500);await f.service.update();}assert.equal(f.service.snapshot().cameras[0].status,'view_changed');
 f.result={...f.result,viewSignature:{view:'same'}};
 for(let i=0;i<2;i++){f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0,'replayed frame cannot advance recovery');}
 f.advance(500);await f.service.update();const state=f.service.snapshot();assert.equal(state.cameras[0].calibrationState,'ready');assert.equal(state.tracks.length,1);assert.equal(state.tracks[0].frameAt,original.frameAt+3000);assert.equal(state.tracks[0].positionEvidence.observedAt,state.tracks[0].frameAt);
 // Recovery did not adopt the moved view as a new reference.
 f.result={...f.result,viewSignature:{view:'moved'}};f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);f.service.stop();
});
test('uncertain background resets recovery; foreground options reach the real comparison contract',async()=>{
 const calls=[],f=fixture({compareViews:(a,b,options)=>{if(options)calls.push(options);return {reliable:Boolean(a&&b&&b.view!=='uncertain'),changed:a?.view!==b?.view,reason:a?.view===b?.view?'distributed_background_match':'structural_view_changed'};}});f.service.start();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});
 f.result={...f.result,viewSignature:{view:'moved'}};for(let i=0;i<3;i++){f.advance(500);await f.service.update();}
 f.result={...f.result,viewSignature:{view:'same'}};for(let i=0;i<2;i++){f.advance(500);await f.service.update();}
 f.result={...f.result,viewSignature:{view:'uncertain'}};f.advance(500);await f.service.update();f.result={...f.result,viewSignature:{view:'same'}};
 for(let i=0;i<2;i++){f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);}f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,1);assert.ok(calls.length);assert.equal(calls.at(-1).objects[0].kind,'person');f.service.stop();
});
test('latched recovery rejects a merely unchanged weak comparison and changed floor geometry',async()=>{
 let positive=false;const f=fixture({compareViews:(a,b)=>({reliable:Boolean(a&&b),changed:a?.view!==b?.view,reason:a?.view===b?.view?(positive?'distributed_background_match':'no_widespread_change'):'structural_view_changed'})});f.service.start();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});
 f.result={...f.result,viewSignature:{view:'moved'}};for(let i=0;i<3;i++){f.advance(500);await f.service.update();}f.result={...f.result,viewSignature:{view:'same'}};
 for(let i=0;i<4;i++){f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);}positive=true;f.layout.rooms[0].points[1].x+=.2;
 for(let i=0;i<4;i++){f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);}assert.equal(f.service.snapshot().cameras[0].calibrationState,'invalidated');f.service.stop();
});
test('empty frames cannot resurrect a located person retained from before view invalidation',async()=>{
 const f=fixture();f.service.start();await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});f.advance(1);await f.service.update();assert.equal(f.service.snapshot().tracks.length,1);
 f.result={...f.result,viewSignature:{view:'moved'},objects:[]};for(let i=0;i<3;i++){f.advance(500);await f.service.update();}f.result={...f.result,viewSignature:{view:'same'}};
 for(let i=0;i<3;i++){f.advance(500);await f.service.update();assert.equal(f.service.snapshot().tracks.length,0);}assert.equal(f.service.snapshot().cameras[0].calibrationState,'ready');assert.equal(f.service.snapshot().cameras[0].counts.person,0);f.service.stop();
});

test('unreliable frames break consecutive drift evidence without restoring coordinates',async()=>{
 const f=fixture({compareViews:(a,b)=>({reliable:Boolean(a&&b&&b.view!=='uncertain'),changed:a?.view!==b?.view,reason:a?.view===b?.view?'distributed_background_match':'structural_view_changed'})});
 f.service.start();try{
  await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});
  const observe=async view=>{f.result={...f.result,viewSignature:{view}};f.advance(500);await f.service.update();return f.service.snapshot();};
  await observe('moved');await observe('moved');let s=await observe('uncertain');assert.equal(s.tracks.length,0);
  for(let i=0;i<2;i++){s=await observe('moved');assert.equal(s.cameras[0].status,'view_verifying');assert.equal(s.tracks.length,0);}
  s=await observe('moved');assert.equal(s.cameras[0].status,'view_changed');assert.equal(s.tracks.length,0);
 }finally{f.service.stop();}
});

test('capture and detector failures reset both drift and recovery streaks while keeping the view latch',async()=>{
 for(const failure of ['capture','detector']){
  let clock=100000,failed=false;const f=fixture({readFrame:()=>failure==='capture'&&failed?null:{jpeg:Buffer.from('synthetic'),at:clock,healthy:true,signature:'synthetic-frame'},capture:async()=>{throw Error('synthetic-capture-unavailable');}});
  f.options.detector.detect=async()=>{if(failure==='detector'&&failed)throw Error('synthetic-detector-unavailable');return f.result;};
  const observe=async view=>{if(view)f.result={...f.result,viewSignature:{view}};clock+=500;f.advance(500);await f.service.update();return f.service.snapshot();};
  f.service.start();try{
   await f.prepare();await f.service.saveCalibration('cam',f.calibration(),{assertAuthorized:()=>true});
   await observe('moved');await observe('moved');failed=true;let s=await observe();assert.equal(s.cameras[0].status,'unavailable');assert.equal(s.tracks.length,0);failed=false;
   for(let i=0;i<2;i++){s=await observe('moved');assert.equal(s.cameras[0].status,'view_verifying');assert.equal(s.tracks.length,0);}
   s=await observe('moved');assert.equal(s.cameras[0].status,'view_changed');
   await observe('same');await observe('same');failed=true;s=await observe();assert.equal(s.cameras[0].status,'unavailable');assert.equal(s.tracks.length,0);assert.equal(s.cameras[0].calibrationState,'invalidated');failed=false;
   for(let i=0;i<2;i++){s=await observe('same');assert.equal(s.cameras[0].status,'view_changed');assert.equal(s.tracks.length,0);}
   s=await observe('same');assert.equal(s.cameras[0].status,'ready');assert.equal(s.tracks.length,1);assert.equal(s.tracks[0].frameAt,clock);
  }finally{f.service.stop();}
 }
});
