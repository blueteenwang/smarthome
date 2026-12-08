async function cameraRoutes(req,res,{matrix,pathname,discover=async()=>[],getSpatialRevision,assertAuthorized}){
 if(!pathname.startsWith('/api/cameras'))return false;
 const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return true};
 if(req.account?.role!=='admin')return reply(403,{error:'admin_required'});
 try{
  if(pathname==='/api/cameras/discover'&&req.method==='GET')return reply(200,{cameras:await discover()});
  if(pathname==='/api/cameras'&&req.method==='GET')return reply(200,{cameras:matrix.list(),maxCameras:8,concurrency:matrix.concurrency});
  if(pathname==='/api/cameras'&&req.method==='POST'){let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>16384)return reply(413,{error:'body_too_large'});chunks.push(chunk)}const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(input&&Object.hasOwn(input,'expectedSpatialPoseRevision')){
   if(req.account?.role!=='admin'||assertAuthorized&&assertAuthorized()!==true)return reply(403,{error:'admin_required'});
   const actor=req.headers?.['x-expected-principal'];
   if(actor!==undefined&&(typeof actor!=='string'||actor!==JSON.stringify([req.account?.id||null,req.account?.memberId||null])))return reply(403,{error:'camera_principal_changed',message:'账号或成员已切换，原同步计划未应用'});
   if(getSpatialRevision){const raw=req.headers?.['if-match'],expected=typeof raw==='string'?raw.replace(/^"([^"]+)"$/,'$1'):null;if(!expected||!/^[-a-zA-Z0-9_]{1,160}$/.test(expected))return reply(400,{error:'camera_source_precondition_required',message:'请先读取当前摄像头信息，再同步空间调整'});if(expected!==getSpatialRevision())return reply(409,{error:'camera_source_revision_conflict',message:'摄像头来源已变化，原同步计划未应用'});}
   const result=matrix.reanchorSpatialPose(input,{requestId:req.headers?.['idempotency-key']});
   return reply(200,{ok:true,...result,...(getSpatialRevision?{sourceRevision:getSpatialRevision()}:{} )});
  }const id=matrix.upsert(input);return reply(200,{ok:true,id})}
  const match=pathname.match(/^\/api\/cameras\/([a-zA-Z0-9_-]+)\/(snapshot|pause)$/);
  if(match&&match[2]==='pause'&&req.method==='POST'){matrix.pause(match[1]);return reply(200,{ok:true})}
  if(match&&match[2]==='snapshot'&&req.method==='GET'){const frame=await matrix.frame(match[1]);res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(frame);return true}
  return reply(404,{error:'not_found'});
 }catch(error){if(error?.code==='camera_pose_revision_conflict'&&error.status===409)return reply(409,{error:'camera_pose_revision_conflict',message:'摄像头姿态已变化，请重新读取后重试'});if(error?.code==='camera_reanchor_pose_changed')return reply(400,{error:'camera_reanchor_pose_changed',message:'空间调整需保持原摄像头姿态，请重新读取后重试'});if(error?.code==='invalid_camera_reanchor')return reply(400,{error:'invalid_camera_reanchor',message:'摄像头空间调整参数无效，请重新读取后重试'});return reply(400,{error:'camera_request_failed',message:'请检查配置、网络与视频流；详细地址不会返回浏览器'})}
}
module.exports={cameraRoutes};
