const {createHash}=require('node:crypto');
const http=require('node:http');
const https=require('node:https');
const {Transform}=require('node:stream');
const dns=require('node:dns').promises;
const net=require('node:net');
const LIMIT=8*1024*1024;
function failure(code,status=502){return Object.assign(new Error(code),{code,status});}
function createHaMediaAdapter({getConnection,haRequest,WebSocketImpl=globalThis.WebSocket,timeoutMs=6000,now=Date.now,resolveHost=host=>dns.lookup(host,{all:true,verbatim:true}),request=(url,options,callback)=>(url.protocol==='https:'?https:http).request(url,options,callback)}={}){
  if(typeof getConnection!=='function'||typeof haRequest!=='function')throw Error('ha_media_dependencies_required');
  const resolvedItems=new WeakMap(),trustedTargets=new WeakSet();
  function connection(){
    const current=getConnection()||{};let url;try{url=new URL(current.url);}catch{throw failure('ha_media_unavailable',503);}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!current.token)throw failure('ha_media_unavailable',503);
    return {url,token:String(current.token)};
  }
  function sourceKey(){const c=connection();return createHash('sha256').update(JSON.stringify([c.url.href,c.token])).digest('hex');}
  function command(payload,{signal}={}){
    const c=connection(),url=new URL(c.url);url.protocol=url.protocol==='https:'?'wss:':'ws:';url.pathname=url.pathname.replace(/\/$/,'')+'/api/websocket';url.search='';url.hash='';
    return new Promise((resolve,reject)=>{
      let socket,done=false,phase='handshake';
      const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);try{socket?.close();}catch{};error?reject(error):resolve(value);};
      const abort=()=>finish(failure('ha_media_cancelled',499)),timer=setTimeout(()=>finish(failure('ha_media_timeout',504)),timeoutMs);
      if(signal?.aborted){abort();return;}signal?.addEventListener('abort',abort,{once:true});
      try{socket=new WebSocketImpl(url.href);}catch{finish(failure('ha_media_unavailable'));return;}
      socket.addEventListener('error',()=>finish(failure('ha_media_unavailable')));
      socket.addEventListener('close',()=>finish(failure('ha_media_disconnected')));
      socket.addEventListener('message',event=>{
        try{
          if(done)return;const text=event.data;
          if(typeof text!=='string'||Buffer.byteLength(text)>1024*1024)throw failure('ha_media_response_limit');
          const message=JSON.parse(text);
          if(message.type==='auth_invalid')throw failure('ha_media_auth_failed',503);
          if(message.type==='auth_required'&&phase==='handshake'){phase='auth';socket.send(JSON.stringify({type:'auth',access_token:c.token}));}
          else if(message.type==='auth_ok'&&phase==='auth'){phase='result';socket.send(JSON.stringify({...payload,id:1}));}
          else if(message.type==='result'&&message.id===1&&phase==='result'){
            if(message.success!==true)throw failure('ha_media_not_supported',502);
            finish(null,message.result);
          }
        }catch(error){finish(error.code?error:failure('ha_media_invalid_response'));}
      });
    });
  }
  function safePreviewUrl(value){
    const c=connection();if(typeof value!=='string'||value.length>8192||/[\\]/.test(value)||/%(?:2f|5c|2e|25)/i.test(value.split('?')[0])||/(?:^|\/)\.\.(?:\/|$)/.test(value.split('?')[0]))return null;let url;try{url=new URL(value,c.url);}catch{return null;}
    const prefix=c.url.pathname.replace(/\/$/,'');
    if(url.origin!==c.url.origin||url.username||url.password||url.hash||!['/media/','/api/media_source_proxy/'].some(p=>url.pathname.startsWith(prefix+p)))return null;
    return url.href;
  }
  function allowedAddress(value){
    if(net.isIP(value)===4){
      const [a,b,c]=value.split('.').map(Number);
      return a>0&&a<224&&a!==127&&!(a===169&&b===254)&&!(a===100&&b>=64&&b<=127)&&!(a===192&&b===0&&(c===0||c===2))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)&&!(a===192&&b===88&&c===99);
    }
    if(net.isIP(value)!==6)return false;
    const address=new URL('http://['+value+']').hostname.slice(1,-1).toLowerCase();
    const parts=address.split(':'),special=parts[0]==='2001'&&(Number.parseInt(parts[1]||'0',16)<=0x1ff||parts[1]==='db8');
    return (/^[23]/.test(address)||/^f[cd]/.test(address))&&!special&&!address.startsWith('2002:')&&!address.startsWith('3fff:')&&!address.startsWith('fd00:ec2:')&&!address.startsWith('fd20:ce:');
  }
  function jellyfinUrl(value,mediaContentId){
    if(typeof value!=='string'||value.length>8192||/[\\\u0000-\u0020\u007f]/.test(value)||/%(?:2f|5c|2e|25)/i.test(value.split('?')[0])||/(?:^|\/)\.\.(?:\/|$)/.test(value.split('?')[0]))return null;
    const item=/^media-source:\/\/jellyfin\/([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(mediaContentId||'');
    let url;try{url=new URL(value);}catch{return null;}
    if(!item||!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash||Number(url.port|| (url.protocol==='https:'?443:80))<1024&&!['','80','443'].includes(url.port))return null;
    const match=/^((?:\/[a-zA-Z0-9_-]+){0,3})\/Videos\/([a-f0-9-]{32,36})\/stream(?:\.(?:mp4|webm))?$/i.exec(url.pathname);
    if(!match||match[2].replaceAll('-','').toLowerCase()!==item[1].replaceAll('-','').toLowerCase())return null;
    const names=new Set(['static','deviceid','api_key','mediasourceid','playsessionid']);
    for(const [key,value]of url.searchParams){if(!names.has(key.toLowerCase())||url.searchParams.getAll(key).length!==1||!/^[-a-zA-Z0-9_.]{1,256}$/.test(value))return null;}
    if([...url.searchParams].filter(([key])=>key.toLowerCase()==='static').length!==1||![...url.searchParams].some(([key,value])=>key.toLowerCase()==='static'&&value.toLowerCase()==='true'))return null;
    return {url,prefix:match[1]};
  }
  function pinnedOptions(target){return {agent:false,...(!net.isIP(target.hostname)?{servername:target.hostname}:{}),lookup:(_host,options,callback)=>{if(typeof options==='function'){callback=options;options={};}if(options?.all)callback(null,[{address:target.address,family:target.family}]);else callback(null,target.address,target.family);}};}
  function verifyJellyfin(target,prefix,signal,check){
    const url=new URL(target.url);url.pathname=prefix+'/System/Info/Public';url.search='';url.hash='';
    return new Promise((resolve,reject)=>{
      let settled=false;const finish=(error)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);error?reject(error):resolve();};
      check();const req=request(url,{...pinnedOptions(target),method:'GET',headers:{Accept:'application/json','Accept-Encoding':'identity'},timeout:4000},res=>{
        try{check();}catch(error){res.resume();req.destroy();finish(error);return;}const chunks=[];let size=0;
        if(res.statusCode!==200||!/^application\/json(?:;|$)/i.test(String(res.headers['content-type']||''))){res.resume();req.destroy();finish(failure('ha_media_jellyfin_unavailable'));return;}
        res.on('data',chunk=>{size+=chunk.length;if(size>16384){req.destroy();finish(failure('ha_media_jellyfin_unavailable'));}else chunks.push(chunk);});
        res.on('error',()=>finish(failure('ha_media_jellyfin_unavailable')));res.on('end',()=>{try{const body=JSON.parse(Buffer.concat(chunks));if(!['Jellyfin','Jellyfin Server'].includes(body.ProductName))throw Error();finish();}catch{finish(failure('ha_media_jellyfin_unavailable'));}});
      });
      const abort=()=>{req.destroy();finish(failure('ha_media_cancelled',499));};req.on('error',()=>finish(failure('ha_media_jellyfin_unavailable')));req.on('timeout',()=>{req.destroy();finish(failure('ha_media_timeout',504));});
      if(signal?.aborted)abort();else{signal?.addEventListener('abort',abort,{once:true});req.end();}
    });
  }
  async function preparePreview({resolved,mediaContentId}={}, {signal,assertAuthorized=()=>true}={}){
    const record=resolvedItems.get(resolved);
    if(!record||record.id!==mediaContentId||record.source!==sourceKey()||record.expires<=now()||record.url!==resolved.url)return null;
    const check=()=>{const allowed=assertAuthorized();if(allowed?.then)allowed.catch?.(()=>{});if(allowed!==true)throw failure('ha_media_forbidden',403);if(record.source!==sourceKey())throw failure('ha_media_source_changed',409);if(signal?.aborted)throw failure('ha_media_cancelled',499);};check();
    const local=safePreviewUrl(record.url);if(local)return local;
    const parsed=jellyfinUrl(record.url,mediaContentId);if(!parsed)return null;
    const hostname=parsed.url.hostname.replace(/^\[|\]$/g,'');let addresses;
    try{addresses=net.isIP(hostname)?[{address:hostname,family:net.isIP(hostname)}]:await resolveHost(hostname);}catch{return null;}
    check();if(!Array.isArray(addresses)||!addresses.length||addresses.length>8||addresses.some(row=>!allowedAddress(row.address)||net.isIP(row.address)!==row.family))return null;
    const target={url:parsed.url.href,hostname,address:addresses[0].address,family:addresses[0].family,source:record.source};
    await verifyJellyfin(target,parsed.prefix,signal,check);check();
    if(target.source!==sourceKey()||signal?.aborted)throw failure('ha_media_source_changed',409);
    trustedTargets.add(target);return Object.freeze(target);
  }
  function preview(value,{range,method='GET',signal,assertAuthorized=()=>{}}={}){
    const external=typeof value==='object'&&value!==null&&trustedTargets.has(value);
    if(external&&value.source!==sourceKey())throw failure('ha_media_source_changed',409);
    const valid=external?value.url:safePreviewUrl(value);if(!valid)throw failure('ha_media_preview_unavailable',422);
    const c=connection(),url=new URL(valid),match=/^bytes=(\d+)-(\d*)$/.exec(range||'bytes=0-');
    if(!match)throw failure('ha_media_invalid_range',416);
    const start=Number(match[1]),requestedEnd=match[2]?Number(match[2]):start+LIMIT-1,end=Math.min(requestedEnd,start+LIMIT-1);
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start)throw failure('ha_media_invalid_range',416);
    assertAuthorized();
    return new Promise((resolve,reject)=>{
      const req=request(url,{...(external?pinnedOptions(value):{}),method:method==='HEAD'?'HEAD':'GET',headers:{...(!external?{Authorization:'Bearer '+c.token}:{}),Range:`bytes=${start}-${end}`,'Accept-Encoding':'identity'},timeout:8000},res=>{
        try{
          assertAuthorized();
          const mime=String(res.headers['content-type']||'').split(';')[0].trim().toLowerCase(),length=Number(res.headers['content-length']);
          if(![200,206].includes(res.statusCode)||!['video/mp4','video/webm'].includes(mime)||res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'||Number.isFinite(length)&&length>LIMIT)throw failure('ha_media_preview_unavailable');
          const headers={'Content-Type':mime,'Cache-Control':'no-store','Accept-Ranges':'bytes'};
          if(Number.isSafeInteger(length)&&length>=0)headers['Content-Length']=String(length);
          if(res.statusCode===206){const contentRange=String(res.headers['content-range']||'');const match=/^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(contentRange);if(!match||Number(match[1])!==start||Number(match[2])>end||Number(match[2])<start||!Number.isSafeInteger(Number(match[2]))||Number.isFinite(length)&&length!==Number(match[2])-start+1)throw failure('ha_media_preview_unavailable');headers['Content-Range']=contentRange;}
          let size=0;const body=new Transform({transform(bytes,_encoding,callback){try{assertAuthorized();size+=bytes.length;if(size>LIMIT)throw failure('ha_media_response_limit');callback(null,bytes);}catch(error){callback(error);}}});
          res.on('error',()=>body.destroy(failure('ha_media_preview_unavailable')));body.on('error',()=>req.destroy());body.on('close',()=>req.destroy());res.pipe(body);
          resolve({status:res.statusCode,headers,body});
        }catch(error){res.resume();req.destroy();reject(error.code?error:failure('ha_media_preview_unavailable'));}
      });
      const abort=()=>req.destroy(failure('ha_media_cancelled',499));signal?.addEventListener('abort',abort,{once:true});
      req.on('close',()=>signal?.removeEventListener('abort',abort));req.on('timeout',()=>req.destroy(failure('ha_media_timeout',504)));req.on('error',()=>reject(failure('ha_media_preview_unavailable')));
      if(signal?.aborted)abort();else req.end();
    });
  }
  return {sourceKey,safePreviewUrl,preparePreview,preview,
    browse:({entityId,source,mediaContentId,mediaContentType},options)=>command(source==='player'?{type:'media_player/browse_media',entity_id:entityId,...(mediaContentId?{media_content_id:mediaContentId,media_content_type:mediaContentType}:{})}:{type:'media_source/browse_media',media_content_id:mediaContentId||'media-source://jellyfin'},options),
    resolve:async({entityId,mediaContentId},options)=>{const source=sourceKey(),result=await command({type:'media_source/resolve_media',media_content_id:mediaContentId},options);if(source!==sourceKey())throw failure('ha_media_source_changed',409);if(result&&typeof result==='object')resolvedItems.set(result,{id:mediaContentId,url:result.url,source,expires:now()+60000});return result;},
    state:async entityId=>{const row=await haRequest('GET','/api/states/'+encodeURIComponent(entityId));if(row?.entity_id!==entityId)throw failure('ha_media_wrong_target');return row;},
    play:({entityId,mediaContentId,mediaContentType})=>haRequest('POST','/api/services/media_player/play_media',{entity_id:entityId,media_content_id:mediaContentId,media_content_type:mediaContentType}),
  };
}
module.exports={createHaMediaAdapter};
