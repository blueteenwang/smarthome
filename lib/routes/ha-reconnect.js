const {createAdminRecheck}=require('../admin-recheck');
const {testHaConnection}=require('../ha-connection-test');
function createHaReconnectRoute({accounts,security,config,resetTransport=()=>{},reconnect=()=>{},probe=testHaConnection,now=Date.now}) {
 const allowed=createAdminRecheck({accounts,security});let busy=false,last=-Infinity;
 const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 return {name:'reconnect saved HA source',matches:(req,path)=>path==='/api/settings/reconnect/ha',async handle(req,res){
  if(req.method!=='POST')return send(res,405,{ok:false,error:'请求方式不支持'});
  const principal=req.account;
  if(principal?.role!=='admin'||!allowed(req,principal))return send(res,403,{ok:false,error:'仅当前管理员可重建连接'});
  const saved=structuredClone(config.homeAssistant||{}),stamp=JSON.stringify(saved);
  const check=()=>{if(!allowed(req,principal))throw Object.assign(Error('账号会话已变化'),{status:403});if(JSON.stringify(config.homeAssistant||{})!==stamp)throw Object.assign(Error('连接设置已变化，请重新读取'),{status:409});};
  try{
   let bytes=0;const chunks=[];for await(const chunk of req){bytes+=chunk.length;if(bytes>1024)return send(res,413,{ok:false,error:'请求过大'});chunks.push(chunk);}
   const input=JSON.parse(Buffer.concat(chunks).toString()||'{}');
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)return send(res,400,{ok:false,error:'重建连接仅使用已保存的设置'});
   check();if(busy||now()-last<10000)return send(res,429,{ok:false,error:'正在重建连接，请稍后再试'});
   busy=true;last=now();
   try{
    resetTransport();const result=await probe({},saved);check();
    if(result.ok){reconnect();return send(res,200,{...result,reconnecting:true,deviceAction:false});}
    return send(res,200,{...result,reconnecting:false,deviceAction:false});
   }finally{busy=false;}
  }catch(error){return send(res,error.status||(error instanceof SyntaxError?400:503),{ok:false,error:error.status?error.message:'连接重建未完成，请重试'});}
 }};
}
module.exports={createHaReconnectRoute};
