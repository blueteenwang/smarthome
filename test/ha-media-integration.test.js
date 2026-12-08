// Deliberately fictional LAN fixtures; never read from a deployment.
const syntheticLan1=[10,222,0,9].join('.');
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {createHash}=require('node:crypto');
const {createHaClient}=require('../lib/adapters/ha-client');
const {createHaMediaAdapter}=require('../lib/adapters/ha-media');
const {createHaMediaService}=require('../lib/services/ha-media');
const {createHaMediaRoutes}=require('../lib/routes/ha-media');
const entityId='media_player.synthetic_television';
function frame(value){const b=Buffer.from(JSON.stringify(value)),head=Buffer.alloc(b.length<126?2:4);head[0]=129;if(b.length<126)head[1]=b.length;else{head[1]=126;head.writeUInt16BE(b.length,2);}return Buffer.concat([head,b]);}
async function fixture(t,{jellyfin=false}={}){
 const sockets=new Set(),requests=[],commands=[],writes=[],relayRequests=[],control={redirect:false,foreign:false,unauthorized:false};
 let base,clock=Date.now(),state={entity_id:entityId,state:'idle',last_updated:new Date(clock).toISOString(),attributes:{supported_features:512,media_title:'演示媒体',media_duration:120,media_position:7,media_position_updated_at:new Date(clock).toISOString(),entity_picture:'https://invalid.example/poster?api_key=synthetic-secret',media_content_id:'https://invalid.example/video?api_key=synthetic-secret',access_token:'synthetic-private'}};
 const movie={title:'演示电影',media_class:'movie',media_content_id:jellyfin?'media-source://jellyfin/11111111111111111111111111111111':'media-source://jellyfin/synthetic-movie',media_content_type:'video/mp4',can_expand:false,can_play:true,thumbnail:'https://invalid.example/poster?api_key=synthetic-secret'};
 const ha=http.createServer(async(req,res)=>{
  requests.push({method:req.method,path:req.url,range:req.headers.range});
  if(req.url==='/jellyfin/System/Info/Public'){assert.equal(req.headers.authorization,undefined);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ProductName:'Jellyfin Server',Version:'10.9.0'}));return;}
  const jf=req.url.startsWith('/jellyfin/Videos/');if(jf)assert.equal(req.headers.authorization,undefined);else assert.equal(req.headers.authorization,'Bearer synthetic-ha-token');
  if(req.url==='/api/states/'+entityId){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(state));return;}
  if(req.url==='/api/services/media_player/play_media'&&req.method==='POST'){const parts=[];for await(const b of req)parts.push(b);writes.push(JSON.parse(Buffer.concat(parts)));state={...state,state:'playing',attributes:{...state.attributes,media_title:'演示电影',media_position:0}};res.end('[]');return;}
  if(req.url.startsWith('/media/')||jf){
   if(control.redirect){res.writeHead(302,{Location:'https://invalid.example/private'});res.end();return;}
   const bytes=Buffer.from('synthetic-video-bytes'),match=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');assert.ok(match);const start=Number(match[1]),end=Math.min(Number(match[2]),bytes.length-1),body=bytes.subarray(start,end+1);
   res.writeHead(206,{'Content-Type':'video/mp4','Content-Range':`bytes ${start}-${end}/${bytes.length}`,'Content-Length':body.length,'Set-Cookie':'synthetic-upstream-secret=private'});res.end(req.method==='HEAD'?undefined:body);return;
  }
  res.writeHead(404);res.end('{}');
 });
 ha.on('upgrade',(req,socket)=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');socket.write(frame({type:'auth_required'}));let data=Buffer.alloc(0);
  socket.on('data',chunk=>{
   data=Buffer.concat([data,chunk]);while(data.length>=2){let length=data[1]&127,offset=2;if(length===127)return socket.destroy();if(length===126){if(data.length<4)return;length=data.readUInt16BE(2);offset=4;}const masked=Boolean(data[1]&128);if(data.length<offset+(masked?4:0)+length)return;const opcode=data[0]&15,mask=data.subarray(offset,offset+4),body=Buffer.from(data.subarray(offset+(masked?4:0),offset+(masked?4:0)+length));data=data.subarray(offset+(masked?4:0)+length);if(opcode===8)return socket.end();if(opcode!==1)continue;if(masked)for(let i=0;i<body.length;i++)body[i]^=mask[i%4];const input=JSON.parse(body);
    if(input.type==='auth'){assert.equal(input.access_token,'synthetic-ha-token');socket.write(frame({type:control.unauthorized?'auth_invalid':'auth_ok'}));continue;}commands.push(input);
    let result;
    if(input.type==='media_source/browse_media')result={title:'Jellyfin',children:control.count?Array.from({length:control.count},(_,i)=>({...movie,title:'演示影片 '+i,media_content_id:'media-source://jellyfin/synthetic-movie-'+i})):[{title:'演示目录',media_class:'directory',media_content_id:'media-source://jellyfin/synthetic-library',media_content_type:'',can_expand:true,can_play:false},movie]};
    else if(input.type==='media_player/browse_media')result={title:'播放器',children:[{...movie,media_content_id:'synthetic-player-item'}]};
    else if(input.type==='media_source/resolve_media')result={url:control.foreign?'https://invalid.example/video?api_key=synthetic-private':jellyfin?'http://jellyfin.synthetic.test:'+ha.address().port+'/jellyfin/Videos/11111111111111111111111111111111/stream?static=true&DeviceId=synthetic-device&api_key=synthetic-signed-query':base+'/media/clip.mp4?authSig=synthetic-signed-query',mime_type:'video/mp4'};
    else {socket.write(frame({id:input.id,type:'result',success:false,error:{message:'synthetic-private'}}));continue;}
    socket.write(frame({id:input.id,type:'result',success:true,result}));
   }
  });
 });
 await new Promise(r=>ha.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+ha.address().port;
 const config={homeAssistant:{url:base,token:'synthetic-ha-token'}},client=createHaClient({config,cameraUpstreams:new Set()}),adapter=createHaMediaAdapter({getConnection:()=>config.homeAssistant,haRequest:client.haRequest,timeoutMs:1000,resolveHost:async hostname=>{assert.equal(hostname,'jellyfin.synthetic.test');return [{address:syntheticLan1,family:4}];},request:(url,options,callback)=>{
  if(url.hostname==='jellyfin.synthetic.test'){
   assert.equal(options.headers.Authorization,undefined);assert.equal(options.agent,false);assert.equal(options.servername,'jellyfin.synthetic.test');let pinned;options.lookup(url.hostname,{all:true},(error,values)=>{assert.equal(error,null);pinned=values;});assert.deepEqual(pinned,[{address:syntheticLan1,family:4}]);relayRequests.push({path:url.pathname,range:options.headers.Range});
   // Test transport only: production's pinned private address is not contacted.
   return http.request(new URL(base+url.pathname+url.search),{...options,lookup:undefined},callback);
  }
  return http.request(url,options,callback);
 }}),media=createHaMediaService({adapter,now:()=>clock});
 const revoked=new Set(),route=createHaMediaRoutes({media,authorize:(_req,principal)=>!revoked.has(principal.id),body:async(req,max)=>{const parts=[];let n=0;for await(const b of req){n+=b.length;if(n>max)throw Object.assign(Error('too_large'),{status:413});parts.push(b);}return Buffer.concat(parts);}});
 const app=http.createServer((req,res)=>{req.account={id:String(req.headers['x-synthetic-actor']||'synthetic-owner'),role:'admin'};const url=new URL(req.url,'http://synthetic.invalid');route.handle(req,res,{pathname:url.pathname,query:Object.fromEntries(url.searchParams)}).catch(()=>{res.writeHead(500);res.end();});});await new Promise(r=>app.listen(0,'127.0.0.1',r));const appBase='http://127.0.0.1:'+app.address().port;
 t.after(async()=>{for(const s of sockets)s.destroy();ha.closeAllConnections();app.closeAllConnections();await Promise.all([new Promise(r=>ha.close(r)),new Promise(r=>app.close(r))]);});
 const request=async(action,value,extra={})=>{const method=action==='state'?'GET':'POST';const response=await fetch(appBase+'/api/ha-media/'+action+(method==='GET'?'?entityId='+entityId:''),{method,headers:{'Content-Type':'application/json',...extra},...(method==='POST'?{body:JSON.stringify({entityId,...value})}:{})});return {response,value:await response.json()};};
 return {request,appBase,adapter,media,requests,commands,writes,relayRequests,control,revoked,config,advance:ms=>clock+=ms,setState:value=>{state=value},getState:()=>state};
}

