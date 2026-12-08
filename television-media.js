/* Television media UI shares the existing device drawer and HA connection. */
(function(root){
 const clean=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').replace(/https?:\/\/\S+/gi,'[链接]').slice(0,160):'';
 const labels={playing:'正在播放',paused:'已暂停',idle:'电视已开机',on:'电视已开机',off:'电视已关机',standby:'待机',buffering:'正在缓冲',unavailable:'播放状态不可用',unknown:'播放状态待确认'};
 const clock=value=>{const seconds=Math.max(0,Math.floor(value||0)),m=Math.floor(seconds/60),s=seconds%60;return m>=60?Math.floor(m/60)+':'+String(m%60).padStart(2,'0')+':'+String(s).padStart(2,'0'):m+':'+String(s).padStart(2,'0');};
 function playback(device,remote,now=Date.now()){
  const at=device?.stateObservation?.confirmedAt??device?.observationAt;
  const remoteAt=Date.parse(remote?.observedAt);
  const deviceFresh=device?.available!==false&&device?.stateObservation?.status!=='stale'&&Number.isFinite(at)&&at<=now&&now-at<=60000;
  const remoteFresh=Number.isFinite(remoteAt)&&remoteAt<=now&&now-remoteAt<=60000;
  let row,attributes;
  // A newer unavailable observation must not be masked by an older successful read.
  if(!deviceFresh&&Number.isFinite(at)&&at<=now&&(!remoteFresh||at>=remoteAt))return {state:'unknown',label:labels.unknown,title:'',position:null,duration:null,available:false};
  if(remoteFresh&&(!deviceFresh||remoteAt>at)){row=remote;attributes={media_title:remote.title,media_duration:remote.duration,media_position:remote.position,media_position_updated_at:remote.positionUpdatedAt};}
  else if(deviceFresh){row=device;attributes=device.attributes||{};}
  else return {state:'unknown',label:labels.unknown,title:'',position:null,duration:null,available:false};
  const state=Object.hasOwn(labels,row.state)?row.state:'unknown',duration=Number.isFinite(attributes.media_duration)&&attributes.media_duration>=0?attributes.media_duration:null;
  let position=Number.isFinite(attributes.media_position)&&attributes.media_position>=0?attributes.media_position:null;
  const updated=Date.parse(attributes.media_position_updated_at);
  if(state==='playing'&&position!==null&&Number.isFinite(updated)&&updated<=now)position+=Math.min(604800,(now-updated)/1000);
  if(position!==null&&duration!==null)position=Math.min(position,duration);
  return {state,label:labels[state],title:clean(attributes.media_title),position,duration,available:!['unknown','unavailable'].includes(state)};
 }
 const messages={ha_media_forbidden:'登录或权限已变化，请重新登录。',ha_media_source_changed:'家庭连接已变化，请重新读取媒体库。',ha_media_page_expired:'媒体列表已过期，请点重新读取。',ha_media_directory_too_large:'目录过大，请在 HA 中缩小分类后重试。',ha_media_selection_expired:'媒体列表已过期，请重新读取。',ha_media_preview_expired:'预览已过期，请重新选择内容。',ha_media_not_supported:'这台设备暂不支持选择内容播放。',ha_media_unavailable:'HA 暂未提供此媒体来源，请检查 Jellyfin 连接或重试。',ha_media_timeout:'读取媒体超时，可稍后重试。',ha_media_invalid_target:'当前设备已不可用。'};
 function create({request,getDevice,refresh,onBusy=()=>{}}){
  let id=null,epoch=0,node=null,remote=null,timer=null,browsing=false,playing=false,history=[],current=null,nextPage=null,video=null,items=[],previewVersion=0;
  const requests=new Set(),consumed=new Set();let ui={};
  const owns=version=>version===epoch&&id!==null;
  const notifyPreview=element=>root.dispatchEvent(new CustomEvent('homesense-tv-preview',{detail:{entityId:id,video:element,isMirror:false}}));
  function stopPreview(){previewVersion++;if(video){video.pause();notifyPreview(null);video.removeAttribute('src');video.load?.();video.hidden=true;video=null;}}
  function close(){const previous=id;epoch++;for(const controller of requests)controller.abort();requests.clear();clearInterval(timer);timer=null;stopPreview();if(playing&&previous)onBusy(previous,false,{cancelled:true});id=null;node=null;remote=null;ui={};items=[];current=null;nextPage=null;history=[];playing=false;browsing=false;consumed.clear();}
  function info(text,error=false){if(ui.status){ui.status.textContent=text;ui.status.dataset.error=String(error);}}
  async function api(action,body){const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);timeout?.unref?.();requests.add(controller);try{return await request('/api/ha-media/'+action,{...(action.startsWith('state?')?{}:{method:'POST',body:JSON.stringify(body)}),signal:controller.signal});}finally{clearTimeout(timeout);requests.delete(controller);}}
  function update(device=getDevice(id)){
   if(!node||!id)return;const state=playback(device,remote);
   const active=!['off','standby','unknown','unavailable'].includes(state.state);
   ui.heading.textContent=state.label+(active&&state.title?' · '+state.title:'');
   ui.progress.hidden=!active||state.position===null||state.duration===null||state.duration<=0;
   if(!ui.progress.hidden){ui.progress.max=state.duration;ui.progress.value=state.position;ui.time.textContent=clock(state.position)+' / '+clock(state.duration);}else ui.time.textContent='';
   if(video&&['off','standby','unknown','unavailable','paused'].includes(state.state))video.pause();
   node.querySelectorAll('[data-media-play]').forEach(button=>{button.disabled=playing||!canPlay()||consumed.has(button.dataset.mediaPlay);});
  }
  function observe(device){
   if(!id||device?.entity_id!==id)return;
   const a=device.attributes||{};
   remote={state:device.state,title:a.media_title,duration:a.media_duration,position:a.media_position,positionUpdatedAt:a.media_position_updated_at,observedAt:new Date().toISOString()};
   update(device);
  }
  function errors(error,{play=false}={}){
   const text=messages[error?.message]||'暂时无法完成，请稍后重试。';
   info(play?'播放请求结果待确认，请先刷新设备状态。':text,true);
   if(/forbidden|source_changed/.test(error?.message||'')){stopPreview();items=[];ui.list?.replaceChildren();nextPage=null;}
  }
  function canPlay(){const features=getDevice(id)?.attributes?.supported_features;return playback(getDevice(id),remote).available&&Number.isSafeInteger(features)&&Boolean(features&512);}
  function renderItems(){
   ui.list.replaceChildren();const state=playback(getDevice(id),remote);
   for(const item of items){
    const row=document.createElement('div');row.className='tv-media-item';const title=document.createElement('span');title.textContent=clean(item.title)||'未命名媒体';row.append(title);
    if(item.canExpand){const button=document.createElement('button');button.type='button';button.textContent='打开';button.setAttribute('aria-label','打开 '+title.textContent);button.onclick=()=>browse(item.selectionToken);row.append(button);}
    else if(item.canPlay){
     const preview=document.createElement('button');preview.type='button';const in3D=document.documentElement?.dataset?.view==='home3d';preview.textContent=in3D?'在3D屏幕播放':'预览';preview.setAttribute('aria-label',preview.textContent+' '+title.textContent);preview.onclick=()=>in3D?playIn3D(item):previewItem(item);row.append(preview);
     const play=document.createElement('button');play.type='button';play.textContent='在电视播放';play.setAttribute('aria-label','在电视播放 '+title.textContent);play.dataset.mediaPlay=item.selectionToken;play.disabled=playing||!canPlay()||consumed.has(item.selectionToken);play.onclick=()=>playItem(item);row.append(play);
    }
    ui.list.append(row);
   }
   ui.more.hidden=!nextPage;ui.back.disabled=browsing||history.length===0;ui.reload.disabled=browsing;ui.more.disabled=browsing;ui.source.disabled=browsing||playing;
  }
  async function browse(selectionToken=null,{append=false,back=false,up=false}={}){
   if(browsing||!id)return;const version=epoch;browsing=true;info('正在读取媒体库…');renderItems();
   try{
    const body={entityId:id,source:ui.source.value};if(append)body.pageToken=nextPage;else if(selectionToken)body.selectionToken=selectionToken;
    const result=await api('browse',body);if(!owns(version))return;
    if(!append){if(up)history.pop();else if(selectionToken&&!back)history.push(current);current=selectionToken;items=[];}
    items.push(...(Array.isArray(result.items)?result.items:[]));nextPage=result.nextPageToken||null;
    ui.folder.textContent=clean(result.title)||'媒体库';
    info(result.truncated&&!nextPage?'目录超过读取上限，请在 HA 中缩小分类后重试。':items.length?'选择内容预览，或发送到这台电视。':'此目录暂无可用内容。');
   }catch(error){if(owns(version))errors(error);}
   finally{if(owns(version)){browsing=false;renderItems();}}
  }
  function playIn3D(item){
   const event=new CustomEvent('homesense-tv-play',{cancelable:true,detail:{entityId:id,selectionToken:item.selectionToken,title:clean(item.title)}});
   if(root.dispatchEvent(event)===false){const dialog=document.querySelector?.('#deviceBackdrop');if(dialog)root.HomeUI.close(dialog);}
   else info('请先将电视放入 3D 布局，再选择播放。',true);
  }
  async function previewItem(item){
   const version=epoch;stopPreview();const job=previewVersion;info('正在准备内容预览…');
   try{
    const result=await api('resolve',{entityId:id,selectionToken:item.selectionToken});if(!owns(version)||job!==previewVersion)return;
    if(!result.canPreview||typeof result.previewUrl!=='string'||!/^\/api\/ha-media\/preview\/[A-Za-z0-9_-]{32}$/.test(result.previewUrl)){
     info('此来源暂不能在浏览器预览，3D 使用本地示意；仍可在电视播放。');return;
    }
    video=ui.video;video.muted=true;video.playsInline=true;video.preload='metadata';video.hidden=false;video.src=result.previewUrl;video.scrollIntoView?.({block:'nearest'});
    ui.previewLabel.textContent='内容预览 · 与真实电视播放独立';notifyPreview(video);
    video.onerror=()=>{if(owns(version)&&job===previewVersion){stopPreview();info('预览暂不可用，3D 已恢复本地示意。',true);}};
    try{await video.play();if(owns(version)&&job===previewVersion)info('正在预览；这是内容预览，不是电视实况。');}catch{if(owns(version)&&job===previewVersion)info('点击视频的播放按钮开始预览。');}
   }catch(error){if(owns(version)&&job===previewVersion)errors(error);}
  }
  async function playItem(item){
   if(playing||consumed.has(item.selectionToken)||!canPlay())return;
   const version=epoch,target=id;let cancelled=false;playing=true;consumed.add(item.selectionToken);onBusy(target,true);renderItems();info('正在发送播放请求…');
   try{
    const result=await api('play',{entityId:target,selectionToken:item.selectionToken});if(!owns(version))return;
    if(result.state)remote=result.state;update();info('HA 已受理，实际播放以设备回报为准。');
    try{await refresh(target);}catch{}
    if(owns(version))update();
   }catch(error){cancelled=true;if(owns(version))errors(error,{play:true});}
   finally{if(owns(version)){onBusy(target,false,{cancelled});playing=false;renderItems();}}
  }
  function mount(sheet,device){
   if(!device?.entity_id?.startsWith('media_player.')||!sheet.ownerDocument?.createElement){close();return;}
   if(id!==device.entity_id){close();id=device.entity_id;const version=epoch;
    node=document.createElement('section');node.className='device-tv-media';node.setAttribute('aria-label','电视媒体');
    node.innerHTML='<h3>电视媒体</h3><p data-tv-heading role="status"></p><progress data-tv-progress aria-label="HA 播放进度" hidden></progress><span data-tv-time class="tv-media-time"></span><p class="device-control-hint">3D 默认显示本地示意动画，非电视实况。</p><details data-tv-library><summary>选择媒体内容</summary><label>媒体来源<select data-tv-source><option value="jellyfin">Jellyfin（通过 HA）</option><option value="player">这台设备的媒体</option></select></label><div class="tv-media-navigation"><button type="button" data-tv-back>返回上级</button><button type="button" data-tv-reload>重新读取</button></div><strong data-tv-folder></strong><div data-tv-list class="tv-media-list"></div><button type="button" data-tv-more hidden>加载更多</button><p data-tv-status role="status" aria-live="polite"></p><p data-tv-preview-label class="device-control-hint"></p><video data-tv-video controls muted playsinline hidden aria-label="内容预览"></video></details>';
    const find=name=>node.querySelector('[data-tv-'+name+']');ui={heading:find('heading'),progress:find('progress'),time:find('time'),details:find('library'),source:find('source'),back:find('back'),reload:find('reload'),folder:find('folder'),list:find('list'),more:find('more'),status:find('status'),video:find('video'),previewLabel:find('preview-label')};
    ui.details.addEventListener('toggle',()=>{if(ui.details.open&&!items.length&&!browsing)browse();if(!ui.details.open)stopPreview();});
    ui.reload.onclick=()=>{history=[];current=null;stopPreview();browse(null,{back:true});};ui.more.onclick=()=>browse(null,{append:true});ui.back.onclick=()=>{if(!browsing&&history.length)browse(history[history.length-1],{back:true,up:true});};ui.source.onchange=()=>{if(browsing||playing)return;history=[];current=null;stopPreview();browse();};
    timer=setInterval(()=>update(),1000);timer?.unref?.();
    api('state?entityId='+encodeURIComponent(id)).then(state=>{if(owns(version)){remote=state;update();}}).catch(error=>{if(owns(version))errors(error);});
   }
   const active=node.contains(sheet.ownerDocument.activeElement)?sheet.ownerDocument.activeElement:null;
   const body=sheet.querySelector('.device-control-body');const diagnostics=body?.querySelector('.device-diagnostics');
   if(body){if(diagnostics)body.insertBefore(node,diagnostics);else body.append(node);}update(device);active?.focus?.({preventScroll:true});
  }
  const hide=()=>{if(document.hidden)close();};document.addEventListener('visibilitychange',hide);
  root.addEventListener('homesense-media-context-reset',close);root.addEventListener('pagehide',close);
  return {mount,close,update,observe};
 }
 root.TelevisionMedia={create,playback,clock};
})(window);
