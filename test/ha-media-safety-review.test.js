const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {createHaMediaService}=require('../lib/services/ha-media');
const {createHaMediaAdapter}=require('../lib/adapters/ha-media');
const TARGET='media_player.synthetic_review_tv';
const ITEM='media-source://jellyfin/synthetic-server/synthetic-item';
const row=()=>({entity_id:TARGET,state:'on',last_updated:new Date(1000).toISOString(),attributes:{device_class:'tv',supported_features:512,media_title:'Synthetic title',media_duration:180,media_position:10}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(){
 const counters={browse:0,resolve:0,state:0,play:0,preview:0};
 let source='synthetic-source-a',allowed=true,clock=1000;
 const adapter={sourceKey:()=>source,
  browse:async()=>{counters.browse++;return {title:'Synthetic library',children:[{title:'Synthetic movie',media_content_id:ITEM,media_content_type:'movie',media_class:'movie',can_play:true,can_expand:false},{title:'Synthetic folder',media_content_id:'media-source://jellyfin/synthetic-server/folder',media_content_type:'directory',can_expand:true,can_play:false}]};},
  resolve:async()=>{counters.resolve++;return {url:'https://synthetic-ha.invalid/media/local/synthetic.mp4?authSig=synthetic-secret',mime_type:'video/mp4'};},
  state:async()=>{counters.state++;return row();},
  play:async()=>{counters.play++;return [];},
  safePreviewUrl:url=>typeof url==='string'&&url.startsWith('https://synthetic-ha.invalid/media/')?url:null,
  preview:async()=>{counters.preview++;return {};},
 };
 const media=createHaMediaService({adapter,now:()=>clock,ttlMs:300000});
 const input={actorId:'synthetic-owner',entityId:TARGET,assertAuthorized:()=>allowed};
 return {adapter,media,input,counters,setSource:value=>source=value,setAllowed:value=>allowed=value,setClock:value=>clock=value,
  async leaf(){const result=await media.browse(input);return {...input,selectionToken:result.items.find(item=>item.canPlay).selectionToken};}};
}

test('media browsing, resolving and status are read-only and do not expose signed preview URLs',async()=>{
 const f=fixture(),leaf=await f.leaf();
 const resolved=await f.media.resolve(leaf),state=await f.media.state(f.input);
 assert.equal(resolved.canPreview,true);assert.match(resolved.previewUrl,/^\/api\/ha-media\/preview\/[A-Za-z0-9_-]{32}$/);
 assert.equal(resolved.isScreenMirror,false);assert.equal(state.isScreenMirror,false);
 assert.doesNotMatch(JSON.stringify({resolved,state}),/authSig|synthetic-secret|media-source:\/\//);
 assert.equal(f.counters.play,0);
});

test('selection tickets are bound to actor and target and are not raw media URLs',async()=>{
 const f=fixture(),leaf=await f.leaf();
 assert.match(leaf.selectionToken,/^[A-Za-z0-9_-]{32}$/);
 for(const bad of [{actorId:'synthetic-other-owner'},{entityId:'media_player.synthetic_other_tv'},{selectionToken:'https://synthetic-ha.invalid/media/local/synthetic.mp4'}]){
  await assert.rejects(f.media.play({...leaf,...bad}),e=>e.status===409);
 }
 assert.equal(f.counters.play,0);assert.equal(f.counters.state,0);
});

test('source changes and expiry invalidate old selections before any playback dispatch',async()=>{
 const f=fixture(),leaf=await f.leaf();f.setSource('synthetic-source-b');
 await assert.rejects(f.media.play(leaf),e=>e.status===409);assert.equal(f.counters.play,0);
 const current=await f.leaf();f.setClock(301001);
 await assert.rejects(f.media.play(current),e=>e.status===409);assert.equal(f.counters.play,0);
});

test('a delayed browse cannot deliver old-source results after switching homes or losing authorization',async()=>{
 for(const change of ['source','authorization']){
  const f=fixture(),gate=deferred();f.adapter.browse=()=>gate.promise;
  const result=f.media.browse(f.input);
  if(change==='source')f.setSource('synthetic-source-b');else f.setAllowed(false);
  gate.resolve({title:'Old private source',children:[{media_content_id:ITEM,media_content_type:'movie',title:'Old movie',can_play:true}]});
  await assert.rejects(result,e=>e.status===(change==='source'?409:403));assert.equal(f.counters.play,0);
 }
});

test('the media service requires an explicit synchronous authorization result before network work',async()=>{
 for(const assertAuthorized of [()=>undefined,()=>Promise.resolve(true),()=>false]){
  const f=fixture();await assert.rejects(f.media.browse({...f.input,assertAuthorized}),e=>e.status===403);assert.equal(f.counters.browse,0);
 }
});

test('fresh target capability is rechecked and a wrong entity cannot authorize playback',async()=>{
 for(const invalid of [{entity_id:'media_player.synthetic_other_tv'},{attributes:{supported_features:0}},{state:'unavailable'}]){
  const f=fixture(),leaf=await f.leaf();f.adapter.state=async()=>({...row(),...invalid});
  await assert.rejects(f.media.play(leaf));assert.equal(f.counters.play,0);
 }
});

test('authorization or source changes during target state read prevent dispatch',async()=>{
 for(const change of ['source','authorization']){
  const f=fixture(),leaf=await f.leaf(),gate=deferred();f.adapter.state=()=>gate.promise;
  const result=f.media.play(leaf);if(change==='source')f.setSource('synthetic-source-b');else f.setAllowed(false);gate.resolve(row());
  await assert.rejects(result,e=>e.status===(change==='source'?409:403));assert.equal(f.counters.play,0);
 }
});

test('two simultaneous clicks consume a playback ticket only once',async()=>{
 const f=fixture(),leaf=await f.leaf();
 const results=await Promise.allSettled([f.media.play(leaf),f.media.play(leaf)]);
 assert.equal(f.counters.play,1);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const accepted=results.find(r=>r.status==='fulfilled').value;assert.equal(accepted.accepted,true);assert.equal(accepted.verified,false);assert.equal(accepted.retryAllowed,false);
 await assert.rejects(f.media.play(leaf),e=>e.status===409);assert.equal(f.counters.play,1);
});

test('a dispatched failure or source change never permits reuse or automatic retry',async()=>{
 for(const outcome of ['network','source']){
  const f=fixture(),leaf=await f.leaf();f.adapter.play=async()=>{f.counters.play++;if(outcome==='source')f.setSource('synthetic-source-b');else throw Error('upstream synthetic-secret url=http://synthetic-private.invalid');};
  await assert.rejects(f.media.play(leaf),e=>{assert.equal(e.retryAllowed,false);assert.equal(e.verified,false);assert.doesNotMatch(e.message,/synthetic-secret|synthetic-private/);return true;});
  await assert.rejects(f.media.play(leaf));assert.equal(f.counters.play,1);
 }
});

test('untrusted browse IDs and external or unsupported preview streams remain local fallbacks',async()=>{
 const f=fixture();f.adapter.browse=async()=>({title:'Synthetic',children:[{title:'External',media_content_id:'http://synthetic-private.invalid/file?token=synthetic-secret',media_content_type:'movie',can_play:true}]});
 assert.deepEqual((await f.media.browse(f.input)).items,[]);
 f.adapter.browse=async()=>({title:'Synthetic',children:[{title:'Valid',media_content_id:ITEM,media_content_type:'movie',can_play:true}]});const leaf=await f.leaf();
 for(const resolved of [{url:'https://synthetic-external.invalid/video?api_key=synthetic-secret',mime_type:'video/mp4'},{url:'https://synthetic-ha.invalid/media/local/synthetic.m3u8?authSig=synthetic-secret',mime_type:'application/vnd.apple.mpegurl'}]){
  f.adapter.resolve=async()=>resolved;const answer=await f.media.resolve(leaf);assert.equal(answer.canPreview,false);assert.equal(answer.previewMode,'local-animation');assert.doesNotMatch(JSON.stringify(answer),/synthetic-secret|synthetic-external/);
 }
 assert.equal(f.counters.play,0);
});

async function server(t,handler){
 const app=http.createServer(handler);await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{app.closeAllConnections();await new Promise(resolve=>app.close(resolve));});return {app,base:'http://127.0.0.1:'+app.address().port};
}

test('preview URL validation permits only configured HA media paths and rejects encoded traversal',()=>{
 const adapter=createHaMediaAdapter({getConnection:()=>({url:'http://synthetic-ha.invalid/ha',token:'synthetic-token'}),haRequest:async()=>{throw Error('Unexpected HTTP');}});
 assert.equal(adapter.safePreviewUrl('/ha/media/local/synthetic.mp4?authSig=synthetic-secret'),'http://synthetic-ha.invalid/ha/media/local/synthetic.mp4?authSig=synthetic-secret');
 for(const url of ['https://synthetic-ha.invalid/ha/media/file.mp4','http://synthetic-other.invalid/ha/media/file.mp4','http://USER:PASSWORD@synthetic-ha.invalid/ha/media/file.mp4','/ha/api/config','/ha/media/%252e%252e/api/config','/ha/media/%2fapi/config','/ha/media/%5capi/config','/ha/media/../api/config','/ha/media/file.mp4#synthetic-secret'])assert.equal(adapter.safePreviewUrl(url),null,url);
});

test('preview streams preserve initial bytes and strip upstream cookies and redirects',async t=>{
 const content=Buffer.from('synthetic complete first media block');let hits=0;
 const upstream=await server(t,(_req,res)=>{hits++;res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':content.length,'Set-Cookie':'synthetic-secret=1','Location':'http://synthetic-external.invalid/private'});res.end(content);});
 const adapter=createHaMediaAdapter({getConnection:()=>({url:upstream.base,token:'synthetic-ha-token'}),haRequest:async()=>{throw Error('Unexpected service call');}});
 const response=await adapter.preview(upstream.base+'/media/local/synthetic.mp4',{assertAuthorized:()=>true});
 // Delay attachment intentionally: no first chunk may disappear while awaiting route checks.
 await new Promise(resolve=>setImmediate(resolve));const chunks=[];for await(const bytes of response.body)chunks.push(bytes);
 assert.deepEqual(Buffer.concat(chunks),content);assert.equal(hits,1);assert.equal(response.headers['Set-Cookie'],undefined);assert.equal(response.headers.Location,undefined);
});

test('preview rejects redirects and malformed ranges without following another origin',async t=>{
 let trapped=0,hits=0;const trap=await server(t,(_req,res)=>{trapped++;res.end('synthetic-secret');});
 const upstream=await server(t,(_req,res)=>{hits++;res.writeHead(302,{Location:trap.base+'/private'});res.end();});
 const adapter=createHaMediaAdapter({getConnection:()=>({url:upstream.base,token:'synthetic-ha-token'}),haRequest:async()=>{throw Error('Unexpected service call');}});
 for(const range of ['bytes=0-1,3-4','bytes=-500','bytes=9007199254740992-'])await assert.rejects(async()=>adapter.preview(upstream.base+'/media/local/synthetic.mp4',{range,assertAuthorized:()=>true}),e=>e.status===416);
 assert.equal(hits,0);await assert.rejects(adapter.preview(upstream.base+'/media/local/synthetic.mp4',{assertAuthorized:()=>true}));assert.equal(hits,1);assert.equal(trapped,0);
});

test('preview stops delivering new chunks after authorization is revoked',async t=>{
 const gate=deferred();let allowed=true;
 const upstream=await server(t,async(_req,res)=>{res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':8});res.write('safe');await gate.promise;res.end('stop');});
 t.after(()=>gate.resolve());
 const adapter=createHaMediaAdapter({getConnection:()=>({url:upstream.base,token:'synthetic-ha-token'}),haRequest:async()=>{throw Error('Unexpected service call');}});
 const response=await adapter.preview(upstream.base+'/media/local/synthetic.mp4',{assertAuthorized:()=>{if(!allowed)throw Error('synthetic authorization revoked');return true;}}),stream=response.body[Symbol.asyncIterator]();
 const first=await stream.next();assert.equal(first.value.toString(),'safe');allowed=false;gate.resolve();await assert.rejects(stream.next());
});