test('real HA HTTP state and authenticated WS Jellyfin browse return safe metadata and opaque actor-scoped tokens',async t=>{
 const f=await fixture(t),state=await f.request('state');assert.equal(state.response.status,200);assert.equal(state.value.position,7);assert.equal(state.value.canPlayMedia,true);assert.equal(state.value.isScreenMirror,false);assert.equal(JSON.stringify(state.value).includes('synthetic-private'),false);
 const browse=await f.request('browse',{});assert.equal(browse.response.status,200);assert.equal(browse.value.items.length,2);assert.match(browse.value.items[1].selectionToken,/^[\w-]{32}$/);assert.equal(JSON.stringify(browse.value).includes('media-source://'),false);assert.equal(JSON.stringify(browse.value).includes('api_key'),false);
 assert.equal(f.commands[0].type,'media_source/browse_media');assert.equal(f.commands[0].media_content_id,'media-source://jellyfin');assert.equal(f.writes.length,0);
 const foreign=await f.request('resolve',{selectionToken:browse.value.items[1].selectionToken},{'x-synthetic-actor':'synthetic-other'});assert.equal(foreign.response.status,409);assert.equal(f.commands.length,1);
 const folder=await f.request('browse',{selectionToken:browse.value.items[0].selectionToken});assert.equal(folder.response.status,200);assert.equal(f.commands[1].media_content_id,'media-source://jellyfin/synthetic-library');
});
test('resolved same-HA MP4 is proxied by opaque token, preserves the first bytes and never forwards secrets or redirects',async t=>{
 const f=await fixture(t),browse=await f.request('browse',{}),selectionToken=browse.value.items[1].selectionToken,resolved=await f.request('resolve',{selectionToken});assert.equal(resolved.value.canPreview,true);assert.equal(JSON.stringify(resolved.value).includes('authSig'),false);
 const response=await fetch(f.appBase+resolved.value.previewUrl,{headers:{Range:'bytes=0-'}});assert.equal(response.status,206);assert.equal(await response.text(),'synthetic-video-bytes');assert.equal(response.headers.get('set-cookie'),null);assert.equal(f.writes.length,0);
 f.control.redirect=true;const redirect=await fetch(f.appBase+resolved.value.previewUrl);assert.equal(redirect.status,502);assert.equal(redirect.headers.get('location'),null);
 const invalid=await fetch(f.appBase+resolved.value.previewUrl,{headers:{Range:'bytes=0-1,3-4'}});assert.equal(invalid.status,416);
});
test('foreign Jellyfin stream URLs use honest local animation, with no arbitrary URL proxy or device calls',async t=>{
 const f=await fixture(t);f.control.foreign=true;const browse=await f.request('browse',{}),resolved=await f.request('resolve',{selectionToken:browse.value.items[1].selectionToken});assert.equal(resolved.value.canPreview,false);assert.equal(resolved.value.previewMode,'local-animation');assert.equal(resolved.value.isScreenMirror,false);assert.equal(JSON.stringify(resolved.value).includes('invalid.example'),false);assert.equal(f.requests.length,0);assert.equal(f.writes.length,0);
});
test('explicit manual play consumes one browsed leaf and uses fixed play_media once; acceptance is not verification',async t=>{
 const f=await fixture(t),browse=await f.request('browse',{}),selectionToken=browse.value.items[1].selectionToken,played=await f.request('play',{selectionToken});assert.equal(played.response.status,200);assert.equal(played.value.accepted,true);assert.equal(played.value.verified,false);assert.equal(played.value.state.state,'playing');assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0],{entity_id:entityId,media_content_id:'media-source://jellyfin/synthetic-movie',media_content_type:'video/mp4'});
 const replay=await f.request('play',{selectionToken});assert.equal(replay.response.status,409);assert.equal(f.writes.length,1);
});
test('folders, expired selections, changed HA sources and unavailable targets cannot dispatch play',async t=>{
 const f=await fixture(t),browse=await f.request('browse',{});let result=await f.request('play',{selectionToken:browse.value.items[0].selectionToken});assert.equal(result.response.status,400);
 f.setState({...f.getState(),state:'unavailable'});result=await f.request('play',{selectionToken:browse.value.items[1].selectionToken});assert.equal(result.response.status,409);
 f.setState({...f.getState(),state:'idle',attributes:{supported_features:0}});result=await f.request('play',{selectionToken:browse.value.items[1].selectionToken});assert.equal(result.response.status,409);
 f.advance(300001);result=await f.request('play',{selectionToken:browse.value.items[1].selectionToken});assert.equal(result.response.status,409);
 const next=await f.request('browse',{});f.config.homeAssistant={...f.config.homeAssistant,token:'synthetic-other-source'};result=await f.request('play',{selectionToken:next.value.items[1].selectionToken});assert.equal(result.response.status,409);assert.equal(f.writes.length,0);
});
test('route refuses unsupported methods, injected identities and revoked users before any HA traffic',async t=>{
 const f=await fixture(t),invalid=await f.request('browse',{actorId:'synthetic-admin'});assert.equal(invalid.response.status,400);f.revoked.add('synthetic-owner');const revoked=await f.request('browse',{});assert.equal(revoked.response.status,403);assert.equal(f.commands.length,0);assert.equal(f.requests.length,0);
 const method=await fetch(f.appBase+'/api/ha-media/play');assert.equal(method.status,403);
});

