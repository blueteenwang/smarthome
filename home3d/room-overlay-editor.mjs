// Manual view coordinates reference canonical devices; editing never sends a command.
export function imagePoint(rect, x, y) {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const point = { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height };
  return point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 ? point : null;
}
export class RoomOverlayEditor {
  constructor(host) {
    this.host = host;
    this.bar = document.createElement('section');
    this.bar.className = 'rx-overlay-editor'; this.bar.hidden = true;
    this.bar.setAttribute('aria-label', '编辑画面设备位置');
    this.bar.innerHTML = '<label>已有设备<select aria-label="定位已有设备"></select></label><p role="status"></p><div><button type="button" data-save>保存位置</button><button type="button" data-undo disabled>撤销移动</button><button type="button" data-remove>移除标记</button><button type="button" data-recheck hidden>重新核对画面</button><button type="button" data-close>完成定位</button></div>';
    host.panel.before(this.bar);
    this.select = this.bar.querySelector('select'); this.message = this.bar.querySelector('p');
    this.select.onchange = () => this.choose(this.select.value);
    this.bar.querySelector('[data-save]').onclick = () => this.save();
    this.bar.querySelector('[data-remove]').onclick = () => this.save(true);
    this.bar.querySelector('[data-recheck]').onclick = () => this.recheck();
    this.bar.querySelector('[data-close]').onclick = () => this.finish();
    this.bar.querySelector('[data-undo]').onclick = () => this.undo();
    this.key = event => {
      if (!this.active || this.busy || !this.current() || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const point = this.point || {x:.5,y:.5}, step = event.shiftKey ? .05 : .01;
      this.point = {x:Math.max(0,Math.min(1,point.x+(event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0))),y:Math.max(0,Math.min(1,point.y+(event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0)))};
      this.dirty=true;this.needsReview=false;this.paint();
    };
    this.pick = event => {
      if (!this.active || this.busy || !this.current()) return;
      if(this.suppressClick){this.suppressClick=false;return;}
      event.preventDefault(); event.stopImmediatePropagation();
      const point = imagePoint(this.image.getBoundingClientRect(), event.clientX, event.clientY);
      if (!point || !this.entityId) return;
      this.point = point; this.dirty = true; this.needsReview=false; this.paint();
    };
    this.dragStart = event => {
      if(!this.active||this.busy||!this.current()||(event.button!==undefined&&event.button!==0)||!this.entityId)return;
      const point=imagePoint(this.image.getBoundingClientRect(),event.clientX,event.clientY);if(!point)return;
      event.preventDefault();event.stopImmediatePropagation();
      this.drag={pointerId:event.pointerId,point:this.point&&{...this.point},dirty:this.dirty,needsReview:this.needsReview};
      this.stage.setPointerCapture?.(event.pointerId);this.point=point;this.dirty=true;this.needsReview=false;this.paint();
    };
    this.dragMove = event => {
      if(!this.drag||this.drag.pointerId!==event.pointerId||this.busy||!this.current())return;
      event.preventDefault();event.stopImmediatePropagation();
      const rect=this.image.getBoundingClientRect();
      const point=imagePoint(rect,Math.max(rect.left,Math.min(rect.left+rect.width,event.clientX)),Math.max(rect.top,Math.min(rect.top+rect.height,event.clientY)));
      if(point){this.point=point;this.dirty=true;this.needsReview=false;this.paint();}
    };
    this.dragEnd = event => {
      if(!this.drag||this.drag.pointerId!==event.pointerId)return;
      if(event.type==='pointercancel'){this.point=this.drag.point;this.dirty=this.drag.dirty;this.needsReview=this.drag.needsReview;this.paint();}
      else this.dragMove(event);
      this.stage.releasePointerCapture?.(event.pointerId);this.drag=null;this.suppressClick=true;
    };
  }
  canLeave() {
    if (!this.active) return true;
    this.message.textContent = '请先保存位置或完成定位，再切换空间、照片或查看方式。';
    return false;
  }
  async open() {
    if (this.active) return;
    const h = this.host, video = h.mode === 'live';
    if (h.app.edit || !['photo', 'live'].includes(h.mode)) return;
    if (video && (!h.video.showingLive || !h.video.validated?.overlayToken)) {
      h.q('[data-rx-error]').textContent = '请等待当前摄像头清晰画面，再定位设备；参考照片可单独定位。'; return;
    }
    const image = video ? h.video.image : h.q('[data-rx-photo]');
    if (!image?.naturalWidth) { h.q('[data-rx-error]').textContent = '请先等待画面载入。'; return; }
    const devices = h.devices();
    if (!devices.length) { h.q('[data-rx-error]').textContent = '请先把已有设备关联到这个空间。'; return; }
    this.epoch=(this.epoch||0)+1;this.video = video; this.roomId = h.roomId; this.photoId = h.photoId;
    this.cameraId=h.cameraId;this.videoGeneration=h.video?.generation;this.needsReview=false;
    const query=video&&this.cameraId?'?cameraId='+encodeURIComponent(this.cameraId):'';
    this.viewPath=h.path(video?'/video':'')+query;
    this.path=h.path(video?'/video/anchor':'/anchor')+query;
    this.token = video ? h.video.validated.overlayToken : h.state.contextToken;
    this.markerRevision=video?h.video.validated.markerRevision:h.state.markerRevision;
    this.image = image; this.stage = image.parentElement;
    this.anchors = video ? h.video.validated.anchors || [] : h.currentView()?.anchors || [];
    this.manualIds = new Set(video ? h.video.validated.manualEntityIds || [] : h.currentView()?.manualEntityIds || this.anchors.filter(a => a.manual).map(a => a.entityId));
    this.select.replaceChildren(...devices.map(d => new Option(globalThis.DeviceModel.describe(d).name, d.entity_id)));
    this.active = true; this.bar.hidden = false;this.bar.querySelector('[data-recheck]').hidden=true;
    h.app.root.dataset.overlayEditing = 'true';
    this.stage.addEventListener('click', this.pick, true);
    this.stage.addEventListener('pointerdown',this.dragStart,true);this.stage.addEventListener('pointermove',this.dragMove,true);this.stage.addEventListener('pointerup',this.dragEnd,true);this.stage.addEventListener('pointercancel',this.dragEnd,true);
    this.oldTouchAction=this.stage.style.touchAction;this.stage.style.touchAction='none';
    this.oldTabIndex=this.stage.getAttribute('tabindex');this.stage.tabIndex=0;this.stage.addEventListener('keydown',this.key);
    this.stage.setAttribute('aria-label','定位画面：点击选择位置，方向键微调，Shift 加大步长');
    this.marker = document.createElement('span'); this.marker.className = 'rx-overlay-preview';
    this.marker.textContent = '＋'; this.marker.setAttribute('aria-hidden', 'true'); this.stage.append(this.marker);
    this.choose(devices.some(d => d.entity_id === h.selection?.id) ? h.selection.id : devices[0].entity_id);
    this.select.focus();
  }
  choose(entityId,{force=false}={}) {
    if(this.busy&&!force)return;
    if(this.dirty&&!force&&entityId!==this.entityId){this.select.value=this.entityId;this.message.textContent='请先保存位置或撤销移动，再选择下一台设备。';return;}
    this.select.value=entityId;this.notice='';
    this.entityId = entityId;
    const existing = this.anchors.find(a => a.entityId === entityId && a.origin === 'user' && a.verified);
    this.point = existing ? { x: existing.x, y: existing.y } : null;
    this.savedPoint=this.point&&{...this.point};this.dirty = false; this.paint();
  }
  undo(){
    if(!this.active||this.busy||!this.current())return;
    this.point=this.savedPoint&&{...this.savedPoint};this.dirty=false;this.notice='已撤销未保存的位置。';this.paint();
  }
  async finish(){
    if(!this.active||this.busy)return;
    const epoch=this.epoch;
    if(this.dirty&&!await HomeUI.confirm({title:'放弃未保存的位置？',message:'已保存的标记保留，只放弃这次未保存的移动。',action:'放弃并结束'}))return;
    if(this.active&&this.epoch===epoch)this.close();
  }
  paint() {
    this.marker.hidden = !this.point;
    if (this.point) { this.marker.style.left = this.point.x * 100 + '%'; this.marker.style.top = this.point.y * 100 + '%'; }
    this.message.textContent = (this.notice?this.notice+' ':'')+(this.point ? '拖动标记调整位置，保存后可继续定位下一台。' : '选择设备后点画面放置，也可拖动或用方向键微调；不操作设备、不调用模型。');
    this.syncControls();
  }
  syncControls(){
    this.select.disabled=this.busy===true;
    this.bar.querySelector('[data-close]').disabled=this.busy===true;
    this.bar.querySelector('[data-undo]').disabled=this.busy||!this.dirty;
    this.bar.querySelector('[data-save]').disabled=this.busy||!this.token||this.needsReview||!this.point||!this.dirty;
    this.bar.querySelector('[data-remove]').disabled=this.busy||!this.manualIds.has(this.entityId);
  }

  current(epoch=this.epoch) {
    const h=this.host;
    return this.active&&this.epoch===epoch&&h.roomId===this.roomId&&h.mode===(this.video?'live':'photo')&&
      (this.video?h.cameraId===this.cameraId&&h.video.generation===this.videoGeneration:h.photoId===this.photoId);
  }
  async recheck() {
    if(this.busy||!this.current())return;
    this.busy=true;const epoch=this.epoch;
    try {
      const state=await this.host.app.api(this.viewPath||this.path.slice(0,-7));
      if(!this.current(epoch))return;
      const token=this.video?state.overlayToken:state.contextToken;
      if(!token||(!this.video&&!state.photos.some(p=>p.id===this.photoId)))throw Error('当前画面尚不可用，请稍后重试，或取消定位。');
      this.token=token;this.markerRevision=state.markerRevision;this.needsReview=true;
      this.message.textContent='已重新读取，原位置已保留。请点击画面重新确认位置后保存；不会自动提交。';
      this.bar.querySelector('[data-save]').disabled=true;
      this.bar.querySelector('[data-recheck]').hidden=true;
    }catch(error){this.message.textContent=error.message||'重新核对失败，原位置已保留。';}
    finally{this.busy=false;if(this.active)this.syncControls();}
  }
  async save(remove = false) {
    if (!this.active || this.busy || (!remove && (!this.token || this.needsReview || !this.point || !this.dirty))) return;
    if(!this.current()){this.message.textContent='视角已变化，请取消本次定位后，在当前画面重新放置。';return;}
    const epoch=this.epoch, entityId=this.entityId;
    if (remove && !await HomeUI.confirm({ title: '移除这个视角的设备标记？', message: '只移除画面中的操作位置，保留设备、空间关联与 3D 布局。以后可重新定位。', action: '移除标记' })) return;
    if(!this.current(epoch)||this.entityId!==entityId)return;
    const h = this.host;
    this.busy = true; this.paint(); this.select.disabled = true; this.bar.querySelector('[data-close]').disabled = true;
    let persisted=false;
    try {
      const body = { entityId: this.entityId, contextToken: this.token, markerRevision:this.markerRevision, ...(this.video ? {} : { photoId: this.photoId }), ...(remove ? { remove: true } : this.point) };
      const state = await h.app.api(this.path, { method: 'POST', body: JSON.stringify(body) });
      if (!this.current(epoch)) return;
      persisted=true;
      if (this.video) { h.video.validated = state; h.video.lastCheck = Math.min(Date.now(),state.checkedAt||0); }
      else h.state = state;
      this.token=this.video?state.overlayToken:state.contextToken;this.markerRevision=state.markerRevision;
      this.anchors=this.video?state.anchors||[]:h.currentView()?.anchors||[];
      this.manualIds=new Set(this.video?state.manualEntityIds||[]:h.currentView()?.manualEntityIds||this.anchors.filter(a=>a.manual).map(a=>a.entityId));
      this.dirty=false;h.render();h.video?.present();
      const next=remove?null:h.devices().find(device=>!this.manualIds.has(device.entity_id));
      this.choose(next?.entity_id||entityId,{force:true});
      this.needsReview=!this.token;this.bar.querySelector('[data-recheck]').hidden=!this.needsReview;
      this.notice=remove?'标记已移除。':next?'位置已保存，请定位下一台设备。':'位置已保存，可继续调整或完成定位。';this.paint();
      h.q('[data-rx-error]').textContent = '';
      h.q('[data-rx-status]').textContent = remove ? '标记已移除，真实设备保持不变。' : '位置已保存，不操作设备。';
    } catch (error) { if(this.current(epoch)){
      this.message.textContent=persisted?'位置已保存，但界面刷新失败；请重新核对画面，不要重复提交。':error.message||'位置保存失败，输入已保留，请重试。';
      if(persisted||error.status===409){this.dirty=persisted?false:this.dirty;this.needsReview=true;this.bar.querySelector('[data-recheck]').hidden=false;}
    } }
    finally { this.busy=false;this.select.disabled=false;this.bar.querySelector('[data-close]').disabled=false;if(this.active)this.syncControls(); }
  }

  close(saved = false) {
    if (this.busy && !saved) return;
    this.epoch=(this.epoch||0)+1;this.active = false; this.dirty = false; this.bar.hidden = true;
    this.drag=null;this.suppressClick=false;this.stage?.removeEventListener('click', this.pick, true);
    this.stage?.removeEventListener('pointerdown',this.dragStart,true);this.stage?.removeEventListener('pointermove',this.dragMove,true);this.stage?.removeEventListener('pointerup',this.dragEnd,true);this.stage?.removeEventListener('pointercancel',this.dragEnd,true); this.stage?.removeEventListener('keydown',this.key);
    if(this.stage){this.stage.style.touchAction=this.oldTouchAction||'';if(this.oldTabIndex===null)this.stage.removeAttribute('tabindex');else this.stage.setAttribute('tabindex',this.oldTabIndex);this.stage.removeAttribute('aria-label');}this.marker?.remove();
    this.host.app.root.dataset.overlayEditing = 'false';
    this.host.q('[data-rx-place]')?.focus();
  }
}
