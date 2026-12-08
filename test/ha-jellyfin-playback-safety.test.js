// Deliberately fictional LAN fixtures; never read from a deployment.
const syntheticLan1=[10,222,0,9].join('.');
const syntheticLan2=[10,222,0,10].join('.');
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const {createHaMediaAdapter}=require('../lib/adapters/ha-media');
const {createHaMediaService}=require('../lib/services/ha-media');
const guid='8f41da08e64041f487ad0afe274d798a',id='media-source://jellyfin/'+guid,entityId='media_player.synthetic_tv';
function fixture(){
 let clock=1000,sourceToken='synthetic-ha-secret',allowed=true,dnsCalls=0;
 const control={url:'https://synthetic-jellyfin.invalid:8096/jellyfin/Videos/'+guid+'/stream.mp4?static=true&api_key=synthetic-jf-secret',addresses:[{address:syntheticLan2,family:4}],probeStatus:200,streamStatus:200,product:'Jellyfin Server'},requests=[];
 class WS extends EventEmitter{constructor(){super();queueMicrotask(()=>this.emit('message',{data:JSON.stringify({type:'auth_required'})}));}addEventListener(name,fn){this.on(name,fn);}close(){}send(value){const input=JSON.parse(value);queueMicrotask(()=>this.emit('message',{data:JSON.stringify(input.type==='auth'?{type:'auth_ok'}:{type:'result',id:input.id,success:true,result:input.type==='media_source/resolve_media'?{url:control.url,mime_type:'video/mp4'}:{title:'Library',children:[{media_content_id:id,media_content_type:'video/mp4',title:'Synthetic movie',can_expand:false,can_play:true}]}})}));}}
 const adapter=createHaMediaAdapter({getConnection:()=>({url:'http://127.0.0.1:8123',token:sourceToken}),haRequest:async()=>{throw Error('No device access permitted');},WebSocketImpl:WS,now:()=>clock,resolveHost:async host=>{dnsCalls++;return control.dns?control.dns(host):control.addresses;},request:(url,options,callback)=>{
  requests.push({url:new URL(url),options});const req=new EventEmitter();req.destroy=()=>{};req.end=()=>queueMicrotask(()=>{const probe=url.pathname.endsWith('/System/Info/Public'),bytes=Buffer.from(probe?JSON.stringify({ProductName:control.product}):'complete-video-first-bytes');const res=Readable.from([bytes]);res.statusCode=probe?control.probeStatus:control.streamStatus;res.headers={'content-type':probe?'application/json':'video/mp4','content-length':String(bytes.length),location:'http://169.254.169.254/private','set-cookie':'upstream-private'};callback(res);});return req;
 }});
 const media=createHaMediaService({adapter,now:()=>clock});
 const input={actorId:'synthetic-owner',entityId,assertAuthorized:()=>allowed};
 return {adapter,media,input,control,requests,advance:n=>clock+=n,setSource:()=>sourceToken+='changed',revoke:()=>allowed=false,dnsCalls:()=>dnsCalls,resolve:()=>adapter.resolve({entityId,mediaContentId:id}),async ticket(){const b=await media.browse(input);return media.resolve({...input,selectionToken:b.items[0].selectionToken});}};
}
const deny=async job=>{try{const value=await job();assert.equal(value,null);}catch(error){assert.ok(error.code,'Expected bounded media rejection');}};
async function bodyText(result){const parts=[];for await(const part of result.body)parts.push(part);return Buffer.concat(parts).toString();}

