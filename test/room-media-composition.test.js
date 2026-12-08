const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createRoomMedia}=require('../lib/lifecycle/room-media');
test('room media composition is inert and source revision fences HA, camera and projected coverage changes',()=>{
 const dir=path.join(os.tmpdir(),'synthetic-inert-media-'+process.pid+'-'+Date.now());let source={};let camera={id:'cam',name:'Synthetic',spaceId:'area',spaceReferences:['area'],enabled:true,configured:true,source:'ha',haEntityId:'camera.synthetic'};const raw={...camera};const config={perception:{enabled:false},homeAssistant:{url:'http://synthetic.invalid',token:'synthetic-secret'}};
 const media=createRoomMedia({dataDir:dir,store:{get:()=>({revision:1,rooms:[]})},photos:{},config,TokenUsage:{},getCameras:()=>[camera],getRawCameras:()=>[raw],readFrame(){throw Error('construction must not read frames');},capture(){throw Error('construction must not capture');},getSourceClient:()=>source,authorizeAdmin:()=>true,env:{}});
 assert.equal(fs.existsSync(dir),false);const revisions=[];const snap=()=>{const state=media.CameraSpatial.snapshot();assert.ok(!JSON.stringify(state).includes('synthetic-secret'));return state.sourceRevision;};
 revisions.push(snap());source={};revisions.push(snap());config.homeAssistant.token='synthetic-second-secret';revisions.push(snap());raw.pose={pan:30};revisions.push(snap());camera={...camera,spaceId:'new-area',spaceReferences:['new-area']};revisions.push(snap());assert.equal(new Set(revisions).size,revisions.length);assert.equal(fs.existsSync(dir),false);media.stop();
});
test('layout storage outage degrades spatial metadata without crashing background lifecycle',async()=>{
 let handler,captures=0;const {createCameraSpatial}=require('../lib/services/camera-spatial');
 const service=createCameraSpatial({getCameras:()=>[{id:'cam',spaceId:'area',configured:true}],getLayout(){throw Error('synthetic-layout-unavailable');},getSourceRevision:()=>1,detector:{ready:async()=>false,status:{state:'setup_required'}},capture:()=>captures++,setTimer(fn){handler=fn;return {unref(){}};},clearTimer(){}});
 service.start();assert.doesNotThrow(()=>service.snapshot());await service.update();assert.equal(service.snapshot().layoutRevision,null);assert.equal(captures,0);service.stop();
});

test('composition manual HA calibration uses registry snapshot bridge while perception stays paused',async t=>{
 const adapterPath=require.resolve('../lib/adapters/local-object-detector'),compositionPath=require.resolve('../lib/lifecycle/room-media');
 const original=require.cache[adapterPath].exports;let closed=0,haCaptures=0,liveCaptures=0;
 require.cache[adapterPath].exports={createLocalObjectDetector:()=>({ready:async()=>true,status:{state:'ready'},detect:async()=>({width:640,height:480,objects:[],viewSignature:{version:1,columns:24,rows:18,aspect:4/3,cells:Array.from({length:432},(_,i)=>i%8)}}),close:async()=>{closed++;}})};
 delete require.cache[compositionPath];const {createRoomMedia:create}=require(compositionPath);require.cache[adapterPath].exports=original;delete require.cache[compositionPath];
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-media-ha-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const camera={id:'legacy-camera',source:'ha',haEntityId:'camera.synthetic',spaceId:'area',configured:true,enabled:true};const config={perception:{enabled:false}};
 const media=create({dataDir:dir,store:{get:()=>({revision:1,rooms:[{id:'room',spaceId:'area',x:0,z:0,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]}]})},photos:{},config,TokenUsage:{},getCameras:()=>[camera],getRawCameras:()=>[camera],getSourceClient:()=>null,readFrame:()=>null,capture:async()=>{liveCaptures++;throw Error('HA unsupported in live pool');},captureHaFrame:async id=>{assert.equal(id,'legacy-camera');haCaptures++;return Buffer.from([255,216,255,217]);},authorizeAdmin:()=>true,env:{}});
 media.CameraSpatial.start();const frame=await media.CameraSpatial.issueCalibrationFrame('legacy-camera',{assertAuthorized:()=>true});assert.equal(frame.jpeg.length,4);assert.match(frame.frameToken,/^[a-f0-9]{48}$/);assert.equal(haCaptures,1);assert.equal(liveCaptures,0);assert.equal(media.CameraSpatial.snapshot().enabled,false);assert.deepEqual(media.CameraSpatial.snapshot().tracks,[]);
 media.stop();assert.equal(closed,1);await assert.rejects(()=>media.CameraSpatial.issueCalibrationFrame('legacy-camera',{assertAuthorized:()=>true}));assert.equal(haCaptures,1);
});