test('opaque pagination reaches more than 80 media items without extra HA requests or leaking offsets',async t=>{
 const f=await fixture(t);f.control.count=205;const first=await f.request('browse',{});assert.equal(first.value.items.length,80);assert.match(first.value.nextPageToken,/^[\w-]{32}$/);assert.equal(first.value.truncated,false);
 const foreign=await f.request('browse',{pageToken:first.value.nextPageToken},{'x-synthetic-actor':'synthetic-other'});assert.equal(foreign.response.status,409);
 const second=await f.request('browse',{pageToken:first.value.nextPageToken}),third=await f.request('browse',{pageToken:second.value.nextPageToken});assert.equal(second.value.items.length,80);assert.equal(third.value.items.length,45);assert.equal(third.value.nextPageToken,null);assert.equal(f.commands.length,1);assert.equal(f.writes.length,0);
 const all=[...first.value.items,...second.value.items,...third.value.items];assert.equal(new Set(all.map(row=>row.title)).size,205);assert.equal(new Set(all.map(row=>row.selectionToken)).size,205);
 const arbitrary=await f.request('browse',{pageToken:first.value.nextPageToken,offset:160});assert.equal(arbitrary.response.status,400);f.advance(300001);const expired=await f.request('browse',{pageToken:first.value.nextPageToken});assert.equal(expired.response.status,409);
});