test('independent Jellyfin playback exposes opaque URL only; DNS is pinned and HA bearer never crosses origin',async()=>{
 const f=fixture(),ticket=await f.ticket();assert.equal(ticket.canPreview,true);assert.match(ticket.previewUrl,/^\/api\/ha-media\/preview\/[\w-]{32}$/);assert.doesNotMatch(JSON.stringify(ticket),/synthetic-jf|synthetic-ha|api_key|jellyfin.invalid/);
 const response=await f.media.preview({...f.input,previewToken:ticket.previewToken});assert.equal(await bodyText(response),'complete-video-first-bytes');assert.equal(f.requests.length,2);assert.equal(f.dnsCalls(),1);
 for(const r of f.requests){assert.equal(r.options.headers.Authorization,undefined);assert.equal(r.options.agent,false);assert.equal(r.options.servername,'synthetic-jellyfin.invalid');let actual;r.options.lookup('synthetic-jellyfin.invalid',{all:true},(error,rows)=>{assert.equal(error,null);actual=rows;});assert.deepEqual(actual,[{address:syntheticLan2,family:4}]);}
 assert.equal(f.requests[0].url.search,'');assert.equal(response.headers.Location,undefined);assert.equal(response.headers['Set-Cookie'],undefined);
});
test('resolve provenance rejects copied, forged, changed, expired or other-source data before DNS',async()=>{
 for(const kind of ['copied','forged','mutated','expired','source','id']){const f=fixture();let resolved=await f.resolve(),mediaContentId=id;if(kind==='copied')resolved={...resolved};if(kind==='forged')resolved={url:f.control.url};if(kind==='mutated')resolved.url='http://169.254.169.254/private';if(kind==='expired')f.advance(60000);if(kind==='source')f.setSource();if(kind==='id')mediaContentId='media-source://jellyfin/'+'1'.repeat(32);await deny(()=>f.adapter.preparePreview({resolved,mediaContentId}));assert.equal(f.dnsCalls(),0,kind);assert.equal(f.requests.length,0,kind);}
});
test('private target descriptor cannot be forged and raw external URLs remain unsupported',async()=>{
 const f=fixture();for(const value of [f.control.url,{url:f.control.url},'http://127.0.0.1:8096/media/clip.mp4'])assert.throws(()=>f.adapter.preview(value));assert.equal(f.requests.length,0);assert.ok(f.adapter.safePreviewUrl('http://127.0.0.1:8123/media/clip.mp4'));assert.equal(f.adapter.safePreviewUrl('http://127.0.0.1:8096/media/clip.mp4'),null);
});
test('unsafe DNS addresses, mapped addresses and mixed DNS answers never trigger outbound requests',async()=>{
 const unsafe=['127.0.0.1','169.254.169.254','100.100.100.200','0.0.0.0','224.0.0.1','255.255.255.255','192.0.0.1','198.18.0.1','::1','::','fe80::1','ff02::1','::ffff:127.0.0.1','::ffff:'+syntheticLan1,'fd00:ec2::254','2001:db8::1','2002:7f00:1::'];
 for(const address of unsafe){for(const mixed of [false,true]){const f=fixture();f.control.addresses=[...(mixed?[{address:syntheticLan2,family:4}]:[]),{address,family:address.includes(':')?6:4}];const resolved=await f.resolve();await deny(()=>f.adapter.preparePreview({resolved,mediaContentId:id}));assert.equal(f.requests.length,0,address);}}
});
test('URL authority, normalized numeric loopback, encoded traversal, path and content binding block SSRF',async()=>{
 const f0=fixture(),valid=f0.control.url;const urls=['http://127.1','http://2130706433','http://0x7f000001','http://[::1]'].map(base=>base+'/Videos/'+guid+'/stream?static=true');urls.push(valid.replace('https://','ftp://'),valid.replace('https://','https://USER:PASSWORD@'),valid.replace('/jellyfin/Videos/','/jellyfin/%2e%2e/Videos/'),valid.replace(guid,'1'.repeat(32)),valid.replace('static=true','static=false'),valid+'&redirect=http://metadata',valid.replace('/stream.mp4','/arbitrary'),valid.replace(':8096',':22'));
 for(const url of urls){const f=fixture();f.control.url=url;const resolved=await f.resolve();await deny(()=>f.adapter.preparePreview({resolved,mediaContentId:id}));assert.equal(f.requests.length,0,url);}
});
test('DNS rebinding cannot alter pinned address after trusted target is prepared',async()=>{
 const f=fixture(),ticket=await f.ticket();f.control.addresses=[{address:'169.254.169.254',family:4}];await bodyText(await f.media.preview({...f.input,previewToken:ticket.previewToken}));assert.equal(f.dnsCalls(),1);const stream=f.requests[1];let address;stream.options.lookup('synthetic-jellyfin.invalid',{},(_e,a)=>address=a);assert.equal(address,syntheticLan2);assert.equal(stream.options.rejectUnauthorized,undefined);
});
test('probe and stream redirects are rejected without following their Location',async()=>{
 for(const stage of ['probe','stream']){const f=fixture();if(stage==='probe'){f.control.probeStatus=302;await assert.rejects(f.ticket());assert.equal(f.requests.length,1);}else{const ticket=await f.ticket();f.control.streamStatus=302;await assert.rejects(f.media.preview({...f.input,previewToken:ticket.previewToken}));assert.equal(f.requests.length,2);}assert.ok(f.requests.every(r=>r.url.hostname==='synthetic-jellyfin.invalid'));}
 const f=fixture();f.control.product='Other server';await assert.rejects(f.ticket());assert.equal(f.requests.length,1);
});
test('logout or HA source change while DNS is pending prevents the next outbound probe',async()=>{
 for(const action of ['revoke','setSource']){const f=fixture();let finish,started;const pending=new Promise(r=>started=r);f.control.dns=()=>{started();return new Promise(r=>finish=r);};const job=f.ticket();await pending;f[action]();finish(f.control.addresses);await assert.rejects(job);assert.equal(f.requests.length,0);}
});
test('renewal stays scoped to actor/entity/source and cannot revive expired credentials',async()=>{
 for(const change of ['actor','entity','source','revoke','expired']){const f=fixture(),ticket=await f.ticket();const input={...f.input,previewToken:ticket.previewToken};if(change==='actor')input.actorId='other';if(change==='entity')input.entityId='media_player.other';if(change==='source')f.setSource();if(change==='revoke')f.revoke();if(change==='expired')f.advance(300000);assert.throws(()=>f.media.renew(input));assert.equal(f.requests.length,1);}
});
test('renewal extends original stream fence without outbound I/O, but enforces immutable four-hour cap',async()=>{
 const f=fixture(),ticket=await f.ticket(),input={...f.input,previewToken:ticket.previewToken};let streamFence;const original=f.adapter.preview;f.adapter.preview=(_target,options)=>{streamFence=options.assertAuthorized;return Promise.resolve({});};await f.media.preview(input);f.advance(240000);assert.equal(f.media.renew(input).expiresInMs,300000);f.advance(120000);assert.doesNotThrow(streamFence);
 let elapsed=360000;while(elapsed+240000<14400000){f.media.renew(input);f.advance(240000);elapsed+=240000;}const final=f.media.renew(input);assert.equal(final.expiresInMs,14400000-elapsed);f.advance(final.expiresInMs);assert.throws(()=>f.media.renew(input));assert.throws(streamFence);assert.equal(f.requests.length,1);f.adapter.preview=original;
});
