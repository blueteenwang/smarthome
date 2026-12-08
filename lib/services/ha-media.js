const {randomBytes}=require('node:crypto');
function error(code,status=400,extra={}){return Object.assign(new Error(code),{code,status,...extra});}
const text=(value,max=160)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').replace(/https?:\/\/\S+/gi,'[链接]').slice(0,max):'';
const number=value=>Number.isFinite(value)&&value>=0&&value<=604800?value:null;
const safeId=value=>typeof value==='string'&&value.length>0&&value.length<=2048&&!/[?&#@\s]/.test(value)&&!/%(?:2f|3a|3f|26|23|40)/i.test(value)&&(value.startsWith('media-source://jellyfin/')||value==='media-source://jellyfin'||/^[a-zA-Z0-9_:/.-]{1,256}$/.test(value)&&!value.includes('://')&&!value.startsWith('/'));
function playback(row,now){
  const a=row?.attributes||{},state=['playing','paused','idle','off','on','standby','buffering','unavailable','unknown'].includes(row?.state)?row.state:'unknown';
  const timestamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&Date.parse(value)<=now+300000?new Date(value).toISOString():null;
  return {state,available:row?.available!==false&&!['unknown','unavailable'].includes(state),title:text(a.media_title),source:text(a.source,120),contentType:text(a.media_content_type,80),duration:number(a.media_duration),position:number(a.media_position),positionUpdatedAt:timestamp(a.media_position_updated_at),updatedAt:timestamp(row?.last_updated),observedAt:new Date(now).toISOString(),canPlayMedia:Number.isSafeInteger(a.supported_features)&&a.supported_features>=0&&Boolean(a.supported_features&512),previewMode:'local-animation',isScreenMirror:false};
}
function createHaMediaService({adapter,now=Date.now,ttlMs=300000,maxSelections=512}={}){
  if(!adapter)throw Error('ha_media_adapter_required');
  if(!Number.isSafeInteger(ttlMs)||ttlMs<1||ttlMs>1800000||!Number.isSafeInteger(maxSelections)||maxSelections<1||maxSelections>2048)throw Error('ha_media_invalid_limits');
  const selections=new Map(),previews=new Map(),directories=new Map(),pages=new Map();let source=null;
  function prune(){for(const store of [selections,previews,pages]){for(const [key,row]of store)if(row.expires<=now())store.delete(key);while(store.size>=maxSelections)store.delete(store.keys().next().value);}for(const [key,row]of directories)if(row.expires<=now())directories.delete(key);}
  function guard(input){
    const allowed=typeof input.assertAuthorized==='function'?input.assertAuthorized():false;if(allowed?.then)allowed.catch?.(()=>{});if(allowed!==true)throw error('ha_media_forbidden',403);
    if(typeof input.actorId!=='string'||!input.actorId||!/^media_player\.[a-z0-9_]+$/.test(input.entityId||''))throw error('ha_media_invalid_target');
    if(input.signal?.aborted)throw error('ha_media_cancelled',499);
    const key=adapter.sourceKey();if(source!==key){source=key;selections.clear();previews.clear();directories.clear();pages.clear();}return key;
  }
  function fence(input,key){const current=guard(input);if(current!==key)throw error('ha_media_source_changed',409);}
  function entry(input,key){const row=selections.get(input.selectionToken);if(!row||row.expires<=now()||row.actorId!==input.actorId||row.entityId!==input.entityId||row.sourceKey!==key)throw error('ha_media_selection_expired',409);return row;}
  function token(store,input,key,values){prune();const id=randomBytes(24).toString('base64url');store.set(id,{...values,actorId:input.actorId,entityId:input.entityId,sourceKey:key,issuedAt:now(),expires:now()+ttlMs});return id;}
  function item(row,input,key,provider){
    if(!row||!safeId(row.media_content_id))return null;
    const canExpand=row.can_expand===true,canPlay=row.can_play===true&&!canExpand;
    // HA Jellyfin browse directories legitimately carry an empty content type.
    // Only expandable folders may use it; playback still requires a bounded type.
    if(typeof row.media_content_type!=='string'||!(canExpand&&row.media_content_type===''||/^[-a-zA-Z0-9_+./]{1,120}$/.test(row.media_content_type))||row.media_content_type.includes('://'))return null;
    if(!canExpand&&!canPlay)return null;
    return {selectionToken:token(selections,input,key,{id:row.media_content_id,type:row.media_content_type,source:provider,canExpand,canPlay}),title:text(row.title)||'未命名媒体',mediaClass:text(row.media_class,40),canExpand,canPlay};
  }
  async function readState(input,key){const row=await adapter.state(input.entityId);fence(input,key);if(row?.entity_id!==input.entityId)throw error('ha_media_wrong_target',502);return row;}
  async function state(input){const key=guard(input),row=await readState(input,key);return playback(row,now());}
  function directoryPage(input,key,directoryId,offset){
    const directory=directories.get(directoryId);
    if(!directory||directory.expires<=now()||directory.actorId!==input.actorId||directory.entityId!==input.entityId||directory.sourceKey!==key)throw error('ha_media_page_expired',409);
    const items=directory.children.slice(offset,offset+80).map(row=>item(row,input,key,directory.provider)).filter(Boolean),more=offset+80<directory.children.length;
    const nextPageToken=more?token(pages,input,key,{directoryId,offset:offset+80}):null;
    return {title:directory.title,source:directory.provider,items,nextPageToken,truncated:false,isScreenMirror:false};
  }
  async function browse(input){
    const key=guard(input);prune();
    if(input.pageToken){
      if(input.selectionToken)throw error('ha_media_invalid_input');
      const page=pages.get(input.pageToken);
      if(!page||page.expires<=now()||page.actorId!==input.actorId||page.entityId!==input.entityId||page.sourceKey!==key)throw error('ha_media_page_expired',409);
      return directoryPage(input,key,page.directoryId,page.offset);
    }
    let provider=input.source||'jellyfin',selected;
    if(input.selectionToken){selected=entry(input,key);if(!selected.canExpand)throw error('ha_media_not_a_folder');provider=selected.source;}
    if(!['jellyfin','player'].includes(provider))throw error('ha_media_invalid_source');
    const result=await adapter.browse({entityId:input.entityId,source:provider,mediaContentId:selected?.id,mediaContentType:selected?.type},{signal:input.signal});fence(input,key);
    if(!result||!Array.isArray(result.children))throw error('ha_media_not_supported',502);
    const bytes=Buffer.byteLength(JSON.stringify(result.children));if(bytes>1024*1024)throw error('ha_media_directory_too_large',422);
    while(directories.size>=48||[...directories.values()].reduce((sum,row)=>sum+row.bytes,0)+bytes>8*1024*1024)directories.delete(directories.keys().next().value);
    const directoryId=randomBytes(24).toString('base64url');directories.set(directoryId,{children:result.children,bytes,title:text(result.title)||'媒体库',provider,folder:selected?.id||null,actorId:input.actorId,entityId:input.entityId,sourceKey:key,expires:now()+ttlMs});
    return directoryPage(input,key,directoryId,0);
  }
  async function resolve(input){
    const key=guard(input),selected=entry(input,key);if(!selected.canPlay)throw error('ha_media_not_playable');
    if(!selected.id.startsWith('media-source://jellyfin/'))return {canPreview:false,previewMode:'local-animation',isScreenMirror:false,reason:'ha_media_browser_stream_unavailable'};
    const result=await adapter.resolve({entityId:input.entityId,mediaContentId:selected.id},{signal:input.signal});fence(input,key);entry(input,key);
    const mime=typeof result?.mime_type==='string'?result.mime_type.split(';')[0].trim().toLowerCase():'';
    if(!['video/mp4','video/webm'].includes(mime))return {canPreview:false,previewMode:'local-animation',isScreenMirror:false,reason:'ha_media_browser_stream_unavailable'};
    const url=adapter.preparePreview?await adapter.preparePreview({resolved:result,mediaContentId:selected.id},{signal:input.signal,assertAuthorized:()=>{fence(input,key);return true;}}):adapter.safePreviewUrl(result?.url);fence(input,key);entry(input,key);
    if(!url)return {canPreview:false,previewMode:'local-animation',isScreenMirror:false,reason:'ha_media_browser_stream_unavailable'};
    const previewToken=token(previews,input,key,{url});return {canPreview:true,previewMode:'video',isScreenMirror:false,previewToken,previewUrl:'/api/ha-media/preview/'+previewToken};
  }
  async function prepare(input){
    const key=guard(input),selected=entry(input,key);if(!selected.canPlay||!safeId(selected.id))throw error('ha_media_not_playable');
    const raw=await readState(input,key);entry(input,key);const current=playback(raw,now());
    if(!current.available||!current.canPlayMedia)throw error('ha_media_player_not_ready',409);
    return {key,selected,current};
  }
  async function preparePlay(input){const {selected}=await prepare(input);return {domain:'media_player',service:'play_media',body:{entity_id:input.entityId,media_content_id:selected.id,media_content_type:selected.type}};}
  async function play(input){
    const {key,selected}=await prepare(input);fence(input,key);entry(input,key);selections.delete(input.selectionToken);
    let accepted=false;
    try{await adapter.play({entityId:input.entityId,mediaContentId:selected.id,mediaContentType:selected.type});accepted=true;fence(input,key);}
    catch(cause){throw error(accepted?'ha_media_accepted_status_unavailable':'ha_media_play_uncertain',accepted?409:502,{accepted:accepted?true:null,verified:false,retryAllowed:false});}
    let current=null;try{current=await state(input);}catch{fence(input,key);}
    fence(input,key);return {accepted:true,verified:false,retryAllowed:false,state:current};
  }
  function renew(input){
    const row=previews.get(input.previewToken);if(!row||row.entityId!==input.entityId)throw error('ha_media_preview_expired',410);
    const key=guard(input);
    if(row.actorId!==input.actorId||row.sourceKey!==key||row.expires<=now()||row.issuedAt+4*60*60*1000<=now())throw error('ha_media_preview_expired',410);
    row.expires=Math.min(now()+ttlMs,row.issuedAt+4*60*60*1000);
    return {previewUrl:'/api/ha-media/preview/'+input.previewToken,expiresInMs:row.expires-now(),previewMode:'video',isScreenMirror:false};
  }
  async function preview(input){
    const row=previews.get(input.previewToken);if(!row)throw error('ha_media_preview_expired',410);
    const scoped={...input,entityId:row.entityId},key=guard(scoped);
    if(row.actorId!==input.actorId||row.sourceKey!==key||row.expires<=now())throw error('ha_media_preview_expired',410);
    return adapter.preview(row.url,{range:input.range,method:input.method,signal:input.signal,assertAuthorized:()=>{fence(scoped,key);if(row.expires<=now())throw error('ha_media_preview_expired',410);}});
  }
  return {state,browse,resolve,preparePlay,play,preview,renew};
}
module.exports={createHaMediaService};
