import {CameraObservationOverlay} from './camera-observations.mjs';
import {cameraTrackRows} from './camera-spatial.mjs';
import {deviceChoices} from './device-groups.mjs';
import {feedbackMarkup} from './device-action-feedback.mjs';
import {RoomOverlayEditor} from './room-overlay-editor.mjs';
import {RoomLiveView} from './room-live.mjs';
import {RoomScanView} from './room-scan.mjs';
import {HouseholdContextView} from './household-context.mjs';
import { bindDevicePin, devicesForRoom, mediaPinGroups } from "./display-policy.mjs";
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const userVerified=anchor=>anchor?.verified===true&&anchor.origin==='user';
/** Detection counts survive unavailable projection; location authority does not. */
export function freshCameraDetection(camera,snapshot,now=Date.now()){
 const age=now-camera?.frameAt,counts=camera?.counts;
 if(snapshot?.enabled!==true||!snapshot.sourceRevision||camera?.sourceRevision!==snapshot.sourceRevision||!['ready','view_verifying','view_changed'].includes(camera.status)||!Number.isFinite(camera.frameAt)||!(age>=0&&age<3000)||!['person','cat','dog'].every(kind=>Number.isSafeInteger(counts?.[kind])&&counts[kind]>=0))return null;
 return {people:counts.person,pets:counts.cat+counts.dog,locationPending:camera.status!=='ready'};
}
const icons={light:'☀',switch:'⏻',cover:'◫',climate:'❄',fan:'✣',media_player:'▣'};
export class RoomExperience {
  constructor(app){
    this.app=app;this.active=app.active;this.mode='3d';this.attempts=new Set();this.selection=null;this.sequence=0;
    this.stage=app.root.querySelector('.h3-stage-shell');
    this.header=document.createElement('div');this.header.className='rx-header';
    this.header.innerHTML='<label>空间<select aria-label="当前空间" data-rx-room></select></label><div class="rx-modes" role="group" aria-label="空间查看方式"><button data-mode="3d">3D</button><button data-mode="live">摄像头</button><button data-mode="photo">照片</button></div><button data-rx-place hidden>定位设备</button><details class="rx-extra-views"><summary>空间工具</summary><div class="rx-extra-actions"><button data-mode="scan">查看扫描模型</button><button data-rx-manage>管理照片</button></div></details>';
    this.panel=document.createElement('section');this.panel.className='rx-panel';
    this.panel.innerHTML='<div class="rx-workspace"><div class="rx-visual"><div class="rx-photo-shell"><div class="rx-photo-stage"><img data-rx-photo alt="空间参考照片"><div class="rx-pins" role="group" aria-label="实景物件与设备"></div></div></div><div class="rx-live" hidden><div class="rx-camera-bar"><label>摄像头<select data-rx-camera aria-label="空间摄像头"></select></label><span data-rx-live-status role="status"></span></div><img data-rx-live alt="所选空间的摄像头画面"><p>实时画面用于观察；设备状态以 HA 回报为准。静态照片的标记不会套用到尚未校准的实时视角。</p></div><div class="rx-angles" role="group" aria-label="照片视角"></div><p class="rx-source" data-rx-source></p><p class="rx-source" data-rx-legend>点击灯光或风扇图标直接开关 · 更多调节在设备详情 · 虚线位置待确认</p></div><details class="rx-devices"><summary>空间设备 <span data-rx-count></span></summary><div data-rx-devices></div></details></div>';
    this.selectionBar=document.createElement('section');this.selectionBar.className='rx-selection';this.selectionBar.hidden=true;
    this.status=document.createElement('div');this.status.className='rx-status';this.status.setAttribute('role','status');
    this.status.innerHTML='<span data-rx-status></span><button data-rx-analyze>智能定位物件</button><button data-rx-cancel hidden>取消定位</button><span data-rx-error role="alert"></span><button data-rx-retry hidden>重新读取</button>';
    this.stage.before(this.header,this.status,this.panel,this.selectionBar);
    this.roomChooser=this.header.querySelector('[data-rx-room]');
    this.q=s=>s==='[data-rx-room]'?this.roomChooser:this.app.root.querySelector(s);
    if(document.getElementById?.('familyNavigation')){this.roomChooser.closest('label').remove();this.header.querySelector('.rx-modes').remove();this.header.classList.add('rx-family-tools');}
    this.q('[data-rx-room]').onchange=e=>e.target.value?this.chooseRoom(e.target.value):this.showOverview();
    this.header.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{this.setMode(b.dataset.mode);const more=b.closest('details');if(more)more.open=false;});
    this.q('[data-rx-manage]').onclick=()=>{if(this.overlayEditor?.active&&!this.overlayEditor.canLeave())return;if(this.app.dirty){this.q('[data-rx-error]').textContent='请先保存布局，再管理这个空间的照片。';return;}app.roomPhotos.open(this.roomId);this.header.querySelector('.rx-extra-views').open=false;};
    this.q('[data-rx-retry]').onclick=()=>this.chooseRoom(this.roomId);
    this.q('[data-rx-analyze]').onclick=()=>this.analyze();
    this.q('[data-rx-cancel]').onclick=()=>this.run(()=>this.cancelAnalysis());
    this.q('[data-rx-camera]').onchange=e=>{if(this.overlayEditor?.active&&!this.overlayEditor.canLeave()){e.target.value=this.cameraId||'';return;}const cameraId=e.target.value||null,roomId=this.roomId;this.cameraId=cameraId;this.selectedAnchor=null;this.stopLive();this.updateActive();this.renderLive();this.cameraPersist=Promise.resolve(this.cameraPersist).catch(()=>{}).then(()=>this.persist({cameraId},{roomId}));};
    this.q('[data-rx-photo]').onload=()=>this.fitPhoto();
    this.resize=new ResizeObserver(()=>this.fitPhoto());this.resize.observe(this.q('.rx-photo-shell'));
    this.visibility=()=>this.updateActive();document.addEventListener('visibilitychange',this.visibility);
    window.addEventListener('home3d-room-photos-changed',e=>{if(e.detail?.roomId===this.roomId)this.refresh(true);});
    app.el('roomPhotos').hidden=true;this.context=new HouseholdContextView(app,this.header);
    this.scan=new RoomScanView(this);this.video=new RoomLiveView(this);this.observations=new CameraObservationOverlay(this);this.overlayEditor=new RoomOverlayEditor(this);
    this.q('[data-rx-place]').onclick=()=>this.overlayEditor.open();
    this.navigation=document.createElement('nav');this.navigation.className='rx-room-navigation';this.navigation.hidden=true;
  }
  path(suffix=''){return '/api/home3d/rooms/'+encodeURIComponent(this.roomId)+'/experience'+suffix;}
  async run(action){this.q('[data-rx-error]').textContent=['failed','cancelled'].includes(this.state?.job?.status)?this.state.job.error||'':'';this.q('[data-rx-retry]').hidden=true;try{return await action();}catch(e){this.q('[data-rx-error]').textContent=e.message;this.q('[data-rx-retry]').hidden=false;}}
  async initialize(){
    this.layoutSignature=null;this.reconcileLayout();this.showOverview();
  }
  handoffEdit(){
    this.clearUnavailableView();
    // Editing owns the 3D stage. Invalidate view continuations before unlocking
    // it so a cancelled read cannot leave a stale loading barrier behind.
    this.sequence++;clearTimeout(this.poll);this.poll=null;this.cancelOwnedAnalysis();this.stopLive();
    if(this.overlayEditor?.active)this.overlayEditor.close(true);
    this.context?.selectRoom(null);this.layoutSignature=null;this.mode='3d';this.intent='3d';this.forcePhoto=false;
    this.state=null;this.selection=null;this.selectedAnchor=null;this.photoId=null;this.cameraId=null;
    const rooms=this.app.layout.rooms,select=this.q('[data-rx-room]');
    select.replaceChildren(new Option('全屋总览',''),...rooms.map(room=>new Option(room.name,room.id)));
    if(!rooms.some(room=>room.id===this.roomId))this.roomId=null;select.value=this.roomId||'';
    this.app.root.dataset.spaceView='3d';this.stage.hidden=false;this.stage.inert=false;this.stage.removeAttribute('aria-busy');
    this.panel.hidden=true;this.panel.inert=false;this.panel.removeAttribute('aria-busy');
    this.header.hidden=true;this.navigation.hidden=true;this.selectionBar.hidden=true;this.status.hidden=true;
    this.q('[data-rx-place]').hidden=true;this.syncModeButtons();this.updateActive();this.app.familySelectionChanged?.();
  }
  reconcileLayout({force=false}={}){
    if(this.app.edit){this.handoffEdit();return;}
    const signature=JSON.stringify({rooms:this.app.layout.rooms,devices:this.app.layout.devices,plan:this.app.layout.plan,revision:this.app.layout.revision});
    if(!force&&signature===this.layoutSignature)return;
    if(this.overlayEditor?.active){this.overlayEditor.close(true);this.q('[data-rx-error]').textContent='布局已变化，请在当前空间重新定位；未保存点位未提交。';}
    this.layoutSignature=signature;this.cancelOwnedAnalysis();this.sequence++;clearTimeout(this.poll);this.stopLive();
    const rooms=this.app.layout.rooms;
    this.q('[data-rx-room]').replaceChildren(new Option('全屋总览',''),...rooms.map(r=>new Option(r.name,r.id)));
    this.header.hidden=!rooms.length;this.header.querySelector('[data-rx-manage]').hidden=this.mode==='scan';
    if(!this.roomId||!rooms.some(r=>r.id===this.roomId)){this.showOverview({fit:!this.app.edit});return;}
    this.q('[data-rx-room]').value=this.roomId;this.state=null;this.selection=null;this.selectedAnchor=null;this.selectionBar.hidden=true;
    this.chooseRoom(this.roomId,{from3d:true});
  }
  showOverview({fit=true}={}){
    this.clearUnavailableView();
    if(this.overlayEditor?.active&&!this.overlayEditor.canLeave())return;
    this.cancelOwnedAnalysis();this.sequence++;clearTimeout(this.poll);this.stopLive();this.roomId=null;this.context?.selectRoom(null);this.state=null;this.selection=null;this.selectedAnchor=null;
    this.header.hidden=true;this.mode='3d';this.intent='overview';this.app.root.dataset.spaceView='3d';this.q('[data-rx-room]').value='';
    this.panel.hidden=true;this.panel.inert=false;this.panel.removeAttribute('aria-busy');this.stage.hidden=false;this.stage.inert=false;
    this.selectionBar.hidden=true;this.navigation.hidden=true;this.status.hidden=true;
    this.header.querySelectorAll('[data-mode]').forEach(button=>{button.disabled=true;button.setAttribute('aria-pressed','false');});
    this.header.querySelector('[data-rx-manage]').hidden=this.mode==='scan';
    if(!this.app.edit){this.lock=true;this.app.select(null);this.lock=false;}
    if(fit){this.app.scene?.setPresentation?.(true);this.app.scene?.fit();this.app.viewButtons?.(false);}
    this.updateActive();
    this.app.familySelectionChanged?.();
  }
  async chooseRoom(id,{initial=false,from3d=false,familyMode=null,contextOnly=false}={}){
    if(this.app.edit){this.handoffEdit();return;}
    if(this.overlayEditor?.active&&!this.overlayEditor.canLeave()){this.q('[data-rx-room]').value=this.roomId||'';return;}
    if(!this.app.layout.rooms.some(r=>r.id===id))return;
    if(this.roomId&&this.roomId!==id)this.cancelOwnedAnalysis();this.header.hidden=false;this.navigation.hidden=true;this.stopLive();clearTimeout(this.poll);this.panel.inert=true;this.stage.inert=true;this.stage.hidden=Boolean(contextOnly||familyMode&&familyMode!=='3d');this.panel.hidden=true;
    this.panel.setAttribute('aria-busy','true');this.selectionBar.hidden=true;this.status.hidden=false;
    this.q('[data-rx-status]').hidden=false;this.status.setAttribute('data-quiet','false');this.q('[data-rx-status]').textContent='正在读取所选空间资料…';this.photoId=null;this.cameraId=null;this.roomId=id;this.context?.selectRoom(id);this.selection=null;this.selectedAnchor=null;this.state=null;
    if(!from3d){this.lock=true;this.app.select(contextOnly?null:{type:'room',id});this.app.scene?.focusRoom?.(id,{select:false});this.lock=false;}this.q('[data-rx-room]').value=id;
    const selected=this.app.selected,modeRequest=this.modeRequest||0,pending=this.refresh(false),sequence=this.sequence;await pending;if(this.app.edit||this.roomId!==id||sequence!==this.sequence||this.app.selected!==selected||modeRequest!==(this.modeRequest||0))return;
    const remembered=familyMode||this.state?.preferences?.mode;
    const restorable=remembered==='scan'||remembered==='photo'&&this.state?.photos.length>0||remembered==='live'&&Boolean(this.cameraId);
    this.setMode(familyMode|| (restorable?remembered:'3d'),{persist:false,focus:false});
  }
  async openCameraDevice(entityId,{roomId,cameraId}={}){
    if(!(cameraId?/^[a-zA-Z0-9_-]{1,80}$/.test(cameraId):/^camera\.[a-zA-Z0-9_]+$/.test(entityId))||this.app.active===false||this.app.edit||this.app.busy||this.app.familyTransition)return false;
    if(this.overlayEditor?.active&&!this.overlayEditor.canLeave())return false;
    if(!this.app.layout.rooms.some(room=>room.id===roomId)){
      this.app.status('此摄像头尚未放置到空间，请先调整展示位置。',true);return false;
    }
    const request=this.cameraEntryRequest=(this.cameraEntryRequest||0)+1,selected=this.app.selected,sourceRevision=this.app.catalogSource?.sourceRevision;
    const pending=this.chooseRoom(roomId,{from3d:true,familyMode:'3d',contextOnly:true}),sequence=this.sequence;
    await pending;
    if(request!==this.cameraEntryRequest||sequence!==this.sequence||sourceRevision!==this.app.catalogSource?.sourceRevision||roomId!==this.roomId||this.app.selected!==selected||this.app.edit||this.app.active===false||this.app.familyTransition)return false;
    if(!this.state){this.showUnavailableView('live','空间摄像头资料暂时无法读取，请重新读取后重试。',{retryAction:()=>this.openCameraDevice(entityId,{roomId,cameraId})});return false;}
    const matches=this.state.cameras.filter(camera=>cameraId?camera.id===cameraId:camera.haEntityId===entityId||camera.id===entityId);
    if(matches.length!==1){
      this.cameraId=null;this.stopLive();
      this.showUnavailableView('live','此摄像头尚未明确关联到视频源，请在设置中的摄像头管理核对 HA 设备关联；不会替换为其他摄像头。',{retryAction:()=>this.openCameraDevice(entityId,{roomId,cameraId})});return false;
    }
    this.cameraId=matches[0].id;this.selectedAnchor=null;
    this.q('[data-rx-camera]').value=this.cameraId;
    this.setMode('live',{persist:false,focus:false});
    return true;
  }
  async refresh(){
    if(this.app.edit){this.handoffEdit();return false;}
    clearTimeout(this.poll);const sequence=++this.sequence,id=this.roomId;
    if(!id||!this.app.layout.rooms.some(room=>room.id===id))return false;
    try{
      const state=await this.app.api(this.path());if(this.app.edit){this.handoffEdit();return false;}if(sequence!==this.sequence||id!==this.roomId)return false;
      this.state=state;if(this.ownedJob&&this.ownedJob.id===state.job?.id&&state.job.status!=='running')this.ownedJob=null;this.panel.inert=Boolean(this.app.familyTransition);this.stage.inert=Boolean(this.app.familyTransition);if(!this.app.familyTransition)this.panel.removeAttribute('aria-busy');
      this.photoId=state.photos.some(p=>p.id===this.photoId)?this.photoId:state.photos.some(p=>p.id===state.preferences.photoId)?state.preferences.photoId:state.photos[0]?.id;
      this.selectedAnchor=this.currentView()?.anchors.find(a=>this.matches(a,this.selection));
      this.cameraId=state.cameras.some(c=>c.id===this.cameraId)?this.cameraId:state.camera?.id||null;
      this.render();
      if(state.job?.status==='running'&&this.active)this.poll=setTimeout(()=>this.refresh(),1400);
      return true;
    }catch(error){
      if(this.app.edit){this.handoffEdit();return false;}
      if(sequence!==this.sequence||id!==this.roomId)return false;
      this.panel.inert=Boolean(this.app.familyTransition);this.stage.inert=Boolean(this.app.familyTransition);if(!this.app.familyTransition)this.panel.removeAttribute('aria-busy');this.q('[data-rx-error]').textContent='房间实景资料暂时无法读取，3D 与设备控制仍可使用。'+error.message;this.q('[data-rx-retry]').hidden=false;
      return false;
    }
  }
  async persist(patch,{roomId=this.roomId}={}){
    if(!roomId)return;
    const sequence=this.sequence,current=()=>this.roomId===roomId&&this.sequence===sequence;
    if(current()){this.q('[data-rx-error]').textContent=['failed','cancelled'].includes(this.state?.job?.status)?this.state.job.error||'':'';this.q('[data-rx-retry]').hidden=true;}
    try{return await this.app.api('/api/home3d/rooms/'+encodeURIComponent(roomId)+'/experience/preferences',{method:'POST',body:JSON.stringify(patch)});}
    catch(error){if(current()){this.q('[data-rx-error]').textContent=error.message;this.q('[data-rx-retry]').hidden=false;}}
  }
  async analyze(){
    await this.run(async()=>{
      if(this.app.edit||this.app.dirty)throw Error('请先保存并结束布局编辑，再分析照片');
      const state=this.state,id=this.roomId,token=state?.contextToken;
      if(!token||!state.photos.length)throw Error('请先重新读取当前空间的照片资料');
      const room=this.app.layout.rooms.find(room=>room.id===id);
      if(!await this.app.getVisualConsent({purpose:'定位参考照片',roomName:room?.name,photoCount:state.sendPhotoCount||state.photos.length,includesFloorPlan:state.includesPlan!==false,modelLabel:state.configuredModel||state.analysisModel||state.model}))return;
      if(this.roomId!==id||this.state?.contextToken!==token)throw Error('空间资料已变化，请重新读取后再确认本次分析');
      this.q('[data-rx-analyze]').disabled=true;
      this.analysisRequest=this.analysisRequest?.contextToken===token?this.analysisRequest:{contextToken:token,requestId:crypto.randomUUID()};
      try{const result=await this.app.api(this.path('/analyze'),{method:'POST',body:JSON.stringify({...this.analysisRequest,consent:true})});if(result.job?.contextToken)this.ownedJob={roomId:id,id:result.job.id,contextToken:result.job.contextToken};if(id!==this.roomId||this.app.active===false||this.app.edit)this.cancelOwnedAnalysis();else await this.refresh();}
      finally{if(id===this.roomId)this.q('[data-rx-analyze]').disabled=this.state?.job?.status==='running';}
    });
  }
  cancelOwnedAnalysis(){
    const job=this.ownedJob;if(!job?.contextToken)return;this.ownedJob=null;
    this.app.api('/api/home3d/rooms/'+encodeURIComponent(job.roomId)+'/experience/cancel',{method:'POST',body:JSON.stringify({contextToken:job.contextToken})}).catch(()=>{if(this.roomId===job.roomId)this.q('[data-rx-error]').textContent='旧定位任务取消结果尚未确认，请重新读取任务状态。';});
  }
  async cancelAnalysis(){
    const id=this.roomId,token=this.state?.job?.contextToken;
    if(!id||!token)throw Error('请先重新读取定位任务，再取消');
    await this.app.api('/api/home3d/rooms/'+encodeURIComponent(id)+'/experience/cancel',{method:'POST',body:JSON.stringify({contextToken:token})});
    if(this.ownedJob?.contextToken===token)this.ownedJob=null;if(id===this.roomId)await this.refresh();
  }
  async bind(input){
    const id=this.roomId,token=this.state?.contextToken,sequence=this.sequence;
    if(!token)throw Error('请先重新读取当前空间资料');
    if(!await HomeUI.confirm({title:'确认这项照片关联？',message:'这将把所选参考物件关联到你明确选择的真实设备。关联只更新本机映射，不操作设备；模型建议不作为自动确认。',action:'确认关联'}))return;
    if(this.app.edit||sequence!==this.sequence||id!==this.roomId||token!==this.state?.contextToken)throw Error('空间资料已变化，请重新读取后再核对关联');
    const state=await this.app.api(this.path('/bind'),{method:'POST',body:JSON.stringify({...input,contextToken:token})});
    if(this.app.edit||sequence!==this.sequence||id!==this.roomId)return;this.state=state;
    this.selectedAnchor=this.currentView()?.anchors.find(anchor=>anchor.entityId===input.entityId&&userVerified(anchor));
    this.render();
  }
  syncModeButtons(){
    const selected=Boolean(this.roomId&&this.app.layout.rooms.some(room=>room.id===this.roomId));
    this.header.querySelectorAll('[data-mode]').forEach(button=>{
      button.disabled=!selected||Boolean(this.app.edit&&button.dataset.mode!=='3d');
      button.setAttribute('aria-pressed',String(selected&&button.dataset.mode===(this.app.edit?'3d':this.mode)));
    });
    return selected;
  }
  render(){
    if(this.viewUnavailable)return;
    if(this.app.edit){this.handoffEdit();return;}
    const selected=this.syncModeButtons();this.header.hidden=!selected;
    if(!selected||!this.state)return;this.status.hidden=false;this.navigation.hidden=true;
    const s=this.state,running=s.job?.status==='running';
    const confirmed=Number.isSafeInteger(s.manualAnchorCount)&&s.manualAnchorCount>0?s.manualAnchorCount:0;
    this.q('[data-rx-analyze]').disabled=running||!s.photos.length;
    this.q('[data-rx-analyze]').textContent=s.views.length?'重新智能定位':'智能定位物件';this.q('[data-rx-cancel]').hidden=!running;
    this.q('[data-rx-status]').textContent=running?'正在使用 '+s.job.model+' 定位照片物件… '+Math.floor((Date.now()-s.job.startedAt)/1000)+' 秒':confirmed?'已保留 '+confirmed+' 个照片设备标记，可直接查看或调整。'+(s.stale?'其他模型建议已过期，可按需重新定位。':'智能定位为可选辅助。'):s.stale?'空间结构或设备关联已变化，请重新定位':s.needsAnalysis?'参考照片已就绪，可直接定位设备；智能定位为可选辅助':s.analyzedAt?'照片定位 · '+s.model:'照片与 3D 使用同一份空间和设备';
    if(['failed','cancelled'].includes(s.job?.status))this.q('[data-rx-error]').textContent=s.job.error;
    this.renderNavigation();this.renderPhoto();this.renderDevices();this.renderSelection();this.syncSupportUI();
    const select=this.q('[data-rx-camera]');select.replaceChildren(new Option('选择此空间的摄像头',''),...s.cameras.map(c=>new Option(c.name+(c.primary?' · 默认':''),c.id)));select.value=this.cameraId||'';select.parentElement.hidden=s.cameras.length===1&&Boolean(this.cameraId);
  }
  syncSupportUI(){
    const running=this.state?.job?.status==='running';
    this.status.setAttribute('data-view',this.mode);
    this.q('[data-rx-status]').hidden=this.mode!=='photo'&&!running;
    this.q('[data-rx-analyze]').hidden=this.mode!=='photo';
    this.q('[data-rx-cancel]').hidden=!running;
    this.status.setAttribute('data-quiet',String(this.mode!=='photo'&&!running));
  }
  clearUnavailableView(){
    this.viewUnavailable=false;this.unavailableViewNode?.remove();this.unavailableViewNode=null;
    const visual=this.q('.rx-visual');if(visual)visual.hidden=false;
  }
  showUnavailableView(mode,message,{retryAction}={}){
    this.clearUnavailableView();this.viewUnavailable=true;this.mode=mode;this.intent='real';this.forcePhoto=mode==='photo';this.app.root.dataset.spaceView='real';
    this.stopLive();this.stage.hidden=true;this.stage.inert=false;this.panel.hidden=false;this.panel.inert=false;this.panel.removeAttribute('aria-busy');this.header.hidden=false;this.selectionBar.hidden=true;
    this.q('.rx-visual').hidden=true;this.q('[data-rx-place]').hidden=true;this.q('[data-rx-devices]').replaceChildren();this.renderDevices();
    const empty=document.createElement('section');empty.className='rx-view-unavailable';empty.setAttribute('role','status');
    const title=document.createElement('strong'),copy=document.createElement('p'),retry=document.createElement('button');title.textContent=mode==='live'?'摄像头画面暂不可用':'参考照片暂不可用';copy.textContent=message;retry.type='button';retry.textContent='重新读取';
    const roomId=this.roomId;retry.onclick=()=>{if(empty.isConnected&&this.viewUnavailable&&!this.app.edit&&this.roomId===roomId&&this.mode===mode){if(retryAction)retryAction();else this.chooseRoom(roomId,{familyMode:mode});}};
    empty.append(title,copy,retry);this.panel.prepend(empty);this.unavailableViewNode=empty;
    this.status.hidden=false;this.q('[data-rx-status]').hidden=true;this.q('[data-rx-analyze]').hidden=true;this.q('[data-rx-cancel]').hidden=true;this.q('[data-rx-error]').textContent='';this.q('[data-rx-retry]').hidden=true;
    this.syncModeButtons();this.updateActive();this.app.familySelectionChanged?.();
  }
  setMode(mode,{persist=true,focus=true}={}){
    this.modeRequest=(this.modeRequest||0)+1;
    if(mode!=="3d"&&this.app?.positionPicking)this.app.setPositionPicking?.(false,{announce:false});
    if(this.app.edit){this.handoffEdit();return;}
    if(this.overlayEditor?.active&&!this.overlayEditor.canLeave())return;
    const rejectView=message=>{this.q('[data-rx-error]').textContent=message;this.status.hidden=false;this.syncSupportUI();this.app.familySelectionChanged?.();};
    if(!this.roomId){if(mode!=='3d')rejectView('请先选择一个空间');return;}
    if(mode!=='3d'&&!this.state){this.showUnavailableView(mode,'空间资料读取失败或权限已变化。当前选择保持不变，可重新读取或手动选择其他视图。');return;}
    if(mode==='real')mode=this.cameraId?'live':this.state?.photos.length?'photo':'3d';
    if(mode==='photo'&&!this.state?.photos.length){this.showUnavailableView(mode,'这个空间还没有参考照片，可通过“管理照片”添加；也可手动选择其他视图。');return;}
    if(mode==='live'&&!this.cameraId){this.showUnavailableView(mode,'这个空间还没有关联可用摄像头，可在设置中管理摄像头；也可手动选择其他视图。');return;}
    this.clearUnavailableView();
    if(this.state){this.q('[data-rx-error]').textContent=['failed','cancelled'].includes(this.state.job?.status)?this.state.job.error||'':'';this.q('[data-rx-retry]').hidden=true;}
    this.intent=mode==='3d'?'3d':'real';this.mode=mode;this.forcePhoto=mode==='photo';this.app.root.dataset.spaceView=mode==='3d'?'3d':'real';
    this.header.querySelectorAll('[data-mode]').forEach(button=>{button.disabled=this.app.edit&&button.dataset.mode!=='3d';button.setAttribute('aria-pressed',String(button.dataset.mode===mode));});
    this.header.querySelector('[data-rx-manage]').hidden=this.mode==='scan';this.navigation.hidden=true;this.status.hidden=this.app.edit;
    this.stage.hidden=mode!=='3d';this.panel.hidden=mode==='3d';this.q('.rx-photo-shell').hidden=mode!=='photo';this.q('.rx-live').hidden=mode!=='live';this.q('.rx-angles').hidden=mode!=='photo'||this.state?.photos.length<2;this.q('[data-rx-source]').hidden=mode!=='photo';this.q('[data-rx-legend]').hidden=mode!=='photo';
    const place=this.q('[data-rx-place]');if(place)place.hidden=!['photo','live'].includes(mode)||this.app.edit;
    const analyze=this.q('[data-rx-analyze]');if(analyze)analyze.hidden=mode!=='photo';
    if(mode!=='live')this.stopLive();this.updateActive();if(mode==='scan')this.scan?.show(this.roomId);if(mode==='photo')this.fitPhoto();
    if(mode==='3d'&&focus){this.lock=true;this.app.scene?.focusRoom?.(this.roomId,{select:false});this.lock=false;}
    this.selectedAnchor=(mode==='live'?this.video?.validated?.anchors:this.currentView()?.anchors)?.find(anchor=>this.matches(anchor,this.selection));if(this.selectedAnchor)this.selectedAnchor={...this.selectedAnchor,source:mode==='live'?'video':'photo'};
    this.renderSelection();if(this.state)this.renderAngles();this.syncSupportUI();
    if(persist&&this.state)this.persist({mode,preferPhoto:this.forcePhoto});
    this.app.familySelectionChanged?.();
  }
  fitPhoto(){const image=this.q('[data-rx-photo]'),shell=this.q('.rx-photo-shell'),stage=this.q('.rx-photo-stage');if(!image.naturalWidth||!shell.clientWidth)return;stage.style.width=Math.min(shell.clientWidth,Math.max(240,innerHeight*.64)*image.naturalWidth/image.naturalHeight)+'px';}
  currentView(){return this.state?.views?.find(v=>v.photoId===this.photoId);}
  renderPhoto(){
    const s=this.state,photo=s.photos.find(p=>p.id===this.photoId),view=this.currentView(),image=this.q('[data-rx-photo]');
    image.hidden=!photo;if(photo&&image.getAttribute('src')!==photo.url)image.src=photo.url;
    this.q('[data-rx-source]').textContent=!photo?'还没有这个空间的照片。点击“管理照片”上传，可一次选择多张。':view?.quality.usable===false?'这张照片质量不足，已暂停物件标记；可以换视角或补充清晰照片。':'参考照片 · 添加于 '+new Date(photo.createdAt).toLocaleString()+' · 不是实时画面';
    this.renderPins(this.q('.rx-pins'),view?.anchors||[]);
    this.renderAngles();
  }
  renderAngles(){
    const s=this.state;if(!s)return;const angles=this.q('.rx-angles');angles.replaceChildren();
    angles.hidden=this.mode!=='photo'||s.photos.length<2;
    s.photos.forEach((p,index)=>{
      const v=s.views.find(v=>v.photoId===p.id),b=document.createElement('button');b.type='button';b.setAttribute('aria-label','切换到视角 '+(index+1));b.setAttribute('aria-pressed',String(this.mode==='photo'&&p.id===this.photoId));b.innerHTML='<img alt="" src="'+p.url+'"><span>'+esc(v?.label||'视角 '+(index+1))+'</span>';
      const allowedAngle=this.contextGuard(b);b.onclick=()=>{if(!allowedAngle())return;if(this.overlayEditor?.active&&!this.overlayEditor.canLeave())return;this.forcePhoto=true;this.photoId=p.id;this.setMode('photo');this.selectedAnchor=this.currentView()?.anchors.find(a=>this.matches(a,this.selection));this.persist({photoId:p.id});this.renderPhoto();this.renderSelection();};angles.append(b);
    });
  }
  renderPins(pins,anchors,{source='photo'}={}){
    if(this.pressed){this.deferred=true;return;}const s=this.state;if(!s)return;pins.replaceChildren();
    const width=pins.parentElement?.clientWidth||0,height=pins.parentElement?.clientHeight||0,items=[];
    for(const group of mediaPinGroups(anchors,width,height)){
      if(group.indices.length===1){items.push({index:group.indices[0],x:group.x,y:group.y});continue;}
      const key=source+':'+(source==='video'?this.cameraId:this.photoId)+':'+group.indices.map(i=>anchors[i].entityId||anchors[i].objectId||i).join('|');
      const selected=group.indices.some(i=>this.matches(anchors[i],this.selection));
      const expanded=this.expandedPinGroup===key;
      const lightOnly=group.indices.every(i=>anchors[i].entityId?.startsWith('light.'));
      const cluster=document.createElement('button');cluster.type='button';cluster.className='rx-pin rx-pin-cluster';cluster.style.left=group.x*100+'%';cluster.style.top=group.y*100+'%';
      cluster.textContent=expanded?'−':(lightOnly?'灯光':'设备')+' · '+group.indices.length;
      cluster.dataset.selected=String(selected);cluster.setAttribute('aria-label',(expanded?'收起':'展开')+'附近'+group.indices.length+(lightOnly?'盏灯':'个设备'));cluster.setAttribute('aria-expanded',String(expanded));
      const scope={roomId:this.roomId,cameraId:this.cameraId,photoId:this.photoId,mode:this.mode,generation:this.video?.generation};
      const allowedCluster=this.contextGuard(cluster);cluster.onclick=()=>{if(!allowedCluster()||this.app.edit||this.overlayEditor?.active||this.roomId!==scope.roomId||this.cameraId!==scope.cameraId||this.photoId!==scope.photoId||this.mode!==scope.mode||this.video?.generation!==scope.generation)return;this.expandedPinGroup=expanded?null:key;this.renderPins(pins,anchors,{source});};pins.append(cluster);
      if(expanded){const list=document.createElement('div');list.className='rx-pin-group-list';list.setAttribute('role','group');list.setAttribute('aria-label','附近设备');list.style.left=`clamp(8px, ${group.x*100}%, calc(100% - 228px))`;list.style.top=`clamp(8px, calc(${group.y*100}% + 22px), calc(100% - 150px))`;pins.append(list);for(const index of group.indices)items.push({index,x:anchors[index].x,y:anchors[index].y,list});}
    }
    for(const {index,x,y,list} of items){const anchor=anchors[index];
      const object=s.objects.find(o=>o.id===anchor.objectId),device=this.app.catalog.devices.find(d=>d.entity_id===anchor.entityId),model=device&&globalThis.DeviceModel.describe(device);
      const button=document.createElement('button');button.type='button';button.className='rx-pin';button.style.left=x*100+'%';button.style.top=y*100+'%';button.dataset.anchor=String(index);
      button.dataset.verified=String(userVerified(anchor));button.dataset.selected=String(this.matches(anchor,this.selection));
      const name=model?.name||object?.name||'照片物件';button.title=name+(userVerified(anchor)?'':' · 建议位置，待核对');button.setAttribute('aria-label',name+(anchor.entityId&&userVerified(anchor)?' · '+model?.value+' · 操作设备':' · 在3D中定位'));
      button.textContent=(anchor.entityId?icons[anchor.entityId.split('.')[0]]||'⏻':'•')+(list?' '+name+' · '+(model?.value||'待确认'):'');
      button.disabled=Boolean(device&&this.app.controlBusy.has(device.entity_id));
      const allowed=this.contextGuard(button,{deviceId:device?.entity_id});
      bindDevicePin(button,{activate:()=>{if(!allowed())return;this.selectAnchor(anchor,{source});if(device&&this.canOperateAnchor(anchor,source)&&globalThis.DeviceModel.primaryIntent(device)==='toggle')this.app.openControl(device.entity_id,{quick:true});},details:()=>{if(!allowed())return;this.selectAnchor(anchor,{source});if(device&&this.canOperateAnchor(anchor,source))this.app.openControl(device.entity_id);},hold:value=>{this.pressed=value;if(!value&&this.deferred){this.deferred=false;this.updateStates();}}});(list||pins).append(button);
    }
  }
  canOperateAnchor(anchor,source='photo'){
    return !this.app.edit&&!this.overlayEditor?.active&&userVerified(anchor)&&(source!=='video'||this.video?.canControlAnchor(anchor)===true);
  }
  contextGuard(node,{deviceId=null}={}){
    const scope={roomId:this.roomId,sequence:this.sequence,mode:this.mode,photoId:this.photoId,cameraId:this.cameraId,contextToken:this.state?.contextToken};
    return ()=>node?.isConnected!==false&&node?.getClientRects?.().length!==0&&this.active!==false&&this.app.active!==false&&!this.app.familyTransition&&!this.app.edit&&!this.overlayEditor?.active&&this.roomId===scope.roomId&&this.sequence===scope.sequence&&this.mode===scope.mode&&this.photoId===scope.photoId&&this.cameraId===scope.cameraId&&this.state?.contextToken===scope.contextToken&&(!deviceId||this.devices().some(d=>d.entity_id===deviceId));
  }
  appendDeviceActions(container,device,{allowed=()=>true}={}){
    container.classList.add('device-inline-actions');
    for(const action of globalThis.DeviceModel.inlineActions(device)){
      const button=document.createElement('button');button.type='button';button.textContent=action.label;button.dataset.quickAction=action.key;
      button.setAttribute('aria-label',globalThis.DeviceModel.describe(device).name+' · '+action.label);
      button.disabled=Boolean(action.disabled)||!allowed()||this.app.edit||this.overlayEditor?.active||this.app.controlBusy.has(device.entity_id)&&action.key!=='stop';
      bindDevicePin(button,{activate:()=>{if(allowed()&&!this.app.edit&&!this.overlayEditor?.active)this.app.openControl(device.entity_id,{action:{key:action.key,value:action.value}});},details:()=>{if(allowed())this.app.openControl(device.entity_id);},hold:value=>{this.pressed=value;if(!value&&this.deferred){this.deferred=false;this.updateStates();}}});container.append(button);
    }
    const more=document.createElement('button');more.type='button';more.textContent='更多调节';more.disabled=!allowed()||this.app.edit||this.overlayEditor?.active;
    more.onclick=()=>{if(allowed()&&!this.app.edit&&!this.overlayEditor?.active)this.app.openControl(device.entity_id);};container.append(more);
  }
  appendDeviceFeedback(container,device,{allowed=()=>true}={}){
    const node=document.createElement('div');node.className='rx-device-feedback';node.dataset.rxDeviceFeedback=device.entity_id;node.feedbackAllowed=allowed;container.append(node);
    this.updateDeviceFeedback(node,device);
  }
  updateDeviceFeedback(node,device){
    const result=this.app.deviceFeedback?.get(device.entity_id),markup=feedbackMarkup(result,device);
    node.hidden=!markup;if(node.innerHTML!==markup)node.innerHTML=markup;
    const retry=node.querySelector('[data-device-result-retry]');
    if(retry){retry.disabled=!node.feedbackAllowed()||this.app.edit||this.overlayEditor?.active||this.app.controlBusy.has(device.entity_id);
      retry.onclick=()=>{if(node.feedbackAllowed()&&!this.app.edit&&!this.overlayEditor?.active&&!this.app.controlBusy.has(device.entity_id))window.dispatchEvent(new CustomEvent('homesense-device-result-retry',{detail:{id:device.entity_id}}));};}
  }
  renderFeedback(){
    for(const node of this.app.root.querySelectorAll('[data-rx-device-feedback]')){
      const device=this.app.catalog.devices.find(device=>device.entity_id===node.dataset.rxDeviceFeedback);
      if(device)this.updateDeviceFeedback(node,device);else node.hidden=true;
    }
  }
  matches(anchor,selection){return selection&&(selection.type==='device'?anchor.entityId===selection.id:selection.type==='furniture'&&anchor.objectId===selection.id);}
  selectAnchor(anchor,{source='photo'}={}){
    this.expandedPinGroup=null;this.selectedAnchor={...anchor,source};this.selection=anchor.entityId?{type:'device',id:anchor.entityId}:anchor.objectId?{type:'furniture',id:anchor.objectId}:null;
    this.lock=true;if(this.selection)this.app.select(this.selection);this.lock=false;this.renderPhoto();this.renderSelection();this.video?.renderPins();
  }
  onSelection(selection){
    if(this.lock||this.app.edit)return;
    if(selection?.type==='room'){if(selection.id!==this.roomId)this.chooseRoom(selection.id,{from3d:true});return;}
    if(!selection){
      if(this.app.familyNavigationBound===true){
        this.selection=null;this.selectedAnchor=null;this.selectionBar.hidden=true;
        if(this.mode==='photo'&&this.state&&!this.viewUnavailable)this.renderPhoto();
        if(this.mode==='live'){if(this.video?.popover)this.video.popover.hidden=true;this.video?.renderPins();}
        return;
      }
      if(this.roomId)this.showOverview();return;
    }
    this.selection=selection;this.selectedAnchor=this.currentView()?.anchors.find(anchor=>this.matches(anchor,selection));if(this.state){this.renderPhoto();this.renderSelection();}
  }
  renderSelection(){
    const selection=this.selection,s=this.state;if(!s)return;const anchor=this.selectedAnchor;
    const device=selection?.type==='device'?this.app.catalog.devices.find(d=>d.entity_id===selection.id):null;
    const object=selection?.type==='furniture'?s.objects.find(o=>o.id===selection.id):anchor?.objectId?s.objects.find(o=>o.id===anchor.objectId):null;
    this.selectionBar.hidden=['3d','live'].includes(this.mode)||(!device&&!object&&!anchor);if(this.selectionBar.hidden)return;
    const model=device&&globalThis.DeviceModel.describe(device),name=model?.name||object?.name||'照片物件';
    this.selectionBar.innerHTML='<div><strong>'+esc(name)+'</strong><span>'+esc(anchor&&!userVerified(anchor)?'模型建议关联，尚未确认':model?model.value+' · 来自 HA 状态回报':'照片参考物件 · 尺寸位置为估计')+'</span></div><div class="rx-selection-actions"></div>';
    const actions=this.selectionBar.querySelector('.rx-selection-actions'),ownedSelection=this.contextGuard(actions,{deviceId:device?.entity_id}),allowedSelection=()=>!this.selectionBar.hidden&&this.selection?.type===selection?.type&&this.selection?.id===selection?.id&&ownedSelection();
    const button=(label,action)=>{const b=document.createElement('button');b.textContent=label;b.type='button';b.onclick=()=>{if(allowedSelection())action()};actions.append(b);};
    if(anchor&&anchor.source!=='video'&&!userVerified(anchor)&&anchor.entityId)button('确认照片中的设备关联',()=>this.run(async()=>{await this.bind({objectId:anchor.objectId,entityId:anchor.entityId,photoId:this.photoId});}));
    if(device&&(!anchor||this.canOperateAnchor(anchor,anchor.source))){this.appendDeviceActions(actions,device,{allowed:()=>allowedSelection()&&(!anchor||this.canOperateAnchor(anchor,anchor.source))});this.appendDeviceFeedback(this.selectionBar,device,{allowed:()=>allowedSelection()&&(!anchor||this.canOperateAnchor(anchor,anchor.source))});}
    if(this.mode!=='3d'&&selection)button('在 3D 中定位',()=>this.setMode('3d'));
    if(this.mode==='3d'&&selection)button('查看对应照片',()=>{const view=s.views.find(v=>v.anchors.some(a=>this.matches(a,selection)));if(view)this.photoId=view.photoId;this.setMode('photo');this.renderPhoto();if(!view)this.q('[data-rx-error]').textContent='当前照片尚未定位这个对象，设备仍可从列表操作。';});
    if(object&&!device){
      const details=document.createElement('details');details.innerHTML='<summary>关联已有设备</summary><label>选择真实设备<select aria-label="关联真实设备"><option value="">请选择</option>'+this.devices().map(d=>'<option value="'+esc(d.entity_id)+'">'+esc(globalThis.DeviceModel.describe(d).name)+'</option>').join('')+'</select></label><button type="button">确认关联</button>';
      details.querySelector('button').onclick=()=>{if(!allowedSelection())return;return this.run(async()=>{const entityId=details.querySelector('select').value;if(!entityId)throw Error('请先选择本空间真实设备');await this.bind({objectId:object.id,entityId});});};actions.append(details);
    }
  }
  devices(){if(!this.state){const room=this.app.layout.rooms.find(room=>room.id===this.roomId);return room?devicesForRoom(this.app.layout,this.app.catalog,room,globalThis.HomeLayout.displayRole,false).map(item=>item.device).filter(Boolean):[];}const ids=new Set(this.state.deviceIds||[]);return this.app.catalog.devices.filter(d=>ids.has(d.entity_id));}
  updateStates(){
    if(this.pressed){this.deferred=true;return;}
    this.renderDevices();
    const anchors=this.currentView()?.anchors||[];
    for(const pin of (this.q('.rx-pins').querySelectorAll?.('[data-anchor]')||this.q('.rx-pins').children)){const anchor=anchors[Number(pin.dataset.anchor)];if(!anchor?.entityId)continue;const device=this.app.catalog.devices.find(d=>d.entity_id===anchor.entityId);pin.disabled=this.app.controlBusy.has(anchor.entityId);if(device){const model=globalThis.DeviceModel.describe(device);pin.title=model.name+' · '+model.value+(userVerified(anchor)?'':' · 建议位置，待核对');pin.setAttribute('aria-label',model.name+(userVerified(anchor)?' · '+model.value+' · 操作设备':' · 在3D中定位'));}}
    this.video?.updateStates();if(!this.selectionBar.contains(document.activeElement))this.renderSelection();
  }
  renderDevices(){
    if(this.pressed){this.deferred=true;return;}
    const list=this.q('[data-rx-devices]'),devices=deviceChoices(this.devices());this.q('[data-rx-count]').textContent=devices.length;list.replaceChildren();
    for(const d of devices){const m=globalThis.DeviceModel.describe(d),row=document.createElement('div');row.className='rx-device';
      row.innerHTML='<button type="button" data-main><strong>'+esc(m.name)+'</strong><span>'+esc(m.value)+'</span></button><div data-actions></div><button type="button" data-locate aria-label="在照片和3D中定位 '+esc(m.name)+'">⌖</button>';
      list.append(row);const allowed=this.contextGuard(row,{deviceId:d.entity_id});
      row.querySelector('[data-main]').onclick=()=>{if(allowed())this.app.openControl(d.entity_id)};
      this.appendDeviceActions(row.querySelector('[data-actions]'),d,{allowed});
      row.querySelector('[data-locate]').onclick=()=>{if(!allowed())return;this.selection={type:'device',id:d.entity_id};if(!this.state||this.viewUnavailable){this.setMode('3d',{persist:false});this.lock=true;this.app.select(this.selection);this.lock=false;return;}const view=this.state.views.find(v=>v.anchors.some(a=>a.entityId===d.entity_id));if(view){this.photoId=view.photoId;this.selectedAnchor=view.anchors.find(a=>a.entityId===d.entity_id);this.setMode('photo');this.renderPhoto();}else this.q('[data-rx-error]').textContent='这台设备尚未在照片中定位，3D 位置可能为示意。';this.lock=true;this.app.select(this.selection);this.lock=false;this.renderSelection();};list.append(row);
    }
    if(!devices.length)list.textContent='这个空间暂没有已关联的可控设备。';
  }
  renderSpatialRoomSummary(){
    if(!this.spatialRoomSummary){this.spatialRoomSummary=document.createElement('div');this.spatialRoomSummary.className='h3-local-detection-summary';this.spatialRoomSummary.setAttribute('role','status');this.stage.append(this.spatialRoomSummary);}
    const box=this.spatialRoomSummary,snapshot=this.app.cameraSpatial?.snapshot;box.replaceChildren();box.hidden=this.mode!=='3d'||!this.active||document.hidden||this.app.edit||!snapshot||this.app.cameraSpatial?.snapshotCatalogRevision!==this.app.catalogSource?.sourceRevision;
    if(box.hidden)return;
    const now=Date.now(),positioned=cameraTrackRows(snapshot,{layout:this.app.layout,now});
    for(const camera of snapshot.cameras||[]){
      const detection=freshCameraDetection(camera,snapshot,now);if(!detection)continue;
      const count=camera.counts,{people,pets}=detection;if(people+pets===0)continue;
      // A rendered pet cannot cover an unlocated person, nor can a rejected
      // raw track suppress the explanation for a missing actor.
      const covered=['person','cat','dog'].every(kind=>positioned.filter(track=>track.cameraId===camera.id&&track.kind===kind).length>=Number(count?.[kind]||0));
      if(covered&&!detection.locationPending)continue;
      const room=camera.roomIds?.length===1?this.app.layout.rooms.find(r=>r.id===camera.roomIds[0]):null;
      const line=document.createElement('span');
      line.textContent=(room?.name||camera.name||'摄像头')+' · '+(people?'检测到 '+people+' 人':'')+(people&&pets?' · ':'')+(pets?pets+' 只宠物':'')+(detection.locationPending?' · 定位需核对':' · 位置待确认');box.append(line);
      if(detection.locationPending&&room){const view=document.createElement('button');view.type='button';view.textContent='查看画面';view.setAttribute('aria-label','查看'+(room.name||'此空间')+'画面并核对定位');view.style.cssText='pointer-events:auto;min-height:44px';view.onclick=()=>{if(this.app.cameraSpatial?.snapshot===snapshot&&freshCameraDetection(camera,snapshot,Date.now())&&!this.app.edit&&this.active)this.openCameraDevice(camera.haEntityId,{roomId:room.id,cameraId:camera.id});};line.append(view);}
    }
    box.hidden=!box.children.length;clearTimeout(this.spatialSummaryTimer);if(!box.hidden)this.spatialSummaryTimer=setTimeout(()=>this.renderSpatialRoomSummary(),500);
  }
  renderCameraSpatial(){
    this.observations?.update();
    this.renderSpatialRoomSummary();
    clearTimeout(this.spatialDetectionTimer);
    if(this.active&&this.mode==='live'&&!document.hidden)this.spatialDetectionTimer=setTimeout(()=>this.renderCameraSpatial(),500);
    const button=this.spatialCalibrationButton,summary=this.spatialDetectionSummary;
    if(!button||!summary)return;
    summary.title='';
    const spatial=this.app.cameraSpatial,snapshot=spatial?.snapshot,camera=snapshot?.cameras?.find(row=>row.id===this.cameraId);
    const video=this.video,now=Date.now(),playbackAge=now-video?.playbackAt;
    const currentFrame=this.active===true&&this.mode==='live'&&!document.hidden&&this.app.active!==false&&video?.running===true&&video.camera?.id===this.cameraId&&video.showingLive===true&&
      !video.blocked&&!video.retained&&['ready','snapshot'].includes(video.frameKind)&&
      Number.isFinite(video.playbackAt)&&playbackAge>=0&&playbackAge<5000&&
      video.image?.naturalWidth>1&&video.image?.naturalHeight>1;
    button.disabled=!camera||!currentFrame||Boolean(this.app.edit)||Boolean(this.app.busy);
    if(!currentFrame){summary.textContent='等待当前画面与检测结果';return;}
    if(!snapshot){summary.textContent='正在读取本地检测状态…';return;}
    if(!spatial.snapshotCatalogRevision||!this.app.catalogSource?.sourceRevision||spatial.snapshotCatalogRevision!==this.app.catalogSource?.sourceRevision||
      !snapshot.sourceRevision||camera?.sourceRevision!==snapshot.sourceRevision){summary.textContent='正在核对当前摄像头检测来源…';return;}
    if(snapshot.enabled!==true){summary.textContent=snapshot.localDetection?.state==='idle'?'本地检测待查看画面时启动':'本地检测尚未就绪';return;}
    const labels={setup_required:'本地检测未就绪',source_unavailable:'画面暂不可用',unavailable:'画面暂不可用',waiting:'等待本地检测',idle:'本地检测将在查看时启动',paused:'摄像头已暂停',view_verifying:'正在核对摄像头视角',view_changed:'视角已变化，请重新校准'};
    const detection=freshCameraDetection(camera,snapshot,now);
    const fresh=Boolean(detection)&&Math.abs(video.playbackAt-camera.frameAt)<3000;
    if(!fresh){summary.textContent=labels[camera?.status]||(camera?'正在等待新鲜检测结果':'摄像头尚未关联');return;}
    const count=camera.counts,values=[count?.person,count?.cat,count?.dog];
    if(!values.every(value=>Number.isSafeInteger(value)&&value>=0)){summary.textContent='正在等待有效检测结果';return;}
    const people=values[0],pets=values[1]+values[2];
    if(people+pets===0){
      summary.textContent='当前画面未检出人或宠物';
      summary.title='目标检测可能漏检；未检出不代表空间无人，位置校准不会改变人数检测。';
      return;
    }
    const location=detection.locationPending?'3D定位需核对，可校准目标位置':camera.calibrationState==='ready'?'':camera.calibrationState==='pose_ready'?'位置为自动估算':camera.calibrationState==='invalidated'?'定位需更新':'位置未校准';
    summary.textContent=`检测到 ${people} 人 · ${pets} 只宠物${location?' · '+location:''}`;
    summary.title='检测位置为估计；未校准仅显示数量。匿名目标不代表成员身份。';
  }
  renderLive(){
    if(this.viewUnavailable||this.app.edit||this.mode!=='live'||!this.active||document.hidden||!this.state)return;
    if(!this.spatialCalibrationButton){
      const bar=this.q('.rx-camera-bar');
      this.spatialDetectionSummary=document.createElement('span');this.spatialDetectionSummary.className='rx-spatial-summary';this.spatialDetectionSummary.setAttribute('role','status');
      this.spatialCalibrationButton=document.createElement('button');this.spatialCalibrationButton.type='button';this.spatialCalibrationButton.textContent='校准目标位置';this.spatialCalibrationButton.onclick=()=>this.app.cameraSpatial?.calibrate(this.cameraId,this.spatialCalibrationButton);
      bar?.append(this.spatialDetectionSummary,this.spatialCalibrationButton);
    }
    this.renderCameraSpatial();
    this.video.start(this.state.cameras.find(c=>c.id===this.cameraId));
    this.app.syncSpaceToolbar?.();
  }
  stopLive(){clearTimeout(this.spatialDetectionTimer);this.observations?.clear();this.video?.stop();}
  updateActive(){const available=this.active&&!this.app.familyTransition&&!document.hidden;this.context?.setActive(available);this.scan?.setActive(available&&this.mode==='scan');this.app.scene?.setActive(available&&this.mode==='3d');this.app.cameraSpatial?.setScope?.(this.mode==='live'?this.cameraId:null);this.app.cameraSpatial?.setActive?.(available&&!this.viewUnavailable&&['3d','live'].includes(this.mode));this.renderSpatialRoomSummary?.();if(this.viewUnavailable||!available)this.stopLive();else if(this.mode==='live'&&!this.video.running)this.renderLive();}
  renderNavigation(){this.navigation.hidden=true;}
  setActive(active){this.active=active;this.updateActive();if(!active){clearTimeout(this.poll);this.cancelOwnedAnalysis();}else if(this.state?.job?.status==='running')this.refresh(false);}
}
