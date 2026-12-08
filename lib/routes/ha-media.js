function createHaMediaRoutes({media,body,authorize}={}){
  if(!media||typeof body!=='function'||typeof authorize!=='function')throw Error('ha_media_route_dependencies_required');
  return {name:'ha-media',matches:(_req,path)=>path.startsWith('/api/ha-media/'),async handle(req,res,url){
    const principal=req.account?{...req.account}:null,controller=new AbortController();
    const abort=()=>controller.abort();req.once('aborted',abort);res.once('close',abort);
    const assertAuthorized=()=>{if(!principal||authorize(req,principal)!==true)throw Object.assign(Error('ha_media_forbidden'),{status:403,code:'ha_media_forbidden'});return true;};
    const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
    try{
      assertAuthorized();const path=url.pathname;
      if(path.startsWith('/api/ha-media/preview/')&&['GET','HEAD'].includes(req.method)){
        const previewToken=path.slice('/api/ha-media/preview/'.length);if(!/^[A-Za-z0-9_-]{32}$/.test(previewToken))return reply(404,{error:'ha_media_preview_expired'});
        const result=await media.preview({actorId:principal.id,previewToken,range:req.headers.range,method:req.method,assertAuthorized,signal:controller.signal});assertAuthorized();
        res.writeHead(result.status,result.headers);if(req.method==='HEAD'){result.body.resume();res.end();}else {result.body.on('error',()=>res.destroy());result.body.pipe(res);}return;
      }
      const action=path.slice('/api/ha-media/'.length);if(!['state','browse','resolve','play','renew'].includes(action))return reply(404,{error:'ha_media_not_found'});
      if(req.method!==(action==='state'?'GET':'POST'))return reply(405,{error:'ha_media_method_not_allowed'});
      let input;if(action==='state')input={entityId:url.query?.entityId||new URL(req.url,'http://synthetic.invalid').searchParams.get('entityId')};
      else {if(!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type']||'')))return reply(415,{error:'ha_media_json_required'});try{input=JSON.parse((await body(req,4096)).toString('utf8'));}catch(error){if(error.status)throw error;return reply(400,{error:'ha_media_invalid_input'});}}
      const keys={state:['entityId'],browse:['entityId','source','selectionToken','pageToken'],resolve:['entityId','selectionToken'],play:['entityId','selectionToken'],renew:['entityId','previewToken']}[action];
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!keys.includes(key)))return reply(400,{error:'ha_media_invalid_input'});
      const result=await media[action]({...input,actorId:principal.id,assertAuthorized,signal:controller.signal});assertAuthorized();reply(200,result);
    }catch(error){if(!res.headersSent)reply(Number.isInteger(error.status)?error.status:502,{error:/^ha_media_[a-z_]+$/.test(error.code||'')?error.code:'ha_media_unavailable',...(Object.hasOwn(error,'accepted')?{accepted:error.accepted,verified:false,retryAllowed:false}:{})});else res.destroy();}
    finally{req.removeListener('aborted',abort);if(!res.headersSent||res.writableEnded)res.removeListener('close',abort);}
  }};
}
module.exports={createHaMediaRoutes};
