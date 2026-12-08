const {MAX_SCAN_BYTES}=require('../room-scan-model');
function createRoomScanRoutes({RoomScans,authorizeAdmin=(req,principal)=>req.account?.role==='admin'&&principal?.role==='admin'}) {
  return [{name:'Private room scan assets',matches:(_req,p)=>/^\/api\/home3d\/rooms\/[^/]+\/scan$/.test(p)||/^\/api\/home3d\/scans\/[^/]+\.glb$/.test(p),async handle(req,res,url){
    const principal=Object.freeze({id:req.account?.id,role:req.account?.role});
    const assertAuthorized=()=>{let ok=false;try{const result=authorizeAdmin(req,principal);if(result?.then)result.catch?.(()=>{});ok=result===true;}catch{}if(!ok)throw Object.assign(Error('管理员权限已变化，请重新登录'),{status:403});};
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(value));};
    try{
      const p=url.pathname;
      const match=p.match(/^\/api\/home3d\/rooms\/([^/]+)\/scan$/);
      if(match){
        const roomId=decodeURIComponent(match[1]);
        if(req.method==='GET')return send(200,RoomScans.get(roomId));
        if(req.method!=='PUT')return send(405,{error:'请求方式不支持'});
        assertAuthorized();
        const expectedAssetId=req.headers['if-match'],requestId=req.headers['x-request-id'];
        if(typeof expectedAssetId!=='string'||typeof requestId!=='string')return send(428,{error:'请重新读取当前模型后再导入'});
        let size=0;const chunks=[];
        for await(const chunk of req){assertAuthorized();size+=chunk.length;if(size>MAX_SCAN_BYTES)return send(413,{error:'扫描模型不能超过 25MB'});chunks.push(chunk);}
        assertAuthorized();const value=await RoomScans.upload(roomId,Buffer.concat(chunks),{assertAuthorized,expectedAssetId,requestId});assertAuthorized();return send(200,value);
      }
      if(req.method!=='GET')return send(405,{error:'请求方式不支持'});
      const data=RoomScans.getImage(p.match(/\/scans\/([^/]+)\.glb$/)[1]);res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':data.length,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});res.end(data);
    }catch(error){return send(error.status||503,{error:error.status?error.message:'扫描模型暂时不可用，原文件保持不变，请重试'});}
  }}];
}
module.exports={createRoomScanRoutes};
