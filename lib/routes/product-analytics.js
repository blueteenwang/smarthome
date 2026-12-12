const {createHash}=require('node:crypto');
const {authenticateRequest}=require('../security-boundary');

function createProductAnalyticsRoutes({service,accounts,security}={}){
  const paths=new Set(['/api/product-analytics/context','/api/product-analytics/receipts/claim','/api/product-analytics/receipts/ack','/api/product-analytics/reset']);
  const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  function session(req,principal){
    try{
      if(!principal||!['admin','member'].includes(principal.role))return null;
      if(principal.id==='legacy-admin')return typeof security?.accessToken==='string'&&security.accessToken&&authenticateRequest(req,{...security,localOnly:false})?createHash('sha256').update(security.accessToken).digest('hex'):null;
      const current=accounts.session(req);if(!current||current.disabled||current.id!==principal.id||current.role!==principal.role||current.memberId!==principal.memberId||!current.token||current.token!==principal.token)return null;
      return createHash('sha256').update(current.token).digest('hex');
    }catch{return null;}
  }
  return [{name:'product analytics context and delivery',matches:(req,pathname)=>paths.has(pathname),async handle(req,res,parsed){
    const pathname=parsed?.pathname||req.url?.split('?')[0],principal=req.account,key=session(req,principal);
    if(!key)return send(res,401,{error:'请先登录'});
    if(pathname==='/api/product-analytics/context')return req.method==='GET'?send(res,200,service.context()):send(res,405,{error:'请求方式不支持'});
    if(req.method!=='POST')return send(res,405,{error:'请求方式不支持'});
    if(pathname.endsWith('/reset')&&principal.role!=='admin')return send(res,403,{error:'仅管理员可执行此操作'});
    if(req.headers.origin&&!['http://'+req.headers.host,'https://'+req.headers.host].includes(req.headers.origin))return send(res,403,{error:'请求来源不允许'});
    try{
      let bytes=0;const chunks=[];for await(const chunk of req){bytes+=chunk.length;if(bytes>1024)return send(res,413,{error:'请求过大'});chunks.push(chunk);}
      const input=JSON.parse(Buffer.concat(chunks).toString()||'{}');if(!input||Array.isArray(input)||typeof input!=='object')return send(res,400,{error:'请求无效'});
      if(session(req,principal)!==key)return send(res,401,{error:'会话已失效'});
      if(pathname.endsWith('/reset')){if(Object.keys(input).length)return send(res,400,{error:'请求无效'});const ok=service.reset();return send(res,ok?200:503,{ok});}
      if(pathname.endsWith('/claim'))return Object.keys(input).length?send(res,400,{error:'请求无效'}):send(res,200,{receipts:service.claim(key)});
      if(Object.keys(input).length!==2||typeof input.leaseId!=='string'||typeof input.eventId!=='string'||!Object.keys(input).every(k=>['leaseId','eventId'].includes(k)))return send(res,400,{error:'请求无效'});
      const ok=service.ack({sessionKey:key,...input});return send(res,ok?200:409,{ok});
    }catch{return send(res,400,{error:'请求无效'});}
  }}];
}
module.exports={createProductAnalyticsRoutes};
