import {deviceChoices} from './device-groups.mjs';
import {bindDevicePin} from './display-policy.mjs';

export class RoomLiveView {
  constructor(host){
    this.host=host;this.sceneHome=document.createComment('空间3D视图位置');host.stage.before(this.sceneHome);this.attempts=new Set();this.running=false;this.generation=0;this.good=0;
    const root=host.q('.rx-live'),image=host.q('[data-rx-live]');
    this.stage=document.createElement('div');this.stage.className='rx-live-stage';
    image.before(this.stage);this.stage.append(image);this.image=image;
    this.pins=document.createElement('div');this.pins.className='rx-pins';this.pins.setAttribute('role','group');this.pins.setAttribute('aria-label','视频物件与设备');this.stage.append(this.pins);
    this.controls=document.createElement('div');this.controls.className='rx-video-controls';this.controls.setAttribute('role','group');this.controls.setAttribute('aria-label','视频空间设备快捷控制');this.stage.append(this.controls);
    this.popover=document.createElement('div');this.popover.className='rx-object-control';this.popover.hidden=true;this.stage.append(this.popover);
    this.fallback=document.createElement('div');this.fallback.className='rx-live-fallback';
    this.fallback.innerHTML='<div class="rx-live-empty"><strong>尚未收到摄像头画面</strong><p data-fallback-caption role="status"></p></div>';
    this.stage.after(this.fallback);
    this.toolbar=document.createElement('div');this.toolbar.className='rx-calibration';
    this.toolbar.innerHTML='<span role="status" data-calibration-state></span><button type="button" data-show-objects aria-pressed="false">显示家具标记</button><button type="button" data-calibrate>重新校准视频</button><button type="button" data-cancel-calibration hidden>取消校准</button>';
    this.fallback.after(this.toolbar);
    this.toolbar.querySelector('[data-show-objects]').onclick=()=>{this.showObjects=!this.showObjects;this.toolbar.querySelector('[data-show-objects]').setAttribute('aria-pressed',String(this.showObjects));this.renderPins()};
    this.toolbar.querySelector('[data-calibrate]').onclick=()=>this.calibrate();
    this.toolbar.querySelector('[data-cancel-calibration]').onclick=()=>host.run(async()=>{this.cancelCalibration();await this.check()});
    this.resize=new ResizeObserver(()=>this.fit());this.resize.observe(root);
    root.lastElementChild.textContent='设备状态以 HA 回报为准。断流时保留本镜头最后画面并自动重连，暂停画面不提供位置操作。';
  }
  videoPath(suffix=''){const id=this.camera?.id;return this.host.path('/video'+suffix)+(id?'?cameraId='+encodeURIComponent(id):'');}
  visible(){return this.running&&this.host.active&&this.host.mode==='live'&&!document.hidden}
  start(camera){
    this.stop();this.running=true;this.camera=camera;this.good=0;this.validated=null;this.blocked=false;this.frameKind='connecting';this.lastCheck=0;this.playbackAt=null;this.retained=false;this.retainedFrameAt=null;this.controlsExpanded=false;this.expandedDeviceId=null;
    this.renderFallback();this.present();
    if(!camera){this.message('这个空间没有关联摄像头，可切换到照片或 3D');return}
    const generation=this.generation;
    if(globalThis.HomeCameraPreview){
      this.player=new globalThis.HomeCameraPreview({cameraId:camera.id,image:()=>this.image,label:()=>this.host.q('[data-rx-live-status]'),isVisible:()=>this.visible(),onStatus:status=>{
        if(generation!==this.generation||!this.running)return;
        const current=status.kind==='ready'&&this.image.naturalWidth>1&&Number.isFinite(status.frameAt);
        this.playerMessage=status.message;this.frameKind=current?(this.player?.mode==='live'?'ready':'snapshot'):status.kind;this.good=current?this.good+1:0;
        this.playbackAt=current&&Number.isFinite(status.frameAt)?status.frameAt:null;
        this.retained=status.retained===true;this.retainedFrameAt=status.retainedFrameAt;
        if(['auth','forbidden','unconfigured'].includes(status.kind)){this.blocked=true;clearTimeout(this.timer)}
        this.present();
      }});this.player.start();this.check();
    }else this.snapshot(generation);
  }
  cancelCalibration(){
    const path=this.calibrationPath,contextToken=this.calibrationToken;
    this.calibrationPath=null;this.calibrationToken=null;
    if(path&&contextToken)this.host.app.api(path,{method:'POST',body:JSON.stringify({contextToken}),keepalive:true}).catch(()=>{});
  }
  stop(){
    this.cancelCalibration();this.calibrating=false;
    this.running=false;this.showingLive=false;this.playbackAt=null;this.retained=false;this.retainedFrameAt=null;this.validated=null;this.controls?.replaceChildren();this.restoreScene();this.generation++;clearTimeout(this.timer);clearTimeout(this.snapshotTimer);this.snapshotTimer=null;
    clearTimeout(this.snapshotDeadline);this.player?.stop();this.player=null;this.abort?.abort();this.abort=null;
    this.rangeEditing=false;this.host.pressed=false;this.image.onload=null;this.image.onerror=null;this.image.removeAttribute('src');this.pins.replaceChildren();this.popover.hidden=true;
  }
  message(text){this.toolbar.querySelector('[data-calibration-state]').textContent=text||''}
  async check(){
    clearTimeout(this.timer);if(!this.visible()||this.blocked||!this.camera?.id)return;
    const generation=this.generation,url=this.videoPath();
    this.abort?.abort();const abort=this.abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),4500);
    try{
      const state=await this.host.app.api(url,{signal:abort.signal});
      if(generation!==this.generation||!this.visible())return;
      if(state.cameraId&&state.cameraId!==this.camera?.id)throw Error('摄像头已变化，请重新选择当前画面');
      this.validated=state;this.lastCheck=Date.now();
      const running=state.job?.status==='running';
      this.toolbar.querySelector('[data-calibrate]').disabled=running||!state.captureReady;
      this.toolbar.querySelector('[data-cancel-calibration]').hidden=!running;
      this.message(running?'正在使用 '+state.job.model+' 校准视频物件…':state.job?.status==='failed'||state.job?.status==='cancelled'?state.job.error:state.reason);
      this.present();
    }catch(error){
      if(generation!==this.generation||!this.visible())return;
      if(error.status===401||error.status===403){
        this.blocked=true;this.player?.stop();this.playbackAt=null;this.retained=false;this.retainedFrameAt=null;
        this.frameKind=error.status===401?'auth':'forbidden';this.playerMessage=error.status===401?'登录已失效，请重新登录':'当前账号无权查看摄像头';
      }
      this.validated=null;this.message(error.message||'视频状态暂不可用，正在自动重连');this.present();
    }finally{
      clearTimeout(timeout);if(generation===this.generation&&this.visible()&&!this.blocked)this.timer=setTimeout(()=>this.check(),2000);
    }
  }
  async calibrate(){
    if(!this.visible()||!this.camera?.id||this.calibrating)return;
    this.calibrating=true;
    const generation=this.generation,path=this.videoPath(),cancelPath=this.videoPath('/cancel'),calibratePath=this.videoPath('/calibrate');
    this.toolbar.querySelector('[data-calibrate]').disabled=true;
    try{
      const prepared=await this.host.app.api(path+(path.includes('?')?'&':'?')+'prepare=1');
      if(generation!==this.generation||!this.visible()){
        if(prepared.contextToken)this.host.app.api(cancelPath,{method:'POST',body:JSON.stringify({contextToken:prepared.contextToken}),keepalive:true}).catch(()=>{});
        return;
      }
      this.calibrationPath=cancelPath;this.calibrationToken=prepared.contextToken;
      if(!prepared.contextToken)throw Error('还没有可用于本次校准的清晰帧，请稍后重试');
      const consent=await this.host.app.getVisualConsent({purpose:'分析当前画面',
        roomName:this.host.app.layout.rooms.find(r=>r.id===this.host.roomId)?.name||'所选空间',
        photoCount:prepared.referencePhotoCount||0,includesFloorPlan:false,
        modelLabel:prepared.model||prepared.job?.model,capturedAt:prepared.capturedAt});
      if(!consent||generation!==this.generation||!this.visible()){
        if(this.calibrationPath===cancelPath)this.cancelCalibration();
        return;
      }
      await this.host.app.api(calibratePath,{method:'POST',body:JSON.stringify({
        requestId:crypto.randomUUID(),consent:true,contextToken:prepared.contextToken})});
      if(generation===this.generation)await this.check();
    }catch(error){if(generation===this.generation){this.cancelCalibration();this.message(error.message)}}
    finally{if(generation===this.generation){this.calibrating=false;this.toolbar.querySelector('[data-calibrate]').disabled=this.validated?.job?.status==='running'||!this.validated?.captureReady}}
  }
  snapshot(generation){
    if(!this.visible()||generation!==this.generation)return;
    this.toolbar.querySelector('[data-calibrate]').disabled=true;this.message('此摄像头使用定时快照，不套用实时标记');
    this.image.onload=()=>{if(generation!==this.generation)return;clearTimeout(this.snapshotDeadline);this.frameKind='snapshot';this.playbackAt=Date.now();this.good=2;this.host.q('[data-rx-live-status]').textContent='定时快照 · '+new Date().toLocaleTimeString();this.present()};
    this.image.onerror=()=>{if(generation!==this.generation)return;this.frameKind='recovering';this.good=0;this.host.q('[data-rx-live-status]').textContent='快照中断，后台自动重试';this.present()};
    clearTimeout(this.snapshotDeadline);this.snapshotDeadline=setTimeout(()=>{if(generation===this.generation){this.frameKind='recovering';this.good=0;this.present()}},2500);
    this.image.src='/api/cameras/'+encodeURIComponent(this.camera.id)+'/snapshot?t='+Date.now();
    this.snapshotTimer=setTimeout(()=>this.snapshot(generation),3000);
  }
  renderFallback(){
    this.fallback.querySelector('[data-fallback-caption]').textContent=this.playerMessage||'正在连接，会自动重试。也可手动切换照片或 3D。';
    this.restoreScene();
  }
  present(){
    if(!this.running)return;
    const age=Date.now()-this.playbackAt;
    const healthy=['ready','snapshot'].includes(this.frameKind)&&Number.isFinite(this.playbackAt)&&age>=0&&age<6500;
    const retained=!healthy&&this.retained===true&&Number.isFinite(this.retainedFrameAt)&&Boolean(this.player?.retainedCanvas);
    if(this.player)this.host.q('[data-rx-live-status]').textContent=this.playerMessage||'正在连接摄像头…';
    const interactive=healthy&&(!this.player||this.player.mode==='live');
    this.toolbar.querySelector('[data-show-objects]').disabled=!interactive||!this.validated?.anchors?.length;
    this.showingLive=Boolean(healthy);this.stage.hidden=!healthy&&!retained;this.fallback.hidden=Boolean(healthy||retained);
    this.host.q('.rx-live').dataset.presentation=healthy?'live':retained?'paused':'waiting';
    if(!healthy){this.pins.replaceChildren();this.controls?.replaceChildren();this.popover.hidden=true;this.renderFallback()}
    else {this.restoreScene();if(interactive)this.renderPins();else{this.pins.replaceChildren();this.controls?.replaceChildren();this.popover.hidden=true}}this.fit();
    this.host.renderCameraSpatial?.();
  }
  restoreScene(){
    this.host.app.scene?.setActive(this.host.active&&this.host.mode==='3d'&&!document.hidden);
  }
  canControlScene(){
    const age=Date.now()-this.playbackAt;
    return this.running===true&&!this.blocked&&this.host.active===true&&this.host.mode==='live'&&!document.hidden&&this.showingLive===true&&(!this.player||this.player.mode==='live')&&!this.retained&&!this.host.app.edit&&!this.host.overlayEditor?.active&&Number.isFinite(this.playbackAt)&&age>=0&&age<6500;
  }
  operationGuard(){
    const generation=this.generation,roomId=this.host.roomId,cameraId=this.camera?.id;
    return ()=>generation===this.generation&&roomId===this.host.roomId&&cameraId===this.camera?.id&&this.canControlScene();
  }
  canControlAnchor(anchor){
    return RoomLiveView.prototype.canControlScene.call(this)&&this.showingLive&&!this.host.app.edit&&!this.host.overlayEditor?.active&&(!this.validated?.cameraId||this.validated.cameraId===this.camera?.id)&&this.validated?.status==='ready'&&this.validated.captureReady&&Date.now()-this.lastCheck<6500&&
      Number.isFinite(this.playbackAt)&&Date.now()-this.playbackAt>=0&&Date.now()-this.playbackAt<6500&&anchor?.verified===true&&anchor.origin==='user'&&
      this.validated.anchors?.some(current=>current.verified===true&&current.origin==='user'&&current.entityId===anchor.entityId&&current.objectId===anchor.objectId&&current.x===anchor.x&&current.y===anchor.y);
  }
  renderPins(){
    if(!this.showingLive||this.host.pressed)return;
    const aligned=(!this.validated?.cameraId||this.validated.cameraId===this.camera?.id)&&this.validated?.status==='ready'&&this.validated.captureReady&&Date.now()-this.lastCheck<6500;
    const anchors=aligned?(this.validated.anchors||[]).filter(a=>this.showObjects||(a.entityId&&a.verified)):[];
    this.host.renderPins(this.pins,anchors,{source:'video'});this.renderControls(anchors);this.renderPopover(anchors);
  }
  renderControls(anchors){
    const h=this.host,located=new Set(anchors.filter(a=>a.verified&&a.origin==='user'&&a.entityId).map(a=>a.entityId));
    const choices=deviceChoices(h.devices(),{placedIds:[...located]}),all=choices.filter(d=>!located.has(d.entity_id));
    const devices=all.slice(0,4),allowed=this.operationGuard();
    const focused=this.controls.contains?.(document.activeElement)?document.activeElement?.dataset?.videoFocus:null;
    if(anchors.some(anchor=>h.matches?.(anchor,h.selection)))this.expandedDeviceId=null;
    if(!all.some(device=>device.entity_id===this.expandedDeviceId))this.expandedDeviceId=null;
    this.controls.replaceChildren();this.controls.hidden=!devices.length;
    this.controls.title='快捷设备尚未在画面定位；状态以 HA 回报为准';
    for(const device of devices){
      const model=globalThis.DeviceModel.describe(device);
      const button=document.createElement('button');button.type='button';button.dataset.videoFocus=device.entity_id+':main';
      const name=document.createElement('strong');name.textContent=model.name;
      const state=document.createElement('span');state.textContent=model.value;button.append(name,state);
      button.setAttribute('aria-label',model.name+' · '+model.value+' · 打开调节 · 视频中尚未定位');
      const expanded=this.expandedDeviceId===device.entity_id;button.disabled=!allowed();button.setAttribute('aria-expanded',String(expanded));
      const details=()=>{if(allowed())h.app.openControl(device.entity_id);};
      const expand=()=>{if(!allowed())return;this.expandedDeviceId=expanded?null:device.entity_id;if(!expanded){h.selection={type:'device',id:device.entity_id};h.selectedAnchor=null;h.lock=true;try{h.app.select?.(h.selection);}finally{h.lock=false;}h.renderSelection?.();}this.renderControls(anchors);this.renderPopover?.(anchors);};
      bindDevicePin(button,{activate:expand,details,hold:value=>{h.pressed=value;if(!value&&h.deferred){h.deferred=false;h.updateStates();}}});
      const row=document.createElement('div');row.className='rx-video-device';row.dataset.domain=device.entity_id.split('.')[0];row.dataset.expanded=String(expanded);row.dataset.on=String(model.available&&device.state==='on');row.append(button);
      const power=(globalThis.DeviceModel.inlineActions?.(device)||[]).find(action=>action.key==='power');
      if(power&&!expanded){const quick=document.createElement('button');quick.type='button';quick.className='rx-video-power';quick.dataset.videoFocus=device.entity_id+':power';quick.textContent=power.label;quick.setAttribute('aria-label',model.name+' · '+power.label);quick.disabled=Boolean(power.disabled)||!allowed()||h.app.controlBusy.has(device.entity_id);
        bindDevicePin(quick,{activate:()=>{if(!allowed()||h.app.controlBusy.has(device.entity_id))return;const current=h.devices().find(d=>d.entity_id===device.entity_id),action=current&&(globalThis.DeviceModel.inlineActions?.(current)||[]).find(a=>a.key===power.key&&a.label===power.label&&!a.disabled);if(action)h.app.openControl(device.entity_id,{action:{key:action.key,value:action.value}});},details,hold:value=>{h.pressed=value;if(!value&&h.deferred){h.deferred=false;h.updateStates();}}});row.append(quick);}
      if(!expanded)h.appendDeviceFeedback?.(row,device,{allowed});
      if(expanded){const actions=document.createElement('div');h.appendDeviceActions(actions,device,{allowed});row.append(actions);h.appendDeviceFeedback?.(row,device,{allowed});const close=document.createElement('button');close.type='button';close.textContent='收起';close.setAttribute('aria-label','收起 '+model.name+' 调节');close.onclick=()=>{if(!allowed())return;this.expandedDeviceId=null;this.renderControls(anchors);};row.append(close);}
      this.controls.append(row);
    }
    if(all.length>4){const more=document.createElement('button');more.type='button';more.dataset.videoMore='true';more.textContent='全部设备 · '+choices.length;more.setAttribute('aria-label','查看全部 '+choices.length+' 个空间设备');more.onclick=()=>{if(!allowed())return;const list=h.q?.('.rx-devices');if(!list)return;list.open=true;list.scrollIntoView?.({block:'nearest',behavior:'smooth'});list.querySelector?.('summary')?.focus?.();};this.controls.append(more);}
    if(focused)for(const row of this.controls.children)for(const child of row.children||[])if(child.dataset?.videoFocus===focused)child.focus?.({preventScroll:true});
  }
  renderPopover(anchors){
    // Preserve the active input, but keep authoritative state and busy feedback current.
    const current=anchors.find(a=>this.host.matches(a,this.host.selection));
    if(current&&current.entityId===this.popover.dataset.entityId&&(this.rangeEditing||this.popover.contains?.(document.activeElement))){
      const device=this.host.app.catalog.devices.find(d=>d.entity_id===current.entityId);
      const label=this.popover.querySelector('[data-live-device-state]');if(label&&device)label.textContent=globalThis.DeviceModel.describe(device).value+' · HA 回报';
      for(const input of this.popover.querySelectorAll('input[type=range]'))input.disabled=!this.canControlAnchor(current)||this.host.app.controlBusy.has(current.entityId)||!device||!globalThis.DeviceModel.describe(device).available;
      return;
    }
    this.popover.replaceChildren();const anchor=current;
    this.popover.hidden=!anchor;if(!anchor){delete this.popover.dataset.entityId;return;}this.popover.dataset.entityId=anchor.entityId||'';
    const h=this.host,device=h.app.catalog.devices.find(d=>d.entity_id===anchor.entityId),model=device&&globalThis.DeviceModel.describe(device),object=h.state.objects.find(o=>o.id===anchor.objectId);
    const contextAllowed=this.operationGuard(),allowed=()=>contextAllowed()&&this.canControlAnchor(anchor);
    this.popover.style.left=`clamp(8px, ${anchor.x*100}%, calc(100% - 248px))`;this.popover.style.top=`clamp(8px, calc(${anchor.y*100}% + 26px), calc(100% - 100px))`;
    const title=document.createElement('strong');title.textContent=model?.name||object?.name||'空间物件';this.popover.append(title);
    const close=document.createElement('button');close.type='button';close.textContent='×';close.setAttribute('aria-label','关闭画面内设备调节');close.onclick=()=>{if(contextAllowed()){h.selection=null;h.selectedAnchor=null;this.popover.hidden=true;h.renderSelection();}};this.popover.append(close);
    const state=document.createElement('span');state.dataset.liveDeviceState='true';state.textContent=model?model.value+' · HA 回报':'照片参考物件';this.popover.append(state);
    if(device&&allowed()){
      const actions=document.createElement('div');h.appendDeviceActions(actions,device,{allowed});this.popover.append(actions);
      for(const range of (model.ranges||[]).filter(range=>['brightness','speed'].includes(range.key)))this.appendRange(device,range,{allowed});
      h.appendDeviceFeedback?.(this.popover,device,{allowed});
    }
    const locate=document.createElement('button');locate.type='button';locate.textContent='3D 定位';locate.onclick=()=>{if(contextAllowed())h.setMode('3d');};this.popover.append(locate);
  }
  appendRange(device,range,{allowed}){
    const label=document.createElement('label');label.className='rx-live-range';
    const name=document.createElement('span'),value=document.createElement('output'),input=document.createElement('input');
    name.textContent=range.label;input.type='range';input.min=range.min;input.max=range.max;input.step=range.step;
    input.value=range.value??range.min;value.textContent=range.value===null?'待调整':range.value+range.unit;
    input.setAttribute('aria-label',globalThis.DeviceModel.describe(device).name+' · '+range.label);
    input.disabled=!allowed()||this.host.app.controlBusy.has(device.entity_id)||!globalThis.DeviceModel.describe(device).available;
    const start=()=>{this.rangeEditing=true;this.host.pressed=true;};
    const finish=()=>{this.rangeEditing=false;this.host.pressed=false;};
    input.onpointerdown=start;input.onkeydown=event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(event.key))start();};
    input.oninput=()=>{start();value.textContent=input.value+range.unit;};
    input.onchange=()=>{
      finish();const target=Number(input.value);
      if(!allowed()||this.host.app.controlBusy.has(device.entity_id)||!Number.isFinite(target)||target<range.min||target>range.max){this.updateStates();return;}
      this.host.app.openControl(device.entity_id,{action:{key:range.key,value:target}});
    };
    input.onpointerup=()=>{finish();};input.onpointercancel=()=>{finish();this.updateStates();};input.onblur=()=>{finish();this.host.deferred=false;this.updateStates();};
    label.append(name,value,input);this.popover.append(label);
  }
  updateStates(){if(this.host.pressed)return;this.present()}
  fit(){
    const width=this.host.q('.rx-live').clientWidth-20,image=this.image;if(width>0&&image.naturalWidth>1)this.stage.style.width=Math.min(width,Math.max(240,innerHeight*.64)*image.naturalWidth/image.naturalHeight)+'px';
  }
}
