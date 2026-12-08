// Local, authenticated preview; production layout and device permissions stay upstream.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {buildFamilyWorld,recordReview}=require('../lib/family-world-model');
function createPreviewServer({root,profileFile,upstream='http://127.0.0.1:8090'}){
 const profile=JSON.parse(fs.readFileSync(profileFile,'utf8'));
 const reviewFile=path.join(path.dirname(profileFile),'world-reviews.json');
 let reviews=[];try{reviews=JSON.parse(fs.readFileSync(reviewFile,'utf8'));}catch{}
 let worldCache=null,worldCatalog=null;
 const observations=(profile.layout.rooms||[]).flatMap(room=>(room.decor?.reconstruction?.items||[]).map((item,index)=>({id:'observed-'+room.id+'-'+index,roomId:room.id,kind:item.kind,name:item.name,pose:{x:item.x,y:item.y||0,z:item.z,rotation:item.rotation||0},dimensions:{width:item.width,height:item.height,depth:item.depth},sourceIds:[profile.layout.preview.referenceImageId],method:'agent-assisted'})));
 const makeWorld=(catalog,now=Date.now())=>buildFamilyWorld({layout:profile.layout,catalog,observations,sources:[{id:profile.layout.preview.sourcePlanId||'saved-layout',kind:'floor-plan'},...photos().map(p=>({id:p.id,kind:'photo'}))],reviews,now});
 const photoDir=path.join(path.dirname(profileFile),'photos'),photoIndex=path.join(photoDir,'index.json');
 let uploads=[];try{uploads=JSON.parse(fs.readFileSync(photoIndex,'utf8'));}catch{}
 const photos=()=>[{id:profile.layout.preview.referenceImageId,file:profile.photoFile,type:'image/jpeg'},...uploads];
 const send=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 const authenticated=async req=>{const response=await fetch(upstream+'/api/home3d/layout',{headers:{cookie:req.headers.cookie||''},redirect:'manual'});return response.status===200;};
 const server=http.createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost');
  const local=new URL('http://'+(req.headers.host||''));
  if(!['127.0.0.1','localhost','[::1]'].includes(local.hostname)||Number(local.port||80)!==server.address().port)return send(res,403,{error:'请求主机不允许'});
  const previewOrigin=local.origin;
  if(req.headers.origin&&req.headers.origin!==previewOrigin)return send(res,403,{error:'请求来源不允许'});
  if(url.pathname==='/api/room-preview/world'&&req.method==='GET'){
   const response=await fetch(upstream+'/api/home3d/catalog',{headers:{cookie:req.headers.cookie||''},redirect:'manual'});
   if(response.status!==200)return send(res,response.status,{error:'暂时无法读取家庭资料，请检查登录和连接'});
   worldCatalog=await response.json();if(!Array.isArray(worldCatalog.devices))return send(res,502,{error:'设备资料格式无效，未生成上下文'});worldCatalog.devices=worldCatalog.devices.filter(d=>profile.deviceIds.includes(d.entity_id));
   worldCache=makeWorld(worldCatalog);return send(res,200,worldCache);
  }
  if(url.pathname==='/api/room-preview/world/review'&&req.method==='POST'){
   if(!await authenticated(req))return send(res,401,{error:'请先登录'});
   if(!worldCache)return send(res,409,{error:'请先读取当前空间资料'});
   let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;if(length>16384)return send(res,413,{error:'核对请求过大'});chunks.push(chunk);}
   let input;try{input=JSON.parse(Buffer.concat(chunks));}catch{return send(res,400,{error:'核对请求无效'});}
   try{const updated=recordReview(worldCache,reviews,input);fs.writeFileSync(reviewFile+'.tmp',JSON.stringify(updated),{mode:0o600});fs.renameSync(reviewFile+'.tmp',reviewFile);reviews=updated;worldCache=makeWorld(worldCatalog);return send(res,200,worldCache);}catch(error){return send(res,error.status||500,{error:error.status?error.message:'核对结果暂时无法保存'});}
  }
  if(url.pathname==='/api/home3d/layout'&&req.method==='GET'){
   if(!await authenticated(req))return send(res,401,{error:'请先登录'});
   return send(res,200,profile.layout);
  }
  if(url.pathname==='/api/home3d/layout'&&req.method!=='GET')return send(res,409,{error:'预览不覆盖原布局，请返回主页面编辑'});
  if(url.pathname==='/api/room-preview/photos'){
   if(!await authenticated(req))return send(res,401,{error:'请先登录'});
   if(req.method==='POST'){
    const type=req.headers['content-type'];if(!['image/jpeg','image/png','image/webp'].includes(type))return send(res,415,{error:'支持 JPG、PNG 或 WebP 照片'});
    let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;if(length>8*1024*1024)return send(res,413,{error:'每张照片不超过 8MB'});chunks.push(chunk);}
    const bytes=Buffer.concat(chunks),valid=type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217:type==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
    if(!valid||bytes.length<32)return send(res,400,{error:'照片文件无效'});
    if(uploads.length>=11)return send(res,409,{error:'当前空间最多保留 12 张参考照片'});
    fs.mkdirSync(photoDir,{recursive:true,mode:0o700});const id=randomUUID(),file=path.join(photoDir,id);fs.writeFileSync(file,bytes,{mode:0o600,flag:'wx'});uploads.push({id,file,type});
    fs.writeFileSync(photoIndex+'.tmp',JSON.stringify(uploads),{mode:0o600});fs.renameSync(photoIndex+'.tmp',photoIndex);
   }else if(req.method!=='GET')return send(res,405,{error:'不支持此操作'});
   return send(res,200,{photos:photos().map((p,i)=>({id:p.id,url:'/api/home3d/image/'+p.id,name:i===0?'已有空间照片':'补充视角 '+i}))});
  }
  const selectedPhoto=photos().find(p=>url.pathname==='/api/home3d/image/'+p.id);
  if(selectedPhoto){
   if(!await authenticated(req))return send(res,401,{error:'请先登录'});
   res.writeHead(200,{'Content-Type':selectedPhoto.type,'Cache-Control':'private,no-store'});return fs.createReadStream(selectedPhoto.file).pipe(res);
  }
  if(url.pathname.startsWith('/api/')){
   const target=new URL(upstream);target.pathname=url.pathname;target.search=url.search;
   const headers={...req.headers,host:target.host};
   // Validate the browser origin above, then represent this trusted proxy hop.
   if(req.headers.origin)headers.origin=target.origin;
   if(req.headers.referer){try{const ref=new URL(req.headers.referer);if(ref.origin===previewOrigin)headers.referer=target.origin+ref.pathname+ref.search;}catch{delete headers.referer;}}
   const proxy=http.request(target,{method:req.method,headers},response=>{
    if(url.pathname==='/api/home3d/catalog'&&response.statusCode===200){const chunks=[];response.on('data',c=>chunks.push(c));response.on('end',()=>{try{const data=JSON.parse(Buffer.concat(chunks));data.devices=data.devices.filter(d=>profile.deviceIds.includes(d.entity_id));send(res,200,data);}catch{send(res,502,{error:'设备目录不可读'});}});return;}
    res.writeHead(response.statusCode,response.headers);response.pipe(res);
   });res.on('close',()=>proxy.destroy());proxy.on('error',()=>{if(!res.headersSent&&!res.destroyed)send(res,502,{error:'主服务暂不可用'});});req.pipe(proxy);return;
  }
  let file=url.pathname==='/'?'index-world.html':decodeURIComponent(url.pathname).replace(/^\//,'');
  if(!path.extname(file))file+='.html';
  const resolved=path.resolve(root,file);
  if(!resolved.startsWith(root+path.sep)||! /\.(html|css|js|mjs)$/.test(file)||/^(runtime|lib|test|scripts)\//.test(file))return send(res,404,{error:'未找到'});
  res.setHeader('Cache-Control','no-cache');res.setHeader('Content-Type',file.endsWith('.css')?'text/css':/\.m?js$/.test(file)?'application/javascript':'text/html');fs.createReadStream(resolved).on('error',()=>{res.statusCode=404;res.end();}).pipe(res);
 }catch{if(!res.headersSent)send(res,500,{error:'预览暂时不可用'});else res.end();}});
 return server;
}
if(require.main===module){const root=path.resolve(__dirname,'..');createPreviewServer({root,profileFile:path.resolve(process.argv[2])}).listen(8093,'127.0.0.1',()=>console.log('Living room preview ready on local port 8093'));}
module.exports={createPreviewServer};
