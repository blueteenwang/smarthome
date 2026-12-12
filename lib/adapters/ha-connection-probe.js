const http=require('node:http');
const https=require('node:https');
const {Readable}=require('node:stream');
// A diagnostic GET always uses a fresh socket and normal certificate checks.
// It neither shares nor resets the application's command/media connections.
function fetchHaProbe(target,{headers,signal}={}) {
 return new Promise((resolve,reject)=>{
  const url=new URL(target),transport=url.protocol==='https:'?https:http;
  const req=transport.get(url,{headers,agent:false,signal},res=>{
   res.on('error',()=>{});
   try{resolve(new Response([204,205,304].includes(res.statusCode)?null:Readable.toWeb(res),{status:res.statusCode,headers:res.headers}));if([204,205,304].includes(res.statusCode))res.resume();}catch(error){res.destroy();reject(error);}
  });
  req.on('error',reject);
 });
}
module.exports={fetchHaProbe};
