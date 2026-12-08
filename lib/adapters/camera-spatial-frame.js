const {createHash}=require('node:crypto');
const failed=code=>Object.assign(Error(code),{code});
/** Short-lived frame bridge; imports/construction perform no capture or IO. */
function createCameraSpatialFrameBridge({getCameras,getSourceRevision=()=>'',readLiveFrame=()=>null,
  captureLive,captureHa,now=Date.now,maxAgeMs=3000,setTimer=setTimeout,clearTimer=clearTimeout}={}) {
  const cache=new Map(),pending=new Map(),expiryTimers=new Map();let stopped=false,generation=0,currentRevision;
  const healthyAge=Math.min(3000,Math.max(100,Number(maxAgeMs)||3000));
  const camera=id=>(getCameras?.()||[]).find(c=>c.id===id&&c.enabled!==false);
  const fingerprint=(c,revision)=>createHash('sha256').update(JSON.stringify([revision,c.id,c.source||'rtsp',c.url,c.haEntityId,c.spaceId,c.spaceReferences,c.coverageSpaceIds,c.spatialPose,c.spatialPoseRevision,c.pose,c.crop,c.viewRevision])).digest('hex');
  function removeCache(id){cache.delete(id);const timer=expiryTimers.get(id);if(timer)clearTimer(timer);expiryTimers.delete(id);}
  function invalidate(){generation++;for(const id of cache.keys())removeCache(id);for(const job of pending.values()){job.invalidated=true;job.controller.abort(failed('camera_changed'));}currentRevision=undefined;}
  function sync(){
    if(stopped)return false;
    const revision=getSourceRevision();if(revision!==currentRevision){invalidate();currentRevision=revision;}
    const at=now();for(const [id,frame]of cache){const c=camera(id);if(!c||frame.signature!==fingerprint(c,revision)||frame.at>at||at-frame.at>=5000)removeCache(id);}
    for(const [id,job]of pending){const c=camera(id);if(!c||job.signature!==fingerprint(c,revision)){job.invalidated=true;job.controller.abort(failed('camera_changed'));}}
    return true;
  }
  const fresh=frame=>Boolean(frame?.jpeg&&Number.isFinite(frame.at)&&frame.at<=now()&&now()-frame.at<healthyAge);
  function readFrame(id){
    if(!sync())return null;const c=camera(id);if(!c)return null;const signature=fingerprint(c,currentRevision);
    let live;try{live=readLiveFrame(id);}catch{}
    if(live?.healthy===true&&fresh(live))return {...live,sourceRevision:currentRevision,signature,healthy:true};
    const frame=cache.get(id);return frame?{...frame,healthy:fresh(frame)}:null;
  }
  function join(job,signal){
    if(signal?.aborted)return Promise.reject(failed('capture_cancelled'));
    const user={};job.users.add(user);
    return new Promise((resolve,reject)=>{
      let done=false;const abort=()=>finish(failed('capture_cancelled')),changed=()=>finish(failed('camera_changed'));
      function finish(error,value){if(done)return;done=true;signal?.removeEventListener('abort',abort);job.controller.signal.removeEventListener('abort',changed);job.users.delete(user);
        // CameraMatrix.frame HA work has its own queue/source fencing and cannot
        // be cancelled here. Detached subscribers never write a cache entry.
        if(!job.users.size&&!job.done&&job.source!=='ha')job.controller.abort(failed('capture_cancelled'));
        error?reject(error):resolve(Buffer.from(value));}
      signal?.addEventListener('abort',abort,{once:true});job.controller.signal.addEventListener('abort',changed,{once:true});
      job.promise.then(value=>finish(null,value),error=>finish(error));if(signal?.aborted)abort();else if(job.controller.signal.aborted)changed();
    });
  }
  function capture(id,signal){
    if(signal?.aborted)return Promise.reject(failed('capture_cancelled'));
    if(!sync())return Promise.reject(failed('camera_unavailable'));
    const c=camera(id);if(!c)return Promise.reject(failed('camera_unavailable'));
    const latest=readFrame(id);if(latest?.healthy)return Promise.resolve(Buffer.from(latest.jpeg));
    const signature=fingerprint(c,currentRevision),old=pending.get(id);
    if(old&&!old.done&&!old.invalidated&&old.signature===signature&&!old.controller.signal.aborted)return join(old,signal);
    // Registry.frame shares an uncancellable HA promise by ID. Drain it before
    // requesting the new source so its old JPEG cannot acquire a new revision.
    if(old&&!old.done&&old.source==='ha')return Promise.reject(failed('camera_changed'));
    const epoch=generation,revision=currentRevision,controller=new AbortController(),job={signature,source:c.source||'rtsp',controller,users:new Set(),done:false,invalidated:false,promise:null};
    pending.set(id,job);
    job.promise=Promise.resolve().then(async()=>{
      const fn=c.source==='ha'?captureHa:captureLive;if(typeof fn!=='function')throw failed('camera_unavailable');
      const result=await fn(id,controller.signal);sync();
      const current=camera(id);if(stopped||controller.signal.aborted||job.invalidated||generation!==epoch||currentRevision!==revision||!current||fingerprint(current,revision)!==signature)throw failed('camera_changed');
      const jpeg=Buffer.isBuffer(result)?result:result?.jpeg;
      if(!Buffer.isBuffer(jpeg)||jpeg.length<4||jpeg.length>3*1024*1024||jpeg[0]!==255||jpeg[1]!==216)throw failed('capture_failed');
      const copy=Buffer.from(jpeg);if(job.users.size){removeCache(id);const entry={jpeg:copy,at:now(),sourceRevision:revision,signature,healthy:true};cache.set(id,entry);const timer=setTimer(()=>{if(cache.get(id)===entry)cache.delete(id);expiryTimers.delete(id);},5000);timer?.unref?.();expiryTimers.set(id,timer);}return copy;
    }).finally(()=>{job.done=true;if(pending.get(id)===job)pending.delete(id);});
    return join(job,signal);
  }
  function stop(){if(stopped)return;invalidate();stopped=true;}
  return {readFrame,capture,invalidate,stop};
}
module.exports={createCameraSpatialFrameBridge};
