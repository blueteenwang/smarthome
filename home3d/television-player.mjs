// Explicit browser playback on a 3D model; never controls the physical television.
const safePath=value=>typeof value==='string'&&/^\/api\/ha-media\/preview\/[A-Za-z0-9_-]{32}$/.test(value);
const clean=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').replace(/https?:\/\/\S+/gi,'[链接]').slice(0,160):'';
export class TelevisionPlayer {
  constructor({host,request,getScene,isActive,getSource,onChoose=()=>{},onStatus=()=>{},setInterval:every=globalThis.setInterval,clearInterval:cancel=globalThis.clearInterval}){
    Object.assign(this,{host,request,getScene,isActive,getSource,onChoose,onStatus});this.every=(...args)=>every.call(globalThis,...args);this.cancel=(...args)=>cancel.call(globalThis,...args);this.epoch=0;this.current=null;this.clearing=false;
  }
  canStart(id){return this.isActive()&&Boolean(this.getScene()?.deviceNodes?.get(id)?.userData?.televisionDisplay)&&typeof this.getScene()?.setTelevisionPreview==='function';}
  owns(row){return this.current===row&&row.epoch===this.epoch&&this.isActive()&&this.getSource()===row.source;}
  clearTexture(){this.clearing=true;try{this.getScene()?.clearTelevisionPreview?.();}finally{this.clearing=false;}}
  sceneCleared(){if(!this.clearing)this.stop({fromScene:true});}
  stop({fromScene=false}={}){
    const row=this.current;this.current=null;this.epoch++;
    if(row){row.abort.abort();this.cancel(row.timer);row.video.pause();row.video.removeAttribute('src');row.video.load?.();row.video.remove();row.bar.remove();}
    if(!fromScene)this.clearTexture();
  }
  render(row,state,message=''){
    if(this.current!==row)return;row.state=state;
    row.label.textContent=message||'仅在 3D 播放 · '+row.title;
    row.toggle.disabled=state==='loading'||state==='error';row.toggle.textContent=state==='playing'?'暂停':'播放';
    row.toggle.setAttribute('aria-label',state==='playing'?'暂停3D视频':'播放3D视频');row.bar.dataset.state=state;
  }
  fail(row,message){
    if(this.current!==row||row.state==='error')return;row.state='error';row.abort.abort();this.cancel(row.timer);row.video.pause();row.video.removeAttribute('src');row.video.load?.();this.clearTexture();this.render(row,'error',message);this.onStatus(message,true);
  }
  async renew(row){
    if(!this.owns(row)){if(this.current===row)this.stop();return;}
    if(row.renewing||!row.previewToken||row.state==='error')return;row.renewing=true;
    try{await this.request('/api/ha-media/renew',{method:'POST',body:JSON.stringify({entityId:row.id,previewToken:row.previewToken}),signal:row.abort.signal});}
    catch{if(this.owns(row))this.fail(row,'播放连接已过期，请重新选片。');}
    finally{row.renewing=false;}
  }
  async start({entityId,selectionToken,title}){
    if(!this.canStart(entityId)||typeof selectionToken!=='string'||!/^[-\w]{32}$/.test(selectionToken))return false;
    this.stop();const doc=this.host.ownerDocument,video=doc.createElement('video'),bar=doc.createElement('section');
    bar.className='h3-tv-player';bar.setAttribute('aria-label','3D电视播放');bar.innerHTML='<span data-tv-play-label role="status"></span><button type="button" data-tv-play-toggle>播放</button><button type="button" data-tv-play-choose>选片</button><button type="button" data-tv-play-stop>停止</button>';
    video.className='h3-tv-source';video.setAttribute('aria-hidden','true');video.muted=true;video.playsInline=true;video.preload='metadata';
    const row={id:entityId,title:clean(title)||'Jellyfin 视频',source:this.getSource(),epoch:++this.epoch,abort:new AbortController(),video,bar,label:bar.querySelector('[data-tv-play-label]'),toggle:bar.querySelector('[data-tv-play-toggle]'),timer:null,previewToken:null};
    this.current=row;bar.dataset.phase='resolving';this.host.append(video,bar);this.render(row,'loading','正在加载 3D 视频…');
    bar.querySelector('[data-tv-play-stop]').onclick=()=>this.stop();bar.querySelector('[data-tv-play-choose]').onclick=()=>this.onChoose(row.id);
    row.toggle.onclick=async()=>{if(!this.owns(row))return this.stop();if(!video.paused)video.pause();else {try{await video.play();}catch{if(this.owns(row))this.render(row,'paused','点击播放，或重新选片。');}}};
    video.addEventListener('playing',()=>{if(this.owns(row)){bar.dataset.phase='playing';this.render(row,'playing');}});
    video.addEventListener('loadeddata',()=>{if(this.owns(row)&&row.state==='loading'&&video.paused){bar.dataset.phase='ready';this.render(row,'paused','点击播放开始 3D 视频。');}});
    video.addEventListener('pause',()=>{if(this.owns(row)&&row.state!=='error'&&(row.state!=='loading'||video.readyState>=2))this.render(row,'paused','3D 视频已暂停 · '+row.title);});
    video.addEventListener('error',()=>{if(this.owns(row))this.fail(row,'当前视频无法播放，请选择兼容视频。');});
    video.addEventListener('ended',()=>{if(this.owns(row)){this.stop();this.onStatus('3D 视频播放结束。');}});
    try{
      const result=await this.request('/api/ha-media/resolve',{method:'POST',body:JSON.stringify({entityId,selectionToken}),signal:row.abort.signal});
      if(!this.owns(row)){if(this.current===row)this.stop();return false;}
      if(!result.canPreview||!safePath(result.previewUrl)||!/^[-\w]{32}$/.test(result.previewToken||''))throw Error('unsupported');
      row.previewToken=result.previewToken;bar.dataset.phase='attaching';video.src=result.previewUrl;
      if(this.getScene().setTelevisionPreview(entityId,video,{independent:true})!==true)throw Error('screen');
      bar.dataset.phase='starting';row.timer=this.every(()=>this.renew(row),60000);row.timer?.unref?.();
      try{await video.play();if(this.owns(row))this.render(row,video.paused?'paused':'playing');}
      catch{if(this.owns(row))this.render(row,'paused','点击播放开始 3D 视频。');}
      return true;
    }catch{if(this.owns(row))this.fail(row,'暂时无法在 3D 播放，请重新选片。');else if(this.current===row)this.stop();return false;}
  }
}