test('HA Jellyfin empty-type directories remain browsable and cannot acquire a playback action',async t=>{
 const f=await fixture(t),root=await f.request('browse',{}),folder=root.value.items.find(item=>item.canExpand);assert.ok(folder);assert.equal(folder.canPlay,false);
 const wrong=await f.request('play',{selectionToken:folder.selectionToken});assert.equal(wrong.response.status,400);assert.equal(f.writes.length,0);
 const nested=await f.request('browse',{selectionToken:folder.selectionToken});assert.equal(nested.response.status,200);assert.ok(nested.value.items.some(item=>item.canPlay));assert.equal(f.writes.length,0);
});

test('authenticated HA-resolved Jellyfin video is relayed with a pinned LAN destination and no HA bearer',async t=>{
 const f=await fixture(t,{jellyfin:true}),browse=await f.request('browse',{}),selectionToken=browse.value.items[1].selectionToken,resolved=await f.request('resolve',{selectionToken});assert.equal(resolved.response.status,200);assert.equal(resolved.value.canPreview,true);assert.equal(JSON.stringify(resolved.value).includes('api_key'),false);assert.equal(JSON.stringify(resolved.value).includes('jellyfin.synthetic.test'),false);
 assert.equal(f.relayRequests.length,1);assert.equal(f.relayRequests[0].path,'/jellyfin/System/Info/Public');const response=await fetch(f.appBase+resolved.value.previewUrl,{headers:{Range:'bytes=0-'}});assert.equal(response.status,206);assert.equal(await response.text(),'synthetic-video-bytes');assert.equal(f.relayRequests[1].path,'/jellyfin/Videos/11111111111111111111111111111111/stream');assert.equal(f.writes.length,0);assert.equal(response.headers.get('set-cookie'),null);
 const renewed=await f.media.renew({actorId:'synthetic-owner',entityId,previewToken:resolved.value.previewToken,assertAuthorized:()=>true});assert.equal(renewed.previewUrl,resolved.value.previewUrl);assert.equal(renewed.expiresInMs,300000);
 f.control.redirect=true;const redirect=await fetch(f.appBase+resolved.value.previewUrl);assert.equal(redirect.status,502);assert.equal(redirect.headers.get('location'),null);assert.equal(f.writes.length,0);
});
