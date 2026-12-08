const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
function cleanSpatialPose(input) {
  if(input===null||input===undefined)return null;
  const keys=new Set(['version','roomId','x','y','z','yaw','pitch','hfov','imageModel']);
  if(typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!keys.has(key))||input.version!==1||typeof input.roomId!=='string'||!input.roomId||input.roomId.length>160||/[\r\n\0]/.test(input.roomId))throw Error('invalid_camera_pose');
  if(!['x','y','z','yaw','pitch','hfov'].every(key=>Number.isFinite(input[key]))||Math.abs(input.x)>500||Math.abs(input.z)>500||input.y<.5||input.y>6||input.pitch<5||input.pitch>85||input.hfov<20||input.hfov>140||Math.abs(input.yaw)>360)throw Error('invalid_camera_pose');
  if(input.imageModel!==undefined&&input.imageModel!=='rectilinear')throw Error('unsupported_camera_pose_image_model');
  return {version:1,roomId:input.roomId,x:input.x,y:input.y,z:input.z,yaw:((input.yaw%360)+360)%360,pitch:input.pitch,hfov:input.hfov,imageModel:'rectilinear'};
}
function captureJpeg(url, signal) {
  return new Promise((resolve, reject) => {
    const args=['-hide_banner','-loglevel','error','-rtsp_transport','tcp','-i',url,'-frames:v','1','-vf','scale=640:-2','-f','image2pipe','-vcodec','mjpeg','pipe:1'];
    const child=spawn('ffmpeg',args,{stdio:['ignore','pipe','ignore']});let size=0,done=false;const chunks=[];
    const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);if(error){child.kill('SIGKILL');reject(error)}else resolve(Buffer.concat(chunks))};
    const abort=()=>finish(Error('capture_cancelled'));const timer=setTimeout(()=>finish(Error('capture_timeout')),12000);
    child.stdout.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024)finish(Error('frame_too_large'));else chunks.push(chunk)});
    child.on('error',()=>finish(Error('capture_failed')));child.on('close',code=>finish(code===0&&size>0?null:Error('capture_failed')));
    if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  });
}
class CameraMatrix {
  constructor({ cameras=[], save=()=>{}, capture=captureJpeg, concurrency=2, onPrimaryChange=()=>{}, captureHa }) {
    this.captureHa=captureHa;
    this.cameras=cameras.map((c,i)=>({...c,primary:c.primary===true||(!cameras.some(x=>x.primary)&&i===0)}));this.save=save;this.onPrimaryChange=onPrimaryChange;this.capture=capture;this.concurrency=Math.max(1,Math.min(2,concurrency));this.active=0;this.queue=[];this.pending=new Map();this.health=new Map();this.controllers=new Map();
  }
  primaryUrl() {
    return this.primary()?.url || '';
  }
  primary(){const c=this.cameras.find(c=>c.primary);return c?.enabled?c:null}
  list(){return this.cameras.map(({url,...camera})=>({...camera,source:camera.source||'rtsp',configured:Boolean(url||camera.haEntityId),...(this.health.get(camera.id)||{status:camera.enabled?'not_checked':'paused'})}))}
  upsert(input){
    if(input.id && !/^[a-zA-Z0-9_-]{1,80}$/.test(input.id))throw Error('invalid_id');
    const id=input.id||randomUUID(),old=this.cameras.find(c=>c.id===id);
    if(!old&&this.cameras.length>=8)throw Error('camera_limit');
    const url=input.url===undefined||input.url===''?old?.url:input.url;
    const source=input.source||old?.source||'rtsp',haEntityId=input.haEntityId===undefined?old?.haEntityId:input.haEntityId;
    if(!['rtsp','ha'].includes(source))throw Error('invalid_source');
    if(source==='rtsp'){const parsed=new URL(url);if(!['rtsp:','rtsps:'].includes(parsed.protocol)||/[\r\n\0]/.test(url))throw Error('invalid_url')}
    if((source==='ha'||haEntityId)&&!/^camera\.[a-zA-Z0-9_]+$/.test(haEntityId||''))throw Error('invalid_ha_entity');
    if(haEntityId&&this.cameras.some(c=>c.id!==id&&c.haEntityId===haEntityId))throw Error('ha_camera_already_linked');
    if(typeof input.name!=='string'||!input.name.trim()||typeof input.spaceId!=='string'||!input.spaceId.trim())throw Error('name_and_space_required');
    const spaceId=input.spaceId.trim().slice(0,120),rawCoverage=input.coverageSpaceIds===undefined?(old?.coverageSpaceIds||[]):input.coverageSpaceIds;
    if(!Array.isArray(rawCoverage)||rawCoverage.length>12||rawCoverage.some(value=>typeof value!=='string'||!value.trim()||value.trim().length>120||/[\r\n\0]/.test(value)))throw Error('invalid_camera_coverage');
    const coverageSpaceIds=[...new Set(rawCoverage.map(value=>value.trim()))].filter(value=>value!==spaceId&&value!=='unbound');
    const spatialPose=cleanSpatialPose(input.spatialPose===undefined?old?.spatialPose:input.spatialPose);
    const spatialPoseRevision=spatialPose?(input.spatialPose===undefined?old?.spatialPoseRevision||randomUUID():randomUUID()):null;
    const camera={id,...(spatialPose?{spatialPose,spatialPoseRevision}:{}),name:input.name.trim().slice(0,80),spaceId,coverageSpaceIds,...(source==='rtsp'?{url}:{}),source,...(haEntityId?{haEntityId}:{}),enabled:input.enabled!==false,primary:input.primary===true||old?.primary===true||this.cameras.length===0};
    const before=this.primary();const next=this.cameras.filter(c=>c.id!==id).map(c=>camera.primary?{...c,primary:false}:c).concat(camera);this.save(next);this.cameras=next;this.controllers.get(id)?.abort();this.health.delete(id);const after=this.primary();if(before?.id!==after?.id||before?.url!==after?.url||before?.source!==after?.source||before?.haEntityId!==after?.haEntityId)this.onPrimaryChange();return id;
  }
  // A logical layout split may refresh an unchanged optical anchor. Keep all
  // source/pause/coverage/policy fields, and fence concurrent pose edits atomically.
  reanchorSpatialPose(input,{requestId}={}){
    const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})};
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['id','spatialPose','expectedSpatialPoseRevision'].includes(key))||!/^[-a-zA-Z0-9_]{1,80}$/.test(input.id||'')||typeof input.expectedSpatialPoseRevision!=='string'||!input.expectedSpatialPoseRevision||input.expectedSpatialPoseRevision.length>160||/[\r\n\0]/.test(input.expectedSpatialPoseRevision))fail('invalid_camera_reanchor');
    const old=this.cameras.find(c=>c.id===input.id);
    if(!old||!old.spatialPoseRevision||old.spatialPoseRevision!==input.expectedSpatialPoseRevision)fail('camera_pose_revision_conflict',409);
    const pose=cleanSpatialPose(input.spatialPose),previous=cleanSpatialPose(old.spatialPose);
    if(!pose||!previous||JSON.stringify(pose)!==JSON.stringify(previous))fail('camera_reanchor_pose_changed');
    if(requestId!==undefined&&(typeof requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)||requestId.toLowerCase()===old.spatialPoseRevision.toLowerCase()))fail('invalid_camera_reanchor');
    const camera={...old,spatialPoseRevision:requestId||randomUUID()},next=this.cameras.map(c=>c===old?camera:c);
    this.save(next);this.cameras=next;this.controllers.get(old.id)?.abort();
    return {id:camera.id,spatialPoseRevision:camera.spatialPoseRevision};
  }
  pause(id){const old=this.cameras.find(c=>c.id===id);if(!old)throw Error('not_found');this.upsert({...old,enabled:false,spatialPose:undefined});this.health.set(id,{status:'paused'})}
  frame(id){
    const camera=this.cameras.find(c=>c.id===id);if(!camera||!camera.enabled)return Promise.reject(Error('camera_unavailable'));
    if(this.pending.has(id))return this.pending.get(id);
    if(this.queue.length>=8)return Promise.reject(Error('queue_full'));
    const promise=new Promise((resolve,reject)=>this.queue.push({camera,resolve,reject}));this.pending.set(id,promise);this.drain();return promise;
  }
  drain(){while(this.active<this.concurrency&&this.queue.length){const job=this.queue.shift();const current=this.cameras.find(c=>c.id===job.camera.id);if(current!==job.camera||!current.enabled){this.pending.delete(job.camera.id);job.reject(Error('camera_changed'));continue}this.active++;const controller=new AbortController();this.controllers.set(current.id,controller);this.health.set(current.id,{status:'capturing'});
    Promise.resolve().then(()=>current.source==='ha'?this.captureHa(current.haEntityId,controller.signal):this.capture(current.url,controller.signal,current)).then(frame=>{if(controller.signal.aborted)throw Error('camera_changed');this.health.set(current.id,{status:'online',lastSuccessAt:Date.now()});job.resolve(frame)},()=>{throw Error('capture_failed')}).catch(()=>{if(this.cameras.find(c=>c.id===current.id)===current)this.health.set(current.id,{status:current.enabled?'offline':'paused',lastFailureAt:Date.now()});job.reject(Error('capture_failed'))}).finally(()=>{this.active--;this.pending.delete(current.id);this.controllers.delete(current.id);this.drain()});
  }}
}
module.exports={CameraMatrix,captureJpeg};
