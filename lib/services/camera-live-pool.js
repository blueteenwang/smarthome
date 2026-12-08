const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {createCameraRuntime}=require('./camera-runtime');
const {inspectFrame}=require('../frame-quality');

// Existing per-source media hubs are created only when an explicit viewer joins.
// Names and endpoints are public metadata; connection strings never leave here.
function createCameraLivePool({CameraRegistry,MediaHub,config,dataDir,spawn,exec,execFile,proxyHaCameraStream,haCameraStreamStatus,readHaCameraFrame,idleMs=10000,canStream=()=>true,authorizationIntervalMs=1000,checkFrameQuality=inspectFrame,now=Date.now,captureTimeoutMs=10000,capturePollMs=100}){
  const entries=new Map(),leases=new Map(),captures=new Map(),sourceGenerations=new Map();let stopped=false;
  const fingerprint=c=>createHash('sha256').update(JSON.stringify([c.id,c.source||'rtsp',c.url||'',c.haEntityId||'',c.primary===true,c.enabled!==false,c.source==='ha'?[config.homeAssistant?.url,config.homeAssistant?.token]:null])).digest('hex');
  function source(id){
    if(stopped||typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw Error('camera_unavailable');
    const camera=CameraRegistry.cameras.find(camera=>camera.id===id&&camera.enabled!==false);
    if(!camera)throw Error('camera_unavailable');
    if(camera.source==='ha'){if(!/^camera\.[a-zA-Z0-9_]+$/.test(camera.haEntityId||''))throw Error('camera_unavailable');}
    else {const parsed=new URL(camera.url);if(!['rtsp:','rtsps:'].includes(parsed.protocol)||/[\r\n\0]/.test(camera.url))throw Error('camera_unavailable');}
    return camera;
  }
  function abortCapture(id,reason='camera_changed'){
    const job=captures.get(id);if(job&&!job.done)job.controller.abort(Error(reason));
  }
  function scheduleIdle(id,entry){
    if(!entry||entry.retired||entries.get(id)!==entry)return;
    clearTimeout(entry.idle);entry.idle=null;const hub=entry.runtime.MediaHub;
    if(entry.captureUsers||hub.videoClients.size)return;
    entry.idle=setTimeout(()=>{if(!entry.captureUsers&&!hub.videoClients.size)retire(id,entry)},idleMs);entry.idle.unref?.();
  }
  function retire(id,entry){
    if(entries.get(id)!==entry)return;entries.delete(id);entry.retired=true;abortCapture(id);clearTimeout(entry.idle);
    const hub=entry.runtime.MediaHub;hub.backgroundVideo=false;
    for(const client of hub.videoClients){try{client.end()}catch{}}hub.videoClients.clear();hub.audioSubscribers.clear();
    clearTimeout(hub.restartTimer);hub.restartTimer=null;clearTimeout(hub.idleTimer);hub.idleTimer=null;
    clearInterval(hub.watchdogTimer);hub.watchdogTimer=null;
    entry.runtime.stopSnapshotDaemon('camera preview released');hub.stopProcess('camera preview released');hub.resetPreviewCache();
  }
  function sync(){
    if(stopped)return;
    // Expose random identities, never a digest of credentials. Retain only the
    // currently configured cameras, independently of runtime restarts or viewers.
    const configured=new Set();
    for(const camera of CameraRegistry.cameras){
      configured.add(camera.id);const identity=fingerprint(camera),previous=sourceGenerations.get(camera.id);
      if(!previous||previous.fingerprint!==identity)sourceGenerations.set(camera.id,{fingerprint:identity,value:randomUUID()});
    }
    for(const id of sourceGenerations.keys())if(!configured.has(id))sourceGenerations.delete(id);
    for(const [id,job]of captures){const camera=CameraRegistry.cameras.find(camera=>camera.id===id&&camera.enabled!==false);
      if(!camera||fingerprint(camera)!==job.fingerprint)abortCapture(id);}
    for(const [id,lease] of leases){const camera=CameraRegistry.cameras.find(camera=>camera.id===id&&camera.enabled!==false);
      if(!camera||fingerprint(camera)!==lease.fingerprint){leases.delete(id);for(const client of lease.clients){try{client.end()}catch{}}}}
    for(const [id,entry] of entries){const camera=CameraRegistry.cameras.find(camera=>camera.id===id&&camera.enabled!==false);
      if(!camera||fingerprint(camera)!==entry.fingerprint)retire(id,entry);}
  }
  function getHub(camera,create=false){
    sync();if(camera.primary)return MediaHub;
    let entry=entries.get(camera.id);
    if(!entry&&create){
      const dir=path.join(dataDir,'camera-previews',camera.id);fs.mkdirSync(dir,{recursive:true,mode:0o700});
      entry={fingerprint:fingerprint(camera),retired:false,runtime:null,idle:null,captureUsers:0};
      entry.runtime=createCameraRuntime({AUDIO_PATH:path.join(dir,'unused-audio.wav'),SNAPSHOT_PATH:path.join(dir,'snapshot.jpg'),
        CameraRegistry:{primary:()=>entry.retired?null:camera},config:{...config,camera:{...config.camera},audio:{enabled:false}},
        primaryCameraUrl:()=>!entry.retired&&CameraRegistry.cameras.some(current=>current.enabled!==false&&fingerprint(current)===entry.fingerprint)?camera.url:'',
        spawn,exec,execFile,getVoicePipeline:()=>null,snapshotFallback:false});entries.set(camera.id,entry);
    }
    return entry?.runtime.MediaHub||null;
  }
  function status(id){
    sync();const camera=source(id);
    const sourceGeneration=sourceGenerations.get(camera.id).value;
    if(camera.source==='ha')return {configured:true,cameraName:camera.name,source:'ha',...(haCameraStreamStatus(camera.haEntityId)||{}),sourceGeneration};
    return {configured:true,cameraName:camera.name,source:'rtsp',...(getHub(camera)?.status()||{running:false,healthy:false,completeFrames:0,frameAgeMs:null}),sourceGeneration};
  }
  function fresh(frame){const age=now()-frame?.at;return Boolean(frame?.jpeg&&Number.isFinite(frame.at)&&Number.isFinite(age)&&age>=0&&age<3000);}
  function readFrame(id){
    let camera;try{camera=source(id);sync()}catch{return null}
    if(camera.source==='ha'){const frame=readHaCameraFrame(camera.haEntityId);return frame?{...frame,healthy:frame.healthy===true&&fresh(frame)}:null;}
    const hub=getHub(camera),frame=hub?.snapshot(),health=hub?.status();
    return frame?{...frame,healthy:health.healthy===true&&fresh(frame)&&now()-(health.lastCorruptFrameAt||0)>5000}:null;
  }
  function abortable(promise,signal){
    return new Promise((resolve,reject)=>{
      const abort=()=>finish(signal.reason instanceof Error?signal.reason:Error('capture_cancelled'));
      let done=false;const finish=(error,value)=>{if(done)return;done=true;signal.removeEventListener('abort',abort);error?reject(error):resolve(value)};
      signal.addEventListener('abort',abort,{once:true});Promise.resolve(promise).then(value=>finish(null,value),error=>finish(error));if(signal.aborted)abort();
    });
  }
  function joinCapture(job,signal){
    const subscriber={};job.users.add(subscriber);
    return new Promise((resolve,reject)=>{
      let done=false;const abort=()=>finish(Error('capture_cancelled'));
      const finish=(error,value)=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);job.users.delete(subscriber);
        if(!job.users.size&&!job.done)job.controller.abort(Error('capture_cancelled'));error?reject(error):resolve(Buffer.from(value));};
      signal?.addEventListener('abort',abort,{once:true});job.promise.then(value=>finish(null,value),error=>finish(error));if(signal?.aborted)abort();
    });
  }
  function capture(id,signal){
    if(signal?.aborted)return Promise.reject(Error('capture_cancelled'));
    let camera;try{camera=source(id);sync();if(camera.source==='ha')throw Error('capture_source_unsupported')}catch{return Promise.reject(Error('camera_unavailable'))}
    const identity=fingerprint(camera),old=captures.get(id);if(old&&old.fingerprint===identity&&!old.done)return joinCapture(old,signal);
    const controller=new AbortController(),job={fingerprint:identity,controller,users:new Set(),done:false,promise:null};captures.set(id,job);
    job.promise=Promise.resolve().then(async()=>{
      let entry,hub,timer,pauseTimer;
      const valid=()=>{if(controller.signal.aborted)throw controller.signal.reason;let current;try{current=source(id)}catch{throw Error('camera_changed')}
        if(fingerprint(current)!==identity)throw Error('camera_changed');};
      const budget=Number.isFinite(captureTimeoutMs)?Math.max(1,Math.min(10000,captureTimeoutMs)):10000,started=now();
      try{
        valid();hub=getHub(camera,true);if(!hub)throw Error('capture_failed');entry=entries.get(id);
        if(entry){entry.captureUsers++;clearTimeout(entry.idle);entry.idle=null;}clearTimeout(hub.idleTimer);hub.idleTimer=null;
        timer=setTimeout(()=>controller.abort(Error('capture_timeout')),budget);
        let frame=readFrame(id);if(!frame?.healthy)hub.ensureStarted();
        while(now()-started<budget){
          valid();frame=readFrame(id);
          if(frame?.healthy&&fresh(frame)){
            const jpeg=Buffer.from(frame.jpeg),quality=await abortable(checkFrameQuality(jpeg,{timeoutMs:Math.max(1,Math.min(4000,budget-(now()-started)))}),controller.signal);
            valid();if(!quality?.usable||!fresh(frame)||!readFrame(id)?.healthy)throw Error('capture_failed');return jpeg;
          }
          const pause=new Promise(resolve=>{pauseTimer=setTimeout(resolve,Math.max(1,Math.min(capturePollMs,budget-(now()-started))))});
          await abortable(pause,controller.signal);clearTimeout(pauseTimer);pauseTimer=null;
        }
        throw Error('capture_timeout');
      }finally{
        clearTimeout(timer);clearTimeout(pauseTimer);job.done=true;if(captures.get(id)===job)captures.delete(id);
        if(entry){entry.captureUsers=Math.max(0,entry.captureUsers-1);scheduleIdle(id,entry);}
        if(hub&&!entry)hub.removeVideoClient?.(null);
      }
    });
    return joinCapture(job,signal);
  }
  function live(req,res,id){
    const camera=source(id);sync();
    const permitted=()=>{try{return canStream(req)===true}catch{return false}};
    if(!permitted())throw Error('camera_unavailable');
    if([...leases.values()].reduce((sum,lease)=>sum+lease.clients.size,0)>=16)throw Error('camera_capacity');
    const authorization=setInterval(()=>{if(!permitted()){clearInterval(authorization);try{res.end()}catch{}}},authorizationIntervalMs);authorization.unref?.();
    let lease=leases.get(id);if(!lease){lease={fingerprint:fingerprint(camera),clients:new Set()};leases.set(id,lease);}lease.clients.add(res);
    const release=()=>{clearInterval(authorization);lease.clients.delete(res);if(!lease.clients.size&&leases.get(id)===lease)leases.delete(id);};
    req.on('aborted',release);res.on('close',release);res.on('error',release);
    if(camera.source==='ha')return proxyHaCameraStream(req,res,camera.haEntityId);
    const hub=getHub(camera,true),entry=entries.get(id);if(entry){clearTimeout(entry.idle);entry.idle=null;}
    res.writeHead(200,{'Content-Type':'multipart/x-mixed-replace; boundary='+hub.boundary,'Cache-Control':'no-cache, no-store','X-Accel-Buffering':'no',Connection:'close'});
    res.flushHeaders?.();req.socket?.setNoDelay?.(true);hub.addVideoClient(res);
    let closed=false;const cleanup=()=>{if(closed)return;closed=true;hub.removeVideoClient(res);
      if(entry&&entries.get(id)===entry)scheduleIdle(id,entry);};
    req.on('aborted',cleanup);res.on('close',cleanup);res.on('error',cleanup);
  }
  function frame(id){const camera=source(id),current=readFrame(camera.id);return current?.healthy?current:null;}
  function stop(){if(stopped)return;stopped=true;sourceGenerations.clear();for(const id of captures.keys())abortCapture(id,'capture_cancelled');for(const lease of leases.values())for(const client of lease.clients){try{client.end()}catch{}}leases.clear();for(const [id,entry] of entries)retire(id,entry);}
  function primaryStatus(){sync();const camera=CameraRegistry.cameras.find(camera=>camera.primary===true&&camera.enabled!==false);return camera?status(camera.id):null;}
  return {live,status,primaryStatus,frame,readFrame,capture,sync,stop};
}
module.exports={createCameraLivePool};
