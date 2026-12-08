const fs=require('node:fs');
const {writeJsonAtomic}=require('../atomic-json');
/** One persistent switch for passive model consumers; explicit tasks stay separate. */
function createPerceptionRoutes({config,CONFIG_PATH,authorizeAdmin=(req,p)=>req.account?.role==='admin'&&p?.role==='admin',onChange=()=>{},write=writeJsonAtomic}){
 const state=()=>({enabled:config.perception?.enabled!==false});
 return [{name:'automatic perception control',matches:(_req,path)=>path==='/api/perception',async handle(req,res){
  const principal=req.account?Object.freeze({id:req.account.id,memberId:req.account.memberId,role:req.account.role}):null;
  const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(data));};
  const check=()=>{if(!authorizeAdmin(req,principal))throw Object.assign(Error('仅管理员可设置自动感知'),{status:403});};
  try{check();if(req.method==='GET')return send(200,state());if(req.method!=='POST')return send(405,{error:'请求方式不支持'});
   let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>1024)return send(413,{error:'提交内容过大'});}check();
   const input=JSON.parse(body);if(!input||Object.keys(input).length!==1||typeof input.enabled!=='boolean')return send(400,{error:'请选择开启或暂停自动感知'});
   const next=JSON.parse(fs.readFileSync(CONFIG_PATH,'utf8'));next.perception={...(next.perception||{}),enabled:input.enabled};check();write(CONFIG_PATH,next);
   config.perception=next.perception;
   let refreshFailed=false;try{onChange(input.enabled);}catch{refreshFailed=true;}
   return send(200,{...state(),saved:true,refreshFailed});
  }catch(error){return send(error.status||503,{error:error.status===403?'操作权限已失效，未更改自动感知':'自动感知设置未保存，请重试'});}
 }}];
}
module.exports={createPerceptionRoutes};
