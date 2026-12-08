const fs = require('node:fs');
const { createHash, randomUUID, randomBytes } = require('node:crypto');
const { writeJsonAtomic } = require('../atomic-json');
const Floor = require('../camera-floor-map');
const {postureEvidence}=require('../adapters/local-body-posture');
const currentPosture=(item,at)=>item.kind==='person'?{posture:at<item.posture?.expiresAt?item.posture:postureEvidence(null,item.frameAt)}:{};
const {partialPosition,partialSupport}=require('../camera-partial-position');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const problem = (message, status = 400, code) => Object.assign(Error(message), { status, safeSpatial:true, ...(code?{code}:{}) });
const clone = value => JSON.parse(JSON.stringify(value));
const publicCalibration=value=>{if(!value)return null;const {viewReference,...rest}=value;return clone(rest);};
function overlap(a,b) {
  const x=Math.max(a[0],b[0]),y=Math.max(a[1],b[1]),r=Math.min(a[0]+a[2],b[0]+b[2]),t=Math.min(a[1]+a[3],b[1]+b[3]);
  const area=Math.max(0,r-x)*Math.max(0,t-y);return area/(a[2]*a[3]+b[2]*b[3]-area||1);
}
// Openings affect current ray occlusion, not a fixed camera's optical anchor.
// Reuse that anchor only when both source-bound floor geometry and installation
// pose are identical. The old structural reference still validates every frame.
function samePoseAnchorGeometry(stored,current) {
  if(stored===current)return true;
  try {
    const a=JSON.parse(stored),b=JSON.parse(current);
    return Array.isArray(a)&&Array.isArray(b)&&a.length===3&&b.length===3&&
      typeof a[0]==='string'&&a[0]===b[0]&&a[1]?.version===1&&
      JSON.stringify(a[1])===JSON.stringify(b[1])&&Array.isArray(a[2])&&Array.isArray(b[2]);
  }catch{return false;}
}
/** Transient tracks and one durable calibration owner; never writes identity or actions. */
function createCameraSpatial({ getCameras, getLayout, getSourceRevision = () => '', getCameraSignature,
  readFrame = () => null, capture, detector, storagePath, targetIdentity,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, intervalMs = 1000,
  compareViews = (a,b,options) => require('../camera-view-guard').compareViews(a,b,options),
  reportError = (code,details) => console.warn('[CameraSpatial] '+code+' '+details.name+' '+details.errorCode) } = {}) {
  let started=false,loaded=false,timer=null,epoch=0,lastRevision=null,ready=false,cursor=0;
  let calibrations={},poseReferences={},rows=new Map();const invalidViews=new Map(),viewDrift=new Map(),viewRecovery=new Map();const listeners=new Set(),pending=new Map(),frameTokens=new Map();
  const viewers=new Map();
  function watched(id){for(const [key,viewer] of viewers){let allowed=true;try{allowed=!viewer.assertAuthorized||viewer.assertAuthorized()===true;}catch{allowed=false;}if(!allowed){viewers.delete(key);continue;}if(!viewer.cameraId||viewer.cameraId===id)return true;}return false;}
  const interval=Math.max(500,Number(intervalMs)||1000);
  const layout=()=>{try{return getLayout?.()||null;}catch{return null;}};
  const cameras=()=> (getCameras?.()||[]).filter(c=>c.enabled!==false&&c.configured!==false).slice(0,8);
  const signature=c=>String(getCameraSignature?.(c.id,c)||hash([c.id,c.source,c.haEntityId,c.spaceId,c.spaceReferences,c.poseRevision,c.viewRevision]));
  function revision() { return hash([getSourceRevision(),cameras().map(c=>[c.id,signature(c)])]); }
  function cameraFor(c){return {...c,calibrationSourceKey:signature(c)};}
  function allowedRooms(c) {
    const refs=new Set([c.spaceId,...(c.spaceReferences||[])]);return (layout()?.rooms||[]).filter(r=>refs.has(r.spaceId)).map(r=>r.id);
  }
  function load() {
    if(loaded)return;loaded=true;
    try {const value=JSON.parse(fs.readFileSync(storagePath,'utf8'));if(value?.version===1&&value.calibrations&&typeof value.calibrations==='object'){calibrations=value.calibrations;if(value.poseReferences&&typeof value.poseReferences==='object')poseReferences=value.poseReferences;}}catch{}
  }
  function validCalibration(c,{recheck=false}={}) {
    const stored=calibrations[c.id];if(!stored||!recheck&&invalidViews.get(c.id)===signature(c))return null;
    try {if(stored.geometrySignature!==Floor.geometrySignature(layout(),cameraFor(c),stored.roomIds))return null;
      return {...stored,sourceRevision:revision()};}catch{return null;}
  }
  function validPose(c,{recheck=false}={}) {
    if(!c.spatialPose||!recheck&&invalidViews.get(c.id)===signature(c))return null;
    try {const pose=require('../camera-pose-map').validatePose(c.spatialPose,{layout:layout(),camera:cameraFor(c),sourceRevision:revision()});
      const prior=poseReferences[c.id];if(prior&&prior.sourceKey===signature(c)&&!samePoseAnchorGeometry(prior.geometrySignature,pose.geometrySignature))return null;
      return pose;}catch{return null;}
  }
  function reanchorEvidence(c,pose) {
    const prior=poseReferences[c.id];
    if(!pose||typeof c.spatialPoseRevision!=='string'||!c.spatialPoseRevision||!prior||prior.sourceKey!==signature(c)||!samePoseAnchorGeometry(prior.geometrySignature,pose.geometrySignature))return null;
    const view=prior.viewReference,comparison=compareViews(view,view);
    if(comparison.reliable!==true||comparison.changed===true||!Number.isFinite(view?.aspect)||view.aspect<=0||view.aspect>1024)return null;
    return {aspect:view.aspect,poseRevision:c.spatialPoseRevision};
  }
  function persistState(nextCalibrations=calibrations,nextPoses=poseReferences){if(storagePath)writeJsonAtomic(storagePath,{version:1,calibrations:nextCalibrations,poseReferences:nextPoses});}
  function publish(){const value=snapshot();for(const listener of listeners){try{listener(value);}catch{}}}
  function reset(reason='waiting') {targetIdentity?.clear();epoch++;rows.clear();viewRecovery.clear();frameTokens.clear();for(const job of pending.values())job.controller.abort();lastRevision=revision();publish();}
  function publicIdentity(identity,track,rev){const valid=targetIdentity?.forTrack?.(track,rev)||targetIdentity?.isCurrent(identity);return valid?{status:'confirmed',memberId:valid.memberId,displayName:valid.displayName,expiresAt:valid.expiresAt}:null;}
  function snapshot() {
    const at=now(),rev=revision(),enabled=cameras().some(c=>watched(c.id));
    const same=rev===lastRevision;
    const tracks=[],observations=[];
    const result={enabled,localDetection:{mode:'on_demand',state:enabled?'active':'idle',viewers:viewers.size},sourceRevision:rev,layoutRevision:layout()?.revision??null,generatedAt:at,detector:detector?.status||{state:ready?'ready':'setup_required'},cameras:cameras().map(c=>{
      const active=watched(c.id),row=same&&active?rows.get(c.id):null,calibration=validCalibration(c),pose=calibration?null:validPose(c),projection=calibration||pose;const evidence=reanchorEvidence(c,pose);
      if(row)for(const item of row.observations||[]){if(at<item.expiresAt)observations.push({...item,...currentPosture(item,at),identity:publicIdentity(item.identity,item,rev),sourceRevision:rev,imageSize:row.imageSize,roomId:allowedRooms(c).length===1?allowedRooms(c)[0]:null});}
      if(row)for(const track of row.tracks||[]){if(at<track.expiresAt&&track.position&&projection&&row.viewSafe===true){const {_partialSupport,...publicTrack}=track;tracks.push({...publicTrack,...currentPosture(track,at),identity:publicIdentity(track.identity,track,rev),opacity:at-track.frameAt<=3000?1:Math.max(0,(track.expiresAt-at)/2000)});}}
      return {id:c.id,name:c.name,spaceId:c.spaceId,spaceReferences:[...new Set([c.spaceId,...(c.spaceReferences||[])])],haEntityId:c.haEntityId||null,
        roomIds:allowedRooms(c),sourceRevision:rev,spatialPose:c.spatialPose?clone(c.spatialPose):null,...(evidence?{reanchorEvidence:evidence}:{}),projectionMethod:calibration?'calibration':pose?'pose':'unconfigured',fixedViewOnly:true,viewChangeDetection:'source-and-structural-frame',status:!active?'idle':!ready?'setup_required':row?.status||'waiting',
        error:row?.error||null,frameAt:row?.frameAt||null,imageSize:row?.imageSize||null,
        counts:row&&at-row.frameAt<5000?row.counts:{person:0,cat:0,dog:0},calibration:publicCalibration(calibration),
        calibrationState:calibration?'ready':pose?'pose_ready':calibrations[c.id]||c.spatialPose?'invalidated':'required'};
    }),tracks,observations};return result;
  }
  function fenced(c,rev,jobEpoch){const current=cameras().find(x=>x.id===c.id);return started&&watched(c.id)&&epoch===jobEpoch&&revision()===rev&&current&&signature(current)===signature(c);}
  async function processCamera(c) {
    if(pending.has(c.id)||pending.size>=2||!started||!watched(c.id))return false;
    const rev=revision(),jobEpoch=epoch,controller=new AbortController(),job={controller};pending.set(c.id,job);
    try {
      let frame=readFrame(c.id),at=now();
      if(!frame?.jpeg||frame.healthy!==true||!Number.isFinite(frame.at)||frame.at>at||at-frame.at>1500){
        if(!capture)throw problem('摄像头画面尚未就绪',503);
        await capture(c.id,controller.signal);frame=readFrame(c.id);
      }
      at=now();
      if(!fenced(c,rev,jobEpoch))return false;
      if(!frame?.jpeg||frame.healthy!==true||!Number.isFinite(frame.at)||frame.at>at||at-frame.at>3000)throw problem('摄像头画面已过期',503);
      const frameSignature=frame.signature;const previous=rows.get(c.id);if(previous?.frameAt>=frame.at)return false;
      const result=await detector.detect(frame.jpeg);
      if(!fenced(c,rev,jobEpoch)||controller.signal.aborted||now()-frame.at>5000||readFrame(c.id)?.signature!==frameSignature)return false;
      if(!Number.isFinite(result.width)||!Number.isFinite(result.height)||result.width<=0||result.height<=0)throw problem('检测画面尺寸无效');
      const invalidated=invalidViews.get(c.id)===signature(c);let calibration=validCalibration(c,{recheck:true}),pose=calibration?null:validPose(c,{recheck:true});const configuredCalibration=Boolean(calibration||pose);
      let reference=calibration?.viewReference;
      if(pose){const prior=poseReferences[c.id];if(prior?.sourceKey===signature(c)&&samePoseAnchorGeometry(prior.geometrySignature,pose.geometrySignature))reference=prior.viewReference;
        else if(compareViews(result.viewSignature,result.viewSignature).reliable===true){const next={...poseReferences,[c.id]:{sourceKey:signature(c),geometrySignature:pose.geometrySignature,viewReference:result.viewSignature}};persistState(calibrations,next);poseReferences=next;reference=result.viewSignature;}}
      if(calibration||pose){const comparison=compareViews(reference,result.viewSignature,{objects:result.objects});
        if(comparison.reliable&&comparison.changed){viewRecovery.delete(c.id);const hits=(viewDrift.get(c.id)||0)+1;viewDrift.set(c.id,hits);if(hits>=3)invalidViews.set(c.id,signature(c));calibration=null;pose=null;}
        else if(!comparison.reliable){viewDrift.delete(c.id);viewRecovery.delete(c.id);calibration=null;pose=null;}
        else if(invalidated&&comparison.reason!=='distributed_background_match'){viewRecovery.delete(c.id);calibration=null;pose=null;}
        else if(invalidated){
          // Recheck the original source/geometry-bound reference; never replace it
          // with a shifted view or reuse coordinates from the invalid interval.
          const hits=(viewRecovery.get(c.id)||0)+1;viewRecovery.set(c.id,hits);
          if(hits>=3){invalidViews.delete(c.id);viewDrift.delete(c.id);viewRecovery.delete(c.id);}else{calibration=null;pose=null;}
        }else{viewDrift.set(c.id,0);viewRecovery.delete(c.id);}}
      const viewSafe=Boolean(calibration||pose),used=new Set();let tracks=[];const counts={person:0,cat:0,dog:0};
      for(const object of (result.objects||[]).slice(0,32)){
        const box=object.bbox;
        if(!['person','cat','dog'].includes(object.kind)||!Number.isFinite(object.confidence)||object.confidence<.5||object.confidence>1||!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||box[0]<0||box[1]<0||box[2]<=0||box[3]<=0||box[0]+box[2]>1.001||box[1]+box[3]>1.001)continue;
        counts[object.kind]++;
        const match=(previous?.tracks||[]).filter(t=>t.kind===object.kind&&!used.has(t.id)&&now()<t.expiresAt).map(t=>({t,iou:overlap(t.bbox,box),distance:Math.hypot(t.bbox[0]+t.bbox[2]/2-box[0]-box[2]/2,t.bbox[1]+t.bbox[3]/2-box[1]-box[3]/2)})).filter(m=>m.iou>.15||m.distance<Math.max(.08,Math.min(.2,Math.max(box[2],box[3])*.5))).sort((a,b)=>b.iou-a.iou||a.distance-b.distance)[0];
        const id=match?match.t.id:c.id+':'+randomUUID();used.add(id);
        const imageSize={width:result.width,height:result.height},currentLayout=layout(),ground=calibration?Floor.projectDetection(calibration,box,{layout:currentLayout,camera:cameraFor(c),sourceRevision:rev,imageSize}):pose?require('../camera-pose-map').projectDetection(pose,box,{layout:currentLayout,camera:cameraFor(c),imageSize}):null;
        const previousTrack=previous?.viewSafe===true?match?.t:null,support=partialSupport({previous:previousTrack?.frameAt===previous?.frameAt?previousTrack:null,kind:object.kind,bbox:box,confidence:object.confidence,frameAt:frame.at,viewSafe});
        const located=partialPosition({ground,previous:previousTrack,kind:object.kind,bbox:box,confidence:object.confidence,pose,camera:cameraFor(c),layout:currentLayout,imageSize,frameAt:frame.at,now:now(),viewSafe,support});
        tracks.push({id,cameraId:c.id,roomId:located?.roomId||null,kind:object.kind,bbox:[...box],confidence:object.confidence,
          ...(object.kind==='person'?{posture:postureEvidence(object.posture,frame.at)}:{}),position:located?.position||null,positionEvidence:located?.positionEvidence||null,_partialSupport:support,frameAt:frame.at,expiresAt:frame.at+5000,accuracy:'estimated'});
      }
      if(targetIdentity){tracks=await targetIdentity.resolve({jpeg:frame.jpeg,tracks,imageSize:{width:result.width,height:result.height},cameraId:c.id,sourceRevision:rev,frameAt:frame.at,assertCurrent:()=>fenced(c,rev,jobEpoch)&&!controller.signal.aborted&&now()-frame.at<5000});if(!fenced(c,rev,jobEpoch)||controller.signal.aborted||now()-frame.at>=5000)return false;}
      for(const old of viewSafe&&previous?.viewSafe===true?previous.tracks||[]:[]){if(!used.has(old.id)&&now()<old.expiresAt&&tracks.length<32)tracks.push(old);}
      rows.set(c.id,{status:invalidViews.get(c.id)===signature(c)?'view_changed':configuredCalibration&&!viewSafe?'view_verifying':'ready',viewSafe,frameAt:frame.at,imageSize:{width:result.width,height:result.height},viewSignature:result.viewSignature,counts,tracks,observations:tracks.filter(t=>t.frameAt===frame.at).map(({id,cameraId,kind,bbox,confidence,frameAt,expiresAt,identity,posture})=>({id,cameraId,kind,bbox,confidence,frameAt,identity,...(kind==='person'?{posture}:{}),expiresAt:Math.min(expiresAt,frameAt+3000)}))});publish();return true;
    }catch(error){if(fenced(c,rev,jobEpoch)){viewDrift.delete(c.id);viewRecovery.delete(c.id);const prior=rows.get(c.id);rows.set(c.id,{...prior,status:'unavailable',viewSafe:false,error:'暂时无法更新目标位置',observations:[],counts:prior?.counts||{person:0,cat:0,dog:0},tracks:prior?.tracks||[]});publish();}return false;}
    finally{if(pending.get(c.id)===job)pending.delete(c.id);}
  }
  async function tick() {
    if(!started)return;
    const rev=revision();if(lastRevision!==rev){epoch++;rows.clear();viewRecovery.clear();lastRevision=rev;publish();}
    for(const [id] of rows)if(!watched(id))rows.delete(id);
    if(!cameras().some(c=>watched(c.id))){for(const job of pending.values())job.controller.abort();publish();schedule();return;}
    try{ready=await detector?.ready?.()===true;}catch{ready=false;}
    if(!started)return;
    if(!ready){publish();schedule(30000);return;}
    // Start at most two independent camera jobs. Their own single-flight fence
    // prevents queues from growing; slow sources never block the next source.
    const sources=cameras().filter(c=>watched(c.id)),startCursor=cursor;for(let i=0;i<sources.length&&pending.size<2;i++){const index=(startCursor+i)%sources.length;if(!pending.has(sources[index].id)){const promise=processCamera(sources[index]);const job=pending.get(sources[index].id);if(job)job.promise=promise;cursor=(index+1)%sources.length;}}
    publish();schedule();
  }
  function schedule(delay=interval){if(started&&timer===null){timer=setTimer(()=>{timer=null;void tick();},delay);timer?.unref?.();}}
  function start(){if(started)return;load();started=true;lastRevision=revision();schedule(0);}
  function stop(){targetIdentity?.clear();started=false;viewers.clear();frameTokens.clear();if(timer!==null)clearTimer(timer);timer=null;epoch++;for(const job of pending.values())job.controller.abort();rows.clear();publish();}
  function invalidate(){reset();if(timer!==null)clearTimer(timer);timer=null;schedule(0);}
  function authorize(assertAuthorized){if(assertAuthorized?.()!==true)throw problem('权限已失效，请重新登录',403);}
  async function issueCalibrationFrame(cameraId,{assertAuthorized}={}) {
    authorize(assertAuthorized);load();
    const camera=cameras().find(c=>c.id===cameraId),rev=revision(),layoutRevision=layout()?.revision,jobEpoch=epoch;
    if(!camera)throw problem('摄像头已变化，请重新选择',404);
    const check=()=>{authorize(assertAuthorized);if(!started)throw problem('空间感知服务尚未启动',503);if(revision()!==rev||layout()?.revision!==layoutRevision||epoch!==jobEpoch)throw problem('摄像头或户型已变化，请重新读取标定画面',409);};
    check();
    while(pending.has(cameraId)||pending.size>=2){
      const jobs=pending.has(cameraId)?[pending.get(cameraId)]:[...pending.values()];
      await Promise.race(jobs.map(job=>job.promise));check();
    }
    let phase='detector_setup';let release;const complete=new Promise(resolve=>release=resolve),controller=new AbortController(),job={controller,promise:complete};pending.set(cameraId,job);
    try {
      const available=await detector?.ready?.();check();if(available!==true)throw problem('本地检测器尚未就绪',503);
      phase='frame_read';let frame=readFrame(cameraId),at=now();
      if(!frame?.jpeg||frame.healthy!==true||!Number.isFinite(frame.at)||frame.at>at||at-frame.at>1500){if(!capture)throw problem('请等待摄像头新鲜画面',503);phase='frame_capture';await capture(cameraId,controller.signal);check();phase='frame_read';frame=readFrame(cameraId);}
      at=now();if(!frame?.jpeg||frame.healthy!==true||!Number.isFinite(frame.at)||frame.at>at||at-frame.at>3000)throw problem('摄像头画面已过期，请重试',409);
      phase='local_detection';const signature=frame.signature,jpeg=Buffer.from(frame.jpeg),result=await detector.detect(jpeg);check();phase='frame_validation';
      if(controller.signal.aborted||readFrame(cameraId)?.signature!==signature||now()-frame.at>5000)throw problem('摄像头画面已变化，请重新读取',409);
      if(!result.viewSignature||compareViews(result.viewSignature,result.viewSignature).reliable!==true)throw problem('画面纹理不足，暂时无法标定',409);
      if(!Number.isFinite(result.width)||!Number.isFinite(result.height)||result.width<=0||result.height<=0)throw problem('画面尺寸无效',409);
      for(const [token,evidence] of frameTokens)if(evidence.expiresAt<=now())frameTokens.delete(token);
      while(frameTokens.size>=16)frameTokens.delete(frameTokens.keys().next().value);
      phase='token_creation';const token=randomBytes(24).toString('hex'),imageSize={width:result.width,height:result.height};
      frameTokens.set(token,{cameraId,sourceRevision:rev,layoutRevision,imageSize,viewReference:result.viewSignature,expiresAt:now()+300000});
      return {jpeg,frameToken:token,sourceRevision:rev,layoutRevision,imageSize,frameAt:frame.at,viewSignature:result.viewSignature};
    } catch(error) {
      if(error?.safeSpatial===true)throw error;
      const known=String(error?.code||error?.message||'');
      const kind=/^(capture_timeout|capture_cancelled|camera_changed|camera_unavailable|capture_failed|capture_source_unsupported)$/.test(known)?known:'operation_failed';
      const code='calibration_'+phase+'_'+kind;const name=['Error','TypeError','ReferenceError','RangeError','SyntaxError','AggregateError'].includes(error?.name)?error.name:'Error',errorCode=typeof error?.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(error.code)?error.code:'none';try{reportError(code,{name,errorCode});}catch{}
      if(kind==='camera_changed'||kind==='capture_cancelled')throw problem('摄像头画面来源已变化，请重新打开标定',409,code);
      if(kind==='capture_timeout')throw problem('摄像头取帧超时，请确认实时画面正常后重试',503,code);
      const message=phase==='frame_capture'||phase==='frame_read'?'暂时无法取得摄像头新鲜画面，请打开对应实时画面后重试':phase==='local_detection'?'本地目标检测暂时失败，请重试；持续失败时检查本地检测组件':phase==='detector_setup'?'本地检测组件尚未就绪，请检查模型与依赖':'标定画面校验暂时失败，请重新读取画面后重试';
      throw problem(message,503,code);
    } finally {if(pending.get(cameraId)===job)pending.delete(cameraId);release();}
  }
  async function saveCalibration(cameraId,input,{assertAuthorized}={}) {
    authorize(assertAuthorized);load();const rev=revision(),c=cameras().find(x=>x.id===cameraId);
    if(!c)throw problem('摄像头已变化，请重新选择',404);
    if(input?.sourceRevision!==rev)throw problem('摄像头来源已变化，请重新读取画面',409);
    const layoutRevision=layout()?.revision;if(!Number.isSafeInteger(input.layoutRevision)||input.layoutRevision!==layoutRevision)throw problem('户型已变化，请重新打开标定',409);
    const evidenceToken=typeof input.frameToken==='string'?frameTokens.get(input.frameToken):null;
    if(!evidenceToken||evidenceToken.expiresAt<=now()||evidenceToken.cameraId!==cameraId||evidenceToken.sourceRevision!==rev||evidenceToken.layoutRevision!==layoutRevision)throw problem('标定画面已变化或过期，请重新读取',409);
    if(input.imageSize?.width!==evidenceToken.imageSize.width||input.imageSize?.height!==evidenceToken.imageSize.height)throw problem('标定画面尺寸已变化，请重新读取',409);
    if(!Array.isArray(input.roomIds)||input.roomIds.some(id=>!allowedRooms(c).includes(id)))throw problem('标定空间不属于该摄像头');
    let calibration;try{calibration=Floor.validateCalibration(input,{layout:layout(),camera:cameraFor(c),sourceRevision:rev});}catch(error){throw problem(error.message||'标定点无效');}
    authorize(assertAuthorized);if(revision()!==rev||layout()?.revision!==layoutRevision)throw problem('摄像头或户型已变化，请重试',409);
    const evidence=await issueCalibrationFrame(cameraId,{assertAuthorized});frameTokens.delete(evidence.frameToken);
    authorize(assertAuthorized);if(revision()!==rev||layout()?.revision!==layoutRevision||evidenceToken.expiresAt<=now())throw problem('摄像头、户型或标定画面已变化，请重试',409);
    const frameMatch=compareViews(evidenceToken.viewReference,evidence.viewSignature);if(frameMatch.reliable!==true||frameMatch.changed===true)throw problem('摄像头视角已变化，请重新读取标定画面',409);
    calibration.viewReference=evidenceToken.viewReference;invalidViews.delete(cameraId);viewDrift.delete(cameraId);viewRecovery.delete(cameraId);
    const next={...calibrations,[cameraId]:calibration};persistState(next);calibrations=next;frameTokens.delete(input.frameToken);rows.delete(cameraId);publish();return snapshot();
  }
  function removeCalibration(cameraId,input,{assertAuthorized}={}) {authorize(assertAuthorized);load();const rev=revision();if(input?.sourceRevision!==rev)throw problem('摄像头来源已变化，请重新读取后重试',409);if(!cameras().some(c=>c.id===cameraId))throw problem('摄像头已变化',404);const next={...calibrations};delete next[cameraId];authorize(assertAuthorized);if(revision()!==rev)throw problem('摄像头来源已变化，请重试',409);persistState(next);calibrations=next;invalidViews.delete(cameraId);rows.delete(cameraId);publish();return snapshot();}
  function acquireViewer(cameraId=null,{assertAuthorized}={}){
    if(assertAuthorized&&assertAuthorized()!==true)throw problem('权限已失效',403);
    if(cameraId!==null&&!cameras().some(c=>c.id===cameraId))throw problem('摄像头不存在',404);
    const key=randomUUID();viewers.set(key,{cameraId,assertAuthorized});if(timer!==null)clearTimer(timer);timer=null;schedule(0);
    let released=false;return()=>{if(released)return;released=true;viewers.delete(key);for(const [id] of rows)if(!watched(id))rows.delete(id);for(const [id,job]of pending)if(!watched(id))job.controller.abort();publish();};
  }
  return {start,stop,invalidate,snapshot,acquireViewer,subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},issueCalibrationFrame,saveCalibration,removeCalibration,
    async update(){load();if(!started)return false;await tick();await Promise.all([...pending.values()].map(job=>job.promise));return true;}};
}
module.exports={createCameraSpatial};
