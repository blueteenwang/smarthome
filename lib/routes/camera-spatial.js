/** Protected, bounded spatial metadata transport. It never forwards images or secrets. */
function createCameraSpatialRoutes({service,authorizeAdmin,canAccess=()=>true}={}) {
  return [{name:'camera.spatial',matches:(_req,path)=>path==='/api/home3d/camera-spatial'||path==='/api/home3d/camera-spatial/events'||/^\/api\/home3d\/cameras\/[a-zA-Z0-9_-]{1,80}\/(calibration|calibration-frame)$/.test(path),async handle(req,res,parsedUrl){
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(value));};
    const principal=req.account?Object.freeze({id:req.account.id,role:req.account.role,memberId:req.account.memberId}):null;
    const authorized=()=>authorizeAdmin?.(req,principal)===true&&canAccess(req)===true;
    try {
      if(!authorized())return send(403,{error:'仅管理员可查看或标定空间目标位置'});
      if(!service)return send(503,{error:'空间感知暂时不可用'});
      const path=parsedUrl.pathname;
      if(path==='/api/home3d/camera-spatial'){
        if(req.method!=='GET')return send(405,{error:'请求方式不支持'});
        return send(200,service.snapshot());
      }
      if(path.endsWith('/events')){
        if(req.method!=='GET')return send(405,{error:'请求方式不支持'});
        const values=parsedUrl.searchParams?parsedUrl.searchParams.getAll('cameraId'):Object.hasOwn(parsedUrl.query||{},'cameraId')?[parsedUrl.query.cameraId]:[];
        if(values.length>1||values.length===1&&(typeof values[0]!=='string'||! /^[a-zA-Z0-9_-]{1,80}$/.test(values[0])))return send(400,{error:'摄像头范围无效，请重新选择'});
        const cameraId=values.length?values[0]:null;
        const releaseViewer=service.acquireViewer?.(cameraId,{assertAuthorized:authorized});
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'private, no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});
        let closed=false,unsubscribe,heartbeat,queued=null,timer=null;
        const close=()=>{if(closed)return;closed=true;clearInterval(heartbeat);clearTimeout(timer);unsubscribe?.();releaseViewer?.();req.off?.('aborted',close);res.off?.('close',close);res.off?.('error',close);if(!res.writableEnded&&!res.destroyed)res.end();};
        const write=value=>{if(closed)return;if(!authorized()){close();return;}const bytes='data: '+JSON.stringify({type:'snapshot',snapshot:value})+'\n\n';if(Buffer.byteLength(bytes)>256*1024||!res.write(bytes))close();};
        const revision=service.snapshot().sourceRevision;
        const update=value=>{if(value.sourceRevision!==revision){write({...value,tracks:[],observations:[]});close();return;}queued=value;if(timer===null){timer=setTimeout(()=>{timer=null;const value=queued;queued=null;write(value);},200);timer.unref?.();}};
        req.on?.('aborted',close);res.on?.('close',close);res.on?.('error',close);
        unsubscribe=service.subscribe(update);write(service.snapshot());
        if(!closed){heartbeat=setInterval(()=>{if(!authorized())return close();write(service.snapshot());},15000);heartbeat.unref?.();}else unsubscribe?.();
        return;
      }
      const frameId=path.match(/^\/api\/home3d\/cameras\/([^/]+)\/calibration-frame$/)?.[1];
      if(frameId){if(req.method!=='GET')return send(405,{error:'请求方式不支持'});const frame=await service.issueCalibrationFrame(frameId,{assertAuthorized:authorized});if(!authorized())return send(403,{error:'权限已失效，未读取画面'});res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Camera-Calibration-Token':frame.frameToken,'X-Camera-Source-Revision':frame.sourceRevision,'X-Camera-Layout-Revision':String(frame.layoutRevision),'X-Camera-Frame-Width':String(frame.imageSize.width),'X-Camera-Frame-Height':String(frame.imageSize.height)});res.end(frame.jpeg);return;}
      const id=path.match(/^\/api\/home3d\/cameras\/([^/]+)\/calibration$/)?.[1];
      if(!['PUT','DELETE'].includes(req.method))return send(405,{error:'请求方式不支持'});
      let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>16384)return send(413,{error:'标定内容过大'});}
      if(!authorized())return send(403,{error:'权限已失效，未保存标定'});
      let input;try{input=JSON.parse(body);}catch{return send(400,{error:'标定格式无效'});}
      const result=req.method==='DELETE'?service.removeCalibration(id,input,{assertAuthorized:authorized}):await service.saveCalibration(id,input,{assertAuthorized:authorized});return send(200,result);
    }catch(error){if(!res.headersSent)return send([400,403,404,409,413,503].includes(error.status)?error.status:503,{error:error.status?error.message:'空间感知暂时不可用，请重试',...(error.safeSpatial===true&&typeof error.code==='string'?{code:error.code}:{})});res.end();}
  }}];
}
module.exports={createCameraSpatialRoutes};
